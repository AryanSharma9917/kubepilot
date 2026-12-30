"""Bounded request audit trail with PostgreSQL persistence for staging."""

from collections import deque
from dataclasses import dataclass
from functools import lru_cache
from time import time
from uuid import uuid4

from fastapi import Request, Response

from kubepilot_api.config import get_settings

MAX_AUDIT_EVENTS = 200
AUDIT_EVENTS: deque["AuditEvent"] = deque()


@dataclass(frozen=True)
class AuditEvent:
    """One API request audit event."""

    timestamp: float
    request_id: str
    method: str
    path: str
    status_code: int
    principal: str = "anonymous"
    scope: str = ""
    decision: str = "allowed"


async def audit_middleware(request: Request, call_next: object) -> Response:
    """Record an audit event for each API request."""

    request_id = request.headers.get("x-request-id") or str(uuid4())
    response = await call_next(request)
    response.headers["x-request-id"] = request_id
    route = request.scope.get("route")
    path = getattr(route, "path", request.url.path)
    claims = getattr(request.state, "oidc_claims", {})
    principal = str(claims.get("sub", "anonymous")) if isinstance(claims, dict) else "anonymous"
    parts = request.url.path.split("/")
    scope = parts[parts.index("namespaces") + 1] if "namespaces" in parts else ""
    event = AuditEvent(
            timestamp=time(),
            request_id=request_id,
            method=request.method,
            path=path,
            status_code=response.status_code,
            principal=principal,
            scope=scope,
            decision="denied" if response.status_code in {401, 403, 404} else "allowed",
    )
    AUDIT_EVENTS.append(event)
    if get_settings().environment == "staging":
        _staging_audit_store().put(event, retention=get_settings().audit_retention_events)
    retention = max(1, get_settings().audit_retention_events)
    while len(AUDIT_EVENTS) > retention:
        AUDIT_EVENTS.popleft()
    return response


def recent_audit_events(*, limit: int = 50) -> list[AuditEvent]:
    """Return the most recent audit events first."""

    if get_settings().environment == "staging":
        return _staging_audit_store().list(limit=limit)
    return list(reversed(AUDIT_EVENTS))[:limit]


class PostgresAuditStore:
    """Persist bounded, token-free request decisions in PostgreSQL."""

    def __init__(self, database_url: str) -> None:
        import psycopg

        self._database_url = database_url
        self._psycopg = psycopg
        with self._connect() as connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS request_audit (
                    id BIGSERIAL PRIMARY KEY,
                    timestamp DOUBLE PRECISION NOT NULL,
                    request_id TEXT NOT NULL,
                    method TEXT NOT NULL,
                    path TEXT NOT NULL,
                    status_code INTEGER NOT NULL,
                    principal TEXT NOT NULL,
                    scope TEXT NOT NULL,
                    decision TEXT NOT NULL
                )"""
            )

    def _connect(self):
        return self._psycopg.connect(self._database_url, autocommit=True)

    def put(self, event: AuditEvent, *, retention: int) -> None:
        with self._connect() as connection:
            connection.execute(
                """INSERT INTO request_audit
                (timestamp, request_id, method, path, status_code, principal, scope, decision)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                (
                    event.timestamp, event.request_id, event.method, event.path,
                    event.status_code, event.principal, event.scope, event.decision,
                ),
            )
            connection.execute(
                """DELETE FROM request_audit WHERE id IN (
                    SELECT id FROM request_audit ORDER BY id DESC OFFSET %s
                )""",
                (max(1, retention),),
            )

    def list(self, *, limit: int) -> list[AuditEvent]:
        with self._connect() as connection:
            rows = connection.execute(
                """SELECT timestamp, request_id, method, path, status_code,
                          principal, scope, decision
                   FROM request_audit ORDER BY id DESC LIMIT %s""",
                (limit,),
            ).fetchall()
        return [AuditEvent(*row) for row in rows]


@lru_cache
def _staging_audit_store() -> PostgresAuditStore:
    database_url = get_settings().database_url
    if not database_url:
        raise RuntimeError("Staging audit requires PostgreSQL")
    return PostgresAuditStore(database_url)
