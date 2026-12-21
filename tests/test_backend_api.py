"""Automated API and WebSocket tests for the ReliefMatch FastAPI backend."""

from __future__ import annotations

import os
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import app


def _setup_client(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "sim_api_test.db"
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(db_file))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")
    return TestClient(app)


def _operator_headers_and_token(client: TestClient) -> tuple[dict[str, str], str]:
    resp = client.post(
        "/api/real/auth/login",
        json={"username": "operator1", "password": "ReliefOps@2026"},
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}, token


def test_health_and_rbac_protection_on_simulation_and_ai_endpoints(tmp_path: Path, monkeypatch):
    with _setup_client(tmp_path, monkeypatch) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        # Unauthenticated requests to simulation, robotics, analytics, ML, and knowledge must be rejected
        assert client.get("/api/simulation/state").status_code == 401
        assert client.post("/api/simulation/start").status_code == 401
        assert client.get("/api/robotics/fleet").status_code == 401
        assert client.get("/api/analytics/summary").status_code == 401
        assert client.get("/api/resources/inventory").status_code == 401
        assert client.get("/api/knowledge/status").status_code == 401
        assert client.post("/api/emergencies/classify-message", json={"message": "help"}).status_code == 401

        # Rescue team token must also be rejected (403) on operator simulation & AI endpoints
        team_login = client.post(
            "/api/real/auth/login",
            json={"username": "team_alpha", "password": "RescueTeam@2026"},
        )
        team_headers = {"Authorization": f"Bearer {team_login.json()['access_token']}"}
        assert client.get("/api/simulation/state", headers=team_headers).status_code == 403
        assert client.get("/api/knowledge/status", headers=team_headers).status_code == 403

        # Authenticated operator can inspect simulation & connect to /ws/simulation
        op_headers, op_token = _operator_headers_and_token(client)
        state_res = client.get("/api/simulation/state", headers=op_headers)
        assert state_res.status_code == 200
        state = state_res.json()
        assert state["tick"] == 0
        assert state["grid"]["width"] == 24
        assert state["grid"]["height"] == 16
        assert len(state["fleet"]) >= 3

        with client.websocket_connect(f"/ws/simulation?token={op_token}") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "state"
            assert msg["payload"]["tick"] == 0


def test_scenario_generation_step_reset_start_pause_and_speed(tmp_path: Path, monkeypatch):
    with _setup_client(tmp_path, monkeypatch) as client:
        headers, _ = _operator_headers_and_token(client)

        res = client.post(
            "/api/simulation/scenario",
            headers=headers,
            json={"scenario_name": "Flash Flood", "seed": 101},
        )
        assert res.status_code == 200
        assert res.json()["state"]["scenario_name"] == "Flash Flood"

        step_res = client.post("/api/simulation/step", headers=headers, json={"ticks": 3})
        assert step_res.status_code == 200
        assert step_res.json()["state"]["tick"] == 3

        bad_speed = client.post("/api/simulation/speed", headers=headers, json={"speed_hz": 50.0})
        assert bad_speed.status_code == 422
        ok_speed = client.post("/api/simulation/speed", headers=headers, json={"speed_hz": 4.0})
        assert ok_speed.status_code == 200
        assert ok_speed.json()["state"]["speed_hz"] == 4.0

        assert client.post("/api/simulation/start", headers=headers).status_code == 200
        pause_res = client.post("/api/simulation/pause", headers=headers)
        assert pause_res.status_code == 200
        assert pause_res.json()["state"]["running"] is False

        reset_res = client.post("/api/simulation/reset", headers=headers)
        assert reset_res.status_code == 200
        assert reset_res.json()["state"]["tick"] == 0


def test_dynamic_obstacle_validation_and_replan_demo(tmp_path: Path, monkeypatch):
    with _setup_client(tmp_path, monkeypatch) as client:
        headers, _ = _operator_headers_and_token(client)

        client.post(
            "/api/simulation/scenario",
            headers=headers,
            json={"scenario_name": "Urban Earthquake", "seed": 202},
        )
        bad_obs = client.post("/api/simulation/obstacles/add", headers=headers, json={"x": 1, "y": 8})
        assert bad_obs.status_code == 400

        add_obs = client.post("/api/simulation/obstacles/add", headers=headers, json={"x": 4, "y": 4})
        assert add_obs.status_code == 200
        rem_obs = client.post("/api/simulation/obstacles/remove", headers=headers, json={"x": 4, "y": 4})
        assert rem_obs.status_code == 200
        rem_again = client.post("/api/simulation/obstacles/remove", headers=headers, json={"x": 4, "y": 4})
        assert rem_again.status_code == 400
        assert "No obstacle found" in rem_again.json()["detail"]

        oob_rem = client.post("/api/simulation/obstacles/remove", headers=headers, json={"x": 30, "y": 30})
        assert oob_rem.status_code == 400
        assert "outside grid bounds" in oob_rem.json()["detail"]

        k_status = client.get("/api/knowledge/status", headers=headers)
        assert k_status.status_code == 200
        k_json = k_status.json()
        assert "groq_configured" in k_json and isinstance(k_json["groq_configured"], bool)
        assert "GROQ_API_KEY" not in str(k_json)

        demo = client.post("/api/simulation/trigger-replan-demo", headers=headers)
        assert demo.status_code == 200
        assert demo.json()["state"]["analytics"]["replanning_events"] >= 1


def test_emergency_injection_duplicate_dispatch_prevention_and_isolation(tmp_path: Path, monkeypatch):
    with _setup_client(tmp_path, monkeypatch) as client:
        headers, _ = _operator_headers_and_token(client)

        client.post(
            "/api/simulation/scenario",
            headers=headers,
            json={"scenario_name": "Flash Flood", "seed": 101},
        )

        bad_sub = client.post(
            "/api/emergencies",
            headers=headers,
            json={
                "emergency": "Flood",
                "location": "Varanasi",
                "description": "Need clean drinking water urgently.",
                "resource": "Drinking Water",
                "quantity": 0,
            },
        )
        assert bad_sub.status_code == 422

        sub = client.post(
            "/api/emergencies",
            headers=headers,
            json={
                "emergency": "Flood",
                "location": "Varanasi",
                "description": "Families trapped on rooftop needing clean water.",
                "resource": "Drinking Water",
                "quantity": 50,
                "auto_dispatch": False,
            },
        )
        assert sub.status_code == 200
        req_id = sub.json()["request"]["id"]
        assert sub.json()["request"]["priority"] == "Critical"

        client.post(
            "/api/simulation/scenario",
            headers=headers,
            json={"scenario_name": "Cyclone", "seed": 303},
        )
        listed = client.get("/api/emergencies", headers=headers).json()
        assert any(r["id"] == req_id for r in listed["user_requests"])

        d1 = client.post(
            "/api/emergencies/dispatch", headers=headers, json={"request_ids": [req_id]}
        ).json()
        assert req_id in d1["dispatched"]
        d2 = client.post(
            "/api/emergencies/dispatch", headers=headers, json={"request_ids": [req_id]}
        ).json()
        assert req_id not in d2["dispatched"]
        assert any(s["id"] == req_id for s in d2["skipped"])

        inj = client.post(
            "/api/simulation/emergencies/inject",
            headers=headers,
            json={
                "x": 8,
                "y": 8,
                "emergency": "Medical Emergency",
                "location": "Sector-Med",
                "description": "Unconscious patient bleeding.",
                "resource": "First Aid Kits",
                "quantity": 10,
            },
        )
        assert inj.status_code == 200


def test_uipath_csv_validation_inventory_conservation_and_analytics_export(tmp_path: Path, monkeypatch):
    with _setup_client(tmp_path, monkeypatch) as client:
        headers, _ = _operator_headers_and_token(client)

        client.post(
            "/api/simulation/scenario",
            headers=headers,
            json={"scenario_name": "Flash Flood", "seed": 101},
        )
        bad_csv = client.post(
            "/api/emergencies/import-csv",
            headers=headers,
            files={"file": ("bad.csv", b"ColA,ColB\n1,2\n", "text/csv")},
        )
        assert bad_csv.status_code == 400

        sample_res = client.post("/api/emergencies/import-sample", headers=headers)
        assert sample_res.status_code == 200
        assert len(sample_res.json()["imported"]) == 5

        inv_before = client.get("/api/resources/inventory", headers=headers).json()
        total_before = inv_before["totals"]["total"]

        add_res = client.post(
            "/api/resources/inventory/add",
            headers=headers,
            json={"resource": "Drinking Water", "location": "Meerut", "quantity": 50},
        )
        assert add_res.status_code == 200
        assert add_res.json()["totals"]["total"] == total_before + 50

        client.post("/api/simulation/step", headers=headers, json={"ticks": 25})
        inv_after = client.get("/api/resources/inventory", headers=headers).json()
        assert inv_after["totals"]["total"] == total_before + 50

        analytics = client.get("/api/analytics/summary", headers=headers).json()
        assert analytics["summary"]["tick"] == 25
        assert len(analytics["history"]) == 25

        csv_res = client.get("/api/analytics/export-csv", headers=headers)
        assert csv_res.status_code == 200
        assert "Tick,Completed Missions" in csv_res.text
