"""Robotics fleet, planned paths, missions, and agent log endpoints."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query, Request

from backend.real_ops.auth import require_roles
from backend.services.simulation_manager import SimulationManager

router = APIRouter(
    prefix="/api/robotics",
    tags=["robotics"],
    dependencies=[Depends(require_roles("operator"))],
)


def get_manager(request: Request) -> SimulationManager:
    return request.app.state.sim_manager


@router.get("/fleet")
async def get_fleet(manager: SimulationManager = Depends(get_manager)):
    state = await manager.get_state_snapshot()
    return {"fleet": state["fleet"], "tick": state["tick"]}


@router.get("/telemetry")
async def get_telemetry(manager: SimulationManager = Depends(get_manager)):
    state = await manager.get_state_snapshot()
    telemetry = [
        {
            "id": r["id"],
            "robot_type": r["robot_type"],
            "pos": r["pos"],
            "battery": r["battery"],
            "status": r["status"],
            "cargo_resource": r["cargo_resource"],
            "cargo_quantity": r["cargo_quantity"],
            "max_capacity": r["max_capacity"],
            "distance_traveled": r["distance_traveled"],
            "battery_consumed": r["battery_consumed"],
            "replans_count": r["replans_count"],
            "missions_completed": r["missions_completed"],
            "active_ticks": r["active_ticks"],
        }
        for r in state["fleet"]
    ]
    return {"tick": state["tick"], "telemetry": telemetry}


@router.get("/paths")
async def get_planned_paths(manager: SimulationManager = Depends(get_manager)):
    state = await manager.get_state_snapshot()
    paths = [
        {
            "robot_id": r["id"],
            "status": r["status"],
            "pos": r["pos"],
            "planned_route": r["planned_route"],
            "trail": r["trail"],
        }
        for r in state["fleet"]
    ]
    return {"tick": state["tick"], "paths": paths}


@router.get("/missions")
async def get_missions(manager: SimulationManager = Depends(get_manager)):
    state = await manager.get_state_snapshot()
    missions = state["missions"]
    active = [m for m in missions if m["status"] in {"ASSIGNED", "IN_TRANSIT"}]
    completed = [m for m in missions if m["status"] == "DELIVERED"]
    failed = [m for m in missions if m["status"] == "FAILED"]
    return {
        "tick": state["tick"],
        "missions": missions,
        "active": active,
        "completed": completed,
        "failed": failed,
    }


@router.get("/logs")
async def get_agent_logs(
    agent: Optional[str] = Query(default=None),
    action: Optional[str] = Query(default=None),
    manager: SimulationManager = Depends(get_manager),
):
    state = await manager.get_state_snapshot()
    logs = state["logs"]
    if agent and agent != "All":
        logs = [l for l in logs if l["agent"] == agent]
    if action and action != "All":
        logs = [l for l in logs if l["action"] == action]
    return {"tick": state["tick"], "logs": logs}
