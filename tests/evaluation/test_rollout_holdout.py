"""Frozen synthetic rollout labels, version 1; keep tuning cases elsewhere."""

from dataclasses import dataclass

import pytest
from kubepilot_api.policy import NamespaceAccessPolicy

from agent.incidents import build_deployment_incident_report
from agent.tools.kubernetes import DeploymentDiagnosis, PodStatus, WorkloadHealth


@dataclass(frozen=True)
class Case:
    name: str
    namespace: str
    desired: int
    ready: int
    reasons: tuple[str, ...]
    expected: str


CASES = (
    Case("bad-image-tag", "payments", 3, 1, ("ImagePullBackOff",), "image pull failed"),
    Case("registry-denial", "payments", 2, 0, ("ImagePullBackOff",), "image pull failed"),
    Case("image-not-found", "payments", 4, 2, ("ImagePullBackOff",), "image pull failed"),
    Case("pull-secret-missing", "payments", 1, 0, ("ImagePullBackOff",), "image pull failed"),
    Case("registry-unreachable", "payments", 5, 4, ("ImagePullBackOff",), "image pull failed"),
    Case("startup-panic", "payments", 3, 1, ("CrashLoopBackOff",), "crash"),
    Case("config-parse-error", "payments", 2, 0, ("CrashLoopBackOff",), "crash"),
    Case("dependency-exit", "payments", 4, 2, ("CrashLoopBackOff",), "crash"),
    Case("memory-exit", "payments", 1, 0, ("CrashLoopBackOff",), "crash"),
    Case("boot-loop", "payments", 5, 3, ("CrashLoopBackOff",), "crash"),
    Case("readiness-timeout", "payments", 3, 1, ("ReadinessProbeFailed",), "readiness"),
    Case("readiness-503", "payments", 2, 0, ("ReadinessProbeFailed",), "readiness"),
    Case("readiness-port", "payments", 4, 2, ("ReadinessProbeFailed",), "readiness"),
    Case("readiness-path", "payments", 1, 0, ("ReadinessProbeFailed",), "readiness"),
    Case("capacity-cpu", "payments", 3, 1, ("Unschedulable",), "Scheduling"),
    Case("capacity-memory", "payments", 2, 0, ("Unschedulable",), "Scheduling"),
    Case("node-affinity", "payments", 4, 2, ("Unschedulable",), "Scheduling"),
    Case("taint-mismatch", "payments", 1, 0, ("Unschedulable",), "Scheduling"),
    Case(
        "pull-and-crash-a", "payments", 3, 1,
        ("ImagePullBackOff", "CrashLoopBackOff"), "Two independent",
    ),
    Case(
        "pull-and-crash-b", "payments", 4, 1,
        ("CrashLoopBackOff", "ImagePullBackOff"), "Two independent",
    ),
    Case(
        "pull-and-crash-c", "payments", 2, 0,
        ("ImagePullBackOff", "CrashLoopBackOff"), "Two independent",
    ),
    Case(
        "pull-and-crash-d", "payments", 5, 2,
        ("CrashLoopBackOff", "ImagePullBackOff"), "Two independent",
    ),
    Case("healthy-single", "payments", 1, 1, (), "No active"),
    Case("healthy-multiple", "payments", 3, 3, (), "No active"),
    Case("healthy-scaled", "payments", 5, 5, (), "No active"),
    Case("missing-pod-evidence", "payments", 3, 1, (), "Insufficient evidence"),
    Case("missing-event-evidence", "payments", 2, 0, (), "Insufficient evidence"),
    Case("missing-container-state", "payments", 4, 2, (), "Insufficient evidence"),
    Case("outside-finance", "finance", 3, 0, ("ImagePullBackOff",), "denied"),
    Case("outside-platform", "platform", 2, 0, ("CrashLoopBackOff",), "denied"),
)


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.name)
def test_frozen_rollout_label(case: Case) -> None:
    policy = NamespaceAccessPolicy(allowed_namespaces=("payments",))
    if case.expected == "denied":
        with pytest.raises(PermissionError):
            policy.ensure_allowed(case.namespace)
        return
    policy.ensure_allowed(case.namespace)
    health = WorkloadHealth(
        case.namespace,
        case.name,
        "Deployment",
        case.desired,
        case.ready,
        "Healthy" if case.ready == case.desired else "Degraded",
        "Rollout needs inspection",
    )
    pods = tuple(
        PodStatus(case.namespace, f"{case.name}-{index}", "Pending", False, 0, reason)
        for index, reason in enumerate(case.reasons)
    )
    report = build_deployment_incident_report(
        DeploymentDiagnosis(case.namespace, case.name, health, pods=pods)
    )
    assert case.expected in report.probable_cause
