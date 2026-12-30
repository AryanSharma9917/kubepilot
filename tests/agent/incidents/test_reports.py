from agent.incidents import build_deployment_incident_report
from agent.tools.kubernetes import (
    ContainerLog,
    DeploymentDiagnosis,
    KubernetesEvent,
    PodStatus,
    WorkloadHealth,
)


def test_build_deployment_incident_report_marks_zero_ready_as_critical() -> None:
    diagnosis = DeploymentDiagnosis(
        namespace="payments",
        name="checkout",
        health=WorkloadHealth(
            namespace="payments",
            name="checkout",
            kind="Deployment",
            desired_replicas=3,
            ready_replicas=0,
            status="Degraded",
            reason="Image pull is failing",
        ),
        pods=(
            PodStatus(
                namespace="payments",
                name="checkout-abc",
                phase="Pending",
                ready=False,
                restart_count=0,
                reason="ImagePullBackOff",
            ),
        ),
        events=(
            KubernetesEvent(
                namespace="payments",
                involved_object="pod/checkout-abc",
                reason="Failed",
                message="Failed to pull image",
                event_type="Warning",
            ),
        ),
        logs=(
            ContainerLog(
                namespace="payments",
                pod_name="checkout-abc",
                container_name="checkout",
                text="panic: missing PAYMENT_GATEWAY_URL environment variable",
                previous=True,
            ),
        ),
        recommendations=("Verify image tag and registry credentials.",),
    )

    report = build_deployment_incident_report(
        diagnosis,
        sources=("Deployment rollout failures",),
    )

    assert report.severity == "critical"
    assert report.impacted_resource == "payments/deployment/checkout"
    assert "0/3 replicas ready" in report.summary
    assert report.probable_cause == (
        "Container image pull failed; the exact registry or image cause is unverified."
    )
    assert "no ready replicas" in report.operator_impact
    assert "CRITICAL" in report.status_update
    assert report.next_actions == ("Verify image tag and registry credentials.",)
    assert report.sources == ("Deployment rollout failures",)
    assert [item.source for item in report.evidence] == [
        "deployment", "pod", "event", "log",
    ]
    assert [item.source for item in report.timeline] == [
        "deployment", "pod", "event", "log",
    ]


def test_mixed_checkout_signals_preserve_uncertainty() -> None:
    diagnosis = DeploymentDiagnosis(
        namespace="payments",
        name="checkout",
        health=WorkloadHealth(
            "payments", "checkout", "Deployment", 3, 1, "Degraded", "2 unavailable"
        ),
        pods=(
            PodStatus("payments", "checkout-a", "Pending", False, 0, "ImagePullBackOff"),
            PodStatus("payments", "checkout-b", "Running", False, 5, "CrashLoopBackOff"),
        ),
    )
    report = build_deployment_incident_report(diagnosis)
    assert "image pull failure" in report.probable_cause
    assert "crashing container" in report.probable_cause
    assert "not yet established" in report.probable_cause


def test_build_deployment_incident_report_marks_healthy_deployment_as_info() -> None:
    diagnosis = DeploymentDiagnosis(
        namespace="default",
        name="kubepilot-api",
        health=WorkloadHealth(
            namespace="default",
            name="kubepilot-api",
            kind="Deployment",
            desired_replicas=2,
            ready_replicas=2,
            status="Healthy",
            reason="All replicas are ready",
        ),
    )

    report = build_deployment_incident_report(diagnosis)

    assert report.severity == "info"
    assert report.summary == (
        "default/deployment/kubepilot-api currently has all desired replicas ready."
    )
    assert report.probable_cause == "No active incident cause detected."
    assert report.operator_impact == "No current operator impact."
