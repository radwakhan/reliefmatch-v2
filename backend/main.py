"""FastAPI application entry point for ReliefMatch autonomous disaster command center."""

from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

from backend.real_ops.auth import validate_auth_secret, verify_ws_token
from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.db_adapter import DatabaseUnavailableError
from backend.real_ops.rate_limit import (
    TokenRedactionFilter,
    is_production_env,
    is_trusted_proxy,
)
from backend.real_ops.ws_manager import RealOpsWSManager
from backend.routes import analytics, emergencies, knowledge, real_ops, resources, robotics, simulation
from backend.services.simulation_manager import SimulationManager

MAX_REQUEST_BODY_BYTES = 3 * 1024 * 1024
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"


def _install_log_redaction() -> None:
    redactor = TokenRedactionFilter()
    for name in ("", "uvicorn", "uvicorn.access", "uvicorn.error", "httpx"):
        lg = logging.getLogger(name)
        if not any(isinstance(f, TokenRedactionFilter) for f in lg.filters):
            lg.addFilter(redactor)


@asynccontextmanager
async def lifespan(app: FastAPI):
    _install_log_redaction()
    validate_auth_secret()

    manager = SimulationManager(default_scenario="Urban Earthquake", default_seed=202)
    app.state.sim_manager = manager
    app.state.real_ops_db = RealOpsDatabase()
    app.state.real_ops_ws = RealOpsWSManager()
    await manager.startup()
    try:
        yield
    finally:
        await manager.shutdown()
        app.state.real_ops_db.close()


app = FastAPI(
    title="ReliefMatch Autonomous Command Center API",
    version="2.1.0",
    lifespan=lifespan,
)

_extra_origins = [
    o.strip()
    for o in os.getenv("CORS_ALLOW_ORIGINS", "").split(",")
    if o.strip()
]

_dev_origins = (
    []
    if is_production_env()
    else [
        "http://localhost:5173",
        "https://localhost:5173",
        "http://127.0.0.1:5173",
        "https://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[*_dev_origins, *_extra_origins],
    allow_origin_regex=(
        None
        if is_production_env()
        else r"^https?://(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_and_payload_middleware(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request payload exceeds 3 MB limit."},
                )
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy", "geolocation=(self), camera=(), microphone=()"
    )
    peer = request.client.host if request.client and request.client.host else None
    forwarded_proto = (
        request.headers.get("x-forwarded-proto", "")
        if (os.getenv("RELIEF_TRUST_PROXY", "true").strip().lower() in ("1", "true", "yes") and is_trusted_proxy(peer))
        else ""
    )
    proto = (forwarded_proto or request.url.scheme or "").lower()
    if proto == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


app.include_router(simulation.router)
app.include_router(robotics.router)
app.include_router(emergencies.router)
app.include_router(resources.router)
app.include_router(analytics.router)
app.include_router(knowledge.router)
app.include_router(real_ops.router)


@app.exception_handler(DatabaseUnavailableError)
async def database_unavailable_handler(request: Request, exc: DatabaseUnavailableError):
    del request
    return JSONResponse(
        status_code=503,
        content={"detail": str(exc), "code": "database_unavailable"},
        headers={"Retry-After": "3"},
    )


@app.get("/api/health")
async def health():
    # Intentionally does NOT query Neon/PostgreSQL so Render's periodic health checks allow autosuspend.
    db = getattr(app.state, "real_ops_db", None)
    return {
        "status": "ok",
        "service": "ReliefMatch Command Center API",
        "database_backend": db.db_backend if db else "unknown",
    }


@app.get("/api/health/db")
async def health_db():
    """On-demand database connectivity check (not for continuous polling)."""
    db = getattr(app.state, "real_ops_db", None)
    if not db:
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "detail": "Database not initialized."},
        )
    db.ping()
    return {
        "status": "ok",
        "database_backend": db.db_backend,
    }


@app.websocket("/ws/real-ops")
async def real_ops_ws(websocket: WebSocket):
    claims = verify_ws_token(websocket)
    if not claims or claims.get("role") not in ("operator", "rescue_team"):
        await websocket.close(code=4401)
        return

    ws_manager: RealOpsWSManager = websocket.app.state.real_ops_ws
    db: RealOpsDatabase = websocket.app.state.real_ops_db
    await ws_manager.connect(websocket, claims)
    try:
        initial = ws_manager.build_scoped_snapshot(db, claims)
        await websocket.send_json({"event": "connected", "data": initial})
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)


@app.websocket("/ws/simulation")
async def simulation_ws(websocket: WebSocket):
    claims = verify_ws_token(websocket)
    if not claims or claims.get("role") != "operator":
        await websocket.close(code=4401)
        return

    manager: SimulationManager = websocket.app.state.sim_manager
    await manager.register_ws(websocket)
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        manager.unregister_ws(websocket)
    except Exception:
        manager.unregister_ws(websocket)


# Serve built React SPA when `frontend/dist` is present (e.g. Docker / production)
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="frontend_assets")


@app.get("/{full_path:path}", include_in_schema=False)
async def serve_spa(full_path: str):
    if full_path.startswith(("api/", "ws/")) or full_path in ("api", "ws"):
        raise HTTPException(status_code=404, detail="Not Found")

    if not FRONTEND_DIST.is_dir():
        raise HTTPException(status_code=404, detail="Frontend bundle not built.")

    dist_root = FRONTEND_DIST.resolve()
    if full_path:
        candidate = (dist_root / full_path).resolve()
        if candidate.is_relative_to(dist_root) and candidate.is_file():
            return FileResponse(str(candidate))

    index_file = dist_root / "index.html"
    if not index_file.is_file():
        raise HTTPException(status_code=404, detail="Frontend index.html missing.")
    return FileResponse(str(index_file))
