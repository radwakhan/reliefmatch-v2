"""Regression tests for PostgreSQL/Neon connection pool resilience and HTTP 503 handling."""

from __future__ import annotations

import types
from contextlib import contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.real_ops.db import RealOpsDatabase
from backend.real_ops.db_adapter import (
    DatabaseUnavailableError,
    PostgresBackend,
    is_transient_db_error,
    resolve_database_config,
    safe_rollback,
)


class _SimulatedAdminShutdown(Exception):
    sqlstate = "57P01"


class _SimulatedConnectionLost(Exception):
    sqlstate = "08006"


def test_neon_render_pool_defaults(monkeypatch):
    monkeypatch.delenv("DB_POOL_MIN_SIZE", raising=False)
    monkeypatch.delenv("DB_POOL_MAX_SIZE", raising=False)
    monkeypatch.delenv("DB_POOL_MAX_IDLE", raising=False)
    monkeypatch.delenv("DB_POOL_TIMEOUT", raising=False)
    cfg = resolve_database_config(
        database_url="postgresql://user:secret@ep-demo.neon.tech/relief?sslmode=require"
    )
    assert cfg.backend == "postgresql"
    assert cfg.pool_min_size == 0
    assert cfg.pool_max_size == 5
    assert cfg.pool_max_idle == 120.0
    assert cfg.pool_timeout == 15.0
    assert cfg.pool_max_lifetime == 1800.0


def test_postgres_backend_configures_precheckout_validation_and_recovers_stale_connection(monkeypatch):
    import psycopg_pool

    created_pool_kwargs = {}

    class _FakeConn:
        def __init__(self, *, stale: bool = False, fail_commit: bool = False, fail_rollback: bool = False):
            self.stale = stale
            self.fail_commit = fail_commit
            self.fail_rollback = fail_rollback
            self.autocommit = False
            self.closed = False
            self.broken = False
            self.commits = 0
            self.rollbacks = 0
            self.executed = []

        def execute(self, sql, params=()):
            self.executed.append((sql, params))
            if sql == "" and self.stale:
                self.broken = True
                raise _SimulatedAdminShutdown("terminating connection due to administrator command")
            return types.SimpleNamespace(fetchone=lambda: {"version": 1}, fetchall=lambda: [{"version": 1}])

        def commit(self):
            if self.fail_commit:
                raise _SimulatedConnectionLost("connection lost during commit")
            self.commits += 1

        def rollback(self):
            if self.fail_rollback:
                raise _SimulatedConnectionLost("rollback failed: connection lost")
            self.rollbacks += 1

        def close(self):
            self.closed = True

    real_check = psycopg_pool.ConnectionPool.check_connection
    stale_conn = _FakeConn(stale=True, fail_rollback=True)
    healthy_conn = _FakeConn(stale=False)
    queue = [stale_conn, healthy_conn]

    class _FakePool:
        check_connection = staticmethod(real_check)

        def __init__(self, **kwargs):
            created_pool_kwargs.update(kwargs)
            self.discarded = []

        @contextmanager
        def connection(self, timeout=None):
            check_fn = created_pool_kwargs.get("check")
            while queue:
                c = queue.pop(0)
                if check_fn is not None:
                    try:
                        check_fn(c)
                    except Exception:
                        c.close()
                        self.discarded.append(c)
                        continue
                try:
                    yield c
                finally:
                    if c.closed or c.broken:
                        self.discarded.append(c)
                return
            raise _SimulatedAdminShutdown("pool exhausted / db down")

        def close(self):
            pass

    monkeypatch.setattr(psycopg_pool, "ConnectionPool", _FakePool)
    cfg = resolve_database_config(database_url="postgresql://user:secret@ep-demo.neon.tech/relief")
    pg = PostgresBackend(cfg)

    assert created_pool_kwargs["check"] is real_check
    assert created_pool_kwargs["min_size"] == 0
    assert created_pool_kwargs["max_size"] == 5
    assert created_pool_kwargs["max_idle"] == 120.0
    assert created_pool_kwargs["kwargs"]["keepalives"] == 1

    # Stale connection is discarded silently before query execution; healthy connection succeeds
    with pg.connection(write_tx=True) as session:
        session.execute("INSERT INTO t (x) VALUES (?)", (1,))
    assert stale_conn.closed is True
    assert healthy_conn.commits == 1
    assert len(pg._pool.discarded) == 1


def test_failed_rollback_does_not_mask_original_error_and_writes_never_blind_retry(monkeypatch):
    import psycopg_pool

    real_check = psycopg_pool.ConnectionPool.check_connection
    exec_attempts = 0
    broken_conn_ref = None

    class _BrokenMidWriteConn:
        def __init__(self):
            self.autocommit = False
            self.closed = False
            self.broken = False

        def execute(self, sql, params=()):
            nonlocal exec_attempts
            if sql == "":
                return None
            exec_attempts += 1
            raise _SimulatedAdminShutdown("terminating connection due to administrator command")

        def commit(self):
            raise _SimulatedConnectionLost("commit outcome unknown")

        def rollback(self):
            # Simulate secondary OperationalError during rollback (original bug!)
            raise _SimulatedConnectionLost("the connection is lost")

        def close(self):
            self.closed = True

    class _FakePool:
        check_connection = staticmethod(real_check)

        def __init__(self, **kwargs):
            self.discarded = []

        @contextmanager
        def connection(self, timeout=None):
            nonlocal broken_conn_ref
            c = _BrokenMidWriteConn()
            broken_conn_ref = c
            try:
                yield c
            finally:
                if c.closed or c.broken:
                    self.discarded.append(c)

        def close(self):
            pass

    monkeypatch.setattr(psycopg_pool, "ConnectionPool", _FakePool)
    cfg = resolve_database_config(database_url="postgresql://user:secret@ep-demo.neon.tech/relief")
    pg = PostgresBackend(cfg)

    with pytest.raises(DatabaseUnavailableError) as exc_info:
        with pg.connection(write_tx=True) as session:
            session.execute("INSERT INTO emergency_requests VALUES (?)", ("REAL-1",))

    # Original AdminShutdown must be preserved as __cause__, never masked by rollback OperationalError
    assert isinstance(exc_info.value.__cause__, _SimulatedAdminShutdown)
    assert broken_conn_ref is not None and broken_conn_ref.closed is True
    assert exec_attempts == 1  # Write transaction was NOT blindly retried!
    assert "secret" not in str(exc_info.value).lower()


def test_safe_rollback_and_transient_classifier():
    class _ClosedConn:
        closed = True
        broken = False

        def rollback(self):
            raise AssertionError("rollback should not be called on closed connections")

    safe_rollback(_ClosedConn())
    assert is_transient_db_error(_SimulatedAdminShutdown("shutdown")) is True
    assert is_transient_db_error(ValueError("bad input")) is False


def test_read_operation_retries_once_on_mid_read_disconnect(tmp_path: Path):
    db_real = RealOpsDatabase(db_path=tmp_path / "read_retry_base.db")
    flaky_calls = 0

    class _SQLiteFlakyOnce:
        backend_name = "sqlite"
        db_path = tmp_path / "read_retry_base.db"

        def for_update(self):
            return ""

        def init_schema(self, sql):
            return db_real._adapter.init_schema(sql)

        def run_read(self, fn):
            try:
                return fn()
            except DatabaseUnavailableError:
                return fn()

        @contextmanager
        def connection(self, *, write_tx: bool = False):
            nonlocal flaky_calls
            flaky_calls += 1
            if not write_tx and flaky_calls == 1:
                raise DatabaseUnavailableError("transient disconnect")
            with db_real._adapter.connection(write_tx=write_tx) as s:
                yield s

        def close(self):
            db_real.close()

    resilient_db = RealOpsDatabase(adapter=_SQLiteFlakyOnce())
    centres = resilient_db.list_supply_centres()
    assert len(centres) >= 1
    assert flaky_calls >= 2
    resilient_db.close()


def test_http_503_returned_on_transient_db_failure_without_breaking_health(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(tmp_path / "api_503.db"))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")

    with TestClient(app) as client:
        op_token = client.post(
            "/api/real/auth/login",
            json={"username": "operator1", "password": "ReliefOps@2026"},
        ).json()["access_token"]
        headers = {"Authorization": f"Bearer {op_token}"}

        real_db = app.state.real_ops_db

        # Simulate Neon unavailability across DB operations while leaving /api/health healthy (no DB polling)
        @contextmanager
        def _down_connection(*, write_tx: bool = False):
            raise DatabaseUnavailableError(
                "The relief database is temporarily waking up or reconnecting. Please wait a few seconds and try again."
            )
            yield  # pragma: no cover

        monkeypatch.setattr(real_db._adapter, "connection", _down_connection)
        monkeypatch.setattr(real_db._adapter, "ping", lambda: (_ for _ in ()).throw(DatabaseUnavailableError("db waking")))

        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        health_db = client.get("/api/health/db")
        assert health_db.status_code == 503
        assert health_db.json()["code"] == "database_unavailable"

        # Every DB-dependent endpoint must return sanitized HTTP 503 instead of HTTP 500
        for method, path, kwargs in [
            (
                "post",
                "/api/real/emergencies",
                {
                    "json": {
                        "reporter_name": "Neha",
                        "emergency_type": "Flood",
                        "location_label": "Indirapuram",
                        "description": "Water rising fast near residential block.",
                        "resource": "Drinking Water",
                        "quantity": 10,
                        "latitude": 28.6458,
                        "longitude": 77.3612,
                        "location_source": "map_click",
                    }
                },
            ),
            ("get", "/api/real/emergencies/REAL-0123456789ABCDEF/track", {}),
            ("post", "/api/real/auth/login", {"json": {"username": "operator1", "password": "ReliefOps@2026"}}),
            ("get", "/api/real/emergencies", {"headers": headers}),
            ("get", "/api/real/teams", {"headers": headers}),
            ("get", "/api/real/inventory", {"headers": headers}),
            ("get", "/api/real/missions", {"headers": headers}),
            ("get", "/api/real/state", {"headers": headers}),
            ("get", "/api/real/analytics", {"headers": headers}),
        ]:
            resp = getattr(client, method)(path, **kwargs)
            assert resp.status_code == 503, f"Expected 503 for {method.upper()} {path}, got {resp.status_code}"
            assert resp.headers.get("Retry-After") == "3"
            body = resp.json()
            assert body["code"] == "database_unavailable"
            assert "postgresql://" not in body["detail"]
            assert "traceback" not in body["detail"].lower()
