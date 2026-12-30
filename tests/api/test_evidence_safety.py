"""Synthetic credentials must not leave the report boundary."""

from datetime import UTC, datetime, timedelta

import httpx
import kubepilot_api.services.cluster as cluster_service
import pytest
from kubepilot_api.evidence_safety import sanitize_text
from kubepilot_api.schemas import IncidentReportResponse

from agent.tools.kubernetes import (
    ContainerLog,
    DeploymentDiagnosis,
    KubernetesEvent,
    PodStatus,
    WorkloadHealth,
)


@pytest.mark.anyio
async def test_secret_is_redacted_in_api_saved_report_and_export(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret = "fixture-only-sensitive-value"
    diagnosis = DeploymentDiagnosis(
        namespace="payments",
        name="checkout",
        health=WorkloadHealth("payments", "checkout", "Deployment", 1, 0, "Degraded", "0 ready"),
        pods=(PodStatus("payments", "checkout-pod", "Pending", False, 0, "ImagePullBackOff"),),
        events=(
            KubernetesEvent(
                "payments", "checkout-pod", "Failed", f"token={secret}", "Warning"
            ),
        ),
        logs=(ContainerLog("payments", "checkout-pod", "app", f"password: {secret}"),),
    )

    class Diagnoser:
        async def diagnose(self, *, namespace: str, name: str) -> DeploymentDiagnosis:
            return diagnosis

    monkeypatch.setattr(
        cluster_service, "create_deployment_diagnoser", lambda **kwargs: Diagnoser()
    )
    path = "/api/v1/cluster/namespaces/payments/deployments/checkout"
    direct = await client.get(path + "/diagnose")
    created = await client.get(path + "/incident-report")
    report_id = created.json()["report_id"]
    reopened = await client.get(f"/api/v1/cluster/incident-reports/{report_id}")
    exported = await client.get(f"/api/v1/cluster/incident-reports/{report_id}.md")
    audit = await client.get("/api/v1/audit/events")
    for response in (direct, created, reopened, exported):
        assert response.status_code == 200
        assert secret not in response.text
        assert "[REDACTED]" in response.text
    assert audit.status_code == 200
    assert secret not in audit.text


@pytest.mark.anyio
async def test_partial_and_stale_evidence_are_saved(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    health = WorkloadHealth("payments", "checkout", "Deployment", 1, 0, "Degraded", "0 ready")
    snapshots = [
        DeploymentDiagnosis("payments", "checkout", health),
        DeploymentDiagnosis(
            "payments", "checkout", health,
            pods=(PodStatus("payments", "checkout-pod", "Pending", False, 0, "ImagePullBackOff"),),
            events=(KubernetesEvent(
                "payments", "checkout-pod", "Failed", "Pull failed", "Warning",
                datetime.now(UTC) - timedelta(hours=1),
            ),),
        ),
    ]

    class Diagnoser:
        async def diagnose(self, *, namespace: str, name: str) -> DeploymentDiagnosis:
            return snapshots.pop(0)

    monkeypatch.setattr(
        cluster_service, "create_deployment_diagnoser", lambda **kwargs: Diagnoser()
    )
    path = "/api/v1/cluster/namespaces/payments/deployments/checkout/incident-report"
    partial = await client.get(path)
    stale = await client.get(path)
    assert partial.json()["evidence_status"] == "partial"
    assert stale.json()["evidence_status"] == "stale"
    exported = await client.get(
        f"/api/v1/cluster/incident-reports/{stale.json()['report_id']}.md"
    )
    assert "Evidence status: stale" in exported.text


def test_old_report_without_evidence_status_remains_readable() -> None:
    old = IncidentReportResponse.model_validate({
        "report_id": "old",
        "generated_at": datetime.now(UTC),
        "title": "Old report",
        "severity": "warning",
        "summary": "Old summary",
        "probable_cause": "Unknown",
        "operator_impact": "Unknown",
        "impacted_resource": "payments/deployment/checkout",
    })
    assert old.evidence_status == "unknown"


def test_common_credential_forms_are_redacted() -> None:
    value = (
        "AWS_SECRET_ACCESS_KEY=fixture-value "
        "Authorization: Bearer fixture.jwt.token "
        "https://user:password@example.invalid/path"
    )
    sanitized = sanitize_text(value)
    assert "fixture-value" not in sanitized
    assert "fixture.jwt.token" not in sanitized
    assert "user:password" not in sanitized
