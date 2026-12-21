from __future__ import annotations

import json
import math
import os
import secrets
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from backend.real_ops.auth import hash_password

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "real_ops.db"

MISSION_STATUSES = (
    "Assigned",
    "Accepted",
    "Collecting Supplies",
    "En Route",
    "Delivered",
    "Cancelled",
)

ALLOWED_MISSION_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "Assigned": ("Accepted", "Cancelled"),
    "Accepted": ("Collecting Supplies", "En Route", "Cancelled"),
    "Collecting Supplies": ("En Route", "Cancelled"),
    "En Route": ("Delivered", "Cancelled"),
    "Delivered": (),
    "Cancelled": (),
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometers between two WGS84 points."""
    r = 6371.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


class RealOpsDatabase:
    """Thread-safe SQLite repository for Real Operations mode (strictly isolated from simulation)."""

    def __init__(self, db_path: Optional[str | Path] = None) -> None:
        resolved = db_path or os.getenv("REAL_OPS_DB_PATH") or DEFAULT_DB_PATH
        self.db_path = Path(resolved)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()
        self._seed_defaults()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        return conn

    def _init_schema(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS users (
                        id TEXT PRIMARY KEY,
                        username TEXT UNIQUE NOT NULL,
                        display_name TEXT NOT NULL,
                        password_hash TEXT NOT NULL,
                        role TEXT NOT NULL CHECK (role IN ('operator', 'rescue_team', 'reporter')),
                        team_id TEXT,
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS supply_centres (
                        id TEXT PRIMARY KEY,
                        name TEXT UNIQUE NOT NULL,
                        address TEXT NOT NULL,
                        latitude REAL NOT NULL,
                        longitude REAL NOT NULL,
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS inventory_items (
                        id TEXT PRIMARY KEY,
                        supply_centre_id TEXT NOT NULL REFERENCES supply_centres(id) ON DELETE CASCADE,
                        resource TEXT NOT NULL,
                        available INTEGER NOT NULL CHECK (available >= 0),
                        reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
                        delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered >= 0),
                        updated_at TEXT NOT NULL,
                        UNIQUE (supply_centre_id, resource)
                    );

                    CREATE TABLE IF NOT EXISTS rescue_teams (
                        id TEXT PRIMARY KEY,
                        team_name TEXT UNIQUE NOT NULL,
                        members_json TEXT NOT NULL,
                        vehicle_type TEXT NOT NULL,
                        carrying_capacity INTEGER NOT NULL CHECK (carrying_capacity > 0),
                        available_resources_json TEXT NOT NULL,
                        availability_status TEXT NOT NULL CHECK (availability_status IN ('Available', 'Busy', 'Offline')),
                        latitude REAL,
                        longitude REAL,
                        gps_accuracy_m REAL,
                        last_location_at TEXT,
                        tracking_active INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS emergency_requests (
                        id TEXT PRIMARY KEY,
                        reporter_name TEXT NOT NULL,
                        reporter_user_id TEXT,
                        emergency_type TEXT NOT NULL,
                        location_label TEXT NOT NULL,
                        description TEXT NOT NULL,
                        resource TEXT NOT NULL,
                        quantity INTEGER NOT NULL CHECK (quantity > 0),
                        delivered_quantity INTEGER NOT NULL DEFAULT 0 CHECK (delivered_quantity >= 0),
                        latitude REAL NOT NULL,
                        longitude REAL NOT NULL,
                        location_source TEXT NOT NULL DEFAULT 'map_click',
                        priority TEXT NOT NULL,
                        ai_reasons_json TEXT NOT NULL,
                        ml_category TEXT,
                        ml_confidence REAL,
                        status TEXT NOT NULL CHECK (
                            status IN (
                                'Pending',
                                'Assigned',
                                'Accepted',
                                'Collecting Supplies',
                                'En Route',
                                'Delivered',
                                'Cancelled'
                            )
                        ),
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS missions (
                        id TEXT PRIMARY KEY,
                        emergency_id TEXT NOT NULL REFERENCES emergency_requests(id) ON DELETE CASCADE,
                        team_id TEXT NOT NULL REFERENCES rescue_teams(id) ON DELETE CASCADE,
                        supply_centre_id TEXT NOT NULL REFERENCES supply_centres(id),
                        resource TEXT NOT NULL,
                        assigned_quantity INTEGER NOT NULL CHECK (assigned_quantity > 0),
                        status TEXT NOT NULL CHECK (
                            status IN ('Assigned', 'Accepted', 'Collecting Supplies', 'En Route', 'Delivered', 'Cancelled')
                        ),
                        assigned_by TEXT NOT NULL,
                        operator_approved INTEGER NOT NULL DEFAULT 1,
                        route_geojson TEXT,
                        route_distance_m REAL,
                        route_duration_s REAL,
                        route_fallback INTEGER NOT NULL DEFAULT 0,
                        route_disclaimer TEXT NOT NULL,
                        inventory_deducted INTEGER NOT NULL DEFAULT 0,
                        inventory_released INTEGER NOT NULL DEFAULT 0,
                        notes TEXT,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        delivered_at TEXT
                    );

                    CREATE TABLE IF NOT EXISTS location_updates (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        team_id TEXT NOT NULL REFERENCES rescue_teams(id) ON DELETE CASCADE,
                        latitude REAL NOT NULL,
                        longitude REAL NOT NULL,
                        accuracy_m REAL,
                        speed_mps REAL,
                        heading_deg REAL,
                        source TEXT NOT NULL DEFAULT 'browser_gps',
                        recorded_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS activity_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        actor TEXT NOT NULL,
                        actor_role TEXT NOT NULL,
                        event_type TEXT NOT NULL,
                        entity_type TEXT NOT NULL,
                        entity_id TEXT NOT NULL,
                        message TEXT NOT NULL,
                        details_json TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );
                    """
                )
                conn.commit()
                # Safe additive schema migrations for existing SQLite databases
                for tbl in ("users", "rescue_teams", "emergency_requests"):
                    cols = {r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
                    if "is_demo" not in cols:
                        conn.execute(f"ALTER TABLE {tbl} ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0")
                conn.commit()
            finally:
                conn.close()

    def _seed_defaults(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                now = utc_now_iso()
                centres_count = conn.execute("SELECT COUNT(*) FROM supply_centres").fetchone()[0]
                if centres_count == 0:
                    centres = [
                        ("SC-IND", "Indirapuram Relief Hub", "Habitat Centre Rd, Indirapuram, Ghaziabad", 28.6415, 77.3714),
                        ("SC-VAI", "Vaishali Central Depot", "Sector 4 Metro Corridor, Vaishali, Ghaziabad", 28.6498, 77.3398),
                        ("SC-RN", "Raj Nagar Supply Station", "Raj Nagar District Centre, Ghaziabad", 28.6746, 77.4426),
                    ]
                    for cid, name, addr, lat, lon in centres:
                        conn.execute(
                            "INSERT INTO supply_centres (id, name, address, latitude, longitude, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                            (cid, name, addr, lat, lon, now),
                        )

                    stock_matrix = {
                        "SC-IND": {
                            "Drinking Water": 600,
                            "Medical Kits": 140,
                            "Food Packets": 450,
                            "Blankets": 200,
                            "Rescue Boat Fuel": 90,
                            "Portable Generators": 25,
                        },
                        "SC-VAI": {
                            "Drinking Water": 420,
                            "Medical Kits": 180,
                            "Food Packets": 320,
                            "Blankets": 260,
                            "Rescue Boat Fuel": 70,
                            "Portable Generators": 18,
                        },
                        "SC-RN": {
                            "Drinking Water": 500,
                            "Medical Kits": 110,
                            "Food Packets": 380,
                            "Blankets": 180,
                            "Rescue Boat Fuel": 50,
                            "Portable Generators": 22,
                        },
                    }
                    for cid, items in stock_matrix.items():
                        for res, qty in items.items():
                            conn.execute(
                                """
                                INSERT INTO inventory_items (id, supply_centre_id, resource, available, reserved, delivered, updated_at)
                                VALUES (?, ?, ?, ?, 0, 0, ?)
                                """,
                                (f"INV-{uuid.uuid4().hex[:8].upper()}", cid, res, qty, now),
                            )

                # Explicit opt-in for development/test demo accounts only (disabled by default in production)
                seed_demo = os.getenv("RELIEF_SEED_DEMO_ACCOUNTS", "").strip().lower() in ("1", "true", "yes")
                if seed_demo:
                    teams_count = conn.execute("SELECT COUNT(*) FROM rescue_teams").fetchone()[0]
                    if teams_count == 0:
                        demo_teams = [
                            (
                                "TEAM-ALPHA",
                                "Alpha Rapid Response",
                                json.dumps(["A. Sharma", "R. Verma", "N. Singh"]),
                                "4x4 Rescue Van",
                                120,
                                json.dumps(["Drinking Water", "Medical Kits", "Food Packets", "Blankets"]),
                                "Available",
                            ),
                            (
                                "TEAM-BRAVO",
                                "Bravo Heavy Logistics",
                                json.dumps(["K. Patel", "S. Yadav", "M. Khan", "V. Nair"]),
                                "Heavy Relief Truck",
                                350,
                                json.dumps(["Drinking Water", "Food Packets", "Portable Generators", "Blankets", "Rescue Boat Fuel"]),
                                "Available",
                            ),
                        ]
                        for tid, tname, members, veh, cap, res_list, avail in demo_teams:
                            conn.execute(
                                """
                                INSERT INTO rescue_teams (
                                    id, team_name, members_json, vehicle_type, carrying_capacity,
                                    available_resources_json, availability_status,
                                    latitude, longitude, gps_accuracy_m, last_location_at, tracking_active,
                                    created_at, updated_at, is_demo
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, 1)
                                """,
                                (tid, tname, members, veh, cap, res_list, avail, now, now),
                            )

                    users_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
                    if users_count == 0:
                        demo_users = [
                            ("USR-OP1", "operator1", "Command Operator", "ReliefOps@2026", "operator", None),
                            ("USR-TM1", "team_alpha", "Alpha Rapid Response", "RescueTeam@2026", "rescue_team", "TEAM-ALPHA"),
                            ("USR-TM2", "team_bravo", "Bravo Heavy Logistics", "RescueTeam@2026", "rescue_team", "TEAM-BRAVO"),
                            ("USR-RP1", "reporter1", "Field Citizen Reporter", "Reporter@2026", "reporter", None),
                        ]
                        for uid, uname, dname, pwd, role, tid in demo_users:
                            conn.execute(
                                """
                                INSERT INTO users (id, username, display_name, password_hash, role, team_id, created_at, is_demo)
                                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
                                """,
                                (uid, uname, dname, hash_password(pwd), role, tid, now),
                            )

                # Controlled environment-based initial operator provisioning (no hardcoded passwords in code)
                boot_user = os.getenv("RELIEF_BOOTSTRAP_OPERATOR_USER", "").strip()
                boot_pass = os.getenv("RELIEF_BOOTSTRAP_OPERATOR_PASSWORD", "")
                if boot_user and boot_pass:
                    existing_boot = conn.execute(
                        "SELECT id FROM users WHERE username = ?", (boot_user,)
                    ).fetchone()
                    if not existing_boot:
                        conn.execute(
                            """
                            INSERT INTO users (id, username, display_name, password_hash, role, team_id, created_at, is_demo)
                            VALUES (?, ?, ?, ?, 'operator', NULL, ?, 0)
                            """,
                            (f"USR-{secrets.token_hex(4).upper()}", boot_user, f"Operator ({boot_user})", hash_password(boot_pass), now),
                        )

                conn.commit()
            finally:
                conn.close()

    def _log(
        self,
        conn: sqlite3.Connection,
        *,
        actor: str,
        actor_role: str,
        event_type: str,
        entity_type: str,
        entity_id: str,
        message: str,
        details: Optional[dict[str, Any]] = None,
    ) -> None:
        conn.execute(
            """
            INSERT INTO activity_logs (actor, actor_role, event_type, entity_type, entity_id, message, details_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                actor,
                actor_role,
                event_type,
                entity_type,
                entity_id,
                message,
                json.dumps(details or {}),
                utc_now_iso(),
            ),
        )

    # ── Users & Auth ──────────────────────────────────────────────────────
    def authenticate_user(self, username: str, password: str) -> Optional[dict[str, Any]]:
        from backend.real_ops.auth import verify_password

        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT * FROM users WHERE username = ?", (username.strip(),)
                ).fetchone()
                if not row or not verify_password(password, row["password_hash"]):
                    return None
                return {
                    "id": row["id"],
                    "username": row["username"],
                    "display_name": row["display_name"],
                    "role": row["role"],
                    "team_id": row["team_id"],
                }
            finally:
                conn.close()

    def register_user(
        self,
        *,
        username: str,
        display_name: str,
        password: str,
        role: str,
        team_id: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                existing = conn.execute(
                    "SELECT id FROM users WHERE username = ?", (username.strip(),)
                ).fetchone()
                if existing:
                    raise ValueError(f"Username '{username}' already exists.")
                if team_id:
                    team = conn.execute(
                        "SELECT id FROM rescue_teams WHERE id = ?", (team_id,)
                    ).fetchone()
                    if not team:
                        raise ValueError(f"Rescue team '{team_id}' not found.")

                uid = f"USR-{uuid.uuid4().hex[:8].upper()}"
                now = utc_now_iso()
                conn.execute(
                    """
                    INSERT INTO users (id, username, display_name, password_hash, role, team_id, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (uid, username.strip(), display_name.strip(), hash_password(password), role, team_id, now),
                )
                self._log(
                    conn,
                    actor=username.strip(),
                    actor_role=role,
                    event_type="user_registered",
                    entity_type="user",
                    entity_id=uid,
                    message=f"Registered {role} account '{username.strip()}'",
                )
                conn.commit()
                return {
                    "id": uid,
                    "username": username.strip(),
                    "display_name": display_name.strip(),
                    "role": role,
                    "team_id": team_id,
                }
            finally:
                conn.close()

    def get_user(self, user_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT id, username, display_name, role, team_id, created_at FROM users WHERE id = ?",
                    (user_id,),
                ).fetchone()
                return dict(row) if row else None
            finally:
                conn.close()

    # ── Supply Centres & Inventory ────────────────────────────────────────
    def list_supply_centres(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute("SELECT * FROM supply_centres ORDER BY name").fetchall()
                return [dict(r) for r in rows]
            finally:
                conn.close()

    def list_inventory(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT i.id, i.supply_centre_id, s.name AS supply_centre_name,
                           s.latitude, s.longitude, i.resource, i.available,
                           i.reserved, i.delivered, i.updated_at
                    FROM inventory_items i
                    JOIN supply_centres s ON s.id = i.supply_centre_id
                    ORDER BY s.name, i.resource
                    """
                ).fetchall()
                return [dict(r) for r in rows]
            finally:
                conn.close()

    def add_inventory_stock(
        self,
        *,
        supply_centre_id: str,
        resource: str,
        quantity: int,
        actor: str,
        actor_role: str,
    ) -> dict[str, Any]:
        if quantity <= 0:
            raise ValueError("Quantity must be positive.")
        with self._lock:
            conn = self._connect()
            try:
                centre = conn.execute(
                    "SELECT * FROM supply_centres WHERE id = ?", (supply_centre_id,)
                ).fetchone()
                if not centre:
                    raise ValueError(f"Supply centre '{supply_centre_id}' not found.")

                now = utc_now_iso()
                existing = conn.execute(
                    "SELECT * FROM inventory_items WHERE supply_centre_id = ? AND resource = ?",
                    (supply_centre_id, resource.strip()),
                ).fetchone()
                if existing:
                    conn.execute(
                        "UPDATE inventory_items SET available = available + ?, updated_at = ? WHERE id = ?",
                        (quantity, now, existing["id"]),
                    )
                    item_id = existing["id"]
                else:
                    item_id = f"INV-{uuid.uuid4().hex[:8].upper()}"
                    conn.execute(
                        """
                        INSERT INTO inventory_items (id, supply_centre_id, resource, available, reserved, delivered, updated_at)
                        VALUES (?, ?, ?, ?, 0, 0, ?)
                        """,
                        (item_id, supply_centre_id, resource.strip(), quantity, now),
                    )
                self._log(
                    conn,
                    actor=actor,
                    actor_role=actor_role,
                    event_type="inventory_added",
                    entity_type="inventory",
                    entity_id=item_id,
                    message=f"Added {quantity} {resource.strip()} to {centre['name']}",
                    details={"supply_centre_id": supply_centre_id, "resource": resource.strip(), "quantity": quantity},
                )
                conn.commit()
                updated = conn.execute(
                    """
                    SELECT i.*, s.name AS supply_centre_name
                    FROM inventory_items i JOIN supply_centres s ON s.id = i.supply_centre_id
                    WHERE i.id = ?
                    """,
                    (item_id,),
                ).fetchone()
                return dict(updated)
            finally:
                conn.close()

    # ── Rescue Teams & Live GPS ───────────────────────────────────────────
    def _row_to_team(self, row: sqlite3.Row) -> dict[str, Any]:
        last_at = row["last_location_at"]
        gps_age_seconds: Optional[float] = None
        gps_status = "No GPS Fix"
        if last_at:
            try:
                dt = datetime.fromisoformat(last_at)
                gps_age_seconds = max(0.0, (datetime.now(timezone.utc) - dt).total_seconds())
                if gps_age_seconds <= 60:
                    gps_status = "Live"
                elif gps_age_seconds <= 180:
                    gps_status = "Stale"
                else:
                    gps_status = "Outdated"
            except ValueError:
                gps_status = "Unknown"

        return {
            "id": row["id"],
            "team_name": row["team_name"],
            "members": json.loads(row["members_json"]),
            "vehicle_type": row["vehicle_type"],
            "carrying_capacity": row["carrying_capacity"],
            "available_resources": json.loads(row["available_resources_json"]),
            "availability_status": row["availability_status"],
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "gps_accuracy_m": row["gps_accuracy_m"],
            "last_location_at": last_at,
            "gps_age_seconds": round(gps_age_seconds, 1) if gps_age_seconds is not None else None,
            "gps_status": gps_status,
            "tracking_active": bool(row["tracking_active"]),
            "is_demo": bool(row["is_demo"]) if "is_demo" in row.keys() else False,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_teams(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute("SELECT * FROM rescue_teams ORDER BY team_name").fetchall()
                return [self._row_to_team(r) for r in rows]
            finally:
                conn.close()

    def get_team(self, team_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT * FROM rescue_teams WHERE id = ?", (team_id,)).fetchone()
                return self._row_to_team(row) if row else None
            finally:
                conn.close()

    def register_team(
        self,
        *,
        team_name: str,
        members: list[str],
        vehicle_type: str,
        carrying_capacity: int,
        available_resources: list[str],
        availability_status: str = "Available",
        latitude: Optional[float] = None,
        longitude: Optional[float] = None,
        gps_accuracy_m: Optional[float] = None,
        actor: str,
        actor_role: str,
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                dup = conn.execute(
                    "SELECT id FROM rescue_teams WHERE LOWER(team_name) = LOWER(?)",
                    (team_name.strip(),),
                ).fetchone()
                if dup:
                    raise ValueError(f"Rescue team '{team_name.strip()}' already exists.")

                tid = f"TEAM-{uuid.uuid4().hex[:6].upper()}"
                now = utc_now_iso()
                has_coords = latitude is not None and longitude is not None
                conn.execute(
                    """
                    INSERT INTO rescue_teams (
                        id, team_name, members_json, vehicle_type, carrying_capacity,
                        available_resources_json, availability_status,
                        latitude, longitude, gps_accuracy_m, last_location_at, tracking_active,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tid,
                        team_name.strip(),
                        json.dumps([m.strip() for m in members if m.strip()]),
                        vehicle_type.strip(),
                        carrying_capacity,
                        json.dumps([r.strip() for r in available_resources if r.strip()]),
                        availability_status,
                        latitude if has_coords else None,
                        longitude if has_coords else None,
                        gps_accuracy_m if has_coords else None,
                        now if has_coords else None,
                        0,
                        now,
                        now,
                    ),
                )
                self._log(
                    conn,
                    actor=actor,
                    actor_role=actor_role,
                    event_type="team_registered",
                    entity_type="team",
                    entity_id=tid,
                    message=f"Registered rescue team '{team_name.strip()}' ({vehicle_type.strip()}, capacity {carrying_capacity})",
                )
                conn.commit()
                return self.get_team(tid)  # type: ignore[return-value]
            finally:
                conn.close()

    def update_team_location(
        self,
        *,
        team_id: str,
        latitude: float,
        longitude: float,
        accuracy_m: Optional[float],
        speed_mps: Optional[float] = None,
        heading_deg: Optional[float] = None,
        tracking_active: bool = True,
        source: str = "browser_gps",
        actor: str,
        actor_role: str,
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT id, team_name FROM rescue_teams WHERE id = ?", (team_id,)).fetchone()
                if not row:
                    raise ValueError(f"Rescue team '{team_id}' not found.")

                now = utc_now_iso()
                conn.execute(
                    """
                    UPDATE rescue_teams
                    SET latitude = ?, longitude = ?, gps_accuracy_m = ?,
                        last_location_at = ?, tracking_active = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (latitude, longitude, accuracy_m, now, 1 if tracking_active else 0, now, team_id),
                )
                conn.execute(
                    """
                    INSERT INTO location_updates (team_id, latitude, longitude, accuracy_m, speed_mps, heading_deg, source, recorded_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (team_id, latitude, longitude, accuracy_m, speed_mps, heading_deg, source, now),
                )
                conn.commit()
                return self.get_team(team_id)  # type: ignore[return-value]
            finally:
                conn.close()

    def set_team_tracking_state(self, *, team_id: str, tracking_active: bool, actor: str, actor_role: str) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT id, team_name FROM rescue_teams WHERE id = ?", (team_id,)).fetchone()
                if not row:
                    raise ValueError(f"Rescue team '{team_id}' not found.")
                now = utc_now_iso()
                conn.execute(
                    "UPDATE rescue_teams SET tracking_active = ?, updated_at = ? WHERE id = ?",
                    (1 if tracking_active else 0, now, team_id),
                )
                self._log(
                    conn,
                    actor=actor,
                    actor_role=actor_role,
                    event_type="gps_tracking_state",
                    entity_type="team",
                    entity_id=team_id,
                    message=f"{row['team_name']} GPS live tracking {'started' if tracking_active else 'stopped'}",
                )
                conn.commit()
                return self.get_team(team_id)  # type: ignore[return-value]
            finally:
                conn.close()

    def update_team_availability(
        self,
        *,
        team_id: str,
        availability_status: str,
        actor: str,
        actor_role: str,
    ) -> dict[str, Any]:
        if availability_status not in ("Available", "Busy", "Offline"):
            raise ValueError("Invalid availability status.")
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT id, team_name FROM rescue_teams WHERE id = ?", (team_id,)).fetchone()
                if not row:
                    raise ValueError(f"Rescue team '{team_id}' not found.")
                now = utc_now_iso()
                conn.execute(
                    "UPDATE rescue_teams SET availability_status = ?, updated_at = ? WHERE id = ?",
                    (availability_status, now, team_id),
                )
                self._log(
                    conn,
                    actor=actor,
                    actor_role=actor_role,
                    event_type="team_availability_changed",
                    entity_type="team",
                    entity_id=team_id,
                    message=f"{row['team_name']} marked {availability_status}",
                )
                conn.commit()
                return self.get_team(team_id)  # type: ignore[return-value]
            finally:
                conn.close()

    # ── Emergency Requests ────────────────────────────────────────────────
    def _row_to_emergency(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "reporter_name": row["reporter_name"],
            "reporter_user_id": row["reporter_user_id"],
            "emergency_type": row["emergency_type"],
            "location_label": row["location_label"],
            "description": row["description"],
            "resource": row["resource"],
            "quantity": row["quantity"],
            "delivered_quantity": row["delivered_quantity"],
            "remaining_quantity": max(0, row["quantity"] - row["delivered_quantity"]),
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "location_source": row["location_source"],
            "priority": row["priority"],
            "ai_reasons": json.loads(row["ai_reasons_json"]),
            "ml_category": row["ml_category"],
            "ml_confidence": row["ml_confidence"],
            "status": row["status"],
            "is_demo": bool(row["is_demo"]) if "is_demo" in row.keys() else False,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def create_emergency(
        self,
        *,
        reporter_name: str,
        reporter_user_id: Optional[str],
        emergency_type: str,
        location_label: str,
        description: str,
        resource: str,
        quantity: int,
        latitude: float,
        longitude: float,
        location_source: str,
        priority: str,
        ai_reasons: list[str],
        ml_category: Optional[str],
        ml_confidence: Optional[float],
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                eid = f"REAL-{secrets.token_hex(5).upper()}"
                now = utc_now_iso()
                conn.execute(
                    """
                    INSERT INTO emergency_requests (
                        id, reporter_name, reporter_user_id, emergency_type, location_label,
                        description, resource, quantity, delivered_quantity,
                        latitude, longitude, location_source,
                        priority, ai_reasons_json, ml_category, ml_confidence,
                        status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
                    """,
                    (
                        eid,
                        reporter_name.strip(),
                        reporter_user_id,
                        emergency_type.strip(),
                        location_label.strip(),
                        description.strip(),
                        resource.strip(),
                        quantity,
                        latitude,
                        longitude,
                        location_source,
                        priority,
                        json.dumps(ai_reasons),
                        ml_category,
                        ml_confidence,
                        now,
                        now,
                    ),
                )
                self._log(
                    conn,
                    actor=reporter_name.strip(),
                    actor_role="reporter",
                    event_type="emergency_reported",
                    entity_type="emergency",
                    entity_id=eid,
                    message=f"Real emergency {eid} ({priority} {emergency_type.strip()}) reported at {location_label.strip()}: {quantity} {resource.strip()}",
                    details={"latitude": latitude, "longitude": longitude, "location_source": location_source},
                )
                conn.commit()
                row = conn.execute("SELECT * FROM emergency_requests WHERE id = ?", (eid,)).fetchone()
                return self._row_to_emergency(row)
            finally:
                conn.close()

    def list_emergencies(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT * FROM emergency_requests
                    ORDER BY CASE priority
                        WHEN 'Critical' THEN 0
                        WHEN 'High' THEN 1
                        WHEN 'Medium' THEN 2
                        ELSE 3
                    END, created_at DESC
                    """
                ).fetchall()
                return [self._row_to_emergency(r) for r in rows]
            finally:
                conn.close()

    def get_emergency(self, emergency_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT * FROM emergency_requests WHERE id = ?", (emergency_id,)).fetchone()
                return self._row_to_emergency(row) if row else None
            finally:
                conn.close()

    def get_public_tracking_status(self, emergency_id: str) -> Optional[dict[str, Any]]:
        """Return safe status info for reporters without exposing private rescue team GPS coordinates."""
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("SELECT * FROM emergency_requests WHERE id = ?", (emergency_id,)).fetchone()
                if not row:
                    return None
                mission = conn.execute(
                    """
                    SELECT m.id, m.status, m.assigned_quantity, m.updated_at, m.delivered_at,
                           t.team_name, t.vehicle_type, s.name AS supply_centre_name
                    FROM missions m
                    JOIN rescue_teams t ON t.id = m.team_id
                    JOIN supply_centres s ON s.id = m.supply_centre_id
                    WHERE m.emergency_id = ? AND m.status != 'Cancelled'
                    ORDER BY m.created_at DESC LIMIT 1
                    """,
                    (emergency_id,),
                ).fetchone()
                return {
                    "id": row["id"],
                    "emergency_type": row["emergency_type"],
                    "location_label": row["location_label"],
                    "resource": row["resource"],
                    "quantity": row["quantity"],
                    "delivered_quantity": row["delivered_quantity"],
                    "priority": row["priority"],
                    "priority_disclaimer": "Advisory triage priority only — verified by human relief operators.",
                    "status": row["status"],
                    "ai_reasons": json.loads(row["ai_reasons_json"]),
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                    "assigned_mission": dict(mission) if mission else None,
                }
            finally:
                conn.close()

    # ── Missions & Atomic Inventory Accounting ────────────────────────────
    def _row_to_mission(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "emergency_id": row["emergency_id"],
            "team_id": row["team_id"],
            "team_name": row["team_name"] if "team_name" in row.keys() else None,
            "vehicle_type": row["vehicle_type"] if "vehicle_type" in row.keys() else None,
            "supply_centre_id": row["supply_centre_id"],
            "supply_centre_name": row["supply_centre_name"] if "supply_centre_name" in row.keys() else None,
            "emergency_type": row["emergency_type"] if "emergency_type" in row.keys() else None,
            "emergency_location": row["emergency_location"] if "emergency_location" in row.keys() else None,
            "emergency_priority": row["emergency_priority"] if "emergency_priority" in row.keys() else None,
            "emergency_lat": row["emergency_lat"] if "emergency_lat" in row.keys() else None,
            "emergency_lon": row["emergency_lon"] if "emergency_lon" in row.keys() else None,
            "resource": row["resource"],
            "assigned_quantity": row["assigned_quantity"],
            "status": row["status"],
            "assigned_by": row["assigned_by"],
            "operator_approved": bool(row["operator_approved"]),
            "route_geojson": json.loads(row["route_geojson"]) if row["route_geojson"] else None,
            "route_distance_m": row["route_distance_m"],
            "route_duration_s": row["route_duration_s"],
            "route_fallback": bool(row["route_fallback"]),
            "route_disclaimer": row["route_disclaimer"],
            "inventory_deducted": bool(row["inventory_deducted"]),
            "inventory_released": bool(row["inventory_released"]),
            "notes": row["notes"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "delivered_at": row["delivered_at"],
        }

    def list_missions(self) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT m.*, t.team_name, t.vehicle_type,
                           s.name AS supply_centre_name,
                           e.emergency_type, e.location_label AS emergency_location,
                           e.priority AS emergency_priority, e.latitude AS emergency_lat, e.longitude AS emergency_lon
                    FROM missions m
                    JOIN rescue_teams t ON t.id = m.team_id
                    JOIN supply_centres s ON s.id = m.supply_centre_id
                    JOIN emergency_requests e ON e.id = m.emergency_id
                    ORDER BY m.created_at DESC
                    """
                ).fetchall()
                return [self._row_to_mission(r) for r in rows]
            finally:
                conn.close()

    def get_mission(self, mission_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT m.*, t.team_name, t.vehicle_type,
                           s.name AS supply_centre_name,
                           e.emergency_type, e.location_label AS emergency_location,
                           e.priority AS emergency_priority, e.latitude AS emergency_lat, e.longitude AS emergency_lon
                    FROM missions m
                    JOIN rescue_teams t ON t.id = m.team_id
                    JOIN supply_centres s ON s.id = m.supply_centre_id
                    JOIN emergency_requests e ON e.id = m.emergency_id
                    WHERE m.id = ?
                    """,
                    (mission_id,),
                ).fetchone()
                return self._row_to_mission(row) if row else None
            finally:
                conn.close()

    def create_mission(
        self,
        *,
        emergency_id: str,
        team_id: str,
        supply_centre_id: str,
        assigned_quantity: Optional[int],
        assigned_by: str,
        route_result: dict[str, Any],
        notes: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                emergency = conn.execute(
                    "SELECT * FROM emergency_requests WHERE id = ?", (emergency_id,)
                ).fetchone()
                if not emergency:
                    raise ValueError(f"Emergency '{emergency_id}' not found.")
                if emergency["status"] in ("Delivered", "Cancelled"):
                    raise ValueError(f"Emergency '{emergency_id}' is already {emergency['status']}.")

                active_dup = conn.execute(
                    "SELECT id FROM missions WHERE emergency_id = ? AND status NOT IN ('Delivered', 'Cancelled')",
                    (emergency_id,),
                ).fetchone()
                if active_dup:
                    raise ValueError(
                        f"Emergency '{emergency_id}' already has active mission '{active_dup['id']}'. Duplicate dispatch blocked."
                    )

                team = conn.execute("SELECT * FROM rescue_teams WHERE id = ?", (team_id,)).fetchone()
                if not team:
                    raise ValueError(f"Rescue team '{team_id}' not found.")
                if team["availability_status"] != "Available":
                    raise ValueError(f"Rescue team '{team['team_name']}' is currently {team['availability_status']}.")

                team_active = conn.execute(
                    "SELECT id FROM missions WHERE team_id = ? AND status NOT IN ('Delivered', 'Cancelled')",
                    (team_id,),
                ).fetchone()
                if team_active:
                    raise ValueError(f"Rescue team '{team['team_name']}' is already executing mission '{team_active['id']}'.")

                centre = conn.execute("SELECT * FROM supply_centres WHERE id = ?", (supply_centre_id,)).fetchone()
                if not centre:
                    raise ValueError(f"Supply centre '{supply_centre_id}' not found.")

                remaining_needed = max(0, emergency["quantity"] - emergency["delivered_quantity"])
                if remaining_needed <= 0:
                    raise ValueError("Emergency demand is already satisfied.")

                inv = conn.execute(
                    "SELECT * FROM inventory_items WHERE supply_centre_id = ? AND resource = ?",
                    (supply_centre_id, emergency["resource"]),
                ).fetchone()
                if not inv or inv["available"] <= 0:
                    raise ValueError(
                        f"No available '{emergency['resource']}' stock at {centre['name']}."
                    )

                qty = assigned_quantity if assigned_quantity is not None else min(
                    remaining_needed, team["carrying_capacity"], inv["available"]
                )
                if qty <= 0:
                    raise ValueError("Assigned quantity must be greater than zero.")
                if qty > team["carrying_capacity"]:
                    raise ValueError(
                        f"Quantity {qty} exceeds {team['team_name']} carrying capacity ({team['carrying_capacity']})."
                    )
                if qty > inv["available"]:
                    raise ValueError(
                        f"Requested quantity {qty} exceeds available stock ({inv['available']}) at {centre['name']}."
                    )

                now = utc_now_iso()
                # Atomic reservation: move stock from available -> reserved
                conn.execute(
                    """
                    UPDATE inventory_items
                    SET available = available - ?, reserved = reserved + ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (qty, qty, now, inv["id"]),
                )

                mid = f"MSN-{uuid.uuid4().hex[:6].upper()}"
                conn.execute(
                    """
                    INSERT INTO missions (
                        id, emergency_id, team_id, supply_centre_id, resource, assigned_quantity,
                        status, assigned_by, operator_approved, route_geojson, route_distance_m,
                        route_duration_s, route_fallback, route_disclaimer,
                        inventory_deducted, inventory_released, notes, created_at, updated_at, delivered_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 'Assigned', ?, 1, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, NULL)
                    """,
                    (
                        mid,
                        emergency_id,
                        team_id,
                        supply_centre_id,
                        emergency["resource"],
                        qty,
                        assigned_by,
                        json.dumps(route_result.get("geometry")),
                        route_result.get("distance_m"),
                        route_result.get("duration_s"),
                        1 if route_result.get("fallback_used") else 0,
                        route_result.get(
                            "disclaimer",
                            "Road routes via OpenStreetMap OSRM do not account for live disaster road closures.",
                        ),
                        notes,
                        now,
                        now,
                    ),
                )
                conn.execute(
                    "UPDATE emergency_requests SET status = 'Assigned', updated_at = ? WHERE id = ?",
                    (now, emergency_id),
                )
                conn.execute(
                    "UPDATE rescue_teams SET availability_status = 'Busy', updated_at = ? WHERE id = ?",
                    (now, team_id),
                )
                self._log(
                    conn,
                    actor=assigned_by,
                    actor_role="operator",
                    event_type="mission_assigned",
                    entity_type="mission",
                    entity_id=mid,
                    message=(
                        f"Assigned {team['team_name']} to {emergency_id}: reserve {qty} {emergency['resource']} "
                        f"from {centre['name']}"
                    ),
                    details={"emergency_id": emergency_id, "team_id": team_id, "supply_centre_id": supply_centre_id, "quantity": qty},
                )
                conn.commit()
                return self.get_mission(mid)  # type: ignore[return-value]
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def transition_mission_status(
        self,
        *,
        mission_id: str,
        new_status: str,
        actor: str,
        actor_role: str,
        actor_team_id: Optional[str] = None,
        notes: Optional[str] = None,
    ) -> dict[str, Any]:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE")
                mission = conn.execute("SELECT * FROM missions WHERE id = ?", (mission_id,)).fetchone()
                if not mission:
                    raise ValueError(f"Mission '{mission_id}' not found.")

                if actor_role == "rescue_team":
                    if actor_team_id != mission["team_id"]:
                        raise PermissionError("Rescue teams may only update missions assigned to their own team.")
                    if new_status == "Cancelled":
                        raise PermissionError("Only operators may cancel an active mission.")

                current = mission["status"]
                allowed = ALLOWED_MISSION_TRANSITIONS.get(current, ())
                if new_status not in allowed:
                    raise ValueError(
                        f"Invalid mission transition '{current}' -> '{new_status}'. Allowed: {', '.join(allowed) or 'none'}."
                    )

                now = utc_now_iso()
                delivered_at = now if new_status == "Delivered" else mission["delivered_at"]
                deducted_flag = mission["inventory_deducted"]
                released_flag = mission["inventory_released"]

                inv = conn.execute(
                    "SELECT * FROM inventory_items WHERE supply_centre_id = ? AND resource = ?",
                    (mission["supply_centre_id"], mission["resource"]),
                ).fetchone()

                if new_status == "Delivered" and not deducted_flag:
                    qty = mission["assigned_quantity"]
                    if inv:
                        new_reserved = max(0, inv["reserved"] - qty)
                        conn.execute(
                            """
                            UPDATE inventory_items
                            SET reserved = ?, delivered = delivered + ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (new_reserved, qty, now, inv["id"]),
                        )
                    deducted_flag = 1

                    emergency = conn.execute(
                        "SELECT * FROM emergency_requests WHERE id = ?", (mission["emergency_id"],)
                    ).fetchone()
                    new_delivered = emergency["delivered_quantity"] + qty
                    em_status = "Delivered" if new_delivered >= emergency["quantity"] else "Pending"
                    conn.execute(
                        "UPDATE emergency_requests SET delivered_quantity = ?, status = ?, updated_at = ? WHERE id = ?",
                        (new_delivered, em_status, now, emergency["id"]),
                    )
                    conn.execute(
                        "UPDATE rescue_teams SET availability_status = 'Available', updated_at = ? WHERE id = ?",
                        (now, mission["team_id"]),
                    )
                elif new_status == "Cancelled":
                    if not released_flag and not deducted_flag and inv:
                        qty = mission["assigned_quantity"]
                        release_amt = min(qty, inv["reserved"])
                        conn.execute(
                            """
                            UPDATE inventory_items
                            SET available = available + ?, reserved = reserved - ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (release_amt, release_amt, now, inv["id"]),
                        )
                    released_flag = 1
                    conn.execute(
                        "UPDATE emergency_requests SET status = 'Pending', updated_at = ? WHERE id = ? AND status != 'Delivered'",
                        (now, mission["emergency_id"]),
                    )
                    conn.execute(
                        "UPDATE rescue_teams SET availability_status = 'Available', updated_at = ? WHERE id = ?",
                        (now, mission["team_id"]),
                    )
                else:
                    # Sync emergency status for intermediate progress
                    conn.execute(
                        "UPDATE emergency_requests SET status = ?, updated_at = ? WHERE id = ?",
                        (new_status, now, mission["emergency_id"]),
                    )

                merged_notes = notes if notes is not None else mission["notes"]
                conn.execute(
                    """
                    UPDATE missions
                    SET status = ?, inventory_deducted = ?, inventory_released = ?,
                        notes = ?, updated_at = ?, delivered_at = ?
                    WHERE id = ?
                    """,
                    (new_status, deducted_flag, released_flag, merged_notes, now, delivered_at, mission_id),
                )
                self._log(
                    conn,
                    actor=actor,
                    actor_role=actor_role,
                    event_type=f"mission_{new_status.lower().replace(' ', '_')}",
                    entity_type="mission",
                    entity_id=mission_id,
                    message=f"Mission {mission_id} updated: {current} -> {new_status}",
                    details={"emergency_id": mission["emergency_id"], "team_id": mission["team_id"], "notes": notes},
                )
                conn.commit()
                return self.get_mission(mission_id)  # type: ignore[return-value]
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def list_activity_logs(self, limit: int = 80) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?", (limit,)
                ).fetchall()
                return [
                    {
                        "id": r["id"],
                        "actor": r["actor"],
                        "actor_role": r["actor_role"],
                        "event_type": r["event_type"],
                        "entity_type": r["entity_type"],
                        "entity_id": r["entity_id"],
                        "message": r["message"],
                        "details": json.loads(r["details_json"]),
                        "created_at": r["created_at"],
                    }
                    for r in rows
                ]
            finally:
                conn.close()

    def get_snapshot(self) -> dict[str, Any]:
        return {
            "prototype_notice": "Academic Prototype Only — Not a certified emergency dispatch service. User-submitted Real Operations data (isolated from Simulation).",
            "emergencies": self.list_emergencies(),
            "teams": self.list_teams(),
            "supply_centres": self.list_supply_centres(),
            "inventory": self.list_inventory(),
            "missions": self.list_missions(),
            "activity_logs": self.list_activity_logs(60),
            "generated_at": utc_now_iso(),
        }

    def get_real_analytics(self) -> dict[str, Any]:
        """Compute verified analytics solely from persisted Real Operations SQLite records."""
        emergencies = self.list_emergencies()
        missions = self.list_missions()
        teams = self.list_teams()
        inventory = self.list_inventory()

        priority_counts = {p: 0 for p in ("Critical", "High", "Medium", "Low")}
        status_counts: dict[str, int] = {}
        total_requested = 0
        total_em_delivered = 0

        for em in emergencies:
            p = em.get("priority", "Medium")
            priority_counts[p] = priority_counts.get(p, 0) + 1
            st = em.get("status", "Pending")
            status_counts[st] = status_counts.get(st, 0) + 1
            total_requested += int(em.get("quantity", 0))
            total_em_delivered += int(em.get("delivered_quantity", 0))

        delivered_missions = [m for m in missions if m["status"] == "Delivered"]
        cancelled_missions = [m for m in missions if m["status"] == "Cancelled"]
        active_missions = [
            m for m in missions if m["status"] not in ("Delivered", "Cancelled")
        ]
        non_cancelled = len(missions) - len(cancelled_missions)
        completion_rate_pct = (
            round((len(delivered_missions) / non_cancelled) * 100.0, 1)
            if non_cancelled > 0
            else None
        )

        delivery_durations_min: list[float] = []
        recent_deliveries: list[dict[str, Any]] = []
        for m in delivered_missions:
            dur_min: Optional[float] = None
            if m.get("created_at") and m.get("delivered_at"):
                try:
                    t0 = datetime.fromisoformat(m["created_at"])
                    t1 = datetime.fromisoformat(m["delivered_at"])
                    dur_min = round(max(0.0, (t1 - t0).total_seconds() / 60.0), 2)
                    delivery_durations_min.append(dur_min)
                except ValueError:
                    dur_min = None
            recent_deliveries.append(
                {
                    "mission_id": m["id"],
                    "emergency_id": m["emergency_id"],
                    "team_name": m["team_name"],
                    "resource": m["resource"],
                    "assigned_quantity": m["assigned_quantity"],
                    "created_at": m["created_at"],
                    "delivered_at": m["delivered_at"],
                    "duration_minutes": dur_min,
                }
            )

        avg_delivery_minutes = (
            round(sum(delivery_durations_min) / len(delivery_durations_min), 2)
            if delivery_durations_min
            else None
        )

        team_activity = []
        for t in teams:
            t_missions = [m for m in missions if m["team_id"] == t["id"]]
            t_delivered = [m for m in t_missions if m["status"] == "Delivered"]
            t_active = [
                m for m in t_missions if m["status"] not in ("Delivered", "Cancelled")
            ]
            team_activity.append(
                {
                    "team_id": t["id"],
                    "team_name": t["team_name"],
                    "vehicle_type": t["vehicle_type"],
                    "availability_status": t["availability_status"],
                    "gps_status": t["gps_status"],
                    "total_missions": len(t_missions),
                    "active_missions": len(t_active),
                    "completed_missions": len(t_delivered),
                    "delivered_units": sum(int(m["assigned_quantity"]) for m in t_delivered),
                }
            )

        res_map: dict[str, dict[str, int]] = {}
        for item in inventory:
            bucket = res_map.setdefault(
                item["resource"], {"available": 0, "reserved": 0, "delivered": 0}
            )
            bucket["available"] += int(item["available"])
            bucket["reserved"] += int(item["reserved"])
            bucket["delivered"] += int(item["delivered"])

        resource_utilization = []
        for res_name in sorted(res_map):
            vals = res_map[res_name]
            total_pool = vals["available"] + vals["reserved"] + vals["delivered"]
            util_pct = (
                round(((vals["reserved"] + vals["delivered"]) / total_pool) * 100.0, 1)
                if total_pool > 0
                else None
            )
            resource_utilization.append(
                {
                    "resource": res_name,
                    "available": vals["available"],
                    "reserved": vals["reserved"],
                    "delivered": vals["delivered"],
                    "total_pool": total_pool,
                    "utilization_pct": util_pct,
                }
            )

        return {
            "source_label": "Real Operations SQLite Records (Isolated from Robotics Simulation)",
            "generated_at": utc_now_iso(),
            "summary": {
                "total_emergencies": len(emergencies),
                "pending_emergencies": status_counts.get("Pending", 0),
                "critical_emergencies": priority_counts.get("Critical", 0),
                "total_missions": len(missions),
                "active_missions": len(active_missions),
                "completed_missions": len(delivered_missions),
                "cancelled_missions": len(cancelled_missions),
                "completion_rate_pct": completion_rate_pct,
                "total_teams": len(teams),
                "available_teams": sum(1 for t in teams if t["availability_status"] == "Available"),
                "live_gps_teams": sum(1 for t in teams if t["gps_status"] == "Live"),
                "avg_delivery_minutes": avg_delivery_minutes,
                "total_units_requested": total_requested,
                "total_units_delivered": total_em_delivered,
            },
            "priority_distribution": [
                {"priority": p, "count": priority_counts[p]}
                for p in ("Critical", "High", "Medium", "Low")
            ],
            "status_distribution": [
                {"status": k, "count": v} for k, v in status_counts.items()
            ],
            "team_activity": team_activity,
            "resource_utilization": resource_utilization,
            "recent_deliveries": recent_deliveries[:20],
        }
