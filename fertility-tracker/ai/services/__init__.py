"""AI Services Package for Fertility Tracker."""

from ai.services.llm_client import LLMClient, LLMResponse, get_llm_client, close_llm_client
from ai.services.schemas import (
    AIRequest,
    AIResponse,
    TaskType,
    CycleAnalysisRequest,
    CycleAnalysisResponse,
    OvulationPredictionRequest,
    OvulationPredictionResponse,
    SymptomInterpretationRequest,
    SymptomInterpretationResponse,
    RiskAssessmentRequest,
    RiskAssessmentResponse,
    EducationContentRequest,
    EducationContentResponse,
    validate_request,
    validate_response,
)
from ai.services.inference import InferenceEngine, InferenceError, get_inference_engine

__all__ = [
    # LLM Client
    "LLMClient",
    "LLMResponse",
    "get_llm_client",
    "close_llm_client",
    # Schemas
    "AIRequest",
    "AIResponse",
    "TaskType",
    "CycleAnalysisRequest",
    "CycleAnalysisResponse",
    "OvulationPredictionRequest",
    "OvulationPredictionResponse",
    "SymptomInterpretationRequest",
    "SymptomInterpretationResponse",
    "RiskAssessmentRequest",
    "RiskAssessmentResponse",
    "EducationContentRequest",
    "EducationContentResponse",
    "validate_request",
    "validate_response",
    # Inference
    "InferenceEngine",
    "InferenceError",
    "get_inference_engine",
]