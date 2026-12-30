"""Runtime configuration for the KubePilot API."""

import os
from dataclasses import dataclass
from functools import lru_cache


@dataclass(frozen=True, slots=True)
class Settings:
    """Configuration loaded from environment variables."""

    app_name: str = "KubePilot API"
    environment: str = "development"
    version: str = "0.1.0"
    kubernetes_mode: str = "fixture"
    cluster_display_name: str = "Not labelled"
    kubeconfig_path: str | None = None
    kubernetes_service_url: str = "http://k8s-tool:8081"
    allowed_namespaces: tuple[str, ...] = ()
    allowed_actions: tuple[str, ...] = ()
    api_keys: tuple[str, ...] = ()
    oidc_issuer: str | None = None
    oidc_audience: str | None = None
    oidc_jwks_url: str | None = None
    oidc_required: bool = False
    oidc_role_claim: str = "roles"
    oidc_role_actions: tuple[tuple[str, tuple[str, ...]], ...] = ()
    rate_limit_per_minute: int = 0
    audit_retention_events: int = 200
    database_url: str | None = None
    rag_mode: str = "keyword"
    rag_index_path: str | None = None
    llm_provider: str = "deterministic"
    llm_endpoint: str | None = None
    agent_mode: str = "deterministic"
    otel_exporter_otlp_endpoint: str | None = None
    otel_service_name: str = "kubepilot-api"
    otel_headers: tuple[tuple[str, str], ...] = ()


@lru_cache
def get_settings() -> Settings:
    """Return the process-wide application settings."""

    return Settings(
        app_name=os.getenv("KUBEPILOT_APP_NAME", "KubePilot API"),
        environment=os.getenv("KUBEPILOT_ENVIRONMENT", "development"),
        version=os.getenv("KUBEPILOT_VERSION", "0.1.0"),
        kubernetes_mode=os.getenv("KUBEPILOT_K8S_MODE", "fixture"),
        cluster_display_name=os.getenv("KUBEPILOT_CLUSTER_DISPLAY_NAME", "Not labelled"),
        kubeconfig_path=os.getenv("KUBEPILOT_KUBECONFIG"),
        kubernetes_service_url=os.getenv(
            "KUBEPILOT_K8S_SERVICE_URL",
            "http://k8s-tool:8081",
        ),
        allowed_namespaces=_split_csv(os.getenv("KUBEPILOT_ALLOWED_NAMESPACES", "")),
        allowed_actions=_split_csv(os.getenv("KUBEPILOT_ALLOWED_ACTIONS", "")),
        api_keys=_split_csv(os.getenv("KUBEPILOT_API_KEYS", "")),
        oidc_issuer=os.getenv("KUBEPILOT_OIDC_ISSUER"),
        oidc_audience=os.getenv("KUBEPILOT_OIDC_AUDIENCE"),
        oidc_jwks_url=os.getenv("KUBEPILOT_OIDC_JWKS_URL"),
        oidc_required=_bool_env("KUBEPILOT_OIDC_REQUIRED", default=False),
        oidc_role_claim=os.getenv("KUBEPILOT_OIDC_ROLE_CLAIM", "roles"),
        oidc_role_actions=_split_role_actions(os.getenv("KUBEPILOT_OIDC_ROLE_ACTIONS", "")),
        rate_limit_per_minute=_int_env("KUBEPILOT_RATE_LIMIT_PER_MINUTE", default=0),
        audit_retention_events=_int_env("KUBEPILOT_AUDIT_RETENTION_EVENTS", default=200),
        database_url=os.getenv("KUBEPILOT_DATABASE_URL"),
        rag_mode=os.getenv("KUBEPILOT_RAG_MODE", "keyword"),
        rag_index_path=os.getenv("KUBEPILOT_RAG_INDEX_PATH"),
        llm_provider=os.getenv("KUBEPILOT_LLM_PROVIDER", "deterministic"),
        llm_endpoint=os.getenv("KUBEPILOT_LLM_ENDPOINT"),
        agent_mode=os.getenv("KUBEPILOT_AGENT_MODE", "deterministic"),
        otel_exporter_otlp_endpoint=os.getenv("KUBEPILOT_OTEL_EXPORTER_OTLP_ENDPOINT"),
        otel_service_name=os.getenv("KUBEPILOT_OTEL_SERVICE_NAME", "kubepilot-api"),
        otel_headers=_split_key_values(os.getenv("KUBEPILOT_OTEL_HEADERS", "")),
    )


def validate_staging_settings(settings: Settings) -> None:
    """Reject an incomplete or unsafe in-cluster staging configuration."""

    if settings.environment != "staging":
        return
    required = {
        "KUBEPILOT_K8S_MODE=in_cluster": settings.kubernetes_mode == "in_cluster",
        "KUBEPILOT_ALLOWED_NAMESPACES": bool(settings.allowed_namespaces),
        "KUBEPILOT_ALLOWED_ACTIONS": bool(settings.allowed_actions),
        "KUBEPILOT_OIDC_ISSUER": bool(settings.oidc_issuer),
        "KUBEPILOT_OIDC_AUDIENCE": bool(settings.oidc_audience),
        "KUBEPILOT_OIDC_JWKS_URL": bool(settings.oidc_jwks_url),
        "KUBEPILOT_OIDC_REQUIRED=true": settings.oidc_required,
        "KUBEPILOT_OIDC_ROLE_ACTIONS": bool(settings.oidc_role_actions),
        "KUBEPILOT_DATABASE_URL": bool(settings.database_url),
        "KUBEPILOT_LLM_PROVIDER=deterministic": settings.llm_provider == "deterministic",
        "KUBEPILOT_AGENT_MODE=deterministic": settings.agent_mode == "deterministic",
    }
    missing = [name for name, present in required.items() if not present]
    if missing:
        raise ValueError("Staging configuration is incomplete: " + ", ".join(missing))


def _split_csv(value: str) -> tuple[str, ...]:
    return tuple(item.strip() for item in value.split(",") if item.strip())


def _split_key_values(value: str) -> tuple[tuple[str, str], ...]:
    pairs: list[tuple[str, str]] = []
    for item in value.split(","):
        if "=" not in item:
            continue
        key, item_value = item.split("=", 1)
        key = key.strip()
        item_value = item_value.strip()
        if key and item_value:
            pairs.append((key, item_value))
    return tuple(pairs)


def _int_env(name: str, *, default: int) -> int:
    value = os.getenv(name)
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        return default


def _bool_env(name: str, *, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _split_role_actions(value: str) -> tuple[tuple[str, tuple[str, ...]], ...]:
    mappings: list[tuple[str, tuple[str, ...]]] = []
    for item in value.split(";"):
        if "=" not in item:
            continue
        role, actions = item.split("=", 1)
        role = role.strip()
        if role:
            mappings.append((role, _split_csv(actions)))
    return tuple(mappings)
