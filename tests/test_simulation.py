"""End-to-end simulation, collision prevention, inventory safety, and analytics tests."""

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
from robotics.scenarios import SCENARIO_NAMES, ScenarioGenerator
from robotics.simulation import SimulationEngine


def test_collision_and_swap_prevention_in_corridor():
    grid = GridEnvironment(10, 5)
    # 1-cell-wide horizontal corridor at y=2
    for x in range(10):
        for y in (0, 1, 3, 4):
            grid.set_obstacle((x, y), True)

    b1 = BaseStation("BASE-1", "West Base", "West", (0, 2))
    b2 = BaseStation("BASE-2", "East Base", "East", (9, 2))
    grid.add_base_station(b1)
    grid.add_base_station(b2)

    # Two robots crossing in opposite directions inside the 1-cell corridor
    r1 = Robot("R-01", RobotType.SWIFT_SCOUT, "BASE-1", (2, 2), battery=100.0)
    r2 = Robot("R-02", RobotType.SWIFT_SCOUT, "BASE-2", (5, 2), battery=100.0)
    r1.status = RobotStatus.RETURNING
    r2.status = RobotStatus.RETURNING
    # R-01 goes to East base? No, give R-01 home BASE-2 and R-02 home BASE-1 to force head-on crossing!
    r1.home_base_id = "BASE-2"
    r2.home_base_id = "BASE-1"
    r1.planned_route = [(2, 2), (3, 2), (4, 2), (5, 2), (6, 2), (7, 2), (8, 2), (9, 2)]
    r2.planned_route = [(5, 2), (4, 2), (3, 2), (2, 2), (1, 2), (0, 2)]
    r1.route_grid_version = grid.version
    r2.route_grid_version = grid.version

    engine = SimulationEngine(grid, {"R-01": r1, "R-02": r2}, InventoryLedger())

    for _ in range(10):
        prev_r1, prev_r2 = r1.pos, r2.pos
        engine.step(1)
        # Never occupy same non-base cell
        if not grid.is_base(r1.pos):
            assert r1.pos != r2.pos
        # Never swap positions simultaneously
        assert not (r1.pos == prev_r2 and r2.pos == prev_r1)


def test_end_to_end_simulation_inventory_conservation_and_analytics():
    engine = SimulationEngine.from_scenario("Flash Flood", seed=101)
    initial_total = engine.ledger.totals()["total"]

    engine.run_until_complete(max_ticks=120)
    summary = engine.analytics()

    # Inventory conservation law holds across entire run
    totals = engine.ledger.totals()
    assert totals["total"] == initial_total
    assert totals["available"] >= 0
    assert totals["reserved"] >= 0
    assert totals["in_transit"] >= 0
    assert totals["delivered"] > 0

    # All scenario requests fulfilled
    assert summary["completed_missions"] >= 4
    assert summary["pending_missions"] == 0
    assert summary["resource_fulfillment_pct"] == 100.0

    # Analytics match actual mission & robot ground truth
    delivered_missions = [
        m for m in engine.missions.values() if m.status == MissionStatus.DELIVERED
    ]
    expected_avg_resp = round(
        sum(m.completed_tick - m.created_tick for m in delivered_missions)
        / len(delivered_missions),
        2,
    )
    assert summary["average_response_time_ticks"] == expected_avg_resp
    assert summary["total_distance_travelled"] == sum(
        r.distance_traveled for r in engine.fleet.values()
    )
    assert summary["total_battery_consumed"] == round(
        sum(r.battery_consumed for r in engine.fleet.values()), 2
    )
    assert 0.0 < summary["fleet_utilization_pct"] <= 100.0


def test_urban_earthquake_mid_mission_dynamic_replanning_and_partial_delivery():
    engine = SimulationEngine.from_scenario("Urban Earthquake", seed=202)

    # Step 2 ticks so robots are actively moving down central corridor
    engine.step(2)
    moving_robots = [
        r for r in engine.fleet.values()
        if r.status in {RobotStatus.EN_ROUTE_PICKUP, RobotStatus.EN_ROUTE_DELIVERY}
        and len(r.planned_route) > 2
    ]
    assert moving_robots, "Expected active robots en route after 2 ticks."

    # Inject obstacle directly on an active robot's upcoming unoccupied transit cell
    occupied = {r.pos for r in engine.fleet.values()}
    injected = False
    for target_robot in moving_robots:
        for cell in target_robot.planned_route[1:-1]:
            if (
                cell not in occupied
                and not engine.grid.is_base(cell)
                and not engine.grid.is_emergency(cell)
            ):
                injected = engine.add_dynamic_obstacle(cell)
                if injected:
                    break
        if injected:
            break
    assert injected is True

    # Also block central arterial hint (11, 8)
    engine.add_dynamic_obstacle((11, 8))

    engine.run_until_complete(max_ticks=180)
    summary = engine.analytics()

    assert summary["replanning_events"] >= 1
    assert summary["resource_fulfillment_pct"] == 100.0
    # REQ-203 (220 units > 150 max_capacity) must remain 220 original and be fulfilled via partial deliveries
    req_203 = engine.grid.emergencies["REQ-203"]
    assert req_203.original_quantity == 220
    assert req_203.delivered_quantity == 220
    assert req_203.status == "Fulfilled"


def test_all_scenario_presets_run_cleanly_and_are_reproducible():
    for name in SCENARIO_NAMES:
        e1 = SimulationEngine.from_scenario(name)
        e2 = SimulationEngine.from_scenario(name)

        e1.run_until_complete(max_ticks=180)
        e2.run_until_complete(max_ticks=180)

        assert e1.analytics() == e2.analytics()
        assert e1.analytics()["completed_missions"] >= 4
        assert e1.analytics()["resource_fulfillment_pct"] == 100.0


def test_uipath_request_ingestion_into_simulation():
    engine = SimulationEngine.from_scenario("Flash Flood", seed=101)
    # Stock Medicines so UiPath-style request can be fulfilled
    engine.ledger.add_stock("Medicines", "Meerut", 100)

    em = engine.add_emergency_request(
        {
            "Emergency": "Medical Emergency",
            "Location": "Mathura",
            "Description": "Elderly citizens unconscious needing urgent medicines.",
            "Resource": "Medicines",
            "Quantity": 30,
        }
    )
    assert em.request_id.startswith("REQ-")
    engine.run_until_complete(max_ticks=160)
    assert em.delivered_quantity == 30
    assert em.status == "Fulfilled"
