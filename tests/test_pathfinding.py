"""Automated tests for 2D grid environment, A* pathfinding, and replanning."""

import math

from robotics.grid_env import GridEnvironment, SpatialRegistry
from robotics.models import BaseStation, RobotType
from robotics.pathfinding import astar_search, is_route_valid, replan_from_position


def test_astar_shortest_path_open_grid():
    grid = GridEnvironment(10, 10)
    res = astar_search(grid, (1, 1), (6, 4))
    assert res.found is True
    assert res.route[0] == (1, 1)
    assert res.route[-1] == (6, 4)
    # Manhattan distance = |6-1| + |4-1| = 8 steps => 9 cells
    assert len(res.route) == 9
    assert res.total_cost == 8.0
    assert res.explored_nodes >= 1
    # Strictly 4-directional movement
    for a, b in zip(res.route, res.route[1:]):
        assert abs(a[0] - b[0]) + abs(a[1] - b[1]) == 1


def test_astar_avoids_obstacles():
    grid = GridEnvironment(8, 6)
    for y in range(0, 5):
        grid.set_obstacle((3, y), True)

    res = astar_search(grid, (1, 2), (5, 2))
    assert res.found is True
    assert is_route_valid(grid, res.route)
    assert all(cell not in grid.obstacles for cell in res.route)
    # Must go around bottom at y=5
    assert (3, 5) in res.route


def test_astar_weighted_terrain_routing_by_robot_type():
    grid = GridEnvironment(10, 6)
    # Flooded band across row y=2 (x=2..7)
    for x in range(2, 8):
        grid.set_hazard((x, 2), True)

    # Heavy Carrier pays 4.5 per hazard cell -> detours around via y=1 or y=3
    carrier_res = astar_search(
        grid, (1, 2), (8, 2), robot_type=RobotType.HEAVY_CARRIER
    )
    assert carrier_res.found is True
    assert all(not grid.is_hazard(cell) for cell in carrier_res.route)

    # Amphibious Rescue Robot pays 1.2 per hazard cell -> crosses hazard directly
    amphib_res = astar_search(
        grid, (1, 2), (8, 2), robot_type=RobotType.AMPHIBIOUS_RESCUE
    )
    assert amphib_res.found is True
    assert any(grid.is_hazard(cell) for cell in amphib_res.route)
    assert len(amphib_res.route) < len(carrier_res.route)


def test_astar_unreachable_destination():
    grid = GridEnvironment(8, 8)
    # Box in target (6, 6)
    for p in [(5, 6), (7, 6), (6, 5), (6, 7)]:
        grid.set_obstacle(p, True)

    res = astar_search(grid, (1, 1), (6, 6))
    assert res.found is False
    assert res.route == []
    assert math.isinf(res.total_cost)
    assert res.explored_nodes > 0


def test_dynamic_replan_from_current_position():
    grid = GridEnvironment(10, 5)
    initial = astar_search(grid, (0, 2), (9, 2))
    assert initial.found is True
    assert (5, 2) in initial.route

    # Simulate robot advancing to (4, 2), then obstacle placed at (5, 2)
    current_pos = (4, 2)
    grid.set_obstacle((5, 2), True)

    replanned = replan_from_position(grid, current_pos, (9, 2))
    assert replanned.found is True
    assert replanned.route[0] == current_pos
    assert replanned.route[-1] == (9, 2)
    assert (5, 2) not in replanned.route
    assert is_route_valid(grid, replanned.route)


def test_spatial_registry_maps_known_and_custom_locations():
    grid = GridEnvironment(24, 16)
    grid.add_base_station(BaseStation("BASE-1", "Meerut Depot", "Meerut", (3, 3)))
    registry = SpatialRegistry(grid)

    assert registry.resolve("Meerut") == (3, 3)
    varanasi_pos = registry.resolve("Varanasi")
    custom_pos = registry.resolve("Custom Relief Camp 99")
    assert grid.in_bounds(varanasi_pos) and grid.is_passable(varanasi_pos)
    assert grid.in_bounds(custom_pos) and grid.is_passable(custom_pos)
    assert grid.is_simulated is True
