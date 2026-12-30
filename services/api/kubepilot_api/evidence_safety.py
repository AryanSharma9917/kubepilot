"""Remove common credential forms before evidence leaves the API boundary."""

import re
from dataclasses import replace

from agent.tools.kubernetes import DeploymentDiagnosis

_CREDENTIAL = re.compile(
    r"(?i)\b([a-z0-9_]*(?:password|passwd|token|api[_-]?key|secret)[a-z0-9_]*)"
    r"\s*[:=]\s*"
    r"(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)"
)
_BEARER = re.compile(r"(?i)\bbearer\s+[a-z0-9._~+/=-]+")
_URL_USERINFO = re.compile(r"(https?://)[^\s/@:]+:[^\s/@]+@")


def sanitize_text(value: str) -> str:
    """Redact credential values while preserving the surrounding signal."""

    value = _CREDENTIAL.sub(lambda match: f"{match.group(1)}=[REDACTED]", value)
    value = _BEARER.sub("Bearer [REDACTED]", value)
    return _URL_USERINFO.sub(r"\1[REDACTED]@", value)


def sanitize_diagnosis(diagnosis: DeploymentDiagnosis) -> DeploymentDiagnosis:
    """Return a safe copy used for API output and saved reports."""

    return replace(
        diagnosis,
        health=replace(diagnosis.health, reason=sanitize_text(diagnosis.health.reason)),
        events=tuple(
            replace(event, message=sanitize_text(event.message))
            for event in diagnosis.events
        ),
        logs=tuple(replace(log, text=sanitize_text(log.text)) for log in diagnosis.logs),
        recommendations=tuple(sanitize_text(item) for item in diagnosis.recommendations),
    )
