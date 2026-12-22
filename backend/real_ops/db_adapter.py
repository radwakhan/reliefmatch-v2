"""Lightweight dual-backend database abstraction supporting SQLite (dev) and PostgreSQL (production)."""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator, Optional, TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")

DEFAULT_SQLITE_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "real_ops.db"
POSTGRES_MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations" / "postgres"

_TRANSIENT_SQLSTATES = {"57P01", "57P02", "57P03", "57P04"}


class DatabaseUnavailableError(RuntimeError):
    """Sanitized error raised when PostgreSQL is temporarily unreachable or reconnecting."""


def is_transient_db_error(exc: BaseException) -> bool:
    """Return True for transient PostgreSQL/Neon disconnects, shutdowns, or pool timeouts."""
    seen: set[int] = set()
    cur: Optional[BaseException] = exc
    for _ in range(5):
        if cur is None or id(cur) in seen:
            break
        seen.add(id(cur))

        if isinstance(cur, DatabaseUnavailableError):
            return True

        sqlstate = str(getattr(cur, "sqlstate", "") or "").upper()
        if sqlstate.startswith("08") or sqlstate in _TRANSIENT_SQLSTATES:
            return True

        mod = type(cur).__module__ or ""
        name = type(cur).__name__
        if mod.startswith("psycopg_pool") and name == "PoolTimeout":
            return True
        if mod.startswith("psycopg") and name in {
            "OperationalError",
            "InterfaceError",
            "AdminShutdown",
            "CrashShutdown",
            "CannotConnectNow",
            "ConnectionException",
        }:
            return True

        cur = cur.__cause__ or cur.__context__
    return False


def safe_rollback(conn: Any) -> None:
    """Roll back only when the connection appears open, never masking original errors."""
    try:
        if getattr(conn, "closed", False) or getattr(conn, "broken", False):
            return
        conn.rollback()
    except Exception:
        pass


def _safe_close(conn: Any) -> None:
    with suppress(Exception):
        conn.close()


@dataclass(frozen=True)
class DatabaseConfig:
    backend: str  # "sqlite" | "postgresql"
    dsn: str
    sqlite_path: Optional[Path] = None
    pool_min_size: int = 0
    pool_max_size: int = 5
    pool_timeout: float = 15.0
    pool_max_idle: float = 120.0
    pool_max_lifetime: float = 1800.0
    pool_reconnect_timeout: float = 30.0
    connect_timeout_s: int = 10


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
            # Neon Free autosuspends idle computes after ~5 min; min_size=0 + max_idle=120s
            # avoids holding idle sockets across suspension and cuts Render Free memory/RAM overhead.
            min_sz = max(0, int(os.getenv("DB_POOL_MIN_SIZE", "0")))
            max_sz = max(max(1, min_sz), int(os.getenv("DB_POOL_MAX_SIZE", "5")))
            pool_timeout = max(1.0, float(os.getenv("DB_POOL_TIMEOUT", "15.0")))
            pool_max_idle = max(5.0, float(os.getenv("DB_POOL_MAX_IDLE", "120.0")))
            pool_max_lifetime = max(30.0, float(os.getenv("DB_POOL_MAX_LIFETIME", "1800.0")))
            pool_reconnect_timeout = max(
                5.0, float(os.getenv("DB_POOL_RECONNECT_TIMEOUT", "30.0"))
            )
            connect_timeout_s = max(2, int(os.getenv("DB_CONNECT_TIMEOUT", "10")))
            return DatabaseConfig(
                backend="postgresql",
                dsn=url,
                pool_min_size=min_sz,
                pool_max_size=max_sz,
                pool_timeout=pool_timeout,
                pool_max_idle=pool_max_idle,
                pool_max_lifetime=pool_max_lifetime,
                pool_reconnect_timeout=pool_reconnect_timeout,
                connect_timeout_s=connect_timeout_s,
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

    def run_read(self, fn: Callable[[], T]) -> T:
        return fn()

    def ping(self) -> bool:
        with self._lock:
            conn = self._raw_connect()
            try:
                conn.execute("SELECT 1")
                return True
            finally:
                conn.close()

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
                safe_rollback(conn)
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
    """PostgreSQL implementation backed by validated psycopg3 ConnectionPool."""

    backend_name = "postgresql"
    _CHECKOUT_RETRY_DELAYS = (0.25, 0.75)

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
        self._config = config
        self._pool = ConnectionPool(
            conninfo=config.dsn,
            min_size=config.pool_min_size,
            max_size=config.pool_max_size,
            timeout=config.pool_timeout,
            max_idle=config.pool_max_idle,
            max_lifetime=config.pool_max_lifetime,
            reconnect_timeout=config.pool_reconnect_timeout,
            check=ConnectionPool.check_connection,
            kwargs={
                "row_factory": dict_row,
                "autocommit": False,
                "connect_timeout": config.connect_timeout_s,
                "keepalives": 1,
                "keepalives_idle": 60,
                "keepalives_interval": 10,
                "keepalives_count": 3,
            },
            open=True,
        )

    def for_update(self) -> str:
        return " FOR UPDATE"

    def _acquire_checked_connection(self) -> tuple[Any, Any]:
        """Acquire a pre-validated pool connection with bounded Neon wake-up retries."""
        delays = (0.0, *self._CHECKOUT_RETRY_DELAYS)
        last_exc: Optional[Exception] = None
        for attempt, delay in enumerate(delays, start=1):
            if delay > 0:
                time.sleep(delay)
            ctx = self._pool.connection(timeout=self._config.pool_timeout)
            try:
                conn = ctx.__enter__()
                return ctx, conn
            except Exception as exc:
                last_exc = exc
                with suppress(Exception):
                    ctx.__exit__(type(exc), exc, exc.__traceback__)
                if not is_transient_db_error(exc):
                    raise
                sqlstate = getattr(exc, "sqlstate", None)
                logger.warning(
                    "PostgreSQL connection checkout transient failure (attempt=%d/%d, error=%s, sqlstate=%s)",
                    attempt,
                    len(delays),
                    type(exc).__name__,
                    sqlstate or "-",
                )
        raise DatabaseUnavailableError(
            "The relief database is temporarily waking up or reconnecting. Please wait a few seconds and try again."
        ) from last_exc

    def run_read(self, fn: Callable[[], T]) -> T:
        """Execute an idempotent read callback, retrying once if a mid-read socket drops."""
        try:
            return fn()
        except DatabaseUnavailableError:
            time.sleep(0.2)
            return fn()

    def ping(self) -> bool:
        """Explicit on-demand readiness check (not intended for continuous background polling)."""
        with self.connection(write_tx=False) as conn:
            conn.execute("SELECT 1")
            return True

    @contextmanager
    def connection(self, *, write_tx: bool = False) -> Iterator[ConnectionSession]:
        ctx, conn = self._acquire_checked_connection()
        try:
            session = ConnectionSession(conn, "postgresql")
            yield session
            conn.commit()
        except Exception as exc:
            safe_rollback(conn)
            if is_transient_db_error(exc):
                _safe_close(conn)
                sqlstate = getattr(exc, "sqlstate", None)
                logger.warning(
                    "PostgreSQL connection dropped during operation (write_tx=%s, error=%s, sqlstate=%s)",
                    write_tx,
                    type(exc).__name__,
                    sqlstate or "-",
                )
                with suppress(Exception):
                    ctx.__exit__(type(exc), exc, exc.__traceback__)
                raise DatabaseUnavailableError(
                    "The relief database is temporarily waking up or reconnecting. Please wait a few seconds and try again."
                ) from exc
            ctx.__exit__(type(exc), exc, exc.__traceback__)
            raise
        else:
            ctx.__exit__(None, None, None)

    def init_schema(self, _unused_sqlite_sql: str) -> None:
        migration_files = sorted(POSTGRES_MIGRATIONS_DIR.glob("*.sql"))
        if not migration_files:
            raise RuntimeError(f"No PostgreSQL migrations found in {POSTGRES_MIGRATIONS_DIR}")

        with self.connection(write_tx=True) as session:
            session.raw_conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            session.raw_conn.commit()
            applied = {
                int(r["version"])
                for r in session.raw_conn.execute("SELECT version FROM schema_migrations").fetchall()
            }
            for sql_file in migration_files:
                version = int(sql_file.name.split("_", 1)[0])
                if version in applied:
                    continue
                ddl = sql_file.read_text(encoding="utf-8")
                session.raw_conn.execute(ddl)
                session.raw_conn.execute(
                    "INSERT INTO schema_migrations (version, name) VALUES (%s, %s)",
                    (version, sql_file.name),
                )
                session.raw_conn.commit()

    def close(self) -> None:
        self._pool.close()
