"""Core data models for the ReliefMatch autonomous robotics simulation."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

Position = tuple[int, int]


class CellType(str, Enum):
    FREE = "FREE"
    OBSTACLE = "OBSTACLE"
    HAZARD = "HAZARD"
    BASE_STATION = "BASE_STATION"
    EMERGENCY = "EMERGENCY"


class RobotType(str, Enum):
    SWIFT_SCOUT = "Swift Scout"
    HEAVY_CARRIER = "Heavy Carrier"
    AMPHIBIOUS_RESCUE = "Amphibious Rescue Robot"


class RobotStatus(str, Enum):
    IDLE = "IDLE"
    EN_ROUTE_PICKUP = "EN_ROUTE_PICKUP"
    EN_ROUTE_DELIVERY = "EN_ROUTE_DELIVERY"
    DELIVERING = "DELIVERING"
    RETURNING = "RETURNING"
    CHARGING = "CHARGING"
    BLOCKED = "BLOCKED"


class MissionStatus(str, Enum):
    QUEUED = "QUEUED"
    ASSIGNED = "ASSIGNED"
    IN_TRANSIT = "IN_TRANSIT"
    DELIVERED = "DELIVERED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


@dataclass(frozen=True)
class RobotSpec:
    """Capabilities and movement cost profile for each robot type."""

    max_capacity: int
    battery_drain_per_step: float
    hazard_traversal_cost: float
    normal_traversal_cost: float
    recharge_per_tick: float


ROBOT_SPECS: dict[RobotType, RobotSpec] = {
    RobotType.SWIFT_SCOUT: RobotSpec(
        max_capacity=40,
        battery_drain_per_step=0.8,
        hazard_traversal_cost=3.0,
        normal_traversal_cost=1.0,
        recharge_per_tick=10.0,
    ),
    RobotType.HEAVY_CARRIER: RobotSpec(
        max_capacity=150,
        battery_drain_per_step=1.2,
        hazard_traversal_cost=4.5,
        normal_traversal_cost=1.0,
        recharge_per_tick=8.0,
    ),
    RobotType.AMPHIBIOUS_RESCUE: RobotSpec(
        max_capacity=80,
        battery_drain_per_step=1.0,
        hazard_traversal_cost=1.2,
        normal_traversal_cost=1.0,
        recharge_per_tick=9.0,
    ),
}


@dataclass
class BaseStation:
    """Simulated supply depot and charging hub."""

    id: str
    name: str
    location_name: str
    pos: Position
    is_simulated: bool = True


@dataclass
class EmergencyTarget:
    """Emergency request mapped onto the simulated disaster grid."""

    request_id: str
    location_name: str
    pos: Position
    emergency_type: str
    description: str
    resource: str
    original_quantity: int
    reserved_quantity: int = 0
    in_transit_quantity: int = 0
    delivered_quantity: int = 0
    priority: str = "Pending"
    urgency_score: float = 0.0
    triage_reasons: list[str] = field(default_factory=list)
    triage_fingerprint: Optional[str] = None
    ml_info: Optional[dict] = None
    created_tick: int = 0
    first_assigned_tick: Optional[int] = None
    completed_tick: Optional[int] = None
    status: str = "Pending"
    unreachable_at_version: Optional[int] = None

    def remaining_to_assign(self) -> int:
        """Return requested units not yet reserved, in transit, or delivered."""
        accounted = (
            self.reserved_quantity
            + self.in_transit_quantity
            + self.delivered_quantity
        )
        return max(0, self.original_quantity - accounted)

    def remaining_to_deliver(self) -> int:
        """Return requested units not yet physically delivered."""
        return max(0, self.original_quantity - self.delivered_quantity)


@dataclass
class Robot:
    """Autonomous rescue robot with battery, payload, FSM status, and route."""

    id: str
    robot_type: RobotType
    home_base_id: str
    pos: Position
    battery: float = 100.0
    max_battery: float = 100.0
    max_capacity: Optional[int] = None
    cargo_resource: Optional[str] = None
    cargo_quantity: int = 0
    mission_id: Optional[str] = None
    planned_route: list[Position] = field(default_factory=list)
    trail: list[Position] = field(default_factory=list)
    status: RobotStatus = RobotStatus.IDLE
    distance_traveled: int = 0
    battery_consumed: float = 0.0
    replans_count: int = 0
    missions_completed: int = 0
    active_ticks: int = 0
    wait_ticks: int = 0
    route_grid_version: int = -1

    def __post_init__(self) -> None:
        if self.max_capacity is None:
            self.max_capacity = ROBOT_SPECS[self.robot_type].max_capacity
        if not self.trail:
            self.trail = [self.pos]

    @property
    def spec(self) -> RobotSpec:
        return ROBOT_SPECS[self.robot_type]

    @property
    def has_cargo(self) -> bool:
        return self.cargo_quantity > 0 and self.cargo_resource is not None


@dataclass
class Mission:
    """Single robot delivery mission tied to an emergency request and pickup base."""

    id: str
    request_id: str
    robot_id: str
    pickup_base_id: str
    pickup_pos: Position
    delivery_pos: Position
    resource: str
    quantity: int
    priority: str
    urgency_score: float
    status: MissionStatus = MissionStatus.ASSIGNED
    picked_up: bool = False
    created_tick: int = 0
    assigned_tick: int = 0
    pickup_tick: Optional[int] = None
    completed_tick: Optional[int] = None
    route_cost: float = 0.0
    replans: int = 0
    failure_reason: Optional[str] = None


@dataclass
class InventoryRecord:
    """Safe stock accounting for one resource at one base location."""

    resource: str
    location: str
    available: int
    reserved: int = 0
    in_transit: int = 0
    delivered: int = 0

    def total_accounted(self) -> int:
        return self.available + self.reserved + self.in_transit + self.delivered


class InventoryLedger:
    """Tracks available, reserved, in-transit, and delivered quantities safely."""

    def __init__(self, initial_items: Optional[list[dict]] = None) -> None:
        self._records: dict[tuple[str, str], InventoryRecord] = {}
        if initial_items:
            for item in initial_items:
                self.add_stock(
                    resource=str(item.get("Resource", "")).strip(),
                    location=str(item.get("Location", "")).strip(),
                    quantity=int(item.get("Available", 0)),
                )

    @staticmethod
    def _key(resource: str, location: str) -> tuple[str, str]:
        return (str(resource).strip().casefold(), str(location).strip().casefold())

    def add_stock(self, resource: str, location: str, quantity: int) -> None:
        if not resource or not location or quantity < 0:
            raise ValueError("Resource, location, and non-negative quantity are required.")
        key = self._key(resource, location)
        if key in self._records:
            self._records[key].available += int(quantity)
        else:
            self._records[key] = InventoryRecord(
                resource=resource.strip(),
                location=location.strip(),
                available=int(quantity),
            )

    def get_record(self, resource: str, location: str) -> Optional[InventoryRecord]:
        return self._records.get(self._key(resource, location))

    def all_records(self) -> list[InventoryRecord]:
        return list(self._records.values())

    def available_for(self, resource: str, location: Optional[str] = None) -> int:
        r_key = str(resource).strip().casefold()
        if location is not None:
            rec = self._records.get(self._key(resource, location))
            return rec.available if rec else 0
        return sum(rec.available for (res, _), rec in self._records.items() if res == r_key)

    def stocked_locations(self, resource: str) -> list[InventoryRecord]:
        r_key = str(resource).strip().casefold()
        return [
            rec
            for (res, _), rec in self._records.items()
            if res == r_key and rec.available > 0
        ]

    def reserve(self, resource: str, location: str, quantity: int) -> bool:
        if quantity <= 0:
            return False
        rec = self.get_record(resource, location)
        if rec is None or rec.available < quantity:
            return False
        rec.available -= quantity
        rec.reserved += quantity
        return True

    def release_reservation(self, resource: str, location: str, quantity: int) -> int:
        if quantity <= 0:
            return 0
        rec = self.get_record(resource, location)
        if rec is None or rec.reserved <= 0:
            return 0
        released = min(rec.reserved, quantity)
        rec.reserved -= released
        rec.available += released
        return released

    def pickup(self, resource: str, location: str, quantity: int) -> bool:
        """Deduct physical depot stock (reserved -> in_transit) when robot picks up."""
        if quantity <= 0:
            return False
        rec = self.get_record(resource, location)
        if rec is None or rec.reserved < quantity:
            return False
        rec.reserved -= quantity
        rec.in_transit += quantity
        return True

    def deliver(self, resource: str, location: str, quantity: int) -> bool:
        """Mark cargo delivered (in_transit -> delivered) when robot reaches emergency."""
        if quantity <= 0:
            return False
        rec = self.get_record(resource, location)
        if rec is None or rec.in_transit < quantity:
            return False
        rec.in_transit -= quantity
        rec.delivered += quantity
        return True

    def return_cargo_to_stock(self, resource: str, location: str, quantity: int) -> int:
        """Return un-delivered physical cargo back to depot available stock."""
        if quantity <= 0:
            return 0
        rec = self.get_record(resource, location)
        if rec is None or rec.in_transit <= 0:
            return 0
        returned = min(rec.in_transit, quantity)
        rec.in_transit -= returned
        rec.available += returned
        return returned

    def to_resource_matcher_inventory(self) -> list[dict]:
        """Export unreserved stock in the format expected by resource_matcher.py."""
        return [
            {
                "Resource": rec.resource,
                "Location": rec.location,
                "Available": rec.available,
            }
            for rec in self._records.values()
            if rec.available > 0
        ]

    def totals(self) -> dict[str, int]:
        available = sum(r.available for r in self._records.values())
        reserved = sum(r.reserved for r in self._records.values())
        in_transit = sum(r.in_transit for r in self._records.values())
        delivered = sum(r.delivered for r in self._records.values())
        return {
            "available": available,
            "reserved": reserved,
            "in_transit": in_transit,
            "delivered": delivered,
            "total": available + reserved + in_transit + delivered,
        }


@dataclass
class AgentDecisionLog:
    """Explainable decision record produced by one of the four specialized agents."""

    tick: int
    agent: str
    action: str
    message: str
    details: dict = field(default_factory=dict)


@dataclass
class TickMetrics:
    """Actual per-tick simulation telemetry snapshot."""

    tick: int
    completed_missions: int
    pending_missions: int
    failed_missions: int
    active_robots: int
    blocked_robots: int
    total_distance: int
    total_replans: int
    fulfillment_pct: float
    avg_battery: float
    total_battery_consumed: float
