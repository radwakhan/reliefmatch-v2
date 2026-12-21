"""Authoritative async SimulationEngine manager with WebSocket broadcasting."""

from __future__ import annotations

import asyncio
import contextlib
from typing import Any, Optional

from fastapi import WebSocket

from resource_matcher import match_all_pending_requests, recommend_resources
from robotics.analytics import compute_analytics_summary, tick_history_records
from robotics.models import MissionStatus, RobotStatus
from robotics.scenarios import SCENARIO_NAMES, ScenarioGenerator
from robotics.simulation import SimulationEngine
from smart_priority import assess_request, ml_status


class SimulationManager:
    """Thread/async-safe manager holding one authoritative SimulationEngine."""

    def __init__(
        self,
        default_scenario: str = "Urban Earthquake",
        default_seed: int = 202,
    ) -> None:
        self._lock = asyncio.Lock()
        self._default_scenario = default_scenario
        self._default_seed = default_seed

        self.engine: SimulationEngine = SimulationEngine.from_scenario(
            scenario_name=default_scenario,
            seed=default_seed,
        )
        # Keep user-submitted / UiPath-imported requests isolated from scenario resets
        self.user_requests: list[dict[str, Any]] = []
        self._user_req_seq = 0

        self.running: bool = False
        self.speed_hz: float = 2.0
        self._loop_task: Optional[asyncio.Task] = None
        self._clients: set[WebSocket] = set()

    def _next_user_req_id(self) -> str:
        self._user_req_seq += 1
        return f"USR-{self._user_req_seq:03d}"

    async def startup(self) -> None:
        """Initialize state and warm the ML classifier cleanly on FastAPI startup."""
        async with self._lock:
            self.running = False
        await asyncio.to_thread(ml_status)

    async def shutdown(self) -> None:
        """Stop simulation loop and close active WebSocket clients cleanly."""
        await self.pause()
        clients = list(self._clients)
        self._clients.clear()
        for ws in clients:
            with contextlib.suppress(Exception):
                await ws.close()

    async def register_ws(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)
        snapshot = await self.get_state_snapshot()
        await ws.send_json({"type": "state", "payload": snapshot})

    def unregister_ws(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def broadcast_state(self) -> None:
        if not self._clients:
            return
        snapshot = await self.get_state_snapshot()
        message = {"type": "state", "payload": snapshot}
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)

    async def _run_loop(self) -> None:
        try:
            while True:
                async with self._lock:
                    if not self.running:
                        break
                    self.engine.step(1)
                    self._sync_user_requests_from_engine()
                    settled = self.engine.is_settled()
                    if settled:
                        self.running = False
                    interval = max(0.1, 1.0 / self.speed_hz)

                await self.broadcast_state()

                if settled:
                    break
                await asyncio.sleep(interval)
        except asyncio.CancelledError:
            pass

    async def start(self) -> dict[str, Any]:
        async with self._lock:
            if not self.running:
                self.running = True
                if self._loop_task is None or self._loop_task.done():
                    self._loop_task = asyncio.create_task(self._run_loop())
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def pause(self) -> dict[str, Any]:
        async with self._lock:
            self.running = False
            task = self._loop_task
            self._loop_task = None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def resume(self) -> dict[str, Any]:
        return await self.start()

    async def step(self, ticks: int = 1) -> dict[str, Any]:
        async with self._lock:
            self.engine.step(ticks)
            self._sync_user_requests_from_engine()
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def set_speed(self, speed_hz: float) -> dict[str, Any]:
        async with self._lock:
            self.speed_hz = float(speed_hz)
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def reset(self) -> dict[str, Any]:
        await self.pause()
        async with self._lock:
            scenario = self.engine.scenario_name
            if scenario not in SCENARIO_NAMES:
                scenario = self._default_scenario
            seed = self.engine.seed
            self.engine = SimulationEngine.from_scenario(
                scenario_name=scenario,
                seed=seed,
            )
            # Mark any previously dispatched user requests as un-dispatched on scenario reset
            # while preserving the user's request list intact
            for req in self.user_requests:
                req["dispatched"] = False
                req["sim_request_id"] = None
                req["sim_status"] = "Pending"
                req["delivered_quantity"] = 0
                req["remaining_quantity"] = req["original_quantity"]
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def generate_scenario(
        self,
        scenario_name: str,
        seed: Optional[int] = None,
    ) -> dict[str, Any]:
        await self.pause()
        async with self._lock:
            self.engine = SimulationEngine.from_scenario(
                scenario_name=scenario_name,
                seed=seed,
            )
            for req in self.user_requests:
                req["dispatched"] = False
                req["sim_request_id"] = None
                req["sim_status"] = "Pending"
                req["delivered_quantity"] = 0
                req["remaining_quantity"] = req["original_quantity"]
        await self.broadcast_state()
        return await self.get_state_snapshot()

    async def add_obstacle(self, x: int, y: int) -> tuple[bool, str, dict[str, Any]]:
        async with self._lock:
            pos = (x, y)
            if not self.engine.grid.in_bounds(pos):
                return False, f"Coordinate {pos} is outside grid bounds.", {}
            if self.engine.grid.is_base(pos):
                return False, f"Cannot place obstacle on protected base station {pos}.", {}
            if self.engine.grid.is_emergency(pos):
                return False, f"Cannot place obstacle directly on emergency cell {pos}.", {}
            if any(r.pos == pos for r in self.engine.fleet.values()):
                return False, f"Cannot place obstacle on occupied robot position {pos}.", {}
            changed = self.engine.add_dynamic_obstacle(pos)
            msg = f"Obstacle placed at {pos}." if changed else f"Cell {pos} is already an obstacle."
        await self.broadcast_state()
        return changed, msg, await self.get_state_snapshot()

    async def remove_obstacle(self, x: int, y: int) -> tuple[bool, str, dict[str, Any]]:
        async with self._lock:
            pos = (x, y)
            if not self.engine.grid.in_bounds(pos):
                return False, f"Coordinate {pos} is outside grid bounds ({self.engine.grid.width}x{self.engine.grid.height}).", {}
            if pos not in self.engine.grid.obstacles:
                cell_kind = self.engine.grid.cell_type(pos).value
                return False, f"No obstacle found at {pos} (cell is {cell_kind}).", {}
            changed = self.engine.remove_obstacle(pos)
            msg = f"Obstacle removed at {pos}."
        if changed:
            await self.broadcast_state()
        return changed, msg, await self.get_state_snapshot()

    async def trigger_replan_demo(self) -> tuple[bool, str, dict[str, Any]]:
        """Place an obstacle on an active robot's upcoming route to prove replanning."""
        async with self._lock:
            # Ensure at least one robot is actively en route
            for _ in range(4):
                moving = [
                    r
                    for r in self.engine.fleet.values()
                    if r.status in {RobotStatus.EN_ROUTE_PICKUP, RobotStatus.EN_ROUTE_DELIVERY}
                    and len(r.planned_route) > 2
                ]
                if moving:
                    break
                self.engine.step(1)

            occupied = {r.pos for r in self.engine.fleet.values()}
            chosen_cell = None
            chosen_robot = None

            for robot in sorted(self.engine.fleet.values(), key=lambda r: r.id):
                if robot.status not in {
                    RobotStatus.EN_ROUTE_PICKUP,
                    RobotStatus.EN_ROUTE_DELIVERY,
                }:
                    continue
                for cell in robot.planned_route[1:-1]:
                    if (
                        cell not in occupied
                        and not self.engine.grid.is_base(cell)
                        and not self.engine.grid.is_emergency(cell)
                    ):
                        chosen_cell = cell
                        chosen_robot = robot.id
                        break
                if chosen_cell is not None:
                    break

            if chosen_cell is None:
                return (
                    False,
                    "No active robot route has an unobstructed upcoming transit cell to block right now.",
                    {},
                )

            self.engine.add_dynamic_obstacle(chosen_cell)
            # Advance 1 tick so NavigationAgent immediately executes replan_from_position()
            self.engine.step(1)
            self._sync_user_requests_from_engine()
            msg = (
                f"Dynamic obstacle placed at {chosen_cell} ahead of {chosen_robot}; "
                "NavigationAgent replanned route from current position."
            )
        await self.broadcast_state()
        return True, msg, await self.get_state_snapshot()

    async def inject_emergency(
        self,
        emergency: str,
        location: str,
        description: str,
        resource: str,
        quantity: int,
        x: Optional[int] = None,
        y: Optional[int] = None,
        priority: Optional[str] = None,
    ) -> tuple[bool, str, dict[str, Any]]:
        async with self._lock:
            pos = (x, y) if x is not None and y is not None else None
            if pos is not None:
                if not self.engine.grid.in_bounds(pos):
                    return False, f"Coordinate {pos} is outside grid bounds.", {}
                if not self.engine.grid.is_passable(pos) or self.engine.grid.is_base(pos):
                    return False, f"Cell {pos} cannot host an emergency (blocked or base station).", {}

            req_payload: dict[str, Any] = {
                "Emergency": emergency,
                "Location": location,
                "Description": description,
                "Resource": resource,
                "Quantity": quantity,
            }
            if priority:
                req_payload["Priority"] = priority

            target = self.engine.add_emergency_request(req_payload, pos=pos)
            # Ensure resource exists at a depot if needed? No — keep InventoryLedger honest!
            self.engine.triage_agent.triage_emergencies(
                [target], self.engine.tick, self.engine.logs
            )
            msg = f"Injected emergency {target.request_id} at {target.pos} ({target.priority})."
        await self.broadcast_state()
        return True, msg, {
            "emergency": self._serialize_emergency(target),
            "state": await self.get_state_snapshot(),
        }

    async def submit_user_request(
        self,
        emergency: str,
        location: str,
        description: str,
        resource: str,
        quantity: int,
        auto_dispatch: bool = False,
    ) -> dict[str, Any]:
        assessment = assess_request(emergency, description, resource, quantity)
        async with self._lock:
            req_id = self._next_user_req_id()
            ml = assessment.get("ml")
            record = {
                "id": req_id,
                "emergency": emergency.strip(),
                "location": location.strip().title(),
                "description": description.strip(),
                "resource": resource.strip(),
                "original_quantity": int(quantity),
                "delivered_quantity": 0,
                "remaining_quantity": int(quantity),
                "priority": assessment["priority"],
                "rule_priority": assessment["rule_priority"],
                "reasons": assessment["reasons"],
                "ml": ml,
                "ml_applied": assessment["ml_applied"],
                "ml_note": assessment["ml_note"],
                "dispatched": False,
                "sim_request_id": None,
                "sim_status": "Pending",
            }
            self.user_requests.append(record)

            if auto_dispatch:
                self._dispatch_user_record_locked(record)

        await self.broadcast_state()
        return dict(record)

    async def import_csv_rows(
        self, rows: list[dict[str, Any]], auto_dispatch: bool = False
    ) -> dict[str, Any]:
        imported: list[dict[str, Any]] = []
        rejected: list[dict[str, Any]] = []

        for idx, row in enumerate(rows, start=1):
            em = str(row.get("Emergency", "")).strip()
            loc = str(row.get("Location", "")).strip()
            desc = str(row.get("Description", "")).strip()
            res = str(row.get("Resource", "")).strip()
            raw_qty = row.get("Quantity")

            try:
                qty = int(raw_qty)
            except (TypeError, ValueError):
                qty = -1

            if not em or not loc or not desc or not res or qty <= 0:
                rejected.append(
                    {
                        "row": idx,
                        "reason": "Missing required field or invalid non-positive Quantity",
                    }
                )
                continue

            rec = await self.submit_user_request(
                emergency=em,
                location=loc,
                description=desc,
                resource=res,
                quantity=qty,
                auto_dispatch=auto_dispatch,
            )
            imported.append(rec)

        return {"imported": imported, "rejected": rejected}

    async def dispatch_user_requests(
        self, request_ids: list[str]
    ) -> dict[str, Any]:
        dispatched_ids: list[str] = []
        skipped: list[dict[str, str]] = []

        async with self._lock:
            target_set = set(request_ids) if request_ids else None
            for rec in self.user_requests:
                if target_set is not None and rec["id"] not in target_set:
                    continue
                if rec["dispatched"]:
                    skipped.append(
                        {"id": rec["id"], "reason": "Already dispatched to simulation"}
                    )
                    continue
                self._dispatch_user_record_locked(rec)
                dispatched_ids.append(rec["id"])

        await self.broadcast_state()
        return {
            "dispatched": dispatched_ids,
            "skipped": skipped,
            "requests": await self.get_user_requests(),
        }

    def _dispatch_user_record_locked(self, record: dict[str, Any]) -> None:
        if record["dispatched"]:
            return
        target = self.engine.add_emergency_request(
            {
                "Emergency": record["emergency"],
                "Location": record["location"],
                "Description": record["description"],
                "Resource": record["resource"],
                "Quantity": record["original_quantity"],
                "Priority": record["priority"],
            }
        )
        self.engine.triage_agent.triage_emergencies(
            [target], self.engine.tick, self.engine.logs
        )
        record["dispatched"] = True
        record["sim_request_id"] = target.request_id
        record["sim_status"] = target.status

    def _sync_user_requests_from_engine(self) -> None:
        for rec in self.user_requests:
            sim_id = rec.get("sim_request_id")
            if sim_id and sim_id in self.engine.grid.emergencies:
                em = self.engine.grid.emergencies[sim_id]
                rec["delivered_quantity"] = em.delivered_quantity
                rec["remaining_quantity"] = em.remaining_to_deliver()
                rec["sim_status"] = em.status

    async def get_user_requests(self) -> list[dict[str, Any]]:
        async with self._lock:
            self._sync_user_requests_from_engine()
            return [dict(r) for r in self.user_requests]

    async def add_or_update_inventory(
        self, resource: str, location: str, quantity: int, mode: str = "add"
    ) -> tuple[bool, str, dict[str, Any]]:
        async with self._lock:
            loc_title = location.strip().title()
            res_clean = resource.strip()
            base = self.engine.grid.get_base_at_location(loc_title)
            if base is None:
                return (
                    False,
                    f"No base station exists at location '{loc_title}'. Available bases: "
                    + ", ".join(b.location_name for b in self.engine.grid.bases.values()),
                    {},
                )
            existing = self.engine.ledger.get_record(res_clean, loc_title)
            if mode == "add" or existing is None:
                self.engine.ledger.add_stock(res_clean, loc_title, quantity)
                msg = f"Added {quantity}x {res_clean} to {base.name}."
            else:
                existing.available = int(quantity)
                msg = f"Set available {res_clean} at {base.name} to {quantity}."

        await self.broadcast_state()
        return True, msg, await self.get_inventory_payload()

    async def get_inventory_payload(self) -> dict[str, Any]:
        async with self._lock:
            records = [
                {
                    "resource": rec.resource,
                    "location": rec.location,
                    "available": rec.available,
                    "reserved": rec.reserved,
                    "in_transit": rec.in_transit,
                    "delivered": rec.delivered,
                    "total_accounted": rec.total_accounted(),
                }
                for rec in sorted(
                    self.engine.ledger.all_records(),
                    key=lambda r: (r.resource.casefold(), r.location.casefold()),
                )
            ]
            totals = self.engine.ledger.totals()

            # Compute live recommendations against unreserved available stock only
            pending_reqs = [
                {
                    "ID": em.request_id,
                    "Emergency": em.emergency_type,
                    "Location": em.location_name,
                    "Resource": em.resource,
                    "Quantity": em.remaining_to_assign(),
                    "Priority": em.priority,
                    "Status": "Pending",
                }
                for em in self.engine.grid.emergencies.values()
                if em.remaining_to_assign() > 0
            ]
            matcher_inv = self.engine.ledger.to_resource_matcher_inventory()
            recommendations = (
                match_all_pending_requests(pending_reqs, matcher_inv)
                if pending_reqs
                else []
            )
            # Also compute demand vs supply per resource
            demand_by_res: dict[str, int] = {}
            for em in self.engine.grid.emergencies.values():
                demand_by_res[em.resource] = demand_by_res.get(em.resource, 0) + em.remaining_to_deliver()

            supply_by_res: dict[str, int] = {}
            for rec in self.engine.ledger.all_records():
                supply_by_res[rec.resource] = supply_by_res.get(rec.resource, 0) + rec.available

            all_res = sorted(set(demand_by_res) | set(supply_by_res))
            demand_vs_supply = [
                {
                    "resource": r,
                    "remaining_demand": demand_by_res.get(r, 0),
                    "available_stock": supply_by_res.get(r, 0),
                }
                for r in all_res
            ]

            return {
                "records": records,
                "totals": totals,
                "recommendations": recommendations,
                "demand_vs_supply": demand_vs_supply,
                "bases": [self._serialize_base(b) for b in self.engine.grid.bases.values()],
            }

    async def get_state_snapshot(self) -> dict[str, Any]:
        async with self._lock:
            self._sync_user_requests_from_engine()
            return self._serialize_engine_locked()

    async def get_analytics_payload(self) -> dict[str, Any]:
        async with self._lock:
            summary = compute_analytics_summary(self.engine)
            history = tick_history_records(self.engine)
            missions = [self._serialize_mission(m) for m in self.engine.missions.values()]
            emergencies = [
                self._serialize_emergency(em) for em in self.engine.grid.emergencies.values()
            ]
            return {
                "summary": summary,
                "history": history,
                "missions": missions,
                "emergencies": emergencies,
                "note": "All metrics are measured in simulation ticks and computed strictly from executed simulation events.",
            }

    def _serialize_engine_locked(self) -> dict[str, Any]:
        e = self.engine
        summary = compute_analytics_summary(e)
        return {
            "scenario_name": e.scenario_name,
            "seed": e.seed,
            "available_scenarios": list(SCENARIO_NAMES),
            "tick": e.tick,
            "running": self.running,
            "settled": e.is_settled(),
            "speed_hz": self.speed_hz,
            "grid": {
                "width": e.grid.width,
                "height": e.grid.height,
                "name": e.grid.name,
                "is_simulated": e.grid.is_simulated,
                "disclaimer": e.grid.disclaimer,
                "version": e.grid.version,
                "obstacles": sorted([list(p) for p in e.grid.obstacles]),
                "hazards": sorted([list(p) for p in e.grid.hazards]),
                "bases": [self._serialize_base(b) for b in e.grid.bases.values()],
                "emergencies": [
                    self._serialize_emergency(em)
                    for em in sorted(
                        e.grid.emergencies.values(),
                        key=lambda item: (-item.urgency_score, item.request_id),
                    )
                ],
            },
            "fleet": [
                self._serialize_robot(r)
                for r in sorted(e.fleet.values(), key=lambda item: item.id)
            ],
            "missions": [
                self._serialize_mission(m)
                for m in sorted(e.missions.values(), key=lambda item: item.id, reverse=True)
            ],
            "inventory_totals": e.ledger.totals(),
            "analytics": summary,
            "logs": [
                {
                    "tick": log.tick,
                    "agent": log.agent,
                    "action": log.action,
                    "message": log.message,
                    "details": log.details,
                }
                for log in reversed(e.logs[-150:])
            ],
        }

    @staticmethod
    def _serialize_base(base) -> dict[str, Any]:
        return {
            "id": base.id,
            "name": base.name,
            "location_name": base.location_name,
            "pos": list(base.pos),
            "is_simulated": base.is_simulated,
        }

    @staticmethod
    def _serialize_emergency(em) -> dict[str, Any]:
        return {
            "request_id": em.request_id,
            "location_name": em.location_name,
            "pos": list(em.pos),
            "emergency_type": em.emergency_type,
            "description": em.description,
            "resource": em.resource,
            "original_quantity": em.original_quantity,
            "reserved_quantity": em.reserved_quantity,
            "in_transit_quantity": em.in_transit_quantity,
            "delivered_quantity": em.delivered_quantity,
            "remaining_quantity": em.remaining_to_deliver(),
            "priority": em.priority,
            "urgency_score": round(em.urgency_score, 2),
            "triage_reasons": em.triage_reasons,
            "ml_info": em.ml_info,
            "created_tick": em.created_tick,
            "first_assigned_tick": em.first_assigned_tick,
            "completed_tick": em.completed_tick,
            "status": em.status,
        }

    @staticmethod
    def _serialize_robot(r) -> dict[str, Any]:
        return {
            "id": r.id,
            "robot_type": r.robot_type.value,
            "home_base_id": r.home_base_id,
            "pos": list(r.pos),
            "battery": round(r.battery, 2),
            "max_battery": r.max_battery,
            "max_capacity": r.max_capacity,
            "cargo_resource": r.cargo_resource,
            "cargo_quantity": r.cargo_quantity,
            "mission_id": r.mission_id,
            "planned_route": [list(p) for p in r.planned_route],
            "trail": [list(p) for p in r.trail[-40:]],
            "status": r.status.value,
            "distance_traveled": r.distance_traveled,
            "battery_consumed": round(r.battery_consumed, 2),
            "replans_count": r.replans_count,
            "missions_completed": r.missions_completed,
            "active_ticks": r.active_ticks,
            "wait_ticks": r.wait_ticks,
        }

    @staticmethod
    def _serialize_mission(m) -> dict[str, Any]:
        return {
            "id": m.id,
            "request_id": m.request_id,
            "robot_id": m.robot_id,
            "pickup_base_id": m.pickup_base_id,
            "pickup_pos": list(m.pickup_pos),
            "delivery_pos": list(m.delivery_pos),
            "resource": m.resource,
            "quantity": m.quantity,
            "priority": m.priority,
            "urgency_score": round(m.urgency_score, 2),
            "status": m.status.value,
            "picked_up": m.picked_up,
            "created_tick": m.created_tick,
            "assigned_tick": m.assigned_tick,
            "pickup_tick": m.pickup_tick,
            "completed_tick": m.completed_tick,
            "route_cost": m.route_cost,
            "replans": m.replans,
            "failure_reason": m.failure_reason,
        }
