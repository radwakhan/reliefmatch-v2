from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status

from backend.real_ops.auth import (
    create_access_token,
    get_current_user,
    get_optional_user,
    require_roles,
)
from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.matching import recommend_teams_for_emergency
from backend.real_ops.rate_limit import (
    api_rate_limiter,
    get_client_ip,
    login_lockout,
)
from backend.real_ops.routing import compute_road_route
from backend.schemas import (
    PriorityAssessRequest,
    RealEmergencySubmitRequest,
    RealInventoryAddRequest,
    RealLoginRequest,
    RealMissionAssignRequest,
    RealMissionStatusUpdateRequest,
    RealRegisterRequest,
    RealRoutePreviewRequest,
    RealTeamAvailabilityRequest,
    RealTeamCreateRequest,
    RealTeamLocationUpdateRequest,
    RealTeamTrackingToggleRequest,
)
from backend.services.intelligence_service import assess_emergency_priority

router = APIRouter(prefix="/api/real", tags=["real-operations"])


def _db(request: Request) -> RealOpsDatabase:
    return request.app.state.real_ops_db


async def _broadcast_real_ops(request: Request, event_type: str) -> None:
    ws_manager = getattr(request.app.state, "real_ops_ws", None)
    if ws_manager is None:
        return
    await ws_manager.broadcast_from_db(event_type, _db(request))


# ── Authentication ────────────────────────────────────────────────────────

@router.post("/auth/login")
async def login_real_ops(payload: RealLoginRequest, request: Request):
    ip = get_client_ip(request)
    api_rate_limiter.check(f"login:{ip}", limit=20, window_seconds=60)
    identity_key = f"{ip}:{payload.username.strip().lower()}"
    login_lockout.check_not_locked(identity_key)

    db = _db(request)
    user = db.authenticate_user(payload.username, payload.password)
    if not user:
        login_lockout.record_failure(identity_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    login_lockout.record_success(identity_key)
    token = create_access_token(
        user_id=user["id"],
        username=user["username"],
        role=user["role"],
        team_id=user.get("team_id"),
    )
    return {"access_token": token, "token_type": "bearer", "user": user}


@router.post("/auth/register", status_code=201)
async def register_real_ops_user(
    payload: RealRegisterRequest,
    request: Request,
    current_user: Optional[dict] = Depends(get_optional_user),
):
    ip = get_client_ip(request)
    api_rate_limiter.check(f"register:{ip}", limit=10, window_seconds=60)
    # Public signup is restricted to reporter accounts; elevated accounts require an operator.
    if payload.role in ("operator", "rescue_team"):
        if not current_user or current_user.get("role") != "operator":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only an authenticated operator can create operator or rescue_team accounts.",
            )
    db = _db(request)
    try:
        user = db.register_user(
            username=payload.username,
            display_name=payload.display_name,
            password=payload.password,
            role=payload.role,
            team_id=payload.team_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    token = create_access_token(
        user_id=user["id"],
        username=user["username"],
        role=user["role"],
        team_id=user.get("team_id"),
    )
    return {"access_token": token, "token_type": "bearer", "user": user}


@router.get("/auth/me")
async def get_real_ops_me(current_user: dict = Depends(get_current_user)):
    return {
        "id": current_user["sub"],
        "username": current_user["username"],
        "role": current_user["role"],
        "team_id": current_user.get("team_id"),
    }


# ── AI Priority Preview & Public Emergency Reporting ──────────────────────

@router.post("/ai-preview")
async def preview_real_emergency_priority(payload: PriorityAssessRequest, request: Request):
    ip = get_client_ip(request)
    api_rate_limiter.check(f"ai_preview:{ip}", limit=25, window_seconds=60)
    return assess_emergency_priority(
        emergency=payload.emergency,
        description=payload.description,
        resource=payload.resource,
        quantity=payload.quantity,
    )


@router.post("/emergencies", status_code=201)
async def submit_real_emergency(
    payload: RealEmergencySubmitRequest,
    request: Request,
    current_user: Optional[dict] = Depends(get_optional_user),
):
    ip = get_client_ip(request)
    api_rate_limiter.check(f"submit_emergency:{ip}", limit=10, window_seconds=60)
    db = _db(request)
    assessment = assess_emergency_priority(
        emergency=payload.emergency_type,
        description=payload.description,
        resource=payload.resource,
        quantity=payload.quantity,
    )
    ml_info = assessment.get("ml") or {}
    created = db.create_emergency(
        reporter_name=payload.reporter_name,
        reporter_user_id=current_user["sub"] if current_user else None,
        emergency_type=payload.emergency_type,
        location_label=payload.location_label,
        description=payload.description,
        resource=payload.resource,
        quantity=payload.quantity,
        latitude=payload.latitude,
        longitude=payload.longitude,
        location_source=payload.location_source,
        priority=assessment["priority"],
        ai_reasons=assessment.get("reasons", []),
        ml_category=ml_info.get("category"),
        ml_confidence=ml_info.get("confidence"),
    )
    await _broadcast_real_ops(request, "emergency_reported")
    return {
        "emergency": created,
        "assessment": assessment,
        "prototype_notice": "Academic Prototype Only — Emergency logged in isolated Real Operations database.",
    }


@router.get("/emergencies/{emergency_id}/track")
async def track_real_emergency(emergency_id: str, request: Request):
    """Public status tracker that withholds private rescue team GPS coordinates."""
    ip = get_client_ip(request)
    api_rate_limiter.check(f"track:{ip}", limit=30, window_seconds=60)
    cleaned = emergency_id.strip().upper()
    if len(cleaned) > 64 or not cleaned.startswith("REAL-"):
        raise HTTPException(status_code=400, detail="Invalid emergency tracking ID format.")
    db = _db(request)
    record = db.get_public_tracking_status(cleaned)
    if not record:
        raise HTTPException(status_code=404, detail=f"Emergency request '{emergency_id}' not found.")
    return record


@router.get("/emergencies")
async def list_real_emergencies(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    db = _db(request)
    if current_user["role"] == "operator":
        return {"emergencies": db.list_emergencies()}
    # Rescue teams see emergencies assigned to them (plus pending summary without reporter PII if needed)
    team_id = current_user.get("team_id")
    assigned_ids = {
        m["emergency_id"] for m in db.list_missions() if m["team_id"] == team_id
    }
    filtered = [e for e in db.list_emergencies() if e["id"] in assigned_ids]
    return {"emergencies": filtered}


# ── Rescue Teams & Live GPS Tracking ──────────────────────────────────────

@router.get("/teams")
async def list_real_teams(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    db = _db(request)
    teams = db.list_teams()
    if current_user["role"] == "rescue_team":
        teams = [t for t in teams if t["id"] == current_user.get("team_id")]
    return {"teams": teams}


@router.post("/teams", status_code=201)
async def register_real_team(
    payload: RealTeamCreateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator")),
):
    db = _db(request)
    try:
        team = db.register_team(
            team_name=payload.team_name,
            members=payload.members,
            vehicle_type=payload.vehicle_type,
            carrying_capacity=payload.carrying_capacity,
            available_resources=payload.available_resources,
            availability_status=payload.availability_status,
            latitude=payload.latitude,
            longitude=payload.longitude,
            gps_accuracy_m=payload.gps_accuracy_m,
            actor=current_user["username"],
            actor_role=current_user["role"],
        )
        created_account = None
        if payload.login_username and payload.login_password:
            created_account = db.register_user(
                username=payload.login_username,
                display_name=payload.team_name,
                password=payload.login_password,
                role="rescue_team",
                team_id=team["id"],
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    await _broadcast_real_ops(request, "team_registered")
    return {"team": team, "account": created_account}


@router.post("/teams/{team_id}/location")
async def post_real_team_location(
    team_id: str,
    payload: RealTeamLocationUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    if current_user["role"] == "rescue_team" and current_user.get("team_id") != team_id:
        raise HTTPException(
            status_code=403,
            detail="Rescue team accounts can only transmit GPS updates for their own team.",
        )
    db = _db(request)
    try:
        updated = db.update_team_location(
            team_id=team_id,
            latitude=payload.latitude,
            longitude=payload.longitude,
            accuracy_m=payload.accuracy_m,
            speed_mps=payload.speed_mps,
            heading_deg=payload.heading_deg,
            tracking_active=payload.tracking_active,
            source="browser_gps",
            actor=current_user["username"],
            actor_role=current_user["role"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    await _broadcast_real_ops(request, "team_location_updated")
    return {"team": updated}


@router.patch("/teams/{team_id}/tracking")
async def toggle_real_team_tracking(
    team_id: str,
    payload: RealTeamTrackingToggleRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    if current_user["role"] == "rescue_team" and current_user.get("team_id") != team_id:
        raise HTTPException(status_code=403, detail="Unauthorized team tracking update.")
    db = _db(request)
    try:
        updated = db.set_team_tracking_state(
            team_id=team_id,
            tracking_active=payload.tracking_active,
            actor=current_user["username"],
            actor_role=current_user["role"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    await _broadcast_real_ops(request, "team_tracking_toggled")
    return {"team": updated}


@router.patch("/teams/{team_id}/availability")
async def update_real_team_availability(
    team_id: str,
    payload: RealTeamAvailabilityRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    if current_user["role"] == "rescue_team" and current_user.get("team_id") != team_id:
        raise HTTPException(status_code=403, detail="Unauthorized team availability update.")
    db = _db(request)
    try:
        updated = db.update_team_availability(
            team_id=team_id,
            availability_status=payload.availability_status,
            actor=current_user["username"],
            actor_role=current_user["role"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await _broadcast_real_ops(request, "team_availability_updated")
    return {"team": updated}


# ── Supply Centres & Inventory ────────────────────────────────────────────

@router.get("/supply-centres")
async def list_real_supply_centres(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    return {"supply_centres": _db(request).list_supply_centres()}


@router.get("/inventory")
async def list_real_inventory(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    return {"inventory": _db(request).list_inventory()}


@router.post("/inventory/add", status_code=201)
async def add_real_inventory(
    payload: RealInventoryAddRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator")),
):
    db = _db(request)
    try:
        item = db.add_inventory_stock(
            supply_centre_id=payload.supply_centre_id,
            resource=payload.resource,
            quantity=payload.quantity,
            actor=current_user["username"],
            actor_role=current_user["role"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await _broadcast_real_ops(request, "inventory_updated")
    return {"item": item}


# ── Intelligent Matching, OSRM Routing & Mission Workflow ─────────────────

@router.get("/emergencies/{emergency_id}/recommendations")
async def get_real_team_recommendations(
    emergency_id: str,
    request: Request,
    current_user: dict = Depends(require_roles("operator")),
):
    db = _db(request)
    emergency = db.get_emergency(emergency_id)
    if not emergency:
        raise HTTPException(status_code=404, detail=f"Emergency '{emergency_id}' not found.")
    recommendations = recommend_teams_for_emergency(db, emergency)
    return {"emergency": emergency, "recommendations": recommendations}


@router.post("/routes/preview")
async def preview_real_road_route(
    payload: RealRoutePreviewRequest,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    waypoints: list[tuple[float, float]] = []
    for pair in payload.waypoints:
        if len(pair) != 2:
            raise HTTPException(status_code=400, detail="Each waypoint must be [latitude, longitude].")
        lat, lon = float(pair[0]), float(pair[1])
        waypoints.append((lat, lon))
    return await compute_road_route(waypoints)


@router.post("/missions/assign", status_code=201)
async def assign_real_mission(
    payload: RealMissionAssignRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator")),
):
    if not payload.operator_approved:
        raise HTTPException(
            status_code=400,
            detail="Explicit operator approval is required before dispatching a real rescue team.",
        )
    db = _db(request)
    emergency = db.get_emergency(payload.emergency_id)
    if not emergency:
        raise HTTPException(status_code=404, detail=f"Emergency '{payload.emergency_id}' not found.")
    team = db.get_team(payload.team_id)
    if not team:
        raise HTTPException(status_code=404, detail=f"Rescue team '{payload.team_id}' not found.")
    centres = {c["id"]: c for c in db.list_supply_centres()}
    centre = centres.get(payload.supply_centre_id)
    if not centre:
        raise HTTPException(status_code=404, detail=f"Supply centre '{payload.supply_centre_id}' not found.")

    waypoints: list[tuple[float, float]] = []
    if team["latitude"] is not None and team["longitude"] is not None:
        waypoints.append((float(team["latitude"]), float(team["longitude"])))
    waypoints.append((float(centre["latitude"]), float(centre["longitude"])))
    waypoints.append((float(emergency["latitude"]), float(emergency["longitude"])))
    route_result = await compute_road_route(waypoints)

    try:
        mission = db.create_mission(
            emergency_id=payload.emergency_id,
            team_id=payload.team_id,
            supply_centre_id=payload.supply_centre_id,
            assigned_quantity=payload.assigned_quantity,
            assigned_by=current_user["username"],
            route_result=route_result,
            notes=payload.notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    await _broadcast_real_ops(request, "mission_assigned")
    return {"mission": mission}


@router.get("/missions")
async def list_real_missions(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    db = _db(request)
    missions = db.list_missions()
    if current_user["role"] == "rescue_team":
        missions = [m for m in missions if m["team_id"] == current_user.get("team_id")]
    return {"missions": missions}


@router.patch("/missions/{mission_id}/status")
async def update_real_mission_status(
    mission_id: str,
    payload: RealMissionStatusUpdateRequest,
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    db = _db(request)
    try:
        mission = db.transition_mission_status(
            mission_id=mission_id,
            new_status=payload.status,
            actor=current_user["username"],
            actor_role=current_user["role"],
            actor_team_id=current_user.get("team_id"),
            notes=payload.notes,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    await _broadcast_real_ops(request, "mission_status_updated")
    return {"mission": mission}


@router.get("/state")
async def get_real_ops_state(
    request: Request,
    current_user: dict = Depends(require_roles("operator", "rescue_team")),
):
    db = _db(request)
    if current_user["role"] == "operator":
        return db.get_snapshot()

    # Scoped snapshot for rescue_team (protects other teams' private GPS locations)
    team_id = current_user.get("team_id")
    missions = [m for m in db.list_missions() if m["team_id"] == team_id]
    assigned_em_ids = {m["emergency_id"] for m in missions}
    return {
        "prototype_notice": "Academic Prototype Only — Scoped rescue-team Real Operations view.",
        "emergencies": [e for e in db.list_emergencies() if e["id"] in assigned_em_ids],
        "teams": [t for t in db.list_teams() if t["id"] == team_id],
        "supply_centres": db.list_supply_centres(),
        "inventory": db.list_inventory(),
        "missions": missions,
        "activity_logs": [
            log for log in db.list_activity_logs(40) if log["entity_id"] in ({team_id} | assigned_em_ids | {m["id"] for m in missions})
        ],
    }


@router.get("/analytics")
async def get_real_ops_analytics(
    request: Request,
    current_user: dict = Depends(require_roles("operator")),
):
    return _db(request).get_real_analytics()
