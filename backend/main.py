"""FastAPI application entry point for ReliefMatch autonomous disaster command center."""

from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

from backend.real_ops.auth import verify_ws_token
from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.ws_manager import RealOpsWSManager
from backend.routes import analytics, emergencies, knowledge, real_ops, resources, robotics, simulation
from backend.services.simulation_manager import SimulationManager


@asynccontextmanager
async def lifespan(app: FastAPI):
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
    version="2.0.0",
    lifespan=lifespan,
)

_extra_origins = [
    o.strip()
    for o in os.getenv("CORS_ALLOW_ORIGINS", "").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "https://localhost:5173",
        "http://127.0.0.1:5173",
        "https://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        *_extra_origins,
    ],
    allow_origin_regex=r"^https?://(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(simulation.router)
app.include_router(robotics.router)
app.include_router(emergencies.router)
app.include_router(resources.router)
app.include_router(analytics.router)
app.include_router(knowledge.router)
app.include_router(real_ops.router)


@app.get("/api/health")
async def health():
    db = getattr(app.state, "real_ops_db", None)
    return {
        "status": "ok",
        "service": "ReliefMatch Command Center API",
        "database_backend": db.db_backend if db else "unknown",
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
            # Keep connection alive and handle optional ping messages
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        manager.unregister_ws(websocket)
    except Exception:
        manager.unregister_ws(websocket)
