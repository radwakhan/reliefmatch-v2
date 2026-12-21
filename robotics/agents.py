"""Four deterministic autonomous agents for ReliefMatch mission operations."""

from __future__ import annotations

from typing import Iterable, Optional

from resource_matcher import recommend_resources
from smart_priority import LEVELS, assess_request

from .grid_env import GridEnvironment
from .models import (
    AgentDecisionLog,
    BaseStation,
    EmergencyTarget,
    InventoryLedger,
    Mission,
    MissionStatus,
    Position,
    Robot,
    RobotStatus,
)
from .pathfinding import PathResult, astar_search, is_route_valid, replan_from_position

PRIORITY_BASE_URGENCY: dict[str, float] = {
    "Critical": 100.0,
    "High": 70.0,
    "Medium": 40.0,
    "Low": 15.0,
}

BATTERY_SAFETY_RESERVE = 5.0
LOW_BATTERY_THRESHOLD = 25.0


def _priority_rank(label: str) -> int:
    try:
        return LEVELS.index(label)
    except ValueError:
        return -1


class TriageAgent:
    """Evaluates emergency requests using smart_priority (rules + ML) with caching."""

    NAME = "TriageAgent"

    def triage_emergencies(
        self,
        emergencies: Iterable[EmergencyTarget],
        tick: int,
        logs: list[AgentDecisionLog],
    ) -> None:
        for em in emergencies:
            if em.status in {"Fulfilled"}:
                continue

            fingerprint = (
                f"{em.emergency_type}|{em.description}|"
                f"{em.resource}|{em.original_quantity}"
            )
            if em.triage_fingerprint != fingerprint:
                assessment = assess_request(
                    em.emergency_type,
                    em.description,
                    em.resource,
                    em.original_quantity,
                )
                assessed_priority = assessment["priority"]
                # Preserve an explicit higher pre-assigned priority if present
                if _priority_rank(em.priority) > _priority_rank(assessed_priority):
                    final_priority = em.priority
                else:
                    final_priority = assessed_priority

                em.priority = final_priority
                em.triage_reasons = list(assessment.get("reasons", []))
                em.ml_info = assessment.get("ml")
                em.triage_fingerprint = fingerprint

                ml_tag = (
                    f"{em.ml_info['label']} ({em.ml_info['confidence']:.0%})"
                    if em.ml_info
                    else "rules-only"
                )
                logs.append(
                    AgentDecisionLog(
                        tick=tick,
                        agent=self.NAME,
                        action="TRIAGE_ASSESSED",
                        message=(
                            f"{em.request_id} ({em.location_name}) triaged as "
                            f"{em.priority} [{ml_tag}]"
                        ),
                        details={
                            "request_id": em.request_id,
                            "priority": em.priority,
                            "reasons": em.triage_reasons,
                            "ml": em.ml_info,
                        },
                    )
                )

            base_score = PRIORITY_BASE_URGENCY.get(em.priority, 15.0)
            wait_ticks = max(0, tick - em.created_tick)
            # Small bounded age bonus so Critical (100+) always outranks High (70..85)
            em.urgency_score = base_score + min(12.0, wait_ticks * 0.25)


class ResourceAllocationAgent:
    """Assigns idle, battery-feasible robots to highest-urgency pending requests."""

    NAME = "ResourceAllocationAgent"

    def __init__(self) -> None:
        self._mission_seq = 0

    def _next_mission_id(self) -> str:
        self._mission_seq += 1
        return f"MSN-{self._mission_seq:04d}"

    def assign_missions(
        self,
        grid: GridEnvironment,
        fleet: dict[str, Robot],
        ledger: InventoryLedger,
        missions: dict[str, Mission],
        tick: int,
        logs: list[AgentDecisionLog],
    ) -> list[Mission]:
        created: list[Mission] = []

        eligible_requests = [
            em
            for em in grid.emergencies.values()
            if em.remaining_to_assign() > 0
            and em.status not in {"Fulfilled"}
            and em.unreachable_at_version != grid.version
        ]
        eligible_requests.sort(
            key=lambda em: (-em.urgency_score, em.created_tick, em.request_id)
        )

        for em in eligible_requests:
            # Keep assigning robots if partial deliveries are needed and robots exist
            while em.remaining_to_assign() > 0:
                idle_robots = [
                    r
                    for r in fleet.values()
                    if r.status == RobotStatus.IDLE
                    and r.mission_id is None
                    and not r.has_cargo
                ]
                if not idle_robots:
                    break

                best_candidate = self._select_best_candidate(
                    grid=grid,
                    em=em,
                    idle_robots=idle_robots,
                    fleet=fleet,
                    ledger=ledger,
                )
                if best_candidate is None:
                    break

                robot, base, qty, pickup_path, delivery_path = best_candidate

                # Reserve stock BEFORE mission dispatch
                if not ledger.reserve(em.resource, base.location_name, qty):
                    break

                mission_id = self._next_mission_id()
                total_cost = round(pickup_path.total_cost + delivery_path.total_cost, 4)
                mission = Mission(
                    id=mission_id,
                    request_id=em.request_id,
                    robot_id=robot.id,
                    pickup_base_id=base.id,
                    pickup_pos=base.pos,
                    delivery_pos=em.pos,
                    resource=em.resource,
                    quantity=qty,
                    priority=em.priority,
                    urgency_score=em.urgency_score,
                    status=MissionStatus.ASSIGNED,
                    picked_up=False,
                    created_tick=em.created_tick,
                    assigned_tick=tick,
                    route_cost=total_cost,
                )
                missions[mission_id] = mission

                em.reserved_quantity += qty
                if em.first_assigned_tick is None:
                    em.first_assigned_tick = tick
                if em.status == "Pending":
                    em.status = "In Progress"

                robot.mission_id = mission_id
                robot.status = RobotStatus.EN_ROUTE_PICKUP
                robot.planned_route = list(pickup_path.route)
                robot.route_grid_version = grid.version

                created.append(mission)
                partial_note = (
                    f" (partial: {qty}/{em.original_quantity} units due to capacity/stock)"
                    if qty < em.original_quantity
                    else ""
                )
                logs.append(
                    AgentDecisionLog(
                        tick=tick,
                        agent=self.NAME,
                        action="MISSION_ASSIGNED",
                        message=(
                            f"Assigned {robot.id} ({robot.robot_type.value}) to "
                            f"{em.request_id} [{em.priority}]: pickup {qty}x {em.resource} "
                            f"at {base.name}{partial_note}"
                        ),
                        details={
                            "mission_id": mission_id,
                            "request_id": em.request_id,
                            "robot_id": robot.id,
                            "base_id": base.id,
                            "quantity": qty,
                            "route_cost": total_cost,
                            "robot_battery": round(robot.battery, 2),
                        },
                    )
                )

        return created

    def _select_best_candidate(
        self,
        grid: GridEnvironment,
        em: EmergencyTarget,
        idle_robots: list[Robot],
        fleet: dict[str, Robot],
        ledger: InventoryLedger,
    ) -> Optional[tuple[Robot, BaseStation, int, PathResult, PathResult]]:
        matcher_req = {
            "ID": em.request_id,
            "Location": em.location_name,
            "Resource": em.resource,
            "Quantity": em.remaining_to_assign(),
        }
        rec_info = recommend_resources(
            matcher_req, ledger.to_resource_matcher_inventory()
        )
        recommended_order = {
            rec["Location"].casefold(): idx
            for idx, rec in enumerate(rec_info.get("recommendations", []))
        }

        stocked_records = ledger.stocked_locations(em.resource)
        if not stocked_records:
            return None

        candidate_bases: list[tuple[BaseStation, int]] = []
        for rec in stocked_records:
            base = grid.get_base_at_location(rec.location)
            if base is not None and rec.available > 0:
                candidate_bases.append((base, rec.available))

        if not candidate_bases:
            return None

        best_score = -1e12
        best_tuple = None
        any_path_found = False

        for base, available_stock in candidate_bases:
            loc_rank = recommended_order.get(base.location_name.casefold(), 99)

            for robot in sorted(idle_robots, key=lambda r: r.id):
                qty = min(em.remaining_to_assign(), available_stock, robot.max_capacity or 0)
                if qty <= 0:
                    continue

                pickup_path = astar_search(
                    grid, robot.pos, base.pos, robot_type=robot.robot_type
                )
                if not pickup_path.found:
                    continue

                delivery_path = astar_search(
                    grid, base.pos, em.pos, robot_type=robot.robot_type
                )
                if not delivery_path.found:
                    continue

                any_path_found = True

                home_base = fleet_home_base(grid, robot)
                return_path = astar_search(
                    grid, em.pos, home_base.pos, robot_type=robot.robot_type
                )
                return_cost = return_path.total_cost if return_path.found else delivery_path.total_cost

                if not self._has_sufficient_battery(
                    robot=robot,
                    pickup_cost=pickup_path.total_cost,
                    delivery_cost=delivery_path.total_cost,
                    return_cost=return_cost,
                    deliver_qty=qty,
                ):
                    continue

                total_route_cost = pickup_path.total_cost + delivery_path.total_cost
                fill_ratio = qty / max(1, em.remaining_to_assign())
                score = (
                    em.urgency_score * 10.0
                    + fill_ratio * 25.0
                    - total_route_cost * 1.5
                    - loc_rank * 4.0
                    - (100.0 - robot.battery) * 0.15
                )

                if score > best_score:
                    best_score = score
                    best_tuple = (robot, base, qty, pickup_path, delivery_path)

        if not any_path_found and em.remaining_to_assign() > 0:
            # Mark unreachable for this grid version so we don't spam failed searches
            em.unreachable_at_version = grid.version
            if em.delivered_quantity == 0 and em.in_transit_quantity == 0 and em.reserved_quantity == 0:
                em.status = "Unreachable"

        return best_tuple

    @staticmethod
    def _has_sufficient_battery(
        robot: Robot,
        pickup_cost: float,
        delivery_cost: float,
        return_cost: float,
        deliver_qty: int,
    ) -> bool:
        drain = robot.spec.battery_drain_per_step
        cap = max(1, robot.max_capacity or 1)
        load_multiplier = 1.0 + 0.25 * (deliver_qty / cap)
        required = (
            pickup_cost * drain
            + delivery_cost * drain * load_multiplier
            + return_cost * drain
            + BATTERY_SAFETY_RESERVE
        )
        return robot.battery >= required


def fleet_home_base(grid: GridEnvironment, robot: Robot) -> BaseStation:
    if robot.home_base_id in grid.bases:
        return grid.bases[robot.home_base_id]
    return next(iter(grid.bases.values()))


class NavigationAgent:
    """Computes A* routes, detects invalidation, and replans from current position."""

    NAME = "NavigationAgent"

    def plan_route(
        self,
        grid: GridEnvironment,
        robot: Robot,
        goal: Position,
        blocked_cells: Optional[set[Position]] = None,
    ) -> PathResult:
        result = astar_search(
            grid=grid,
            start=robot.pos,
            goal=goal,
            robot_type=robot.robot_type,
            blocked_cells=blocked_cells,
        )
        robot.planned_route = list(result.route) if result.found else []
        robot.route_grid_version = grid.version
        return result

    def validate_and_replan(
        self,
        grid: GridEnvironment,
        fleet: dict[str, Robot],
        missions: dict[str, Mission],
        tick: int,
        logs: list[AgentDecisionLog],
    ) -> None:
        for robot in sorted(fleet.values(), key=lambda r: r.id):
            if robot.status not in {
                RobotStatus.EN_ROUTE_PICKUP,
                RobotStatus.EN_ROUTE_DELIVERY,
                RobotStatus.RETURNING,
            }:
                continue

            target_pos = self._current_target(grid, robot, missions)
            if target_pos is None:
                continue

            route_broken = (
                not robot.planned_route
                or robot.planned_route[0] != robot.pos
                or robot.route_grid_version != grid.version
                or not is_route_valid(grid, robot.planned_route)
            )
            occupied_non_base = {
                other.pos
                for other in fleet.values()
                if other.id != robot.id and not grid.is_base(other.pos)
            }
            next_cell = robot.planned_route[1] if len(robot.planned_route) > 1 else None
            next_occupied = next_cell in occupied_non_base if next_cell else False

            if not route_broken and not next_occupied:
                robot.wait_ticks = 0
                continue

            congestion_wait = robot.wait_ticks >= 2 and next_occupied

            if not route_broken and not congestion_wait:
                continue

            reason = (
                "Obstacle or grid update affected planned route"
                if route_broken
                else "Congestion detour around occupied cell"
            )
            extra_blocked = set()
            if congestion_wait:
                extra_blocked = occupied_non_base - {target_pos}

            old_len = max(0, len(robot.planned_route) - 1)
            result = replan_from_position(
                grid=grid,
                current_pos=robot.pos,
                goal=target_pos,
                robot_type=robot.robot_type,
                blocked_cells=extra_blocked or None,
            )
            if not result.found and extra_blocked:
                # Retry without temporary congestion block
                result = replan_from_position(
                    grid=grid,
                    current_pos=robot.pos,
                    goal=target_pos,
                    robot_type=robot.robot_type,
                )

            robot.route_grid_version = grid.version
            if result.found:
                robot.planned_route = list(result.route)
                robot.replans_count += 1
                robot.wait_ticks = 0
                if robot.mission_id and robot.mission_id in missions:
                    missions[robot.mission_id].replans += 1
                logs.append(
                    AgentDecisionLog(
                        tick=tick,
                        agent=self.NAME,
                        action="ROUTE_REPLANNED",
                        message=(
                            f"{robot.id} replanned from {robot.pos} to {target_pos} "
                            f"({old_len} -> {len(result.route) - 1} steps; "
                            f"explored {result.explored_nodes} nodes): {reason}"
                        ),
                        details={
                            "robot_id": robot.id,
                            "from": robot.pos,
                            "to": target_pos,
                            "new_steps": len(result.route) - 1,
                            "cost": result.total_cost,
                            "explored_nodes": result.explored_nodes,
                            "reason": reason,
                        },
                    )
                )
            else:
                robot.planned_route = []
                robot.status = RobotStatus.BLOCKED
                logs.append(
                    AgentDecisionLog(
                        tick=tick,
                        agent=self.NAME,
                        action="ROUTE_BLOCKED",
                        message=(
                            f"{robot.id} blocked at {robot.pos}: no valid A* route "
                            f"to {target_pos}"
                        ),
                        details={
                            "robot_id": robot.id,
                            "pos": robot.pos,
                            "target": target_pos,
                            "explored_nodes": result.explored_nodes,
                        },
                    )
                )

    @staticmethod
    def _current_target(
        grid: GridEnvironment,
        robot: Robot,
        missions: dict[str, Mission],
    ) -> Optional[Position]:
        if robot.status == RobotStatus.RETURNING:
            return fleet_home_base(grid, robot).pos
        if robot.mission_id and robot.mission_id in missions:
            mission = missions[robot.mission_id]
            if robot.status == RobotStatus.EN_ROUTE_PICKUP:
                return mission.pickup_pos
            if robot.status == RobotStatus.EN_ROUTE_DELIVERY:
                return mission.delivery_pos
        return None


class MissionMonitorAgent:
    """Monitors active missions, battery thresholds, blocked robots, and accounting."""

    NAME = "MissionMonitorAgent"

    def monitor(
        self,
        grid: GridEnvironment,
        fleet: dict[str, Robot],
        ledger: InventoryLedger,
        missions: dict[str, Mission],
        nav_agent: NavigationAgent,
        tick: int,
        logs: list[AgentDecisionLog],
    ) -> None:
        for robot in sorted(fleet.values(), key=lambda r: r.id):
            # 1. Handle blocked robots safely with strict reservation/cargo accounting
            if robot.status == RobotStatus.BLOCKED:
                self._handle_blocked_robot(
                    grid=grid,
                    robot=robot,
                    ledger=ledger,
                    missions=missions,
                    nav_agent=nav_agent,
                    tick=tick,
                    logs=logs,
                )
                continue

            # 2. Depleted battery mid-transit fails safely without corrupting cargo
            if robot.battery <= 0.0 and robot.status in {
                RobotStatus.EN_ROUTE_PICKUP,
                RobotStatus.EN_ROUTE_DELIVERY,
                RobotStatus.RETURNING,
            }:
                robot.battery = 0.0
                robot.status = RobotStatus.BLOCKED
                robot.planned_route = []
                logs.append(
                    AgentDecisionLog(
                        tick=tick,
                        agent=self.NAME,
                        action="BATTERY_DEPLETED",
                        message=f"{robot.id} depleted battery at {robot.pos}.",
                        details={"robot_id": robot.id, "pos": robot.pos},
                    )
                )
                self._handle_blocked_robot(
                    grid=grid,
                    robot=robot,
                    ledger=ledger,
                    missions=missions,
                    nav_agent=nav_agent,
                    tick=tick,
                    logs=logs,
                )
                continue

            # 3. Low-battery idle robots return to base to recharge
            if robot.status == RobotStatus.IDLE and robot.battery < LOW_BATTERY_THRESHOLD:
                home = fleet_home_base(grid, robot)
                if robot.pos == home.pos:
                    robot.status = RobotStatus.CHARGING
                    logs.append(
                        AgentDecisionLog(
                            tick=tick,
                            agent=self.NAME,
                            action="CHARGING_STARTED",
                            message=(
                                f"{robot.id} charging at {home.name} "
                                f"({robot.battery:.1f}% battery)"
                            ),
                            details={"robot_id": robot.id, "battery": robot.battery},
                        )
                    )
                else:
                    path = nav_agent.plan_route(grid, robot, home.pos)
                    if path.found:
                        robot.status = RobotStatus.RETURNING
                        logs.append(
                            AgentDecisionLog(
                                tick=tick,
                                agent=self.NAME,
                                action="LOW_BATTERY_RETURN",
                                message=(
                                    f"{robot.id} returning to {home.name} for recharge "
                                    f"({robot.battery:.1f}% battery)"
                                ),
                                details={"robot_id": robot.id, "battery": robot.battery},
                            )
                        )

    def _handle_blocked_robot(
        self,
        grid: GridEnvironment,
        robot: Robot,
        ledger: InventoryLedger,
        missions: dict[str, Mission],
        nav_agent: NavigationAgent,
        tick: int,
        logs: list[AgentDecisionLog],
    ) -> None:
        if robot.mission_id and robot.mission_id in missions:
            mission = missions[robot.mission_id]
            em = grid.emergencies.get(mission.request_id)
            pickup_base = grid.bases.get(mission.pickup_base_id)

            if mission.status not in {MissionStatus.FAILED, MissionStatus.DELIVERED, MissionStatus.CANCELLED}:
                mission.status = MissionStatus.FAILED
                mission.completed_tick = tick
                mission.failure_reason = (
                    "Battery depleted" if robot.battery <= 0.0 else "Destination unreachable"
                )

                if not mission.picked_up:
                    # Release unused reservation before pickup
                    if pickup_base is not None:
                        released = ledger.release_reservation(
                            mission.resource,
                            pickup_base.location_name,
                            mission.quantity,
                        )
                    else:
                        released = 0
                    if em is not None:
                        em.reserved_quantity = max(0, em.reserved_quantity - released)
                        em.unreachable_at_version = grid.version
                        if (
                            em.delivered_quantity == 0
                            and em.in_transit_quantity == 0
                            and em.reserved_quantity == 0
                        ):
                            em.status = "Unreachable"

                    logs.append(
                        AgentDecisionLog(
                            tick=tick,
                            agent=self.NAME,
                            action="MISSION_FAILED_RELEASED",
                            message=(
                                f"{mission.id} failed pre-pickup ({mission.failure_reason}); "
                                f"released {released}x {mission.resource} reservation"
                            ),
                            details={
                                "mission_id": mission.id,
                                "request_id": mission.request_id,
                                "released_quantity": released,
                            },
                        )
                    )
                    robot.mission_id = None
                    # Attempt to return empty robot to base if reachable and powered
                    if robot.battery > 0.0:
                        home = fleet_home_base(grid, robot)
                        back = nav_agent.plan_route(grid, robot, home.pos)
                        if back.found:
                            robot.status = RobotStatus.RETURNING
                else:
                    # Preserve cargo accounting after pickup: keep in_transit intact!
                    if em is not None:
                        em.unreachable_at_version = grid.version
                    logs.append(
                        AgentDecisionLog(
                            tick=tick,
                            agent=self.NAME,
                            action="MISSION_BLOCKED_CARGO_HELD",
                            message=(
                                f"{mission.id} blocked post-pickup with {robot.cargo_quantity}x "
                                f"{robot.cargo_resource} onboard; cargo accounting preserved in transit"
                            ),
                            details={
                                "mission_id": mission.id,
                                "request_id": mission.request_id,
                                "cargo_quantity": robot.cargo_quantity,
                                "cargo_resource": robot.cargo_resource,
                            },
                        )
                    )
                    robot.mission_id = None
                    # Do NOT convert in_transit to available unless robot safely returns & unloads
        else:
            # Blocked while returning empty (no mission): see if path cleared on grid update
            if robot.battery > 0.0 and not robot.has_cargo:
                home = fleet_home_base(grid, robot)
                back = nav_agent.plan_route(grid, robot, home.pos)
                if back.found:
                    robot.status = RobotStatus.RETURNING
