"""Deterministic step-based autonomous disaster response simulation engine."""

from __future__ import annotations

from typing import Optional

from .agents import (
    MissionMonitorAgent,
    NavigationAgent,
    ResourceAllocationAgent,
    TriageAgent,
    fleet_home_base,
)
from .analytics import build_tick_metrics, compute_analytics_summary
from .grid_env import GridEnvironment, SpatialRegistry
from .models import (
    AgentDecisionLog,
    EmergencyTarget,
    InventoryLedger,
    Mission,
    MissionStatus,
    Position,
    Robot,
    RobotStatus,
    TickMetrics,
)
from .scenarios import ScenarioBundle, ScenarioGenerator


class SimulationEngine:
    """Orchestrates triage, allocation, A* navigation, movement, and telemetry."""

    def __init__(
        self,
        grid: GridEnvironment,
        fleet: dict[str, Robot],
        ledger: InventoryLedger,
        spatial_registry: Optional[SpatialRegistry] = None,
        scenario_name: str = "Custom",
        seed: Optional[int] = None,
    ) -> None:
        self.grid = grid
        self.fleet = fleet
        self.ledger = ledger
        self.spatial_registry = spatial_registry or SpatialRegistry(grid)
        self.scenario_name = scenario_name
        self.seed = seed

        self.tick: int = 0
        self.missions: dict[str, Mission] = {}
        self.logs: list[AgentDecisionLog] = []
        self.metrics_history: list[TickMetrics] = []

        self.triage_agent = TriageAgent()
        self.allocation_agent = ResourceAllocationAgent()
        self.navigation_agent = NavigationAgent()
        self.monitor_agent = MissionMonitorAgent()

        self._request_seq = self._infer_max_request_seq()

    @classmethod
    def from_scenario(
        cls,
        scenario_name: str = "Flash Flood",
        seed: Optional[int] = None,
    ) -> "SimulationEngine":
        bundle: ScenarioBundle = ScenarioGenerator.generate(
            scenario_name=scenario_name,
            seed=seed,
        )
        engine = cls(
            grid=bundle.grid,
            fleet=bundle.fleet,
            ledger=bundle.ledger,
            spatial_registry=bundle.spatial_registry,
            scenario_name=bundle.name,
            seed=bundle.seed,
        )
        engine.logs.append(
            AgentDecisionLog(
                tick=0,
                agent="ScenarioGenerator",
                action="SCENARIO_LOADED",
                message=(
                    f"Initialized '{bundle.name}' (seed={bundle.seed}) with "
                    f"{len(bundle.fleet)} robots, {len(bundle.grid.bases)} bases, "
                    f"{len(bundle.grid.emergencies)} emergencies."
                ),
                details={"hint": bundle.dynamic_event_hint},
            )
        )
        return engine

    def _infer_max_request_seq(self) -> int:
        highest = 0
        for req_id in self.grid.emergencies:
            parts = str(req_id).split("-")
            if len(parts) == 2 and parts[1].isdigit():
                highest = max(highest, int(parts[1]))
        return highest

    def next_request_id(self) -> str:
        self._request_seq += 1
        return f"REQ-{self._request_seq:03d}"

    def add_emergency_request(
        self,
        request: dict,
        pos: Optional[Position] = None,
    ) -> EmergencyTarget:
        """Ingest a ReliefMatch/UiPath request dict onto the simulated grid."""
        req_id = str(request.get("ID") or self.next_request_id())
        loc_name = str(request.get("Location") or "Unknown").strip()
        if pos is None:
            avoid = [em.pos for em in self.grid.emergencies.values()]
            pos = self.spatial_registry.resolve(loc_name, avoid_positions=avoid)
        else:
            self.spatial_registry.register(loc_name, pos)

        try:
            qty = max(1, int(request.get("Quantity", 1)))
        except (TypeError, ValueError):
            qty = 1

        target = EmergencyTarget(
            request_id=req_id,
            location_name=loc_name,
            pos=pos,
            emergency_type=str(request.get("Emergency", "Other")).strip(),
            description=str(request.get("Description", "")).strip(),
            resource=str(request.get("Resource", "Drinking Water")).strip(),
            original_quantity=qty,
            priority=str(request.get("Priority", "Pending")).strip() or "Pending",
            created_tick=self.tick,
            status="Pending",
        )
        self.grid.add_emergency(target)
        return target

    def add_dynamic_obstacle(
        self, pos: Position, allow_occupied: bool = False
    ) -> bool:
        """Inject an obstacle onto the grid (triggers NavigationAgent replanning)."""
        if not allow_occupied and any(r.pos == pos for r in self.fleet.values()):
            return False
        changed = self.grid.set_obstacle(pos, blocked=True)
        if changed:
            self.logs.append(
                AgentDecisionLog(
                    tick=self.tick,
                    agent="Environment",
                    action="OBSTACLE_PLACED",
                    message=f"Dynamic obstacle placed at {pos}.",
                    details={"pos": pos, "grid_version": self.grid.version},
                )
            )
        return changed

    def remove_obstacle(self, pos: Position) -> bool:
        changed = self.grid.set_obstacle(pos, blocked=False)
        if changed:
            self.logs.append(
                AgentDecisionLog(
                    tick=self.tick,
                    agent="Environment",
                    action="OBSTACLE_REMOVED",
                    message=f"Obstacle cleared at {pos}.",
                    details={"pos": pos, "grid_version": self.grid.version},
                )
            )
        return changed

    def add_hazard(self, pos: Position) -> bool:
        changed = self.grid.set_hazard(pos, active=True)
        if changed:
            self.logs.append(
                AgentDecisionLog(
                    tick=self.tick,
                    agent="Environment",
                    action="HAZARD_PLACED",
                    message=f"Flood/hazard cell activated at {pos}.",
                    details={"pos": pos, "grid_version": self.grid.version},
                )
            )
        return changed

    def step(self, ticks: int = 1) -> TickMetrics:
        """Advance the simulation deterministically by `ticks` steps."""
        if ticks < 1:
            raise ValueError("ticks must be >= 1")
        latest = None
        for _ in range(ticks):
            latest = self._step_once()
        return latest  # type: ignore[return-value]

    def run_until_complete(self, max_ticks: int = 200) -> TickMetrics:
        """Run simulation until all missions/requests settle or max_ticks is reached."""
        latest = build_tick_metrics(self)
        for _ in range(max_ticks):
            if self.is_settled():
                break
            latest = self._step_once()
        return latest

    def is_settled(self) -> bool:
        """Return True when no active missions remain and no assignable requests wait."""
        has_active_robot = any(
            r.status
            not in {RobotStatus.IDLE, RobotStatus.BLOCKED}
            for r in self.fleet.values()
        )
        has_open_mission = any(
            m.status in {MissionStatus.ASSIGNED, MissionStatus.IN_TRANSIT}
            for m in self.missions.values()
        )
        return not has_active_robot and not has_open_mission and self.tick > 0

    def analytics(self) -> dict:
        return compute_analytics_summary(self)

    def _step_once(self) -> TickMetrics:
        self.tick += 1

        # 1. Process new or updated emergency requests
        self.triage_agent.triage_emergencies(
            self.grid.emergencies.values(), self.tick, self.logs
        )

        # 2. Assign eligible missions to idle battery-feasible robots
        self.allocation_agent.assign_missions(
            grid=self.grid,
            fleet=self.fleet,
            ledger=self.ledger,
            missions=self.missions,
            tick=self.tick,
            logs=self.logs,
        )

        # 3. Pre-move handling for robots already sitting at pickup or delivering
        self._process_stationary_transitions()

        # 4. Validate routes and dynamically replan from current position if needed
        self.navigation_agent.validate_and_replan(
            grid=self.grid,
            fleet=self.fleet,
            missions=self.missions,
            tick=self.tick,
            logs=self.logs,
        )

        # 5. Move robots deterministically with collision & swap prevention
        self._move_robots()

        # 6. Process arrivals (pickup, delivery state, base return) and charging
        self._process_post_move_states()

        # 7. Monitor battery, blocked missions, and inventory safety
        self.monitor_agent.monitor(
            grid=self.grid,
            fleet=self.fleet,
            ledger=self.ledger,
            missions=self.missions,
            nav_agent=self.navigation_agent,
            tick=self.tick,
            logs=self.logs,
        )

        # 8. Record real tick telemetry
        snapshot = build_tick_metrics(self)
        self.metrics_history.append(snapshot)
        return snapshot

    def _process_stationary_transitions(self) -> None:
        """Handle charging, delivery completion, and already-at-pickup starts."""
        for robot in sorted(self.fleet.values(), key=lambda r: r.id):
            if robot.status == RobotStatus.CHARGING:
                robot.active_ticks += 1
                robot.battery = min(
                    robot.max_battery,
                    robot.battery + robot.spec.recharge_per_tick,
                )
                if robot.battery >= robot.max_battery:
                    robot.battery = robot.max_battery
                    robot.status = RobotStatus.IDLE
                    self.logs.append(
                        AgentDecisionLog(
                            tick=self.tick,
                            agent="SimulationEngine",
                            action="CHARGING_COMPLETE",
                            message=f"{robot.id} fully recharged (100%).",
                            details={"robot_id": robot.id},
                        )
                    )
                continue

            if robot.status == RobotStatus.DELIVERING:
                robot.active_ticks += 1
                self._complete_delivery(robot)
                continue

            if robot.status == RobotStatus.EN_ROUTE_PICKUP and robot.mission_id:
                mission = self.missions[robot.mission_id]
                if robot.pos == mission.pickup_pos and not mission.picked_up:
                    self._perform_pickup(robot, mission)

    def _perform_pickup(self, robot: Robot, mission: Mission) -> None:
        base = self.grid.bases[mission.pickup_base_id]
        if not self.ledger.pickup(mission.resource, base.location_name, mission.quantity):
            robot.status = RobotStatus.BLOCKED
            return

        mission.picked_up = True
        mission.pickup_tick = self.tick
        mission.status = MissionStatus.IN_TRANSIT

        robot.cargo_resource = mission.resource
        robot.cargo_quantity = mission.quantity

        em = self.grid.emergencies[mission.request_id]
        em.reserved_quantity = max(0, em.reserved_quantity - mission.quantity)
        em.in_transit_quantity += mission.quantity

        route_res = self.navigation_agent.plan_route(
            self.grid, robot, mission.delivery_pos
        )
        if route_res.found:
            robot.status = RobotStatus.EN_ROUTE_DELIVERY
            self.logs.append(
                AgentDecisionLog(
                    tick=self.tick,
                    agent="SimulationEngine",
                    action="CARGO_PICKED_UP",
                    message=(
                        f"{robot.id} loaded {mission.quantity}x {mission.resource} "
                        f"at {base.name} for {mission.request_id}"
                    ),
                    details={
                        "robot_id": robot.id,
                        "mission_id": mission.id,
                        "quantity": mission.quantity,
                    },
                )
            )
        else:
            robot.status = RobotStatus.BLOCKED

    def _complete_delivery(self, robot: Robot) -> None:
        if not robot.mission_id or robot.mission_id not in self.missions:
            robot.status = RobotStatus.IDLE
            return

        mission = self.missions[robot.mission_id]
        base = self.grid.bases[mission.pickup_base_id]
        delivered_qty = robot.cargo_quantity

        self.ledger.deliver(mission.resource, base.location_name, delivered_qty)

        em = self.grid.emergencies[mission.request_id]
        em.in_transit_quantity = max(0, em.in_transit_quantity - delivered_qty)
        em.delivered_quantity += delivered_qty
        if em.remaining_to_deliver() == 0:
            em.status = "Fulfilled"
            em.completed_tick = self.tick
        else:
            em.status = "Partially Delivered"

        mission.status = MissionStatus.DELIVERED
        mission.completed_tick = self.tick

        robot.cargo_resource = None
        robot.cargo_quantity = 0
        robot.mission_id = None
        robot.missions_completed += 1

        self.logs.append(
            AgentDecisionLog(
                tick=self.tick,
                agent="MissionMonitorAgent",
                action="MISSION_DELIVERED",
                message=(
                    f"{robot.id} delivered {delivered_qty}x {mission.resource} to "
                    f"{em.request_id} ({em.delivered_quantity}/{em.original_quantity} fulfilled)"
                ),
                details={
                    "mission_id": mission.id,
                    "request_id": em.request_id,
                    "robot_id": robot.id,
                    "delivered": delivered_qty,
                    "response_ticks": self.tick - mission.created_tick,
                },
            )
        )

        home = fleet_home_base(self.grid, robot)
        if robot.pos == home.pos:
            robot.planned_route = []
            robot.status = (
                RobotStatus.CHARGING if robot.battery < 100.0 else RobotStatus.IDLE
            )
        else:
            back = self.navigation_agent.plan_route(self.grid, robot, home.pos)
            robot.status = RobotStatus.RETURNING if back.found else RobotStatus.BLOCKED

    def _move_robots(self) -> None:
        """Advance moving robots one cell while preventing collisions and swaps."""
        start_pos = {rid: r.pos for rid, r in self.fleet.items()}
        final_pos = dict(start_pos)

        moving_states = {
            RobotStatus.EN_ROUTE_PICKUP,
            RobotStatus.EN_ROUTE_DELIVERY,
            RobotStatus.RETURNING,
        }

        def move_priority(robot: Robot) -> tuple[float, str]:
            urgency = (
                self.missions[robot.mission_id].urgency_score
                if robot.mission_id and robot.mission_id in self.missions
                else 0.0
            )
            return (-urgency, robot.id)

        candidates = sorted(
            (r for r in self.fleet.values() if r.status in moving_states),
            key=move_priority,
        )

        for robot in candidates:
            robot.active_ticks += 1
            if robot.battery <= 0.0:
                continue
            if len(robot.planned_route) < 2:
                continue

            next_cell = robot.planned_route[1]
            if not self.grid.is_passable(next_cell):
                robot.wait_ticks += 1
                continue

            # Prevent same-cell collisions on non-base cells
            occupied_by_other = any(
                oid != robot.id and pos == next_cell
                for oid, pos in final_pos.items()
            )
            if occupied_by_other and not self.grid.is_base(next_cell):
                robot.wait_ticks += 1
                continue

            # Prevent simultaneous position swaps (A: p->q while B: q->p)
            would_swap = any(
                oid != robot.id
                and start_pos[oid] == next_cell
                and final_pos[oid] == robot.pos
                for oid in self.fleet
            )
            if would_swap:
                robot.wait_ticks += 1
                continue

            # Execute step
            final_pos[robot.id] = next_cell
            robot.pos = next_cell
            robot.trail.append(next_cell)
            robot.planned_route.pop(0)
            robot.distance_traveled += 1
            robot.wait_ticks = 0

            terrain_cost = self.grid.traversal_cost(next_cell, robot_type=robot.robot_type)
            cap = max(1, robot.max_capacity or 1)
            load_factor = 1.0 + 0.25 * (robot.cargo_quantity / cap if robot.has_cargo else 0.0)
            drain = robot.spec.battery_drain_per_step * terrain_cost * load_factor
            used = min(robot.battery, drain)
            robot.battery = max(0.0, robot.battery - used)
            robot.battery_consumed += used

    def _process_post_move_states(self) -> None:
        for robot in sorted(self.fleet.values(), key=lambda r: r.id):
            if robot.status == RobotStatus.EN_ROUTE_PICKUP and robot.mission_id:
                mission = self.missions[robot.mission_id]
                if robot.pos == mission.pickup_pos and not mission.picked_up:
                    self._perform_pickup(robot, mission)

            elif robot.status == RobotStatus.EN_ROUTE_DELIVERY and robot.mission_id:
                mission = self.missions[robot.mission_id]
                if robot.pos == mission.delivery_pos:
                    robot.planned_route = []
                    robot.status = RobotStatus.DELIVERING

            elif robot.status == RobotStatus.RETURNING:
                home = fleet_home_base(self.grid, robot)
                if robot.pos == home.pos:
                    robot.planned_route = []
                    robot.status = (
                        RobotStatus.CHARGING
                        if robot.battery < robot.max_battery
                        else RobotStatus.IDLE
                    )
