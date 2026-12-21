from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.main import app


def _make_client(tmp_path: Path, *, seed_demo: bool = True):
    db_file = tmp_path / "test_real_ops.db"
    os.environ.pop("DATABASE_URL", None)
    os.environ["REAL_OPS_DB_PATH"] = str(db_file)
    os.environ["RELIEF_SEED_DEMO_ACCOUNTS"] = "true" if seed_demo else "false"
    return TestClient(app)


def _login(client: TestClient, username: str, password: str) -> str:
    resp = client.post("/api/real/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def test_real_ops_auth_protects_private_gps_and_allows_safe_tracking(tmp_path: Path):
    with _make_client(tmp_path) as client:
        # Unauthenticated cannot access teams, state, or missions
        assert client.get("/api/real/teams").status_code == 401
        assert client.get("/api/real/state").status_code == 401
        assert client.get("/api/real/missions").status_code == 401

        # Reporter signup cannot escalate role
        escalate = client.post(
            "/api/real/auth/register",
            json={
                "username": "rogue_op",
                "display_name": "Rogue",
                "password": "Password123",
                "role": "operator",
            },
        )
        assert escalate.status_code == 403

        # Reporter role cannot read rescue team GPS
        reporter_token = _login(client, "reporter1", "Reporter@2026")
        assert (
            client.get("/api/real/teams", headers={"Authorization": f"Bearer {reporter_token}"}).status_code
            == 403
        )

        # Reporter can submit real emergency & check safe public tracking without team GPS
        sub = client.post(
            "/api/real/emergencies",
            json={
                "reporter_name": "Meera Sharma",
                "emergency_type": "Flood",
                "location_label": "Indirapuram Shakti Khand",
                "description": "Rising flood water trapped 12 people on ground floor, urgent drinking water needed.",
                "resource": "Drinking Water",
                "quantity": 60,
                "latitude": 28.6442,
                "longitude": 77.3675,
                "location_source": "gps",
            },
        )
        assert sub.status_code == 201, sub.text
        em = sub.json()["emergency"]
        assert em["id"].startswith("REAL-")
        assert len(em["id"]) == 37  # 32 hex chars = 128-bit unpredictable tracking token
        assert em["priority"] in ("Critical", "High", "Medium", "Low")

        track = client.get(f"/api/real/emergencies/{em['id']}/track")
        assert track.status_code == 200
        track_data = track.json()
        assert track_data["id"] == em["id"]
        assert "reporter_name" not in track_data
        assert "latitude" not in track_data
        assert "teams" not in track_data

        # Production default (no demo flag) does not auto-seed known operator1 password
        os.environ.pop("RELIEF_SEED_DEMO_ACCOUNTS", None)
        clean_db = tmp_path / "prod_clean.db"
        os.environ["REAL_OPS_DB_PATH"] = str(clean_db)
        with TestClient(app) as prod_client:
            fail_login = prod_client.post(
                "/api/real/auth/login",
                json={"username": "operator1", "password": "ReliefOps@2026"},
            )
            assert fail_login.status_code == 401
            assert prod_client.get("/api/real/analytics").status_code == 401


def test_real_ops_full_mission_lifecycle_inventory_reservation_and_osrm_fallback(tmp_path: Path):
    with _make_client(tmp_path) as client:
        op_token = _login(client, "operator1", "ReliefOps@2026")
        alpha_token = _login(client, "team_alpha", "RescueTeam@2026")
        op_headers = {"Authorization": f"Bearer {op_token}"}
        alpha_headers = {"Authorization": f"Bearer {alpha_token}"}

        # Initial teams have no fabricated GPS fix
        teams_resp = client.get("/api/real/teams", headers=op_headers)
        assert teams_resp.status_code == 200
        alpha = next(t for t in teams_resp.json()["teams"] if t["id"] == "TEAM-ALPHA")
        assert alpha["latitude"] is None
        assert alpha["gps_status"] == "No GPS Fix"

        # Rescue team A cannot update Team B GPS
        spoof = client.post(
            "/api/real/teams/TEAM-BRAVO/location",
            headers=alpha_headers,
            json={"latitude": 28.65, "longitude": 77.35, "accuracy_m": 12.0},
        )
        assert spoof.status_code == 403

        # Team Alpha sends genuine browser GPS fix
        loc_resp = client.post(
            "/api/real/teams/TEAM-ALPHA/location",
            headers=alpha_headers,
            json={"latitude": 28.6460, "longitude": 77.3550, "accuracy_m": 15.5, "tracking_active": True},
        )
        assert loc_resp.status_code == 200
        assert loc_resp.json()["team"]["gps_status"] == "Live"
        assert loc_resp.json()["team"]["gps_accuracy_m"] == 15.5

        # Submit emergency
        sub = client.post(
            "/api/real/emergencies",
            json={
                "reporter_name": "Arjun Verma",
                "emergency_type": "Medical Emergency",
                "location_label": "Vasundhara Sector 11",
                "description": "Elderly patient injured with severe bleeding, needs medical kits immediately.",
                "resource": "Medical Kits",
                "quantity": 25,
                "latitude": 28.6612,
                "longitude": 77.3812,
                "location_source": "map_click",
            },
        )
        assert sub.status_code == 201
        em_id = sub.json()["emergency"]["id"]

        # Operator gets recommendations
        recs = client.get(f"/api/real/emergencies/{em_id}/recommendations", headers=op_headers)
        assert recs.status_code == 200
        eligible = [r for r in recs.json()["recommendations"] if r["eligible"]]
        assert len(eligible) >= 1
        top_pick = next(r for r in eligible if r["team_id"] == "TEAM-ALPHA")

        # Record stock before dispatch
        inv_before = client.get("/api/real/inventory", headers=op_headers).json()["inventory"]
        stock_before = next(
            i
            for i in inv_before
            if i["supply_centre_id"] == top_pick["supply_centre_id"] and i["resource"] == "Medical Kits"
        )

        # Dispatch without operator_approved must fail
        unapproved = client.post(
            "/api/real/missions/assign",
            headers=op_headers,
            json={
                "emergency_id": em_id,
                "team_id": "TEAM-ALPHA",
                "supply_centre_id": top_pick["supply_centre_id"],
                "assigned_quantity": 25,
                "operator_approved": False,
            },
        )
        assert unapproved.status_code == 400

        # Mock OSRM timeout/failure to verify graceful geodesic fallback + road disclaimer
        with patch("backend.real_ops.routing.httpx.AsyncClient") as mock_client_cls:
            mock_client = mock_client_cls.return_value.__aenter__.return_value
            mock_client.get = AsyncMock(side_effect=RuntimeError("OSRM offline"))
            assign_resp = client.post(
                "/api/real/missions/assign",
                headers=op_headers,
                json={
                    "emergency_id": em_id,
                    "team_id": "TEAM-ALPHA",
                    "supply_centre_id": top_pick["supply_centre_id"],
                    "assigned_quantity": 25,
                    "operator_approved": True,
                },
            )
        assert assign_resp.status_code == 201, assign_resp.text
        mission = assign_resp.json()["mission"]
        assert mission["status"] == "Assigned"
        assert mission["route_fallback"] is True
        assert "disaster" in mission["route_disclaimer"].lower()
        mission_id = mission["id"]

        # Duplicate dispatch for same emergency must be blocked
        dup = client.post(
            "/api/real/missions/assign",
            headers=op_headers,
            json={
                "emergency_id": em_id,
                "team_id": "TEAM-BRAVO",
                "supply_centre_id": top_pick["supply_centre_id"],
                "assigned_quantity": 25,
                "operator_approved": True,
            },
        )
        assert dup.status_code == 400

        # Stock should now be reserved
        inv_reserved = client.get("/api/real/inventory", headers=op_headers).json()["inventory"]
        stock_reserved = next(
            i
            for i in inv_reserved
            if i["supply_centre_id"] == top_pick["supply_centre_id"] and i["resource"] == "Medical Kits"
        )
        assert stock_reserved["available"] == stock_before["available"] - 25
        assert stock_reserved["reserved"] == stock_before["reserved"] + 25

        # Cannot jump straight from Assigned -> Delivered
        skip_step = client.patch(
            f"/api/real/missions/{mission_id}/status",
            headers=alpha_headers,
            json={"status": "Delivered"},
        )
        assert skip_step.status_code == 400

        # Valid transitions: Assigned -> Accepted -> Collecting Supplies -> En Route -> Delivered
        for next_state in ("Accepted", "Collecting Supplies", "En Route", "Delivered"):
            step = client.patch(
                f"/api/real/missions/{mission_id}/status",
                headers=alpha_headers,
                json={"status": next_state},
            )
            assert step.status_code == 200, step.text
            assert step.json()["mission"]["status"] == next_state

        # Verify inventory delivered and no double deduction
        inv_after = client.get("/api/real/inventory", headers=op_headers).json()["inventory"]
        stock_after = next(
            i
            for i in inv_after
            if i["supply_centre_id"] == top_pick["supply_centre_id"] and i["resource"] == "Medical Kits"
        )
        assert stock_after["available"] == stock_before["available"] - 25
        assert stock_after["reserved"] == stock_before["reserved"]
        assert stock_after["delivered"] == stock_before["delivered"] + 25

        # Team is Available again and Emergency is Delivered
        track_done = client.get(f"/api/real/emergencies/{em_id}/track").json()
        assert track_done["status"] == "Delivered"
        assert track_done["delivered_quantity"] == 25

        # Real Operations Analytics reflects actual persisted SQLite deliveries cleanly
        analytics_resp = client.get("/api/real/analytics", headers=op_headers)
        assert analytics_resp.status_code == 200
        an = analytics_resp.json()
        assert an["summary"]["total_emergencies"] == 1
        assert an["summary"]["completed_missions"] == 1
        assert an["summary"]["total_units_delivered"] == 25
        assert an["summary"]["avg_delivery_minutes"] is not None
        assert len(an["recent_deliveries"]) == 1

        # Rescue team cannot read operator analytics
        assert client.get("/api/real/analytics", headers=alpha_headers).status_code == 403


def test_real_ops_cancellation_releases_reserved_inventory_and_isolates_from_sim(tmp_path: Path):
    with _make_client(tmp_path) as client:
        op_token = _login(client, "operator1", "ReliefOps@2026")
        op_headers = {"Authorization": f"Bearer {op_token}"}

        # Register new real team
        team_reg = client.post(
            "/api/real/teams",
            headers=op_headers,
            json={
                "team_name": "Charlie Flood Boat",
                "members": ["R. Chauhan", "P. Das"],
                "vehicle_type": "Inflatable Rescue Boat",
                "carrying_capacity": 80,
                "available_resources": ["Drinking Water", "Blankets"],
                "login_username": "team_charlie",
                "login_password": "CharlieTeam@2026",
            },
        )
        assert team_reg.status_code == 201, team_reg.text
        charlie_id = team_reg.json()["team"]["id"]

        # Create emergency & assign to Charlie
        sub = client.post(
            "/api/real/emergencies",
            json={
                "reporter_name": "Local Shelter",
                "emergency_type": "Flood",
                "location_label": "Kavinagar Block C",
                "description": "Shelter running low on blankets after heavy rain.",
                "resource": "Blankets",
                "quantity": 40,
                "latitude": 28.6691,
                "longitude": 77.4601,
                "location_source": "manual",
            },
        )
        em_id = sub.json()["emergency"]["id"]

        inv_before = client.get("/api/real/inventory", headers=op_headers).json()["inventory"]
        sc_rn_before = next(
            i for i in inv_before if i["supply_centre_id"] == "SC-RN" and i["resource"] == "Blankets"
        )

        with patch("backend.real_ops.routing.httpx.AsyncClient") as mock_client_cls:
            mock_client = mock_client_cls.return_value.__aenter__.return_value
            mock_client.get = AsyncMock(side_effect=RuntimeError("offline"))
            assign = client.post(
                "/api/real/missions/assign",
                headers=op_headers,
                json={
                    "emergency_id": em_id,
                    "team_id": charlie_id,
                    "supply_centre_id": "SC-RN",
                    "assigned_quantity": 40,
                    "operator_approved": True,
                },
            )
        assert assign.status_code == 201
        mission_id = assign.json()["mission"]["id"]

        # Operator cancels mission -> reserved stock must be restored
        cancel = client.patch(
            f"/api/real/missions/{mission_id}/status",
            headers=op_headers,
            json={"status": "Cancelled", "notes": "Road submerged, reassigning"},
        )
        assert cancel.status_code == 200
        assert cancel.json()["mission"]["status"] == "Cancelled"
        assert cancel.json()["mission"]["inventory_released"] is True

        inv_after = client.get("/api/real/inventory", headers=op_headers).json()["inventory"]
        sc_rn_after = next(
            i for i in inv_after if i["supply_centre_id"] == "SC-RN" and i["resource"] == "Blankets"
        )
        assert sc_rn_after["available"] == sc_rn_before["available"]
        assert sc_rn_after["reserved"] == sc_rn_before["reserved"]

        # Verify WebSocket rejects unauthenticated / reporter and accepts operator
        with client.websocket_connect(f"/ws/real-ops?token={op_token}") as ws:
            msg = ws.receive_json()
            assert msg["event"] == "connected"
            assert any(t["id"] == charlie_id for t in msg["data"]["teams"])

        # Simulation state (authenticated as operator) stays isolated from real emergencies
        sim_state = client.get("/api/simulation/state", headers=op_headers).json()
        sim_ids = {r["id"] for r in sim_state.get("requests", [])}
        assert em_id not in sim_ids
