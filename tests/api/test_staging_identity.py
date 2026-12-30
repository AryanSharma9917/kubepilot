"""Exercise signed local identities without an external identity provider."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import jwt
import kubepilot_api.audit as audit
import kubepilot_api.auth as auth
import kubepilot_api.routes.cluster as cluster_routes
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from kubepilot_api.config import get_settings
from kubepilot_api.incident_store import InMemoryIncidentReportStore
from kubepilot_api.main import create_app
from kubepilot_api.schemas import IncidentReportResponse


@pytest.mark.anyio
async def test_signed_local_roles_and_historical_report_scope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = {
        "KUBEPILOT_ENVIRONMENT": "staging",
        "KUBEPILOT_K8S_MODE": "in_cluster",
        "KUBEPILOT_ALLOWED_NAMESPACES": "payments",
        "KUBEPILOT_ALLOWED_ACTIONS": "deployment:incident-report",
        "KUBEPILOT_OIDC_ISSUER": "https://local-issuer.test",
        "KUBEPILOT_OIDC_AUDIENCE": "kubepilot-api",
        "KUBEPILOT_OIDC_JWKS_URL": "https://local-issuer.test/jwks",
        "KUBEPILOT_OIDC_REQUIRED": "true",
        "KUBEPILOT_OIDC_ROLE_ACTIONS": "operator=deployment:incident-report;viewer=cluster:health",
        "KUBEPILOT_DATABASE_URL": "postgresql://local/test",
    }
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    get_settings.cache_clear()
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    key = SimpleNamespace(key=private_key.public_key())
    monkeypatch.setattr(
        auth,
        "_jwks_client",
        lambda url: SimpleNamespace(get_signing_key_from_jwt=lambda token: key),
    )
    monkeypatch.setattr(
        audit,
        "_staging_audit_store",
        lambda: SimpleNamespace(put=lambda event, retention: None),
    )
    store = InMemoryIncidentReportStore()
    for namespace in ("payments", "platform"):
        store.put(
            IncidentReportResponse(
                report_id=namespace,
                generated_at=datetime.now(UTC),
                title=f"Deployment incident: {namespace}/deployment/checkout",
                severity="warning",
                summary="Synthetic rollout",
                probable_cause="Unknown",
                operator_impact="Synthetic impact",
                impacted_resource=f"{namespace}/deployment/checkout",
            )
        )
    monkeypatch.setattr(cluster_routes, "get_incident_report_store", lambda: store)

    def token(subject: str, role: str) -> str:
        return jwt.encode(
            {
                "sub": subject,
                "roles": [role],
                "iss": "https://local-issuer.test",
                "aud": "kubepilot-api",
                "exp": datetime.now(UTC) + timedelta(minutes=5),
            },
            private_key,
            algorithm="RS256",
        )

    try:
        transport = httpx.ASGITransport(app=create_app())
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            path = "/api/v1/cluster/incident-reports"
            anonymous = await client.get(path)
            viewer_auth = {"authorization": f"Bearer {token('bob', 'viewer')}"}
            viewer = await client.get(path, headers=viewer_auth)
            operator = {"authorization": f"Bearer {token('alice', 'operator')}"}
            listing = await client.get(path, headers=operator)
            allowed = await client.get(path + "/payments", headers=operator)
            denied = await client.get(path + "/platform", headers=operator)
        assert anonymous.status_code == 401
        assert viewer.status_code == 403
        assert [item["report_id"] for item in listing.json()["reports"]] == ["payments"]
        assert allowed.status_code == 200
        assert denied.status_code == 403
    finally:
        get_settings.cache_clear()
