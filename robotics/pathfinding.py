"""A* pathfinding and dynamic replanning on the 2D disaster grid."""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass
from typing import Optional

from .grid_env import GridEnvironment
from .models import Position, RobotType


@dataclass(frozen=True)
class PathResult:
    """Output of an A* search or replanning call."""

    route: list[Position]
    total_cost: float
    explored_nodes: int
    found: bool


def manhattan_distance(a: Position, b: Position) -> int:
    """Admissible 4-directional Manhattan distance heuristic."""
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def astar_search(
    grid: GridEnvironment,
    start: Position,
    goal: Position,
    robot_type: Optional[RobotType] = None,
    blocked_cells: Optional[set[Position]] = None,
) -> PathResult:
    """Find a minimum-cost 4-directional route from `start` to `goal` using A*.

    Prevents traversal through grid obstacles and `blocked_cells` (except `start`
    itself). Weighted terrain costs come from `grid.traversal_cost()`.
    """
    extra_blocked = blocked_cells or set()

    if not grid.is_passable(start) or not grid.is_passable(goal):
        return PathResult(route=[], total_cost=math.inf, explored_nodes=0, found=False)
    if goal != start and goal in extra_blocked:
        return PathResult(route=[], total_cost=math.inf, explored_nodes=0, found=False)

    if start == goal:
        return PathResult(route=[start], total_cost=0.0, explored_nodes=1, found=True)

    open_heap: list[tuple[float, int, float, Position]] = []
    counter = 0
    h0 = float(manhattan_distance(start, goal))
    heapq.heappush(open_heap, (h0, counter, 0.0, start))

    g_scores: dict[Position, float] = {start: 0.0}
    came_from: dict[Position, Position] = {}
    closed: set[Position] = set()
    explored_nodes = 0

    while open_heap:
        _, _, current_g, current = heapq.heappop(open_heap)
        if current in closed:
            continue

        closed.add(current)
        explored_nodes += 1

        if current == goal:
            route = _reconstruct_route(came_from, current)
            return PathResult(
                route=route,
                total_cost=round(current_g, 4),
                explored_nodes=explored_nodes,
                found=True,
            )

        for nxt in grid.neighbors_4(current):
            if nxt in closed or (nxt != start and nxt in extra_blocked):
                continue

            step_cost = grid.traversal_cost(nxt, robot_type=robot_type)
            if math.isinf(step_cost):
                continue

            tentative_g = current_g + step_cost
            if tentative_g < g_scores.get(nxt, math.inf):
                g_scores[nxt] = tentative_g
                came_from[nxt] = current
                counter += 1
                f_score = tentative_g + float(manhattan_distance(nxt, goal))
                heapq.heappush(open_heap, (f_score, counter, tentative_g, nxt))

    return PathResult(
        route=[],
        total_cost=math.inf,
        explored_nodes=explored_nodes,
        found=False,
    )


def replan_from_position(
    grid: GridEnvironment,
    current_pos: Position,
    goal: Position,
    robot_type: Optional[RobotType] = None,
    blocked_cells: Optional[set[Position]] = None,
) -> PathResult:
    """Recompute an A* route starting directly from the robot's current position."""
    return astar_search(
        grid=grid,
        start=current_pos,
        goal=goal,
        robot_type=robot_type,
        blocked_cells=blocked_cells,
    )


def is_route_valid(grid: GridEnvironment, route: list[Position]) -> bool:
    """Verify that a planned route is non-empty and contains zero blocked cells."""
    if not route:
        return False
    return all(grid.is_passable(cell) for cell in route)


def _reconstruct_route(
    came_from: dict[Position, Position],
    goal: Position,
) -> list[Position]:
    route = [goal]
    cursor = goal
    while cursor in came_from:
        cursor = came_from[cursor]
        route.append(cursor)
    route.reverse()
    return route
