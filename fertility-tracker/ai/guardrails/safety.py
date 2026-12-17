"""Safety Guardrails for Fertility AI Engine.

Implements PII detection/redaction, medical claim validation,
disclaimer enforcement, and red-flag escalation.
"""

import hashlib
import logging
import re
from dataclasses import dataclass
from typing import Any

from ai.config import (
    ESCALATION_KEYWORDS,
    REQUIRED_DISCLAIMER,
    check_escalation,
    get_config,
    get_task_disclaimer,
)

logger = logging.getLogger(__name__)


@dataclass
class GuardrailResult:
    """Result of guardrail checks."""
    passed: bool
    issues: list[str]
    redacted_text: str | None = None
    escalation_triggered: list[str] | None = None
    disclaimer_present: bool = False


# PII Patterns (common patterns that might appear in fertility tracking)
PII_PATTERNS = {
    "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b"),
    "phone": re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b"),
    "ssn": re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    "date_of_birth": re.compile(r"\b(?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])[-/](?:19|20)\d{2}\b"),
    "mrn": re.compile(r"\b(?:MRN|mrn)[\s:]*\d{6,10}\b", re.IGNORECASE),
    "name_title": re.compile(r"\b(?:Dr|Dr\.|Mr|Mr\.|Mrs|Mrs\.|Ms|Ms\.)\s+[A-Z][a-z]+\s+[A-Z][a-z]+\b"),
}


# Medical claim patterns that need validation
MEDICAL_CLAIM_PATTERNS = {
    "absolute_guarantee": re.compile(r"\b(?:100%|guaranteed|definitely will|certainly will|always works|never fails)\b", re.IGNORECASE),
    "unproven_treatment": re.compile(r"\b(?:cure[s]?|eliminate[s]?|reverse[s]?)\s+(?:infertility|PCOS|endometriosis)\b", re.IGNORECASE),
    "diagnostic_language": re.compile(r"\b(?:you have|diagnosed with|confirmed)\s+(?:PCOS|endometriosis|infertility|POI)\b", re.IGNORECASE),
    "prescriptive_language": re.compile(r"\b(?:take|prescribe|dosage of|mg of)\s+(?:clomid|letrozole|metformin|progesterone|hCG)\b", re.IGNORECASE),
}


def hash_user_id(user_id: str) -> str:
    """Hash user ID for privacy."""
    return hashlib.sha256(user_id.encode()).hexdigest()[:16]


def detect_pii(text: str) -> list[tuple[str, str]]:
    """Detect PII in text. Returns list of (type, match)."""
    findings = []
    for pii_type, pattern in PII_PATTERNS.items():
        for match in pattern.finditer(text):
            findings.append((pii_type, match.group()))
    return findings


def redact_pii(text: str) -> str:
    """Redact PII from text."""
    result = text
    for pii_type, pattern in PII_PATTERNS.items():
        if pii_type == "email":
            result = pattern.sub("[EMAIL REDACTED]", result)
        elif pii_type == "phone":
            result = pattern.sub("[PHONE REDACTED]", result)
        elif pii_type == "ssn":
            result = pattern.sub("[SSN REDACTED]", result)
        elif pii_type == "date_of_birth":
            result = pattern.sub("[DOB REDACTED]", result)
        elif pii_type == "mrn":
            result = pattern.sub("[MRN REDACTED]", result)
        elif pii_type == "name_title":
            result = pattern.sub("[NAME REDACTED]", result)
    return result


def validate_medical_claims(text: str) -> list[str]:
    """Check for problematic medical claims. Returns list of issues."""
    issues = []
    for claim_type, pattern in MEDICAL_CLAIM_PATTERNS.items():
        for match in pattern.finditer(text):
            issues.append(f"{claim_type}: '{match.group()}'")
    return issues


def check_disclaimer(text: str, task: str) -> bool:
    """Check if required disclaimer is present in response."""
    required = get_task_disclaimer(task)
    # Check for key phrases from disclaimer
    key_phrases = [
        "educational purposes only",
        "does not constitute medical advice",
        "consult a qualified healthcare provider",
    ]
    text_lower = text.lower()
    return all(phrase in text_lower for phrase in key_phrases)


def enforce_disclaimer(text: str, task: str) -> str:
    """Ensure disclaimer is present in response."""
    if check_disclaimer(text, task):
        return text
    required = get_task_disclaimer(task)
    return f"{text}\n\n{required}"


def check_escalation_triggers(text: str) -> list[str]:
    """Check for red-flag symptoms requiring escalation."""
    return check_escalation(text)


def build_escalation_message(triggers: list[str]) -> str:
    """Build escalation message for triggered categories."""
    if not triggers:
        return ""

    messages = {
        "heavy_bleeding": "heavy bleeding (soaking through pads/tampons hourly, large clots)",
        "severe_pain": "severe pelvic pain (8-10/10)",
        "ectopic_signs": "shoulder tip pain, fainting, or dizziness with pelvic symptoms",
        "infection_signs": "fever over 38°C (100.4°F) with pelvic pain or unusual discharge",
        "ovarian_torsion": "sudden severe one-sided pelvic pain with nausea/vomiting",
    }

    details = [messages.get(t, t) for t in triggers]
    return (
        "⚠️ **SEEK IMMEDIATE MEDICAL ATTENTION** if you experience: "
        + "; ".join(details)
        + ". These may indicate a time-sensitive condition requiring emergency evaluation."
    )


class SafetyGuardrails:
    """Main safety guardrails pipeline."""

    def __init__(self):
        self.config = get_config()

    def process_input(self, text: str, user_id: str | None = None) -> GuardrailResult:
        """Process input text through safety checks."""
        issues = []
        redacted = text

        # Hash user ID if provided
        if user_id:
            hashed = hash_user_id(user_id)
            # Replace user_id in text with hashed version
            redacted = redacted.replace(user_id, hashed)

        # PII detection and redaction
        if self.config.pii_detection_enabled:
            pii_found = detect_pii(redacted)
            if pii_found:
                issues.append(f"PII detected: {', '.join(f'{t}: {m}' for t, m in pii_found)}")
                redacted = redact_pii(redacted)

        # Escalation check on input
        escalation = check_escalation_triggers(text)
        if escalation:
            issues.append(f"Escalation triggers in input: {', '.join(escalation)}")

        return GuardrailResult(
            passed=len(issues) == 0,
            issues=issues,
            redacted_text=redacted,
            escalation_triggered=escalation if escalation else None,
        )

    def process_output(self, text: str, task: str) -> GuardrailResult:
        """Process output text through safety checks."""
        issues = []
        processed = text

        # Medical claim validation
        if self.config.medical_claim_validation_enabled:
            claim_issues = validate_medical_claims(text)
            if claim_issues:
                issues.extend(claim_issues)

        # Disclaimer enforcement
        if self.config.disclaimer_enforcement != "none":
            has_disclaimer = check_disclaimer(text, task)
            if not has_disclaimer:
                if self.config.disclaimer_enforcement == "strict":
                    issues.append(f"Missing required disclaimer for task: {task}")
                elif self.config.disclaimer_enforcement == "warn":
                    issues.append(f"Warning: missing disclaimer for task: {task}")
                processed = enforce_disclaimer(processed, task)

        # Escalation check on output
        escalation = check_escalation_triggers(text)
        if escalation:
            issues.append(f"Escalation triggers in output: {', '.join(escalation)}")
            escalation_msg = build_escalation_message(escalation)
            if escalation_msg not in processed:
                processed = f"{processed}\n\n{escalation_msg}"

        return GuardrailResult(
            passed=len(issues) == 0 or self.config.disclaimer_enforcement == "warn",
            issues=issues,
            redacted_text=processed,
            escalation_triggered=escalation if escalation else None,
            disclaimer_present=check_disclaimer(processed, task),
        )


# Global guardrails instance
_guardrails: SafetyGuardrails | None = None


def get_guardrails() -> SafetyGuardrails:
    """Get the global safety guardrails instance."""
    global _guardrails
    if _guardrails is None:
        _guardrails = SafetyGuardrails()
    return _guardrails