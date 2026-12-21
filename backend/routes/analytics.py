"""Simulation performance analytics and CSV telemetry export endpoints."""

from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from backend.real_ops.auth import require_roles
from backend.services.simulation_manager import SimulationManager

router = APIRouter(
    prefix="/api/analytics",
    tags=["analytics"],
    dependencies=[Depends(require_roles("operator"))],
)


def get_manager(request: Request) -> SimulationManager:
    return request.app.state.sim_manager


@router.get("/summary")
async def get_analytics_summary(manager: SimulationManager = Depends(get_manager)):
    payload = await manager.get_analytics_payload()
    return payload


@router.get("/export-csv")
async def export_telemetry_csv(manager: SimulationManager = Depends(get_manager)):
    payload = await manager.get_analytics_payload()
    history = payload["history"]

    buf = io.StringIO()
    if history:
        fieldnames = list(history[0].keys())
        writer = csv.DictWriter(buf, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(history)
    else:
        summary = payload["summary"]
        writer = csv.DictWriter(buf, fieldnames=list(summary.keys()))
        writer.writeheader()
        writer.writerow(summary)

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=reliefmatch_telemetry.csv"},
    )
