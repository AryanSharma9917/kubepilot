"""Frozen second-pass synthetic cases, created after diagnosis rules were fixed."""

from dataclasses import dataclass

import pytest

from agent.incidents import build_deployment_incident_report
from agent.tools.kubernetes import DeploymentDiagnosis, PodStatus, WorkloadHealth


@dataclass(frozen=True)
class Snapshot:
    family: str
    number: int
    reasons: tuple[str, ...]
    expected_claim: str
    cited_reasons: tuple[str, ...]


# Five distinct rollout states per family. These snapshots were not used to tune
# the diagnosis code; the source signals and expected claims are frozen here.
SNAPSHOTS = tuple(
    Snapshot(family, number, reasons, expected_claim, citations)
    for family, reasons, expected_claim, citations in (
        ("pull", ("ImagePullBackOff",), "image pull failed", ("ImagePullBackOff",)),
        ("crash", ("CrashLoopBackOff",), "process crash", ("CrashLoopBackOff",)),
        ("ready", ("ReadinessProbeFailed",), "readiness endpoint", ("ReadinessProbeFailed",)),
        ("schedule", ("Unschedulable",), "Scheduling constraints", ("Unschedulable",)),
        (
            "mixed", ("ImagePullBackOff", "CrashLoopBackOff"),
            "Two independent signals", ("ImagePullBackOff", "CrashLoopBackOff"),
        ),
        ("incomplete", (), "Insufficient evidence", ()),
    )
    for number in range(1, 6)
)


@pytest.mark.parametrize("snapshot", SNAPSHOTS, ids=lambda item: f"{item.family}-{item.number}")
def test_independent_snapshot_claim_has_support(snapshot: Snapshot) -> None:
    desired = snapshot.number + 1
    ready = snapshot.number - 1
    pods = tuple(
        PodStatus(
            "payments", f"{snapshot.family}-{snapshot.number}-{index}",
            "Pending", False, 0, reason,
        )
        for index, reason in enumerate(snapshot.reasons)
    )
    diagnosis = DeploymentDiagnosis(
        "payments",
        f"{snapshot.family}-{snapshot.number}",
        WorkloadHealth(
            "payments", "checkout", "Deployment", desired, ready,
            "Degraded", "Rollout stalled",
        ),
        pods=pods,
    )
    report = build_deployment_incident_report(diagnosis)
    assert snapshot.expected_claim in report.probable_cause
    pod_evidence = " ".join(item.message for item in report.evidence if item.source == "pod")
    for reason in snapshot.cited_reasons:
        assert reason in pod_evidence
    if not snapshot.cited_reasons:
        assert not pod_evidence
