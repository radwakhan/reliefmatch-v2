"""Pydantic request and response schemas for the ReliefMatch FastAPI backend."""

from __future__ import annotations

import math
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator


class ScenarioRequest(BaseModel):
    scenario_name: Literal["Flash Flood", "Urban Earthquake", "Cyclone"] = "Urban Earthquake"
    seed: Optional[int] = Field(default=None, ge=0, le=999999)


class SpeedRequest(BaseModel):
    speed_hz: float = Field(..., ge=0.5, le=10.0)


class StepRequest(BaseModel):
    ticks: int = Field(default=1, ge=1, le=50)


class CoordinateRequest(BaseModel):
    x: int = Field(..., ge=0, le=64)
    y: int = Field(..., ge=0, le=64)


class InjectEmergencyRequest(BaseModel):
    x: Optional[int] = Field(default=None, ge=0, le=64)
    y: Optional[int] = Field(default=None, ge=0, le=64)
    emergency: str = Field(default="Flood", min_length=1, max_length=60)
    location: str = Field(default="Sector-X", min_length=1, max_length=80)
    description: str = Field(..., min_length=3, max_length=1000)
    resource: str = Field(default="Drinking Water", min_length=1, max_length=80)
    quantity: int = Field(..., ge=1, le=100000)
    priority: Optional[Literal["Critical", "High", "Medium", "Low"]] = None


class EmergencySubmissionRequest(BaseModel):
    emergency: str = Field(..., min_length=1, max_length=60)
    location: str = Field(..., min_length=1, max_length=80)
    description: str = Field(..., min_length=3, max_length=1000)
    resource: str = Field(..., min_length=1, max_length=80)
    quantity: int = Field(..., ge=1, le=100000)
    auto_dispatch: bool = False


class PriorityAssessRequest(BaseModel):
    emergency: str = Field(..., min_length=1, max_length=60)
    description: str = Field(default="", max_length=1000)
    resource: str = Field(default="", max_length=80)
    quantity: int = Field(default=0, ge=0, le=100000)


class MessageClassifyRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


class DispatchRequestsPayload(BaseModel):
    request_ids: list[str] = Field(default_factory=list)


class InventoryUpsertRequest(BaseModel):
    resource: str = Field(..., min_length=1, max_length=80)
    location: str = Field(..., min_length=1, max_length=80)
    quantity: int = Field(..., ge=1, le=100000)


class InventoryAdjustRequest(BaseModel):
    resource: str = Field(..., min_length=1, max_length=80)
    location: str = Field(..., min_length=1, max_length=80)
    available: int = Field(..., ge=0, le=100000)


class KnowledgeAskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1000)
    top_k: int = Field(default=5, ge=1, le=10)


class ApiStatusResponse(BaseModel):
    ok: bool = True
    message: str
    data: Optional[dict[str, Any]] = None


# ── Real Operations Schemas ───────────────────────────────────────────────

class RealLoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)


class RealRegisterRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    display_name: str = Field(..., min_length=2, max_length=80)
    password: str = Field(..., min_length=6, max_length=128)
    role: Literal["operator", "rescue_team", "reporter"] = "reporter"
    team_id: Optional[str] = Field(default=None, max_length=40)


class RealEmergencySubmitRequest(BaseModel):
    reporter_name: str = Field(..., min_length=2, max_length=80)
    emergency_type: str = Field(..., min_length=2, max_length=60)
    location_label: str = Field(..., min_length=2, max_length=120)
    description: str = Field(..., min_length=5, max_length=1500)
    resource: str = Field(..., min_length=2, max_length=80)
    quantity: int = Field(..., ge=1, le=100000)
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    location_source: Literal["gps", "map_click", "manual"] = "map_click"

    @field_validator("latitude", "longitude")
    @classmethod
    def _validate_finite_coords(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("Coordinate must be a finite number.")
        return v


class RealTeamCreateRequest(BaseModel):
    team_name: str = Field(..., min_length=2, max_length=80)
    members: list[str] = Field(default_factory=list, max_length=20)
    vehicle_type: str = Field(..., min_length=2, max_length=80)
    carrying_capacity: int = Field(..., ge=1, le=100000)
    available_resources: list[str] = Field(default_factory=list, max_length=30)
    availability_status: Literal["Available", "Busy", "Offline"] = "Available"
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    gps_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=50000.0)
    login_username: Optional[str] = Field(default=None, min_length=2, max_length=60)
    login_password: Optional[str] = Field(default=None, min_length=6, max_length=128)


class RealTeamLocationUpdateRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=50000.0)
    speed_mps: Optional[float] = Field(default=None, ge=0.0, le=200.0)
    heading_deg: Optional[float] = Field(default=None, ge=0.0, le=360.0)
    tracking_active: bool = True

    @field_validator("latitude", "longitude", "accuracy_m", "speed_mps", "heading_deg")
    @classmethod
    def _validate_finite_telemetry(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not math.isfinite(v):
            raise ValueError("Telemetry value must be finite.")
        return v


class RealTeamTrackingToggleRequest(BaseModel):
    tracking_active: bool


class RealTeamAvailabilityRequest(BaseModel):
    availability_status: Literal["Available", "Busy", "Offline"]


class RealInventoryAddRequest(BaseModel):
    supply_centre_id: str = Field(..., min_length=2, max_length=40)
    resource: str = Field(..., min_length=2, max_length=80)
    quantity: int = Field(..., ge=1, le=100000)


class RealMissionAssignRequest(BaseModel):
    emergency_id: str = Field(..., min_length=2, max_length=40)
    team_id: str = Field(..., min_length=2, max_length=40)
    supply_centre_id: str = Field(..., min_length=2, max_length=40)
    assigned_quantity: Optional[int] = Field(default=None, ge=1, le=100000)
    operator_approved: bool = True
    notes: Optional[str] = Field(default=None, max_length=500)


class RealMissionStatusUpdateRequest(BaseModel):
    status: Literal[
        "Accepted",
        "Collecting Supplies",
        "En Route",
        "Delivered",
        "Cancelled",
    ]
    notes: Optional[str] = Field(default=None, max_length=500)


class RealRoutePreviewRequest(BaseModel):
    waypoints: list[list[float]] = Field(..., min_length=2, max_length=5)
