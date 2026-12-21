"""Emergency intelligence, priority/ML classification, and UiPath CSV endpoints."""

from __future__ import annotations

import io

import pandas as pd
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile

from backend.real_ops.auth import require_roles
from backend.real_ops.rate_limit import api_rate_limiter, get_client_ip
from backend.schemas import (
    DispatchRequestsPayload,
    EmergencySubmissionRequest,
    MessageClassifyRequest,
    PriorityAssessRequest,
)
from backend.services.intelligence_service import (
    assess_emergency_priority,
    classify_messages_dataframe,
    classify_sample_dataset,
    classify_single_message,
    get_ml_service_status,
    load_uipath_sample_rows,
)
from backend.services.simulation_manager import SimulationManager

router = APIRouter(
    prefix="/api/emergencies",
    tags=["emergencies"],
    dependencies=[Depends(require_roles("operator"))],
)

REQUIRED_UIPATH_COLS = {"Emergency", "Location", "Description", "Resource", "Quantity"}


def get_manager(request: Request) -> SimulationManager:
    return request.app.state.sim_manager


@router.get("/ml-status")
async def ml_health():
    return get_ml_service_status()


@router.post("/assess-priority")
async def assess_priority(payload: PriorityAssessRequest):
    return assess_emergency_priority(
        payload.emergency,
        payload.description,
        payload.resource,
        payload.quantity,
    )


@router.post("/classify-message")
async def classify_message(payload: MessageClassifyRequest):
    return classify_single_message(payload.message)


@router.get("/classify-sample")
async def classify_humaid_sample():
    try:
        return classify_sample_dataset()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


MAX_CSV_BYTES = 2 * 1024 * 1024


@router.post("/classify-batch-csv")
async def classify_batch_csv(request: Request, file: UploadFile = File(...)):
    api_rate_limiter.check(f"ml_batch:{get_client_ip(request)}", limit=15, window_seconds=60)
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Please upload a valid .csv file.")
    raw = await file.read(MAX_CSV_BYTES + 1)
    if len(raw) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file exceeds maximum 2 MB limit.")
    try:
        df = pd.read_csv(io.BytesIO(raw))
        return classify_messages_dataframe(df)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse CSV: {exc}") from exc


@router.get("")
async def list_requests(manager: SimulationManager = Depends(get_manager)):
    user_requests = await manager.get_user_requests()
    state = await manager.get_state_snapshot()
    return {
        "user_requests": user_requests,
        "simulation_emergencies": state["grid"]["emergencies"],
    }


@router.post("")
async def submit_request(
    payload: EmergencySubmissionRequest,
    manager: SimulationManager = Depends(get_manager),
):
    record = await manager.submit_user_request(
        emergency=payload.emergency,
        location=payload.location,
        description=payload.description,
        resource=payload.resource,
        quantity=payload.quantity,
        auto_dispatch=payload.auto_dispatch,
    )
    return {"ok": True, "request": record}


@router.post("/dispatch")
async def dispatch_requests(
    payload: DispatchRequestsPayload,
    manager: SimulationManager = Depends(get_manager),
):
    result = await manager.dispatch_user_requests(payload.request_ids)
    return {"ok": True, **result}


@router.post("/import-csv")
async def import_uipath_csv(
    request: Request,
    file: UploadFile = File(...),
    auto_dispatch: bool = Query(default=False),
    manager: SimulationManager = Depends(get_manager),
):
    api_rate_limiter.check(f"import_csv:{get_client_ip(request)}", limit=15, window_seconds=60)
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Please upload a valid .csv file.")
    raw = await file.read(MAX_CSV_BYTES + 1)
    if len(raw) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file exceeds maximum 2 MB limit.")
    try:
        df = pd.read_csv(io.BytesIO(raw))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not read CSV: {exc}") from exc

    if not REQUIRED_UIPATH_COLS.issubset(set(df.columns)):
        missing = sorted(REQUIRED_UIPATH_COLS - set(df.columns))
        raise HTTPException(
            status_code=400,
            detail=f"Missing required UiPath CSV columns: {', '.join(missing)}",
        )

    rows = df.to_dict(orient="records")
    result = await manager.import_csv_rows(rows, auto_dispatch=auto_dispatch)
    if not result["imported"] and result["rejected"]:
        raise HTTPException(
            status_code=400,
            detail=f"All CSV rows were invalid: {result['rejected'][0]['reason']}",
        )
    return {"ok": True, **result}


@router.post("/import-sample")
async def import_uipath_sample(
    auto_dispatch: bool = Query(default=False),
    manager: SimulationManager = Depends(get_manager),
):
    try:
        rows = load_uipath_sample_rows()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    result = await manager.import_csv_rows(rows, auto_dispatch=auto_dispatch)
    return {"ok": True, **result}
