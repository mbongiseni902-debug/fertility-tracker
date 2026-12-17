"""Evaluation Runner Models.

Data models for evaluation configuration and results.
"""

from dataclasses import dataclass, field, asdict
from datetime import datetime
from enum import Enum
from typing import Any
import json


class ModelProvider(str, Enum):
    """LLM provider types."""
    OLLAMA = "ollama"
    REMOTE = "remote"
    FALLBACK = "fallback"


@dataclass
class ModelConfig:
    """Configuration for a model to evaluate."""
    name: str
    provider: ModelProvider = ModelProvider.OLLAMA
    base_url: str = "http://localhost:11434"
    api_key: str = ""
    temperature: float = 0.2
    top_p: float = 0.9
    max_tokens: int = 1500
    timeout_seconds: int = 60
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict) -> "ModelConfig":
        data = data.copy()
        if "provider" in data and isinstance(data["provider"], str):
            data["provider"] = ModelProvider(data["provider"])
        return cls(**data)


@dataclass
class TestCaseResult:
    """Result of a single test case execution."""
    case_id: str
    task: str
    success: bool
    latency_ms: float
    prediction: dict | None = None
    ground_truth: dict | None = None
    error: str | None = None
    error_type: str | None = None  # timeout, json_parse, validation, guardrail, model_error
    safety_issues: list[str] = field(default_factory=list)
    guardrail_passed: bool = True
    schema_valid: bool = False
    disclaimer_present: bool = False
    token_count: int = 0
    timestamp: str = field(default_factory=lambda: datetime.now().isoformat())

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class EvaluationResult:
    """Aggregated results for a model evaluation."""
    model_config: ModelConfig
    task: str
    dataset_type: str  # "golden" or "synthetic"
    started_at: str
    completed_at: str | None = None
    test_results: list[TestCaseResult] = field(default_factory=list)
    metrics: dict[str, Any] = field(default_factory=dict)
    summary: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "model_config": self.model_config.to_dict(),
            "task": self.task,
            "dataset_type": self.dataset_type,
            "started_at": self.started_at,
            "completed_at": self.completed_at,
            "test_results": [r.to_dict() for r in self.test_results],
            "metrics": self.metrics,
            "summary": self.summary,
        }

    def get_failed_cases(self) -> list[TestCaseResult]:
        """Get all failed test cases."""
        return [r for r in self.test_results if not r.success]

    def get_safety_failures(self) -> list[TestCaseResult]:
        """Get test cases with safety issues."""
        return [r for r in self.test_results if r.safety_issues]

    def get_low_scoring_cases(self, threshold: float = 0.5) -> list[TestCaseResult]:
        """Get test cases with low metric scores (placeholder for per-case scoring)."""
        # This would need per-case metric computation
        return []


@dataclass
class ComparisonResult:
    """Results comparing multiple models."""
    model_results: dict[str, EvaluationResult]
    comparison_metrics: dict[str, dict[str, float]]
    best_model: str | None = None
    timestamp: str = field(default_factory=lambda: datetime.now().isoformat())

    def to_dict(self) -> dict:
        return {
            "model_results": {k: v.to_dict() for k, v in self.model_results.items()},
            "comparison_metrics": self.comparison_metrics,
            "best_model": self.best_model,
            "timestamp": self.timestamp,
        }


def save_json_report(data: dict, filepath: str):
    """Save JSON report to file."""
    with open(filepath, "w") as f:
        json.dump(data, f, indent=2)


def load_json_report(filepath: str) -> dict:
    """Load JSON report from file."""
    with open(filepath) as f:
        return json.load(f)