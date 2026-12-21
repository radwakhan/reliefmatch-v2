"""Automated tests for TriageAgent, ResourceAllocationAgent, NavigationAgent, and MissionMonitorAgent."""

from unittest.mock import patch

from robotics.agents import (
    MissionMonitorAgent,
    NavigationAgent,
    ResourceAllocationAgent,
    TriageAgent,
)
from robotics.grid_env import GridEnvironment
from robotics.models import (
    BaseStation,
    EmergencyTarget,
    InventoryLedger,
    MissionStatus,
    Robot,
    RobotStatus,
    RobotType,
)


def _setup_basic_world():
    grid = GridEnvironment(16, 12)
    base = BaseStation("BASE-1", "Central Base", "Meerut", (2, 2))
    grid.add_base_station(base)
    ledger = InventoryLedger(
        [{"Resource": "Drinking Water", "Location": "Meerut", "Available": 500}]
    )
    return grid, base, ledger


def test_triage_agent_caches_unchanged_requests():
    grid, _, _ = _setup_basic_world()
    em = EmergencyTarget(
        request_id="REQ-1",
        location_name="Sector-1",
        pos=(8, 6),
        emergency_type="Flood",
        description="Family trapped on roof, water rising fast.",
        resource="Drinking Water",
        original_quantity=50,
    )
    grid.add_emergency(em)

    triage = TriageAgent()
    logs = []

    with patch("robotics.agents.assess_request") as mock_assess:
        mock_assess.return_value = {
            "priority": "Critical",
            "rule_priority": "Critical",
            "reasons": ["Immediate danger"],
            "ml": None,
            "ml_applied": False,
            "ml_note": None,
        }
        triage.triage_emergencies(grid.emergencies.values(), tick=1, logs=logs)
        triage.triage_emergencies(grid.emergencies.values(), tick=2, logs=logs)
        triage.triage_emergencies(grid.emergencies.values(), tick=3, logs=logs)

        assert mock_assess.call_count == 1
        assert em.priority == "Critical"
        assert em.urgency_score > 100.0
        assert len(logs) == 1


def test_critical_first_mission_assignment():
    grid, _, ledger = _setup_basic_world()
    low_em = EmergencyTarget(
        request_id="REQ-LOW",
        location_name="Near-Camp",
        pos=(4, 2),
        emergency_type="Food Shortage",
        description="Need extra supplies for camp.",
        resource="Drinking Water",
        original_quantity=20,
        priority="Low",
        created_tick=0,
    )
    crit_em = EmergencyTarget(
        request_id="REQ-CRIT",
        location_name="Far-Hospital",
        pos=(12, 8),
        emergency_type="Flood",
        description="Patients unconscious and trapped without drinking water.",
        resource="Drinking Water",
        original_quantity=20,
        priority="Critical",
        created_tick=0,
    )
    grid.add_emergency(low_em)
    grid.add_emergency(crit_em)

    # Single available robot must pick Critical over nearer Low request
    robot = Robot("R-01", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    fleet = {"R-01": robot}
    missions = {}
    logs = []

    TriageAgent().triage_emergencies(grid.emergencies.values(), tick=1, logs=logs)
    created = ResourceAllocationAgent().assign_missions(
        grid, fleet, ledger, missions, tick=1, logs=logs
    )

    assert len(created) == 1
    assert created[0].request_id == "REQ-CRIT"
    assert robot.mission_id == created[0].id
    assert ledger.available_for("Drinking Water", "Meerut") == 480


def test_battery_feasibility_rejects_low_battery_robot():
    grid, _, ledger = _setup_basic_world()
    em = EmergencyTarget(
        request_id="REQ-FAR",
        location_name="Far-Sector",
        pos=(15, 11),
        emergency_type="Flood",
        description="Trapped residents need water urgently.",
        resource="Drinking Water",
        original_quantity=20,
        priority="Critical",
    )
    grid.add_emergency(em)

    weak_robot = Robot("R-WEAK", RobotType.HEAVY_CARRIER, "BASE-1", (2, 2), battery=10.0)
    strong_robot = Robot("R-STRONG", RobotType.HEAVY_CARRIER, "BASE-1", (2, 2), battery=95.0)
    fleet = {"R-WEAK": weak_robot, "R-STRONG": strong_robot}
    missions = {}
    logs = []

    TriageAgent().triage_emergencies(grid.emergencies.values(), tick=1, logs=logs)
    created = ResourceAllocationAgent().assign_missions(
        grid, fleet, ledger, missions, tick=1, logs=logs
    )

    assert len(created) == 1
    assert created[0].robot_id == "R-STRONG"
    assert weak_robot.mission_id is None
    assert weak_robot.status == RobotStatus.IDLE


def test_payload_capacity_partial_delivery_and_no_duplicate_assignment():
    grid, _, ledger = _setup_basic_world()
    em = EmergencyTarget(
        request_id="REQ-BIG",
        location_name="Large-Camp",
        pos=(8, 6),
        emergency_type="Food Shortage",
        description="Large camp without drinking water.",
        resource="Drinking Water",
        original_quantity=90,
        priority="High",
    )
    grid.add_emergency(em)

    # Swift Scout max capacity is 40 -> two scouts get 40 + 40, leaving 10 unallocated
    r1 = Robot("R-01", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    r2 = Robot("R-02", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    fleet = {"R-01": r1, "R-02": r2}
    missions = {}
    logs = []

    TriageAgent().triage_emergencies(grid.emergencies.values(), tick=1, logs=logs)
    alloc = ResourceAllocationAgent()
    created = alloc.assign_missions(grid, fleet, ledger, missions, tick=1, logs=logs)

    assert len(created) == 2
    assert {m.quantity for m in created} == {40}
    assert em.original_quantity == 90
    assert em.reserved_quantity == 80
    assert em.remaining_to_assign() == 10

    # Calling assign again while both robots are busy must NOT double-assign
    created_again = alloc.assign_missions(grid, fleet, ledger, missions, tick=2, logs=logs)
    assert created_again == []


def test_monitor_releases_pre_pickup_reservation_and_preserves_post_pickup_cargo():
    grid, _, ledger = _setup_basic_world()
    em1 = EmergencyTarget(
        request_id="REQ-PRE",
        location_name="Zone-1",
        pos=(10, 6),
        emergency_type="Flood",
        description="Trapped family.",
        resource="Drinking Water",
        original_quantity=30,
        priority="Critical",
    )
    grid.add_emergency(em1)

    r1 = Robot("R-01", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    fleet = {"R-01": r1}
    missions = {}
    logs = []

    TriageAgent().triage_emergencies(grid.emergencies.values(), tick=1, logs=logs)
    created = ResourceAllocationAgent().assign_missions(
        grid, fleet, ledger, missions, tick=1, logs=logs
    )
    assert len(created) == 1
    assert ledger.available_for("Drinking Water", "Meerut") == 470

    # Robot blocked BEFORE pickup -> reservation must be released
    r1.status = RobotStatus.BLOCKED
    MissionMonitorAgent().monitor(
        grid, fleet, ledger, missions, NavigationAgent(), tick=2, logs=logs
    )
    assert created[0].status == MissionStatus.FAILED
    assert ledger.available_for("Drinking Water", "Meerut") == 500
    assert em1.reserved_quantity == 0

    # Now test blocked AFTER pickup -> cargo accounting preserved in_transit
    em2 = EmergencyTarget(
        request_id="REQ-POST",
        location_name="Zone-2",
        pos=(10, 8),
        emergency_type="Flood",
        description="Trapped family.",
        resource="Drinking Water",
        original_quantity=25,
        priority="Critical",
    )
    grid.add_emergency(em2)
    r2 = Robot("R-02", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    fleet2 = {"R-02": r2}
    missions2 = {}
    TriageAgent().triage_emergencies(grid.emergencies.values(), tick=3, logs=logs)
    created2 = ResourceAllocationAgent().assign_missions(
        grid, fleet2, ledger, missions2, tick=3, logs=logs
    )
    m2 = created2[0]
    assert ledger.pickup("Drinking Water", "Meerut", m2.quantity)
    m2.picked_up = True
    r2.cargo_resource = "Drinking Water"
    r2.cargo_quantity = m2.quantity
    em2.reserved_quantity = 0
    em2.in_transit_quantity = m2.quantity

    r2.status = RobotStatus.BLOCKED
    MissionMonitorAgent().monitor(
        grid, fleet2, ledger, missions2, NavigationAgent(), tick=4, logs=logs
    )
    assert m2.status == MissionStatus.FAILED
    assert r2.cargo_quantity == 25
    assert ledger.totals()["in_transit"] == 25
    assert ledger.totals()["total"] == 500
