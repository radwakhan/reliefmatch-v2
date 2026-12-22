"""Live PostgreSQL integration tests (runs against isolated Neon testing branch via TEST_POSTGRES_URL)."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor

import pytest

from backend.real_ops.db import RealOpsDatabase

TEST_POSTGRES_URL = os.getenv("TEST_POSTGRES_URL", "").strip()

pytestmark = pytest.mark.skipif(
    not TEST_POSTGRES_URL,
    reason="Set temporary TEST_POSTGRES_URL (isolated Neon testing branch) to execute live PostgreSQL integration tests.",
)


@pytest.fixture()
def pg_db():
    db = RealOpsDatabase(database_url=TEST_POSTGRES_URL)
    try:
        yield db
    finally:
        db.close()


def test_postgres_concurrent_mission_assignment_and_no_negative_stock(pg_db: RealOpsDatabase):
    # Ensure isolated test team & emergency inside Neon testing branch
    t_name = f"PG Test Unit {os.urandom(3).hex()}"
    team = pg_db.register_team(
        team_name=t_name,
        members=["Tester A"],
        vehicle_type="4x4 Van",
        carrying_capacity=100,
        available_resources=["Drinking Water"],
        actor="pg_test",
        actor_role="operator",
    )
    em = pg_db.create_emergency(
        reporter_name="PG Tester",
        reporter_user_id=None,
        emergency_type="Flood",
        location_label="Testing Sector",
        description="PostgreSQL concurrent reservation test.",
        resource="Drinking Water",
        quantity=30,
        latitude=28.65,
        longitude=77.36,
        location_source="gps",
        priority="Critical",
        ai_reasons=["PG test"],
        ml_category=None,
        ml_confidence=None,
    )

    inv_before = next(
        i for i in pg_db.list_inventory() if i["supply_centre_id"] == "SC-IND" and i["resource"] == "Drinking Water"
    )

    def _attempt(idx: int):
        try:
            m = pg_db.create_mission(
                emergency_id=em["id"],
                team_id=team["id"],
                supply_centre_id="SC-IND",
                assigned_quantity=30,
                assigned_by=f"pg_op_{idx}",
                route_result={"geometry": None, "distance_m": 1000, "duration_s": 120, "fallback_used": True},
            )
            return ("ok", m["id"])
        except Exception as exc:
            return ("err", str(exc))

    with ThreadPoolExecutor(max_workers=5) as pool:
        outcomes = list(pool.map(_attempt, range(5)))

    ok_missions = [r[1] for r in outcomes if r[0] == "ok"]
    assert len(ok_missions) == 1
    mid = ok_missions[0]

    inv_reserved = next(
        i for i in pg_db.list_inventory() if i["supply_centre_id"] == "SC-IND" and i["resource"] == "Drinking Water"
    )
    assert inv_reserved["available"] == inv_before["available"] - 30
    assert inv_reserved["reserved"] == inv_before["reserved"] + 30
    assert inv_reserved["available"] >= 0

    # Clean cancellation restores reservation
    cancelled = pg_db.transition_mission_status(
        mission_id=mid,
        new_status="Cancelled",
        actor="pg_op",
        actor_role="operator",
        notes="Cleanup after concurrent test",
    )
    assert cancelled["status"] == "Cancelled"
    inv_restored = next(
        i for i in pg_db.list_inventory() if i["supply_centre_id"] == "SC-IND" and i["resource"] == "Drinking Water"
    )
    assert inv_restored["available"] == inv_before["available"]
    assert inv_restored["reserved"] == inv_before["reserved"]


def test_postgres_gps_persistence_delivery_and_rollback(pg_db: RealOpsDatabase):
    t_name = f"PG Delivery Unit {os.urandom(3).hex()}"
    team = pg_db.register_team(
        team_name=t_name,
        members=["Tester B"],
        vehicle_type="Rescue Truck",
        carrying_capacity=80,
        available_resources=["Medical Kits"],
        actor="pg_test",
        actor_role="operator",
    )
    updated_team = pg_db.update_team_location(
        team_id=team["id"],
        latitude=28.645,
        longitude=77.362,
        accuracy_m=9.5,
        tracking_active=True,
        actor="pg_test",
        actor_role="operator",
    )
    assert updated_team["gps_status"] == "Live"
    assert updated_team["gps_accuracy_m"] == 9.5

    em = pg_db.create_emergency(
        reporter_name="PG Citizen",
        reporter_user_id=None,
        emergency_type="Medical Emergency",
        location_label="Vaishali",
        description="Urgent medical kit delivery test.",
        resource="Medical Kits",
        quantity=10,
        latitude=28.6498,
        longitude=77.3398,
        location_source="gps",
        priority="High",
        ai_reasons=["PG test"],
        ml_category=None,
        ml_confidence=None,
    )
    m = pg_db.create_mission(
        emergency_id=em["id"],
        team_id=team["id"],
        supply_centre_id="SC-VAI",
        assigned_quantity=10,
        assigned_by="pg_op",
        route_result={"geometry": None, "distance_m": 800, "duration_s": 90, "fallback_used": True},
    )
    for st in ("Accepted", "Collecting Supplies", "En Route", "Delivered"):
        pg_db.transition_mission_status(
            mission_id=m["id"], new_status=st, actor="pg_op", actor_role="operator"
        )
    assert pg_db.get_emergency(em["id"])["status"] == "Delivered"

    # Rollback test
    inv_before = next(
        i for i in pg_db.list_inventory() if i["supply_centre_id"] == "SC-VAI" and i["resource"] == "Medical Kits"
    )
    with pytest.raises(RuntimeError, match="PG abort"):
        with pg_db._adapter.connection(write_tx=True) as conn:
            conn.execute(
                "UPDATE inventory_items SET available = available - 5 WHERE id = ?",
                (inv_before["id"],),
            )
            raise RuntimeError("PG abort")

    inv_after = next(
        i for i in pg_db.list_inventory() if i["supply_centre_id"] == "SC-VAI" and i["resource"] == "Medical Kits"
    )
    assert inv_after["available"] == inv_before["available"]


def test_postgres_terminated_pool_connection_recovery(pg_db: RealOpsDatabase):
    """Verify live Neon/PostgreSQL pool discards terminated backends before query execution."""
    import psycopg

    assert pg_db.ping() is True
    pool = pg_db._adapter._pool

    # Obtain backend PID of a pooled connection, then return it cleanly and terminate it out-of-band
    with pool.connection() as pooled_conn:
        pid = pooled_conn.execute("SELECT pg_backend_pid()").fetchone()["pg_backend_pid"]

    with psycopg.connect(TEST_POSTGRES_URL) as admin_conn:
        admin_conn.execute("SELECT pg_terminate_backend(%s)", (pid,))
        admin_conn.commit()

    # Next create_emergency must transparently discard the terminated socket and succeed once
    created = pg_db.create_emergency(
        reporter_name="PG Resilience Tester",
        reporter_user_id=None,
        emergency_type="Flood",
        location_label="Resilience Sector",
        description="Automated test recovering from terminated Neon backend.",
        resource="Drinking Water",
        quantity=5,
        latitude=28.65,
        longitude=77.36,
        location_source="map_click",
        priority="High",
        ai_reasons=["Resilience test"],
        ml_category=None,
        ml_confidence=None,
    )
    fetched = pg_db.get_emergency(created["id"])
    assert fetched is not None and fetched["id"] == created["id"]
