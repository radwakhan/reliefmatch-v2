"""2D simulated disaster grid environment and spatial location mapping."""

from __future__ import annotations

import hashlib
import math
from typing import Iterable, Optional

from .models import (
    ROBOT_SPECS,
    BaseStation,
    CellType,
    EmergencyTarget,
    Position,
    RobotType,
)

DEFAULT_GRID_WIDTH = 24
DEFAULT_GRID_HEIGHT = 16

SIMULATION_DISCLAIMER = (
    "Simulated 24x16 tactical disaster grid. City or sector names are mapped "
    "to abstract grid coordinates for academic simulation and do not represent "
    "real-world GPS coordinates or road networks."
)

# Deterministic simulated grid coordinates for known ReliefMatch & UiPath cities.
DEFAULT_CITY_COORDS: dict[str, Position] = {
    "meerut": (3, 3),
    "ghaziabad": (20, 3),
    "noida": (3, 12),
    "haridwar": (20, 12),
    "varanasi": (12, 4),
    "agra": (8, 11),
    "prayagraj": (16, 6),
    "kanpur": (14, 13),
    "mathura": (6, 6),
}


class GridEnvironment:
    """Configurable 2D grid with obstacles, hazards, base stations, and emergencies."""

    def __init__(
        self,
        width: int = DEFAULT_GRID_WIDTH,
        height: int = DEFAULT_GRID_HEIGHT,
        name: str = "Simulated Disaster Sector",
    ) -> None:
        if width < 4 or height < 4:
            raise ValueError("Grid dimensions must be at least 4x4.")
        self.width = int(width)
        self.height = int(height)
        self.name = name
        self.is_simulated = True
        self.disclaimer = SIMULATION_DISCLAIMER

        self.obstacles: set[Position] = set()
        self.hazards: set[Position] = set()
        self.bases: dict[str, BaseStation] = {}
        self.emergencies: dict[str, EmergencyTarget] = {}
        self.version: int = 0

    def in_bounds(self, pos: Position) -> bool:
        x, y = pos
        return 0 <= x < self.width and 0 <= y < self.height

    def is_base(self, pos: Position) -> bool:
        return any(base.pos == pos for base in self.bases.values())

    def is_emergency(self, pos: Position) -> bool:
        return any(em.pos == pos for em in self.emergencies.values())

    def is_passable(self, pos: Position) -> bool:
        return self.in_bounds(pos) and pos not in self.obstacles

    def is_hazard(self, pos: Position) -> bool:
        return pos in self.hazards

    def cell_type(self, pos: Position) -> CellType:
        if not self.in_bounds(pos):
            raise ValueError(f"Position {pos} is outside grid ({self.width}x{self.height}).")
        if pos in self.obstacles:
            return CellType.OBSTACLE
        if self.is_base(pos):
            return CellType.BASE_STATION
        if self.is_emergency(pos):
            return CellType.EMERGENCY
        if pos in self.hazards:
            return CellType.HAZARD
        return CellType.FREE

    def traversal_cost(
        self,
        pos: Position,
        robot_type: Optional[RobotType] = None,
    ) -> float:
        """Return step cost to enter `pos` (math.inf for blocked or out-of-bounds)."""
        if not self.is_passable(pos):
            return math.inf
        spec = ROBOT_SPECS.get(robot_type) if robot_type else None
        if pos in self.hazards:
            return spec.hazard_traversal_cost if spec else 3.0
        return spec.normal_traversal_cost if spec else 1.0

    def set_obstacle(
        self,
        pos: Position,
        blocked: bool = True,
        protect_bases: bool = True,
    ) -> bool:
        """Place or remove an obstacle cell. Returns True if grid state changed."""
        if not self.in_bounds(pos):
            return False
        if blocked and protect_bases and self.is_base(pos):
            return False
        if blocked:
            if pos in self.obstacles:
                return False
            self.hazards.discard(pos)
            self.obstacles.add(pos)
            self.version += 1
            return True
        if pos in self.obstacles:
            self.obstacles.remove(pos)
            self.version += 1
            return True
        return False

    def set_hazard(self, pos: Position, active: bool = True) -> bool:
        """Place or clear a flooded/hazardous cell. Returns True if state changed."""
        if not self.in_bounds(pos):
            return False
        if active:
            if pos in self.obstacles or self.is_base(pos):
                return False
            if pos in self.hazards:
                return False
            self.hazards.add(pos)
            self.version += 1
            return True
        if pos in self.hazards:
            self.hazards.remove(pos)
            self.version += 1
            return True
        return False

    def add_base_station(self, base: BaseStation) -> None:
        if not self.in_bounds(base.pos):
            raise ValueError(f"Base {base.id} position {base.pos} out of bounds.")
        self.obstacles.discard(base.pos)
        self.hazards.discard(base.pos)
        self.bases[base.id] = base
        self.version += 1

    def add_emergency(self, emergency: EmergencyTarget) -> None:
        if not self.in_bounds(emergency.pos):
            raise ValueError(
                f"Emergency {emergency.request_id} position {emergency.pos} out of bounds."
            )
        self.emergencies[emergency.request_id] = emergency
        self.version += 1

    def neighbors_4(self, pos: Position) -> list[Position]:
        """Return passable 4-connected neighbor cells in deterministic N/E/S/W order."""
        x, y = pos
        candidates = ((x, y - 1), (x + 1, y), (x, y + 1), (x - 1, y))
        return [nxt for nxt in candidates if self.is_passable(nxt)]

    def get_base_at_location(self, location_name: str) -> Optional[BaseStation]:
        target = location_name.strip().casefold()
        for base in self.bases.values():
            if base.location_name.strip().casefold() == target:
                return base
        return None


class SpatialRegistry:
    """Maps real geographical names from requests/inventory to simulated grid cells."""

    def __init__(self, grid: GridEnvironment) -> None:
        self.grid = grid
        self._location_coords: dict[str, Position] = {}
        for base in grid.bases.values():
            self._location_coords[base.location_name.strip().casefold()] = base.pos

    def register(self, location_name: str, pos: Position) -> Position:
        key = str(location_name or "Unknown").strip().casefold()
        self._location_coords[key] = pos
        return pos

    def resolve(
        self,
        location_name: str,
        avoid_positions: Optional[Iterable[Position]] = None,
    ) -> Position:
        """Deterministically resolve a location name to a passable grid coordinate."""
        key = str(location_name or "Sector-0").strip().casefold()
        if key in self._location_coords:
            pos = self._location_coords[key]
            if self.grid.is_passable(pos):
                return pos

        avoid = set(avoid_positions or ())
        for base in self.grid.bases.values():
            avoid.add(base.pos)

        preferred = DEFAULT_CITY_COORDS.get(key)
        if preferred and self.grid.is_passable(preferred) and preferred not in avoid:
            self._location_coords[key] = preferred
            return preferred

        # Deterministic fallback based on location hash, searching nearby free cells
        digest = hashlib.sha256(key.encode("utf-8")).digest()
        start_x = 1 + (digest[0] % max(1, self.grid.width - 2))
        start_y = 1 + (digest[1] % max(1, self.grid.height - 2))
        candidate = (start_x, start_y)

        if self.grid.is_passable(candidate) and candidate not in avoid:
            self._location_coords[key] = candidate
            return candidate

        # Spiral outward deterministically to find nearest passable free cell
        best_pos: Optional[Position] = None
        best_dist = math.inf
        for y in range(self.grid.height):
            for x in range(self.grid.width):
                p = (x, y)
                if not self.grid.is_passable(p) or p in avoid:
                    continue
                dist = abs(x - start_x) + abs(y - start_y)
                if dist < best_dist:
                    best_dist = dist
                    best_pos = p

        if best_pos is None:
            raise RuntimeError("No passable grid cell available to map location.")

        self._location_coords[key] = best_pos
        return best_pos
