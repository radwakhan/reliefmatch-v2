"""Reproducible seeded disaster scenario presets for ReliefMatch."""

from __future__ import annotations

import random
from dataclasses import dataclass

from .grid_env import GridEnvironment, SpatialRegistry
from .models import (
    BaseStation,
    EmergencyTarget,
    InventoryLedger,
    Position,
    Robot,
    RobotType,
)

SCENARIO_NAMES = ("Flash Flood", "Urban Earthquake", "Cyclone")


@dataclass
class ScenarioBundle:
    """Complete initialized world produced by ScenarioGenerator."""

    name: str
    seed: int
    description: str
    grid: GridEnvironment
    spatial_registry: SpatialRegistry
    fleet: dict[str, Robot]
    ledger: InventoryLedger
    dynamic_event_hint: dict


class ScenarioGenerator:
    """Creates reproducible disaster scenarios on a 24x16 simulated grid."""

    @staticmethod
    def available_scenarios() -> list[str]:
        return list(SCENARIO_NAMES)

    @classmethod
    def generate(
        cls,
        scenario_name: str = "Flash Flood",
        seed: int | None = None,
        width: int = 24,
        height: int = 16,
    ) -> ScenarioBundle:
        key = scenario_name.strip().casefold()
        if key == "flash flood":
            return cls._flash_flood(seed=101 if seed is None else seed, width=width, height=height)
        if key == "urban earthquake":
            return cls._urban_earthquake(seed=202 if seed is None else seed, width=width, height=height)
        if key == "cyclone":
            return cls._cyclone(seed=303 if seed is None else seed, width=width, height=height)
        raise ValueError(
            f"Unknown scenario '{scenario_name}'. Expected one of: {', '.join(SCENARIO_NAMES)}"
        )

    @classmethod
    def _flash_flood(cls, seed: int, width: int, height: int) -> ScenarioBundle:
        rng = random.Random(seed)
        grid = GridEnvironment(width=width, height=height, name="Flash Flood Sector")

        bases = [
            BaseStation("BASE-1", "Meerut Depot", "Meerut", (2, 2)),
            BaseStation("BASE-2", "Ghaziabad Hub", "Ghaziabad", (21, 2)),
            BaseStation("BASE-3", "Noida Depot", "Noida", (2, 13)),
        ]
        for b in bases:
            grid.add_base_station(b)

        # Floodplain river band across the center with dry bridge corridors
        bridge_cols = {6, 17}
        for x in range(1, width - 1):
            if x in bridge_cols:
                continue
            for y in (7, 8):
                grid.set_hazard((x, y), True)

        # Collapsed road segments and random debris seeded deterministically
        fixed_obstacles = [(6, 6), (6, 9), (12, 4), (12, 11), (17, 5)]
        for pos in fixed_obstacles:
            grid.set_obstacle(pos, True)
        cls._scatter_obstacles(grid, rng, count=14, protected=cls._protected_cells(bases))

        emergencies = [
            EmergencyTarget(
                request_id="REQ-101",
                location_name="Sector-Alpha",
                pos=(11, 12),
                emergency_type="Flood",
                description="Family with two children trapped on rooftop, water rising fast.",
                resource="Rescue Boats",
                original_quantity=4,
                priority="Critical",
            ),
            EmergencyTarget(
                request_id="REQ-102",
                location_name="Sector-Beta",
                pos=(19, 11),
                emergency_type="Flood",
                description="Water supply cut off after flooding, 120 residents need drinking water.",
                resource="Drinking Water",
                original_quantity=120,
                priority="High",
            ),
            EmergencyTarget(
                request_id="REQ-103",
                location_name="Sector-Gamma",
                pos=(10, 3),
                emergency_type="Medical Emergency",
                description="Elderly patients at flood shelter injured and needing first aid kits.",
                resource="First Aid Kits",
                original_quantity=30,
                priority="High",
            ),
            EmergencyTarget(
                request_id="REQ-104",
                location_name="Sector-Delta",
                pos=(15, 13),
                emergency_type="Food Shortage",
                description="Displaced camp needs food packets for 90 people.",
                resource="Food Packets",
                original_quantity=90,
                priority="Medium",
            ),
        ]
        for em in emergencies:
            grid.set_obstacle(em.pos, False)
            grid.add_emergency(em)

        fleet_list = [
            Robot("R-01", RobotType.AMPHIBIOUS_RESCUE, "BASE-1", (2, 2), battery=98.0),
            Robot("R-02", RobotType.AMPHIBIOUS_RESCUE, "BASE-3", (2, 13), battery=95.0),
            Robot("R-03", RobotType.HEAVY_CARRIER, "BASE-1", (2, 2), battery=100.0),
            Robot("R-04", RobotType.SWIFT_SCOUT, "BASE-2", (21, 2), battery=92.0),
        ]
        fleet = {r.id: r for r in fleet_list}

        ledger = InventoryLedger(
            [
                {"Resource": "Drinking Water", "Location": "Meerut", "Available": 300},
                {"Resource": "Drinking Water", "Location": "Ghaziabad", "Available": 200},
                {"Resource": "Rescue Boats", "Location": "Meerut", "Available": 10},
                {"Resource": "Rescue Boats", "Location": "Noida", "Available": 6},
                {"Resource": "First Aid Kits", "Location": "Ghaziabad", "Available": 80},
                {"Resource": "Food Packets", "Location": "Noida", "Available": 250},
            ]
        )

        registry = SpatialRegistry(grid)
        for em in emergencies:
            registry.register(em.location_name, em.pos)

        return ScenarioBundle(
            name="Flash Flood",
            seed=seed,
            description=(
                "Floodplain bisecting the sector; amphibious robots cross flooded "
                "cells efficiently while carriers detour via remaining corridors."
            ),
            grid=grid,
            spatial_registry=registry,
            fleet=fleet,
            ledger=ledger,
            dynamic_event_hint={"pos": (6, 7), "type": "OBSTACLE", "note": "West bridge washout"},
        )

    @classmethod
    def _urban_earthquake(cls, seed: int, width: int, height: int) -> ScenarioBundle:
        """Preset explicitly structured to showcase mid-mission dynamic replanning."""
        rng = random.Random(seed)
        grid = GridEnvironment(width=width, height=height, name="Urban Earthquake Grid")

        bases = [
            BaseStation("BASE-1", "Meerut Logistics", "Meerut", (1, 8)),
            BaseStation("BASE-2", "Ghaziabad Medical", "Ghaziabad", (22, 3)),
            BaseStation("BASE-3", "Haridwar Heavy Yard", "Haridwar", (22, 13)),
        ]
        for b in bases:
            grid.add_base_station(b)

        # Urban city blocks with open arterial corridor along y=8 and alternate bypasses
        block_walls = [
            (6, 2), (6, 3), (6, 4), (6, 5), (6, 6),
            (6, 10), (6, 11), (6, 12),
            (11, 3), (11, 4), (11, 5), (11, 6),
            (11, 10), (11, 11), (11, 12), (11, 13),
            (16, 4), (16, 5), (16, 6), (16, 9), (16, 10),
        ]
        for pos in block_walls:
            grid.set_obstacle(pos, True)
        cls._scatter_obstacles(
            grid,
            rng,
            count=8,
            protected=cls._protected_cells(bases) | {(x, 8) for x in range(1, width - 1)},
        )

        # Fallen utility hazard patches
        for pos in [(9, 7), (14, 7), (15, 11), (18, 8)]:
            grid.set_hazard(pos, True)

        emergencies = [
            EmergencyTarget(
                request_id="REQ-201",
                location_name="Old-Town-Ward",
                pos=(19, 8),
                emergency_type="Earthquake",
                description="Multi-storey building collapsed, people trapped and bleeding under rubble.",
                resource="Rescue Equipment",
                original_quantity=12,
                priority="Critical",
            ),
            EmergencyTarget(
                request_id="REQ-202",
                location_name="District-Hospital",
                pos=(14, 2),
                emergency_type="Medical Emergency",
                description="Unconscious trauma patients need urgent medicines and bandages.",
                resource="Medicines",
                original_quantity=60,
                priority="Critical",
            ),
            EmergencyTarget(
                request_id="REQ-203",
                location_name="East-Camp",
                pos=(19, 13),
                emergency_type="Food Shortage",
                description="Evacuated families without drinking water for 48 hours.",
                resource="Drinking Water",
                original_quantity=220,  # Exceeds 150-unit Heavy Carrier capacity -> partial delivery
                priority="High",
            ),
            EmergencyTarget(
                request_id="REQ-204",
                location_name="North-School",
                pos=(8, 2),
                emergency_type="Earthquake",
                description="Relief camp requesting extra food packets for displaced residents.",
                resource="Food Packets",
                original_quantity=80,
                priority="Medium",
            ),
        ]
        for em in emergencies:
            grid.set_obstacle(em.pos, False)
            grid.add_emergency(em)

        fleet_list = [
            Robot("R-01", RobotType.HEAVY_CARRIER, "BASE-1", (1, 8), battery=100.0),
            Robot("R-02", RobotType.HEAVY_CARRIER, "BASE-3", (22, 13), battery=96.0),
            Robot("R-03", RobotType.SWIFT_SCOUT, "BASE-2", (22, 3), battery=95.0),
            Robot("R-04", RobotType.AMPHIBIOUS_RESCUE, "BASE-1", (1, 8), battery=92.0),
        ]
        fleet = {r.id: r for r in fleet_list}

        ledger = InventoryLedger(
            [
                {"Resource": "Rescue Equipment", "Location": "Meerut", "Available": 30},
                {"Resource": "Medicines", "Location": "Ghaziabad", "Available": 150},
                {"Resource": "Drinking Water", "Location": "Haridwar", "Available": 400},
                {"Resource": "Drinking Water", "Location": "Meerut", "Available": 200},
                {"Resource": "Food Packets", "Location": "Meerut", "Available": 200},
            ]
        )

        registry = SpatialRegistry(grid)
        for em in emergencies:
            registry.register(em.location_name, em.pos)

        return ScenarioBundle(
            name="Urban Earthquake",
            seed=seed,
            description=(
                "Urban arterial grid built for dynamic replanning: blocking the central "
                "y=8 corridor forces active robots to recompute A* detours mid-route."
            ),
            grid=grid,
            spatial_registry=registry,
            fleet=fleet,
            ledger=ledger,
            dynamic_event_hint={
                "pos": (11, 8),
                "type": "OBSTACLE",
                "note": "Aftershock rubble collapse blocking central avenue (11, 8)",
            },
        )

    @classmethod
    def _cyclone(cls, seed: int, width: int, height: int) -> ScenarioBundle:
        rng = random.Random(seed)
        grid = GridEnvironment(width=width, height=height, name="Coastal Cyclone Zone")

        bases = [
            BaseStation("BASE-1", "Meerut Inland Base", "Meerut", (2, 3)),
            BaseStation("BASE-2", "Noida Command Depot", "Noida", (2, 13)),
            BaseStation("BASE-3", "Haridwar North Hub", "Haridwar", (14, 2)),
        ]
        for b in bases:
            grid.add_base_station(b)

        # Coastal surge on the eastern side (x >= 17)
        for x in range(17, width - 1):
            for y in range(2, height - 2):
                if (x + y) % 2 == 0:
                    grid.set_hazard((x, y), True)

        # Fallen trees & power poles
        tree_blocks = [(7, 4), (7, 5), (10, 9), (10, 10), (14, 7), (14, 8), (19, 6)]
        for pos in tree_blocks:
            grid.set_obstacle(pos, True)
        cls._scatter_obstacles(grid, rng, count=12, protected=cls._protected_cells(bases))

        emergencies = [
            EmergencyTarget(
                request_id="REQ-301",
                location_name="Harbor-Sector",
                pos=(21, 11),
                emergency_type="Cyclone",
                description="Fishing families stranded by storm surge, immediate rescue boats needed.",
                resource="Rescue Boats",
                original_quantity=5,
                priority="Critical",
            ),
            EmergencyTarget(
                request_id="REQ-302",
                location_name="Coastal-Clinic",
                pos=(19, 4),
                emergency_type="Medical Emergency",
                description="Injured storm victims suffering severe bleeding need first aid kits.",
                resource="First Aid Kits",
                original_quantity=45,
                priority="Critical",
            ),
            EmergencyTarget(
                request_id="REQ-303",
                location_name="South-Shelter",
                pos=(12, 13),
                emergency_type="Food Shortage",
                description="Elderly shelter residents without food for 24 hours.",
                resource="Food Packets",
                original_quantity=120,
                priority="High",
            ),
            EmergencyTarget(
                request_id="REQ-304",
                location_name="Central-Suburb",
                pos=(9, 6),
                emergency_type="Cyclone",
                description="Tree falls blocking residential lane, rescue equipment requested.",
                resource="Rescue Equipment",
                original_quantity=15,
                priority="High",
            ),
            EmergencyTarget(
                request_id="REQ-305",
                location_name="West-Camp",
                pos=(5, 10),
                emergency_type="Flood",
                description="Camp requesting reserve drinking water containers.",
                resource="Drinking Water",
                original_quantity=100,
                priority="Medium",
            ),
        ]
        for em in emergencies:
            grid.set_obstacle(em.pos, False)
            grid.add_emergency(em)

        fleet_list = [
            Robot("R-01", RobotType.AMPHIBIOUS_RESCUE, "BASE-2", (2, 13), battery=100.0),
            Robot("R-02", RobotType.AMPHIBIOUS_RESCUE, "BASE-3", (14, 2), battery=96.0),
            Robot("R-03", RobotType.SWIFT_SCOUT, "BASE-1", (2, 3), battery=94.0),
            Robot("R-04", RobotType.HEAVY_CARRIER, "BASE-1", (2, 3), battery=100.0),
            Robot("R-05", RobotType.SWIFT_SCOUT, "BASE-2", (2, 13), battery=90.0),
        ]
        fleet = {r.id: r for r in fleet_list}

        ledger = InventoryLedger(
            [
                {"Resource": "Rescue Boats", "Location": "Noida", "Available": 10},
                {"Resource": "First Aid Kits", "Location": "Haridwar", "Available": 100},
                {"Resource": "Food Packets", "Location": "Noida", "Available": 250},
                {"Resource": "Rescue Equipment", "Location": "Meerut", "Available": 40},
                {"Resource": "Drinking Water", "Location": "Meerut", "Available": 300},
            ]
        )

        registry = SpatialRegistry(grid)
        for em in emergencies:
            registry.register(em.location_name, em.pos)

        return ScenarioBundle(
            name="Cyclone",
            seed=seed,
            description=(
                "High-wind coastal storm surge with scattered hazard zones and "
                "tree-fall blockages across five simultaneous emergencies."
            ),
            grid=grid,
            spatial_registry=registry,
            fleet=fleet,
            ledger=ledger,
            dynamic_event_hint={"pos": (16, 11), "type": "OBSTACLE", "note": "Downed power line"},
        )

    @staticmethod
    def _protected_cells(bases: list[BaseStation]) -> set[Position]:
        protected: set[Position] = set()
        for base in bases:
            bx, by = base.pos
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    protected.add((bx + dx, by + dy))
        return protected

    @staticmethod
    def _scatter_obstacles(
        grid: GridEnvironment,
        rng: random.Random,
        count: int,
        protected: set[Position],
    ) -> None:
        placed = 0
        attempts = 0
        while placed < count and attempts < count * 20:
            attempts += 1
            pos = (rng.randint(1, grid.width - 2), rng.randint(1, grid.height - 2))
            if pos in protected or grid.is_base(pos) or grid.is_emergency(pos):
                continue
            if pos in grid.hazards or pos in grid.obstacles:
                continue
            if grid.set_obstacle(pos, True):
                placed += 1
