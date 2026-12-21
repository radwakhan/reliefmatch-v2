from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Callable, Optional

from fastapi import Depends, HTTPException, Request, WebSocket, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend.real_ops.rate_limit import is_production_env

VALID_ROLES = ("operator", "rescue_team", "reporter")

_DEV_FALLBACK_SECRET = secrets.token_hex(32)
_PLACEHOLDER_PREFIXES = ("change-me", "your-", "replace-with")
_bearer = HTTPBearer(auto_error=False)


def validate_auth_secret() -> None:
    """Enforce mandatory, high-entropy RELIEF_AUTH_SECRET when running in production."""
    secret = (os.getenv("RELIEF_AUTH_SECRET") or "").strip()
    if is_production_env():
        if not secret or len(secret) < 32 or secret.lower().startswith(_PLACEHOLDER_PREFIXES):
            raise RuntimeError(
                "Production startup blocked: RELIEF_AUTH_SECRET must be set to a random value "
                "of at least 32 characters (not an example placeholder)."
            )


def _get_secret() -> bytes:
    secret = (os.getenv("RELIEF_AUTH_SECRET") or "").strip()
    if is_production_env():
        if not secret or len(secret) < 32 or secret.lower().startswith(_PLACEHOLDER_PREFIXES):
            raise RuntimeError("RELIEF_AUTH_SECRET is missing or insecure for production use.")
        return secret.encode("utf-8")
    return (secret or _DEV_FALLBACK_SECRET).encode("utf-8")


def hash_password(password: str, salt: Optional[str] = None) -> str:
    """Hash a password with PBKDF2-HMAC-SHA256."""
    actual_salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        actual_salt.encode("utf-8"),
        120_000,
    ).hex()
    return f"{actual_salt}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification of password against salt$digest."""
    try:
        salt, expected = stored_hash.split("$", 1)
    except ValueError:
        return False
    candidate = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        120_000,
    ).hex()
    return hmac.compare_digest(candidate, expected)


def create_access_token(
    *,
    user_id: str,
    username: str,
    role: str,
    team_id: Optional[str] = None,
    ttl_seconds: int = 86_400,
) -> str:
    """Create a compact HMAC-SHA256 signed bearer token."""
    payload = {
        "sub": user_id,
        "username": username,
        "role": role,
        "team_id": team_id,
        "exp": int(time.time()) + ttl_seconds,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = base64.urlsafe_b64encode(
        hmac.new(_get_secret(), body.encode("ascii"), hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    return f"{body}.{sig}"


def decode_access_token(token: str) -> dict:
    """Verify HMAC signature and expiry, returning decoded claims."""
    try:
        body, sig = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token format.",
        ) from exc

    expected_sig = base64.urlsafe_b64encode(
        hmac.new(_get_secret(), body.encode("ascii"), hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")

    if not hmac.compare_digest(sig, expected_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token signature.",
        )

    padded = body + "=" * (-len(body) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        ) from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has expired.",
        )
    return payload


def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> Optional[dict]:
    if not credentials or not credentials.credentials:
        return None
    return decode_access_token(credentials.credentials)


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> dict:
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to access Real Operations resources.",
        )
    return decode_access_token(credentials.credentials)


def require_roles(*roles: str) -> Callable:
    def _dependency(user: dict = Depends(get_current_user)) -> dict:
        if user.get("role") not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{user.get('role')}' is not authorized for this action. Required: {', '.join(roles)}.",
            )
        return user

    return _dependency


def verify_ws_token(websocket: WebSocket) -> Optional[dict]:
    """Validate token from query parameter `?token=...` or Authorization header."""
    token = websocket.query_params.get("token")
    if not token:
        auth_header = websocket.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
    if not token:
        return None
    try:
        return decode_access_token(token)
    except HTTPException:
        return None


def get_db_from_request(request: Request):
    return request.app.state.real_ops_db
