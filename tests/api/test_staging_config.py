import httpx
import kubepilot_api.audit as audit
import kubepilot_api.auth as auth
import pytest
from kubepilot_api.config import Settings, get_settings, validate_staging_settings
from kubepilot_api.main import create_app


def test_staging_rejects_missing_identity_and_scope() -> None:
    with pytest.raises(ValueError, match="KUBEPILOT_OIDC_ISSUER"):
        validate_staging_settings(Settings(environment="staging"))


def test_staging_accepts_explicit_local_profile() -> None:
    validate_staging_settings(
        Settings(
            environment="staging",
            kubernetes_mode="in_cluster",
            allowed_namespaces=("payments",),
            allowed_actions=("cluster:health", "deployment:diagnose"),
            oidc_issuer="https://issuer.test",
            oidc_audience="kubepilot-api",
            oidc_jwks_url="https://issuer.test/jwks",
            oidc_required=True,
            oidc_role_actions=(("operator", ("cluster:health", "deployment:diagnose")),),
            database_url="postgresql://localhost/test",
        )
    )


@pytest.mark.anyio
async def test_staging_chat_fails_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    values = {
        "KUBEPILOT_ENVIRONMENT": "staging",
        "KUBEPILOT_K8S_MODE": "in_cluster",
        "KUBEPILOT_ALLOWED_NAMESPACES": "payments",
        "KUBEPILOT_ALLOWED_ACTIONS": "cluster:health,deployment:diagnose",
        "KUBEPILOT_OIDC_ISSUER": "https://issuer.test",
        "KUBEPILOT_OIDC_AUDIENCE": "kubepilot-api",
        "KUBEPILOT_OIDC_JWKS_URL": "https://issuer.test/jwks",
        "KUBEPILOT_OIDC_REQUIRED": "true",
        "KUBEPILOT_OIDC_ROLE_ACTIONS": "operator=cluster:health,deployment:diagnose",
        "KUBEPILOT_DATABASE_URL": "postgresql://localhost/test",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    monkeypatch.setattr(auth, "_decode_oidc_token", lambda token, settings: {"roles": ["operator"]})
    recorded = []
    monkeypatch.setattr(
        audit,
        "_staging_audit_store",
        lambda: type("Store", (), {"put": lambda self, event, retention: recorded.append(event)})(),
    )
    try:
        transport = httpx.ASGITransport(app=create_app())
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            anonymous = await client.post("/api/v1/chat", json={"message": "checkout"})
            authenticated = await client.post(
                "/api/v1/chat",
                json={"message": "checkout"},
                headers={"authorization": "Bearer local-test-token"},
            )
        assert anonymous.status_code == 401
        assert authenticated.status_code == 403
        assert [event.decision for event in recorded] == ["denied", "denied"]
    finally:
        get_settings.cache_clear()
