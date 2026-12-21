"""Resource logistics, InventoryLedger, and allocation recommendation endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request

from backend.real_ops.auth import require_roles
from backend.schemas import InventoryAdjustRequest, InventoryUpsertRequest
from backend.services.simulation_manager import SimulationManager

router = APIRouter(
    prefix="/api/resources",
    tags=["resources"],
    dependencies=[Depends(require_roles("operator"))],
)


def get_manager(request: Request) -> SimulationManager:
    return request.app.state.sim_manager


@router.get("/inventory")
async def get_inventory(manager: SimulationManager = Depends(get_manager)):
    return await manager.get_inventory_payload()


@router.post("/inventory/add")
async def add_inventory(
    payload: InventoryUpsertRequest,
    manager: SimulationManager = Depends(get_manager),
):
    ok, msg, data = await manager.add_or_update_inventory(
        resource=payload.resource,
        location=payload.location,
        quantity=payload.quantity,
        mode="add",
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, **data}


@router.put("/inventory/adjust")
async def adjust_inventory(
    payload: InventoryAdjustRequest,
    manager: SimulationManager = Depends(get_manager),
):
    ok, msg, data = await manager.add_or_update_inventory(
        resource=payload.resource,
        location=payload.location,
        quantity=payload.available,
        mode="set",
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "message": msg, **data}
