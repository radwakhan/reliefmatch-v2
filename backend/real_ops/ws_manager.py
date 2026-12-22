from __future__ import annotations

import logging
from typing import Any

from fastapi import WebSocket

from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.db_adapter import DatabaseUnavailableError

logger = logging.getLogger(__name__)


class RealOpsWSManager:
    """Manages authenticated, role-scoped WebSocket broadcasts for Real Operations."""

    def __init__(self) -> None:
        self._clients: dict[WebSocket, dict[str, Any]] = {}

    async def connect(self, websocket: WebSocket, claims: dict[str, Any]) -> None:
        await websocket.accept()
        self._clients[websocket] = claims

    def disconnect(self, websocket: WebSocket) -> None:
        self._clients.pop(websocket, None)

    @staticmethod
    def build_scoped_snapshot(db: RealOpsDatabase, claims: dict[str, Any]) -> dict[str, Any]:
        if claims.get("role") == "operator":
            return db.get_snapshot()

        team_id = claims.get("team_id")
        missions = [m for m in db.list_missions() if m["team_id"] == team_id]
        assigned_em_ids = {m["emergency_id"] for m in missions}
        mission_ids = {m["id"] for m in missions}
        return {
            "prototype_notice": "Academic Prototype Only — Scoped rescue-team Real Operations view.",
            "emergencies": [e for e in db.list_emergencies() if e["id"] in assigned_em_ids],
            "teams": [t for t in db.list_teams() if t["id"] == team_id],
            "supply_centres": db.list_supply_centres(),
            "inventory": db.list_inventory(),
            "missions": missions,
            "activity_logs": [
                log
                for log in db.list_activity_logs(40)
                if log["entity_id"] in ({team_id} | assigned_em_ids | mission_ids)
            ],
        }

    async def broadcast_from_db(self, event_type: str, db: RealOpsDatabase) -> None:
        if not self._clients:
            return
        full_snapshot = None
        dead: list[WebSocket] = []
        for ws, claims in list(self._clients.items()):
            try:
                if claims.get("role") == "operator":
                    if full_snapshot is None:
                        full_snapshot = db.get_snapshot()
                    payload = full_snapshot
                else:
                    payload = self.build_scoped_snapshot(db, claims)
                await ws.send_json({"event": event_type, "data": payload})
            except DatabaseUnavailableError:
                logger.warning("Skipping Real Ops WebSocket broadcast '%s': database temporarily unavailable.", event_type)
                return
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)
