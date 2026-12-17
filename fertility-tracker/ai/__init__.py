"""AI Engine Package for Fertility Tracker.

Provides fertility-focused AI inference with safety guardrails,
structured prompts, and evaluation infrastructure.
"""

from ai.config import (
    AIEngineConfig,
    get_config,
    reload_config,
    get_generation_params,
    get_task_disclaimer,
    check_escalation,
    REQUIRED_DISCLAIMER,
)
from ai.guardrails.safety import (
    SafetyGuardrails,
    GuardrailResult,
    get_guardrails,
    hash_user_id,
    detect_pii,
    redact_pii,
    validate_medical_claims,
    check_disclaimer,
    enforce_disclaimer,
    check_escalation_triggers,
    build_escalation_message,
)
from ai.services import (
    get_inference_engine,
    InferenceEngine,
    InferenceError,
)
from ai.prompts.templates import (
    render_prompt,
    get_system_prompt,
    get_task_prompt,
    save_templates_to_disk,
)

__version__ = "0.1.0"

__all__ = [
    # Config
    "AIEngineConfig",
    "get_config",
    "reload_config",
    "get_generation_params",
    "get_task_disclaimer",
    "check_escalation",
    "REQUIRED_DISCLAIMER",
    # Guardrails
    "SafetyGuardrails",
    "GuardrailResult",
    "get_guardrails",
    "hash_user_id",
    "detect_pii",
    "redact_pii",
    "validate_medical_claims",
    "check_disclaimer",
    "enforce_disclaimer",
    "check_escalation_triggers",
    "build_escalation_message",
    # Services
    "get_inference_engine",
    "InferenceEngine",
    "InferenceError",
    # Prompts
    "render_prompt",
    "get_system_prompt",
    "get_task_prompt",
    "save_templates_to_disk",
]