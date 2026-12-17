"""Pydantic Schemas for AI Engine Request/Response Validation.

Defines the structured data contracts for all AI tasks.
"""

from datetime import date
from enum import Enum
from typing import Any, Literal
from pydantic import BaseModel, Field, field_validator


class CycleRegularity(str, Enum):
    REGULAR = "regular"
    IRREGULAR = "irregular"
    HIGHLY_IRREGULAR = "highly_irregular"


class OvulationStatus(str, Enum):
    IMMINENT = "imminent"
    OCCURRED = "occurred"
    NOT_DETECTED = "not_detected"
    CONFIRMED = "confirmed"


class RiskLevel(str, Enum):
    LOW = "low"
    MODERATE = "moderate"
    MODERATE_HIGH = "moderate_high"
    HIGH = "high"


class Priority(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class TaskType(str, Enum):
    CYCLE_ANALYSIS = "cycle_analysis"
    OVULATION_PREDICTION = "ovulation_prediction"
    SYMPTOM_INTERPRETATION = "symptom_interpretation"
    RISK_ASSESSMENT = "risk_assessment"
    EDUCATION_CONTENT = "education_content"


# --- Request Models ---

class SymptomInput(BaseModel):
    day: int = Field(ge=1, le=40)
    type: str = Field(min_length=1, max_length=50)
    severity: int = Field(ge=1, le=10)


class OPKResult(BaseModel):
    day: int = Field(ge=1, le=40)
    result: Literal["positive", "negative"]


class CycleData(BaseModel):
    cycle_lengths: list[int] = Field(default_factory=list, min_length=1, max_length=20)
    period_lengths: list[int] = Field(default_factory=list, min_length=1, max_length=20)
    luteal_phase_lengths: list[int] = Field(default_factory=list, max_length=20)
    bbt_readings: list[float] = Field(default_factory=list)
    opk_results: list[OPKResult] = Field(default_factory=list)
    symptoms: list[SymptomInput] = Field(default_factory=list)

    @field_validator("cycle_lengths", "period_lengths", "luteal_phase_lengths")
    @classmethod
    def validate_positive(cls, v: list[int]) -> list[int]:
        for val in v:
            if val <= 0:
                raise ValueError("All lengths must be positive")
        return v


class UserContext(BaseModel):
    age: int | None = Field(default=None, ge=15, le=55)
    trying_to_conceive: bool = True
    conditions: list[str] = Field(default_factory=list)
    medications: list[str] = Field(default_factory=list)
    bmi: float | None = Field(default=None, ge=10, le=60)
    partner_factors: dict[str, Any] = Field(default_factory=dict)
    lifestyle_factors: dict[str, Any] = Field(default_factory=dict)


class CycleAnalysisRequest(BaseModel):
    task: Literal[TaskType.CYCLE_ANALYSIS] = TaskType.CYCLE_ANALYSIS
    user_id: str = Field(min_length=1, max_length=64)
    cycle_data: CycleData
    context: UserContext = Field(default_factory=UserContext)


class OvulationPredictionRequest(BaseModel):
    task: Literal[TaskType.OVULATION_PREDICTION] = TaskType.OVULATION_PREDICTION
    user_id: str = Field(min_length=1, max_length=64)
    current_cycle_day: int = Field(ge=1, le=60)
    cycle_history: list[CycleData] = Field(default_factory=list, max_length=12)
    recent_bbt: list[float] = Field(default_factory=list, max_length=14)
    recent_opk: list[OPKResult] = Field(default_factory=list, max_length=14)
    cervical_mucus: str | None = Field(default=None, max_length=20)
    other_signs: list[str] = Field(default_factory=list)


class SymptomInterpretationRequest(BaseModel):
    task: Literal[TaskType.SYMPTOM_INTERPRETATION] = TaskType.SYMPTOM_INTERPRETATION
    user_id: str = Field(min_length=1, max_length=64)
    cycle_day: int = Field(ge=1, le=60)
    dpo: int | None = Field(default=None, ge=0, le=20)
    symptoms: list[SymptomInput] = Field(min_length=1, max_length=10)
    context: UserContext = Field(default_factory=UserContext)
    trying_to_conceive: bool = True


class RiskAssessmentRequest(BaseModel):
    task: Literal[TaskType.RISK_ASSESSMENT] = TaskType.RISK_ASSESSMENT
    user_id: str = Field(min_length=1, max_length=64)
    profile: UserContext


class EducationContentRequest(BaseModel):
    task: Literal[TaskType.EDUCATION_CONTENT] = TaskType.EDUCATION_CONTENT
    topic: str = Field(min_length=1, max_length=100)
    user_context: UserContext = Field(default_factory=UserContext)
    reading_level: Literal["general", "advanced", "clinical"] = "general"
    language: str = "en"
    specific_questions: list[str] = Field(default_factory=list)


# Union of all request types
AIRequest = (
    CycleAnalysisRequest
    | OvulationPredictionRequest
    | SymptomInterpretationRequest
    | RiskAssessmentRequest
    | EducationContentRequest
)


# --- Response Models ---

class FertileWindow(BaseModel):
    start: int = Field(ge=1, le=40)
    end: int = Field(ge=1, le=40)


class AnomalyDetail(BaseModel):
    type: str
    description: str
    severity: Literal["low", "medium", "high"]


class CycleAnalysisResponse(BaseModel):
    task: Literal[TaskType.CYCLE_ANALYSIS] = TaskType.CYCLE_ANALYSIS
    cycle_regularity: CycleRegularity
    average_cycle_length: float = Field(ge=15, le=60)
    cycle_length_std_dev: float = Field(ge=0)
    predicted_ovulation_day: int = Field(ge=1, le=40)
    fertile_window: FertileWindow
    luteal_phase_adequate: bool
    average_luteal_phase: float = Field(ge=0, le=30)
    anomalies_detected: list[str] = Field(default_factory=list)
    confidence_score: float = Field(ge=0, le=1)
    evidence_basis: str
    limitations: str
    disclaimer: str


class OvulationPredictionResponse(BaseModel):
    task: Literal[TaskType.OVULATION_PREDICTION] = TaskType.OVULATION_PREDICTION
    ovulation_status: OvulationStatus
    predicted_ovulation_day: int = Field(ge=1, le=40)
    confidence: float = Field(ge=0, le=1)
    fertile_window_remaining: int = Field(ge=0)
    bbt_shift_detected: bool
    opk_peak_detected: bool
    cervical_mucus_peak: bool
    recommendations: list[str] = Field(default_factory=list)
    evidence_basis: str
    limitations: str
    disclaimer: str


class SymptomCause(BaseModel):
    cause: str
    probability: float = Field(ge=0, le=1)
    description: str


class SymptomInterpretationDetail(BaseModel):
    symptom: str
    likely_causes: list[SymptomCause]
    cycle_phase_relevance: str


class SymptomInterpretationResponse(BaseModel):
    task: Literal[TaskType.SYMPTOM_INTERPRETATION] = TaskType.SYMPTOM_INTERPRETATION
    interpretations: list[SymptomInterpretationDetail]
    overall_assessment: str
    red_flags: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    evidence_basis: str
    limitations: str
    disclaimer: str


class RiskFactor(BaseModel):
    factor: str
    level: RiskLevel
    description: str
    evidence: str


class Recommendation(BaseModel):
    action: str
    priority: Priority
    rationale: str


class RiskAssessmentResponse(BaseModel):
    task: Literal[TaskType.RISK_ASSESSMENT] = TaskType.RISK_ASSESSMENT
    risk_factors: list[RiskFactor]
    overall_risk_level: RiskLevel
    time_to_conception_estimate: str
    recommendations: list[Recommendation]
    specialist_referral_indicated: bool
    referral_reasons: list[str] = Field(default_factory=list)
    evidence_basis: str
    limitations: str
    disclaimer: str


class Reference(BaseModel):
    title: str
    source: str
    year: int
    url: str | None = None


class EducationSection(BaseModel):
    heading: str
    content: str
    key_points: list[str] = Field(default_factory=list)


class EducationContentResponse(BaseModel):
    task: Literal[TaskType.EDUCATION_CONTENT] = TaskType.EDUCATION_CONTENT
    title: str
    summary: str
    sections: list[EducationSection]
    key_takeaways: list[str]
    references: list[Reference]
    glossary: dict[str, str] = Field(default_factory=dict)
    disclaimer: str


# Union of all response types
AIResponse = (
    CycleAnalysisResponse
    | OvulationPredictionResponse
    | SymptomInterpretationResponse
    | RiskAssessmentResponse
    | EducationContentResponse
)


# --- Validation Helpers ---

def validate_request(data: dict) -> AIRequest:
    """Validate and parse request data."""
    task = data.get("task")
    if task == TaskType.CYCLE_ANALYSIS:
        return CycleAnalysisRequest(**data)
    elif task == TaskType.OVULATION_PREDICTION:
        return OvulationPredictionRequest(**data)
    elif task == TaskType.SYMPTOM_INTERPRETATION:
        return SymptomInterpretationRequest(**data)
    elif task == TaskType.RISK_ASSESSMENT:
        return RiskAssessmentRequest(**data)
    elif task == TaskType.EDUCATION_CONTENT:
        return EducationContentRequest(**data)
    else:
        raise ValueError(f"Unknown task type: {task}")


def validate_response(data: dict, task: TaskType) -> AIResponse:
    """Validate and parse response data."""
    if task == TaskType.CYCLE_ANALYSIS:
        return CycleAnalysisResponse(**data)
    elif task == TaskType.OVULATION_PREDICTION:
        return OvulationPredictionResponse(**data)
    elif task == TaskType.SYMPTOM_INTERPRETATION:
        return SymptomInterpretationResponse(**data)
    elif task == TaskType.RISK_ASSESSMENT:
        return RiskAssessmentResponse(**data)
    elif task == TaskType.EDUCATION_CONTENT:
        return EducationContentResponse(**data)
    else:
        raise ValueError(f"Unknown task type: {task}")


def get_response_model(task: TaskType) -> type[AIResponse]:
    """Get the response model class for a task."""
    models = {
        TaskType.CYCLE_ANALYSIS: CycleAnalysisResponse,
        TaskType.OVULATION_PREDICTION: OvulationPredictionResponse,
        TaskType.SYMPTOM_INTERPRETATION: SymptomInterpretationResponse,
        TaskType.RISK_ASSESSMENT: RiskAssessmentResponse,
        TaskType.EDUCATION_CONTENT: EducationContentResponse,
    }
    return models[task]