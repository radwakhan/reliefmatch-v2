from __future__ import annotations

import logging
import os
import secrets
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.main import FRONTEND_DIST, app
from backend.real_ops import auth as auth_mod
from backend.real_ops import db as db_mod
from backend.real_ops.rate_limit import (
    TokenRedactionFilter,
    api_rate_limiter,
    login_lockout,
)


@pytest.fixture(autouse=True)
def _reset_limiters():
    api_rate_limiter.reset()
    login_lockout.reset()
    yield
    api_rate_limiter.reset()
    login_lockout.reset()


def test_128_bit_tracking_id_and_legacy_id_compatibility(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(tmp_path / "sec_ids.db"))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")

    with TestClient(app) as client:
        sub = client.post(
            "/api/real/emergencies",
            json={
                "reporter_name": "Anita",
                "emergency_type": "Flood",
                "location_label": "Vaishali Sector 4",
                "description": "Water entering ground floor apartment.",
                "resource": "Drinking Water",
                "quantity": 20,
                "latitude": 28.6498,
                "longitude": 77.3398,
                "location_source": "map_click",
            },
        )
        assert sub.status_code == 201
        eid = sub.json()["emergency"]["id"]
        assert eid.startswith("REAL-")
        hex_part = eid[len("REAL-") :]
        assert len(hex_part) == 32  # 128 bits
        int(hex_part, 16)  # valid hexadecimal

        # Legacy 6-char ID compatibility verified directly in DB
        real_db = app.state.real_ops_db
        with real_db._adapter.connection(write_tx=True) as conn:
            conn.execute(
                """
                INSERT INTO emergency_requests (
                    id, reporter_name, reporter_user_id, emergency_type, location_label,
                    description, resource, quantity, delivered_quantity,
                    latitude, longitude, location_source,
                    priority, ai_reasons_json, ml_category, ml_confidence,
                    status, created_at, updated_at, is_demo
                ) VALUES ('REAL-B52E9B', 'Legacy', NULL, 'Flood', 'Sector 1', 'Water needed',
                          'Drinking Water', 10, 0, 28.64, 77.36, 'map_click',
                          'High', '[]', NULL, NULL, 'Pending', '2026-12-19T10:00:00+00:00', '2026-12-19T10:00:00+00:00', 0)
                """
            )
        legacy_track = client.get("/api/real/emergencies/real-b52e9b/track")
        assert legacy_track.status_code == 200
        assert legacy_track.json()["id"] == "REAL-B52E9B"

        # Path-like or malformed tracking ID rejected
        bad_track = client.get("/api/real/emergencies/INVALID-ID/track")
        assert bad_track.status_code == 400


def test_production_secret_mandatory_and_demo_seeding_disabled(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(auth_mod, "is_production_env", lambda: True)
    monkeypatch.setattr(db_mod, "is_production_env", lambda: True)
    monkeypatch.delenv("RELIEF_AUTH_SECRET", raising=False)

    with pytest.raises(RuntimeError, match="RELIEF_AUTH_SECRET"):
        auth_mod.validate_auth_secret()

    monkeypatch.setenv("RELIEF_AUTH_SECRET", "change-me-generate-a-64-char-random-hex-secret")
    with pytest.raises(RuntimeError, match="RELIEF_AUTH_SECRET"):
        auth_mod.validate_auth_secret()

    monkeypatch.setenv("RELIEF_AUTH_SECRET", secrets.token_hex(32))
    auth_mod.validate_auth_secret()

    # Even if RELIEF_SEED_DEMO_ACCOUNTS=true is left set in prod, demo accounts are NOT seeded
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")
    prod_db = db_mod.RealOpsDatabase(db_path=tmp_path / "prod_no_demo.db")
    assert prod_db.authenticate_user("operator1", "ReliefOps@2026") is None


def test_login_brute_force_lockout_and_rate_limiting(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(tmp_path / "sec_rate.db"))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")

    with TestClient(app) as client:
        for _ in range(5):
            r = client.post(
                "/api/real/auth/login",
                json={"username": "operator1", "password": "WrongPassword!"},
            )
            assert r.status_code == 401

        locked = client.post(
            "/api/real/auth/login",
            json={"username": "operator1", "password": "ReliefOps@2026"},
        )
        assert locked.status_code == 429
        assert "Retry-After" in locked.headers

        # Public AI preview rate limit triggers cleanly after threshold
        for _ in range(25):
            ok = client.post(
                "/api/real/ai-preview",
                json={"emergency": "Flood", "description": "Flood water rising", "resource": "Water", "quantity": 10},
            )
            assert ok.status_code == 200
        limited = client.post(
            "/api/real/ai-preview",
            json={"emergency": "Flood", "description": "Flood water rising", "resource": "Water", "quantity": 10},
        )
        assert limited.status_code == 429


def test_security_headers_upload_limit_and_spa_fallback_isolation(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("REAL_OPS_DB_PATH", str(tmp_path / "sec_headers.db"))
    monkeypatch.setenv("RELIEF_SEED_DEMO_ACCOUNTS", "true")

    with TestClient(app) as client:
        health = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
        assert health.status_code == 200
        assert health.headers["X-Content-Type-Options"] == "nosniff"
        assert health.headers["X-Frame-Options"] == "DENY"
        assert "geolocation=(self)" in health.headers["Permissions-Policy"]
        assert "Strict-Transport-Security" in health.headers

        # Unknown /api path must NOT fall through to SPA index.html
        missing_api = client.get("/api/does-not-exist")
        assert missing_api.status_code == 404

        # SPA refresh works when frontend/dist is built
        if (FRONTEND_DIST / "index.html").is_file():
            spa = client.get("/operator/command")
            assert spa.status_code == 200
            assert "<!doctype html>" in spa.text.lower()

        # Oversized CSV rejected cleanly with 413
        tok = client.post(
            "/api/real/auth/login",
            json={"username": "operator1", "password": "ReliefOps@2026"},
        ).json()["access_token"]
        big_csv = b"tweet\n" + (b"flood help needed\n" * 130_000)  # > 2 MB
        too_big = client.post(
            "/api/emergencies/classify-batch-csv",
            headers={"Authorization": f"Bearer {tok}"},
            files={"file": ("big.csv", big_csv, "text/csv")},
        )
        assert too_big.status_code == 413


def test_token_log_redaction_filter():
    filt = TokenRedactionFilter()
    rec = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='GET /ws/real-ops?token=super.secret.sig Authorization: Bearer another.secret.tok HTTP/1.1',
        args=(),
        exc_info=None,
    )
    filt.filter(rec)
    assert "super.secret.sig" not in rec.msg
    assert "another.secret.tok" not in rec.msg
    assert "[REDACTED]" in rec.msg


def test_forwarded_ip_spoofing_resistance_and_docker_audit():
    from types import SimpleNamespace
    from uvicorn.middleware.proxy_headers import _TrustedHosts
    from backend.real_ops.rate_limit import get_client_ip

    # Spoofed leftmost X-Forwarded-For must NOT override the real client IP appended by proxy
    req_from_proxy = SimpleNamespace(
        client=SimpleNamespace(host="10.20.30.40"),
        headers={"x-forwarded-for": "203.0.113.99, 198.51.100.42, 10.0.0.5"},
    )
    assert get_client_ip(req_from_proxy) == "198.51.100.42"

    # Untrusted direct client cannot spoof X-Forwarded-For at all
    req_direct = SimpleNamespace(
        client=SimpleNamespace(host="198.51.100.77"),
        headers={"x-forwarded-for": "203.0.113.99"},
    )
    assert get_client_ip(req_direct) == "198.51.100.77"

    # Uvicorn _TrustedHosts with Dockerfile's CIDR list strips internal proxy hops right-to-left
    trusted = _TrustedHosts("127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10")
    assert "10.20.30.40" in trusted
    assert "100.64.12.8" in trusted
    assert "198.51.100.42" not in trusted
    assert trusted.get_trusted_client_address("203.0.113.99, 198.51.100.42, 100.64.12.8") == (
        "198.51.100.42",
        0,
    )

    root = Path(__file__).resolve().parent.parent
    dockerfile = (root / "Dockerfile").read_text(encoding="utf-8")
    dockerignore = (root / ".dockerignore").read_text(encoding="utf-8")

    # Dockerfile must NOT COPY untracked/missing files or use wildcard proxy trust
    assert "COPY vector_index/" not in dockerfile
    assert "HumAID_sample_50.csv" not in dockerfile
    assert "--forwarded-allow-ips='*'" not in dockerfile
    assert '--forwarded-allow-ips="*"' not in dockerfile
    assert "VectorStore().load_or_build()" in dockerfile
    assert "requirements-render.txt" in dockerfile

    # .dockerignore must exclude secrets, certs, local DBs, and local vector_index
    for expected in ("**/.env", "frontend/certs/", "**/*.pem", "**/*.key", "**/*.db", "vector_index/", "data/"):
        assert expected in dockerignore

