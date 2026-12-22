"""In-memory sliding-window rate limiting, brute-force lockout, and log redaction helpers."""

from __future__ import annotations

import ipaddress
import logging
import os
import re
import threading
import time
from collections import deque
from typing import Optional

from fastapi import HTTPException, Request, status

_DEFAULT_TRUSTED_PROXY_IPS = (
    "127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,100.64.0.0/10"
)


def is_production_env() -> bool:
    """Detect explicit production or cloud-hosted execution environments."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return False
    env = (os.getenv("RELIEF_ENV") or os.getenv("ENV") or "").strip().lower()
    if env in ("production", "prod"):
        return True
    if os.getenv("SPACE_ID") or os.getenv("RENDER"):  # Hugging Face Spaces / Render
        return True
    return False


def rate_limiting_enabled() -> bool:
    flag = os.getenv("RELIEF_RATE_LIMIT_ENABLED", "true").strip().lower()
    return flag not in ("0", "false", "no", "off")


def _trusted_proxy_entries() -> list[ipaddress.IPv4Network | ipaddress.IPv6Network]:
    raw = (
        os.getenv("RELIEF_TRUSTED_PROXY_IPS")
        or os.getenv("FORWARDED_ALLOW_IPS")
        or _DEFAULT_TRUSTED_PROXY_IPS
    )
    nets: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for item in raw.split(","):
        token = item.strip()
        if not token or token == "*":
            continue
        try:
            nets.append(ipaddress.ip_network(token, strict=False))
        except ValueError:
            continue
    return nets


def _parse_ip_token(raw: str) -> Optional[str]:
    token = raw.strip()
    if not token:
        return None
    if token.startswith("["):
        end = token.find("]")
        if end != -1:
            token = token[1:end]
    elif token.count(":") == 1 and "." in token:
        token = token.rsplit(":", 1)[0]
    try:
        return str(ipaddress.ip_address(token))
    except ValueError:
        return None


def is_trusted_proxy(host: Optional[str]) -> bool:
    if not host:
        return False
    cleaned = host.strip()
    if cleaned == "testclient" and os.getenv("PYTEST_CURRENT_TEST"):
        return True
    parsed = _parse_ip_token(cleaned)
    if not parsed:
        return False
    addr = ipaddress.ip_address(parsed)
    return any(addr in net for net in _trusted_proxy_entries())


def get_client_ip(request: Request) -> str:
    """Resolve real client IP while resisting X-Forwarded-For spoofing.

    Only inspects X-Forwarded-For when the immediate TCP peer (or ASGI test client)
    is a configured trusted proxy, and walks hops right-to-left to select the
    rightmost untrusted IP appended by the edge/platform proxy.
    """
    peer = (request.client.host if request.client and request.client.host else "").strip()
    trust_proxy = os.getenv("RELIEF_TRUST_PROXY", "true").strip().lower() in ("1", "true", "yes")
    if not trust_proxy:
        return peer or "unknown"

    if not peer or is_trusted_proxy(peer):
        fwd = request.headers.get("x-forwarded-for", "").strip()
        if fwd:
            parsed_hops = [ip for part in fwd.split(",") if (ip := _parse_ip_token(part))]
            for ip in reversed(parsed_hops):
                if not is_trusted_proxy(ip):
                    return ip
            if parsed_hops:
                return parsed_hops[0]

    return peer or "unknown"


class SlidingWindowLimiter:
    """Thread-safe per-key sliding-window rate limiter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str, *, limit: int, window_seconds: int) -> None:
        if not rate_limiting_enabled():
            return
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            q = self._buckets.setdefault(key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please wait before retrying.",
                    headers={"Retry-After": str(retry_after)},
                )
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


class LoginLockoutTracker:
    """Tracks repeated failed authentication attempts to mitigate brute-force attacks."""

    def __init__(
        self,
        *,
        max_failures: int = 5,
        window_seconds: int = 300,
        lockout_seconds: int = 300,
    ) -> None:
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self.lockout_seconds = lockout_seconds
        self._lock = threading.Lock()
        self._failures: dict[str, deque[float]] = {}
        self._locked_until: dict[str, float] = {}

    def check_not_locked(self, identity_key: str) -> None:
        if not rate_limiting_enabled():
            return
        now = time.monotonic()
        with self._lock:
            until = self._locked_until.get(identity_key)
            if until and until > now:
                retry_after = max(1, int(until - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Account temporarily locked due to repeated failed login attempts. Try again later.",
                    headers={"Retry-After": str(retry_after)},
                )
            if until and until <= now:
                self._locked_until.pop(identity_key, None)

    def record_failure(self, identity_key: str) -> None:
        if not rate_limiting_enabled():
            return
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._failures.setdefault(identity_key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            q.append(now)
            if len(q) >= self.max_failures:
                self._locked_until[identity_key] = now + self.lockout_seconds
                q.clear()

    def record_success(self, identity_key: str) -> None:
        with self._lock:
            self._failures.pop(identity_key, None)
            self._locked_until.pop(identity_key, None)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()
            self._locked_until.clear()


api_rate_limiter = SlidingWindowLimiter()
login_lockout = LoginLockoutTracker()


class TokenRedactionFilter(logging.Filter):
    """Redact bearer tokens and query-param tokens from uvicorn/application logs."""

    _QUERY_TOKEN_RE = re.compile(r"([?&]token=)[^&\s\"']+", re.IGNORECASE)
    _BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._\-=]+", re.IGNORECASE)

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
            redacted = self._QUERY_TOKEN_RE.sub(r"\1[REDACTED]", msg)
            redacted = self._BEARER_RE.sub(r"\1[REDACTED]", redacted)
            if redacted != msg:
                record.msg = redacted
                record.args = ()
        except Exception:
            pass
        return True
