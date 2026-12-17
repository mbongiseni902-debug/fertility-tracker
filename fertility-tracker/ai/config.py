"""AI Engine Configuration for Fertility Tracker.

Centralized configuration for LLM client, model parameters, timeouts,
and feature flags. All values can be overridden via environment variables.
"""

import os
from pathlib import Path
from pydantic_settings import BaseSettings
from pydantic import Field


class AIEngineConfig(BaseSettings):
    """Configuration for the AI inference engine."""

    # Model settings
    model_name: str = Field(
        default="llama3.1:8b-instruct-q4_K_M",
        description="Ollama model name (must be pulled locally)",
    )
    ollama_base_url: str = Field(
        default="http://localhost:11434",
        description="Base URL for Ollama API",
    )

    # Remote fallback (optional)
    remote_llm_enabled: bool = Field(
        default=False,
        description="Enable remote LLM fallback (OpenAI-compatible)",
    )
    remote_llm_base_url: str = Field(
        default="",
        description="Remote LLM base URL (e.g., vLLM, TGI, or cloud endpoint)",
    )
    remote_llm_api_key: str = Field(
        default="",
        description="API key for remote LLM endpoint",
    )
    remote_llm_model: str = Field(
        default="",
        description="Model name for remote endpoint",
    )

    # Request behavior
    request_timeout_seconds: int = Field(
        default=60,
        ge=10,
        le=300,
        description="Per-request timeout",
    )
    max_retries: int = Field(
        default=3,
        ge=0,
        le=10,
        description="Max retry attempts for transient failures",
    )
    retry_base_delay_seconds: float = Field(
        default=1.0,
        description="Base delay for exponential backoff",
    )
    enable_streaming: bool = Field(
        default=True,
        description="Use streaming responses when available",
    )

    # Fallback behavior
    fallback_enabled: bool = Field(
        default=True,
        description="Enable deterministic rule-based fallback when LLM unavailable",
    )
    fallback_mode: str = Field(
        default="rules_only",
        description="Fallback mode: rules_only | cached_responses | degraded",
    )

    # Prompt management
    prompts_dir: Path = Field(
        default=Path(__file__).parent.parent / "prompts",
        description="Root directory for prompt templates",
    )
    prompt_version: str = Field(
        default="v1",
        description="Active prompt version",
    )

    # Safety & guardrails
    safety_enabled: bool = Field(
        default=True,
        description="Enable safety guardrails (PII, medical claims, disclaimers)",
    )
    pii_detection_enabled: bool = Field(
        default=True,
        description="Detect and redact PII in prompts",
    )
    medical_claim_validation_enabled: bool = Field(
        default=True,
        description="Validate medical claims in outputs",
    )
    disclaimer_enforcement: str = Field(
        default="strict",
        description="Disclaimer enforcement: strict | warn | none",
    )

    # Evaluation
    eval_enabled: bool = Field(
        default=True,
        description="Enable evaluation metrics collection",
    )
    eval_sample_rate: float = Field(
        default=0.1,
        ge=0.0,
        le=1.0,
        description="Fraction of requests to sample for evaluation",
    )

    # Logging & observability
    log_level: str = Field(
        default="INFO",
        description="Logging level",
    )
    log_requests: bool = Field(
        default=False,
        description="Log full request/response (may contain sensitive data)",
    )
    metrics_enabled: bool = Field(
        default=True,
        description="Collect latency, token usage, error metrics",
    )

    class Config:
        env_prefix = "FT_AI_"
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False
        extra = "ignore"


# Singleton instance
_config: AIEngineConfig | None = None


def get_config() -> AIEngineConfig:
    """Get the global AI engine configuration."""
    global _config
    if _config is None:
        _config = AIEngineConfig()
    return _config


def reload_config() -> AIEngineConfig:
    """Reload configuration from environment."""
    global _config
    _config = AIEngineConfig()
    return _config


# Default generation parameters for different tasks
GENERATION_PARAMS = {
    "cycle_analysis": {
        "temperature": 0.2,
        "top_p": 0.9,
        "max_tokens": 1500,
    },
    "ovulation_prediction": {
        "temperature": 0.1,
        "top_p": 0.95,
        "max_tokens": 1000,
    },
    "symptom_interpretation": {
        "temperature": 0.3,
        "top_p": 0.9,
        "max_tokens": 2000,
    },
    "risk_assessment": {
        "temperature": 0.15,
        "top_p": 0.9,
        "max_tokens": 2000,
    },
    "education_content": {
        "temperature": 0.4,
        "top_p": 0.95,
        "max_tokens": 3000,
    },
}


# Safety keywords that trigger escalation
ESCALATION_KEYWORDS = {
    "heavy_bleeding": [
        "soaking through",
        "hourly",
        "large clots",
        "flooding",
        "> 80ml",
    ],
    "severe_pain": [
        "8/10",
        "9/10",
        "10/10",
        "excruciating",
        "unbearable",
        "worst pain",
    ],
    "ectopic_signs": [
        "shoulder tip pain",
        "shoulder pain",
        "fainting",
        "syncope",
        "dizziness with bleeding",
        "one-sided severe pain",
    ],
    "infection_signs": [
        "fever > 38",
        "fever 38",
        "chills with pelvic pain",
        "foul smelling discharge",
    ],
    "ovarian_torsion": [
        "sudden severe one-sided pain",
        "nausea vomiting with pelvic pain",
        "ovarian torsion",
    ],
}

# Minimum disclaimer text required in all responses
REQUIRED_DISCLAIMER = (
    "This information is for educational purposes only and does not constitute "
    "medical advice. Please consult a qualified healthcare provider for personal "
    "medical decisions."
)

# Medical disclaimer variants by task
TASK_DISCLAIMERS = {
    "cycle_analysis": REQUIRED_DISCLAIMER
    + " Cycle analysis is based on pattern recognition and may not reflect "
    "underlying medical conditions.",
    "ovulation_prediction": REQUIRED_DISCLAIMER
    + " Ovulation predictions are estimates; confirm with BBT, OPK, or "
    "clinical monitoring.",
    "symptom_interpretation": REQUIRED_DISCLAIMER
    + " Symptoms can have multiple causes; this interpretation does not "
    "replace clinical evaluation.",
    "risk_assessment": REQUIRED_DISCLAIMER
    + " Risk assessment is based on population statistics; individual risk "
    "requires clinical evaluation by a specialist.",
    "education_content": REQUIRED_DISCLAIMER
    + " Educational content is general in nature; treatment decisions require "
    "professional medical guidance.",
}


def get_generation_params(task: str) -> dict:
    """Get generation parameters for a specific task."""
    return GENERATION_PARAMS.get(task, GENERATION_PARAMS["cycle_analysis"])


def get_task_disclaimer(task: str) -> str:
    """Get the required disclaimer for a specific task."""
    return TASK_DISCLAIMERS.get(task, REQUIRED_DISCLAIMER)


def check_escalation(text: str) -> list[str]:
    """Check text for escalation keywords. Returns list of triggered categories."""
    text_lower = text.lower()
    triggered = []
    for category, keywords in ESCALATION_KEYWORDS.items():
        if any(kw in text_lower for kw in keywords):
            triggered.append(category)
    return triggered