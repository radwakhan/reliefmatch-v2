"""Simulation control and map interaction endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request

from backend.real_ops.auth import require_roles
from backend.schemas import (
    CoordinateRequest,
    InjectEmergencyRequest,
    ScenarioRequest,
    SpeedRequest,
    StepRequest,
)
from backend.services.simulation_manager import SimulationManager

router = APIRouter(
    prefix="/api/simulation",
    tags=["simulation"],
    dependencies=[Depends(require_roles("operator"))],
)


def get_manager(request: Request) -> SimulationManager:
    return request.app.state.sim_manager


@router.get("/state")
async def get_state(manager: SimulationManager = Depends(get_manager)):
    return await manager.get_state_snapshot()


@router.post("/init")
@router.post("/scenario")
async def generate_scenario(
    payload: ScenarioRequest,
    manager: SimulationManager = Depends(get_manager),
):
    state = await manager.generate_scenario(
        scenario_name=payload.scenario_name,
        seed=payload.seed,
    )
    return {"ok": True, "message": f"Loaded scenario '{payload.scenario_name}'.", "state": state}


@router.post("/start")
async def start_simulation(manager: SimulationManager = Depends(get_manager)):
    state = await manager.start()
    return {"ok": True, "message": "Simulation started.", "state": state}


@router.post("/pause")
async def pause_simulation(manager: SimulationManager = Depends(get_manager)):
    state = await manager.pause()
    return {"ok": True, "message": "Simulation paused.", "state": state}


@router.post("/resume")
async def resume_simulation(manager: SimulationManager = Depends(get_manager)):
    state = await manager.resume()
    return {"ok": True, "message": "Simulation resumed.", "state": state}


@router.post("/step")
async def step_simulation(
    payload: StepRequest = StepRequest(),
    manager: SimulationManager = Depends(get_manager),
):
    state = await manager.step(payload.ticks)
    return {"ok": True, "message": f"Advanced {payload.ticks} tick(s).", "state": state}


@router.post("/reset")
async def reset_simulation(manager: SimulationManager = Depends(get_manager)):
    state = await manager.reset()
    return {"ok": True, "message": "Simulation reset.", "state": state}


@router.post("/speed")
async def change_speed(
    payload: SpeedRequest,
    manager: SimulationManager = Depends(get_manager),
):
    state = await manager.set_speed(payload.speed_hz)
    return {"ok": True, "message": f"Speed set to {payload.speed_hz:.1f} ticks/s.", "state": state}


@router.post("/obstacles/add")
async def add_obstacle(
    payload: CoordinateRequest,
    manager: SimulationManager = Depends(get_manager),
):
    ok, msg, state = await manager.add_obstacle(payload.x, payload.y)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, "state": state}


@router.post("/obstacles/remove")
async def remove_obstacle(
    payload: CoordinateRequest,
    manager: SimulationManager = Depends(get_manager),
):
    ok, msg, state = await manager.remove_obstacle(payload.x, payload.y)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, "state": state}


@router.post("/trigger-replan-demo")
async def trigger_replan_demo(manager: SimulationManager = Depends(get_manager)):
    ok, msg, state = await manager.trigger_replan_demo()
    if not ok:
        raise HTTPException(status_code=409, detail=msg)
    return {"ok": True, "message": msg, "state": state}


@router.post("/emergencies/inject")
async def inject_emergency(
    payload: InjectEmergencyRequest,
    manager: SimulationManager = Depends(get_manager),
):
    ok, msg, data = await manager.inject_emergency(
        emergency=payload.emergency,
        location=payload.location,
        description=payload.description,
        resource=payload.resource,
        quantity=payload.quantity,
        x=payload.x,
        y=payload.y,
        priority=payload.priority,
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, **data}
