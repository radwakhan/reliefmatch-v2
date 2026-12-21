"""Lightweight dual-backend database abstraction supporting SQLite (dev) and PostgreSQL (production)."""

from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Optional

DEFAULT_SQLITE_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "real_ops.db"
POSTGRES_MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations" / "postgres"


@dataclass(frozen=True)
class DatabaseConfig:
    backend: str  # "sqlite" | "postgresql"
    dsn: str
    sqlite_path: Optional[Path] = None
    pool_min_size: int = 1
    pool_max_size: int = 10


def resolve_database_config(
    *,
    db_path: Optional[str | Path] = None,
    database_url: Optional[str] = None,
) -> DatabaseConfig:
    """Resolve database backend strictly from explicit args, DATABASE_URL, or REAL_OPS_DB_PATH."""
    # Explicit db_path argument (e.g. in isolated unit tests) forces SQLite unless database_url is also supplied.
    if db_path is not None and not database_url:
        p = Path(db_path)
        return DatabaseConfig(backend="sqlite", dsn=str(p), sqlite_path=p)

    url = (database_url if database_url is not None else os.getenv("DATABASE_URL", "")).strip()
    if url:
        lower = url.lower()
        if lower.startswith("postgres://"):
            url = "postgresql://" + url[len("postgres://") :]
            lower = url.lower()
        if lower.startswith("postgresql://"):
            min_sz = max(1, int(os.getenv("DB_POOL_MIN_SIZE", "1")))
            max_sz = max(min_sz, int(os.getenv("DB_POOL_MAX_SIZE", "10")))
            return DatabaseConfig(
                backend="postgresql",
                dsn=url,
                pool_min_size=min_sz,
                pool_max_size=max_sz,
            )
        if lower.startswith("sqlite:///"):
            raw_path = url[len("sqlite:///") :]
            p = Path(raw_path)
            return DatabaseConfig(backend="sqlite", dsn=str(p), sqlite_path=p)
        raise ValueError(
            "Unsupported DATABASE_URL scheme. Expected postgresql://, postgres://, or sqlite:///."
        )

    fallback = Path(os.getenv("REAL_OPS_DB_PATH") or DEFAULT_SQLITE_PATH)
    return DatabaseConfig(backend="sqlite", dsn=str(fallback), sqlite_path=fallback)


def translate_qmark_to_pyformat(sql: str) -> str:
    """Convert SQLite `?` parameter placeholders to PostgreSQL `%s`, ignoring quoted literals."""
    out: list[str] = []
    in_single = False
    in_double = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'" and not in_double:
            out.append(ch)
            if in_single and i + 1 < n and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
            out.append(ch)
        elif ch == "?" and not in_single and not in_double:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def to_utc_iso(value: Any) -> Optional[str]:
    """Normalize SQLite ISO TEXT or PostgreSQL datetime/TIMESTAMPTZ values to ISO-8601 UTC strings."""
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat()
    return str(value)


class ConnectionSession:
    """Unified cursor/execution wrapper over SQLite or PostgreSQL connections."""

    def __init__(self, raw_conn: Any, backend: str) -> None:
        self.raw_conn = raw_conn
        self.backend = backend

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
        if self.backend == "postgresql":
            translated = translate_qmark_to_pyformat(sql)
            return self.raw_conn.execute(translated, params)
        return self.raw_conn.execute(sql, params)

    def fetchone(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Optional[dict[str, Any]]:
        cur = self.execute(sql, params)
        row = cur.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> list[dict[str, Any]]:
        cur = self.execute(sql, params)
        return [dict(r) for r in cur.fetchall()]


class SQLiteBackend:
    """SQLite implementation preserving WAL mode, foreign keys, and BEGIN IMMEDIATE."""

    backend_name = "sqlite"

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()

    def _raw_connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        return conn

    def for_update(self) -> str:
        return ""

    @contextmanager
    def connection(self, *, write_tx: bool = False) -> Iterator[ConnectionSession]:
        with self._lock:
            conn = self._raw_connect()
            try:
                if write_tx:
                    conn.execute("BEGIN IMMEDIATE")
                session = ConnectionSession(conn, "sqlite")
                yield session
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def init_schema(self, sqlite_schema_sql: str) -> None:
        with self._lock:
            conn = self._raw_connect()
            try:
                conn.executescript(sqlite_schema_sql)
                conn.commit()
                for tbl in ("users", "rescue_teams", "emergency_requests"):
                    cols = {r[1] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
                    if "is_demo" not in cols:
                        conn.execute(f"ALTER TABLE {tbl} ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0")
                conn.commit()
            finally:
                conn.close()

    def close(self) -> None:
        pass


class PostgresBackend:
    """PostgreSQL implementation backed by psycopg3 ConnectionPool and row-level locking."""

    backend_name = "postgresql"

    def __init__(self, config: DatabaseConfig) -> None:
        try:
            import psycopg  # noqa: F401
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool
        except ImportError as exc:
            raise RuntimeError(
                "PostgreSQL DATABASE_URL is configured, but 'psycopg[binary]' and 'psycopg-pool' are not installed. "
                "Install dependencies with: pip install -r requirements.txt"
            ) from exc

        self._lock = threading.RLock()
        self._pool = ConnectionPool(
            conninfo=config.dsn,
            min_size=config.pool_min_size,
            max_size=config.pool_max_size,
            kwargs={"row_factory": dict_row, "autocommit": False},
            open=True,
        )

    def for_update(self) -> str:
        return " FOR UPDATE"

    @contextmanager
    def connection(self, *, write_tx: bool = False) -> Iterator[ConnectionSession]:
        with self._pool.connection() as conn:
            try:
                if write_tx:
                    # psycopg begins a transaction automatically on first statement when autocommit=False
                    pass
                session = ConnectionSession(conn, "postgresql")
                yield session
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def init_schema(self, _unused_sqlite_sql: str) -> None:
        migration_files = sorted(POSTGRES_MIGRATIONS_DIR.glob("*.sql"))
        if not migration_files:
            raise RuntimeError(f"No PostgreSQL migrations found in {POSTGRES_MIGRATIONS_DIR}")

        with self._pool.connection() as conn:
            try:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS schema_migrations (
                        version INTEGER PRIMARY KEY,
                        name TEXT NOT NULL,
                        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                    """
                )
                conn.commit()
                applied = {
                    int(r["version"])
                    for r in conn.execute("SELECT version FROM schema_migrations").fetchall()
                }
                for sql_file in migration_files:
                    version = int(sql_file.name.split("_", 1)[0])
                    if version in applied:
                        continue
                    ddl = sql_file.read_text(encoding="utf-8")
                    conn.execute(ddl)
                    conn.execute(
                        "INSERT INTO schema_migrations (version, name) VALUES (%s, %s)",
                        (version, sql_file.name),
                    )
                    conn.commit()
            except Exception:
                conn.rollback()
                raise

    def close(self) -> None:
        self._pool.close()
