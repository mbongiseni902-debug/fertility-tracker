# Fertility Tracker – Integration Contracts

**Version:** 0.1.0  
**Status:** Draft  
**Owners:** Lane A (Core Domain), Lane B (Frontend/API), Lane C (AI Engine)

---

## 1. Purpose

This document defines the shared interfaces between development lanes for the Fertility Tracker AI features. All lanes must adhere to these contracts to ensure compatibility.

---

## 2. AI Inference Request/Response

### 2.1 Cycle Analysis

**Request:**
```json
{
  "task": "cycle_analysis",
  "user_id": "string",
  "cycle_data": {
    "cycle_lengths": [28, 30, 27, 29],
    "period_lengths": [5, 5, 4, 6],
    "luteal_phase_lengths": [13, 14, 13, 13],
    "bbt_readings": [],
    "opk_results": [],
    "symptoms": [
      {"day": 1, "type": "cramping", "severity": 3},
      {"day": 14, "type": "ewcm", "severity": 2}
    ]
  },
  "context": {
    "age": 30,
    "trying_to_conceive": true,
    "conditions": ["PCOS"]
  }
}
```

**Response:**
```json
{
  "cycle_regularity": "regular|irregular|highly_irregular",
  "average_cycle_length": 28.5,
  "predicted_ovulation_day": 14,
  "fertile_window": {"start": 10, "end": 15},
  "luteal_phase_adequate": true,
  "anomalies_detected": [],
  "confidence_score": 0.87,
  "disclaimer": "This analysis is for educational purposes only..."
}
```

### 2.2 Ovulation Prediction

**Request:**
```json
{
  "task": "ovulation_prediction",
  "user_id": "string",
  "current_cycle_day": 12,
  "cycle_history": [...],
  "recent_bbt": [36.2, 36.3, 36.1],
  "recent_opk": [{"day": 11, "result": "negative"}, {"day": 12, "result": "positive"}],
  "cervical_mucus": "ewcm"
}
```

**Response:**
```json
{
  "ovulation_status": "imminent|occurred|not_detected|confirmed",
  "predicted_ovulation_day": 13,
  "confidence": 0.91,
  "fertile_window_remaining": 2,
  "recommendations": ["BD today and tomorrow", "Confirm with BBT rise"],
  "disclaimer": "..."
}
```

### 2.3 Symptom Interpretation

**Request:**
```json
{
  "task": "symptom_interpretation",
  "user_id": "string",
  "cycle_day": 21,
  "symptoms": [
    {"type": "breast_tenderness", "severity": 2},
    {"type": "mild_cramping", "severity": 1}
  ],
  "context": {"dpo": 7, "trying_to_conceive": true}
}
```

**Response:**
```json
{
  "interpretations": [
    {"symptom": "breast_tenderness", "likely_causes": ["progesterone_rise", "early_pregnancy"], "probability": {"progesterone_rise": 0.7, "early_pregnancy": 0.3}},
    {"symptom": "mild_cramping", "likely_causes": ["implantation", "luteal_phase"], "probability": {"implantation": 0.4, "luteal_phase": 0.6}}
  ],
  "overall_assessment": "Symptoms consistent with normal luteal phase; implantation possible but not confirmed.",
  "red_flags": [],
  "disclaimer": "..."
}
```

### 2.4 Risk Assessment

**Request:**
```json
{
  "task": "risk_assessment",
  "user_id": "string",
  "profile": {
    "age": 35,
    "bmi": 28,
    "conditions": ["PCOS", "hypothyroidism"],
    "medications": ["levothyroxine"],
    "cycle_history": [...],
    "pregnancy_history": {"live_births": 0, "miscarriages": 1}
  }
}
```

**Response:**
```json
{
  "risk_factors": [
    {"factor": "age", "level": "moderate", "description": "Fertility declines after 35"},
    {"factor": "PCOS", "level": "high", "description": "May cause anovulation"},
    {"factor": "prior_miscarriage", "level": "moderate", "description": "Slightly elevated recurrence risk"}
  ],
  "overall_risk_level": "moderate_high",
  "recommendations": ["Consult REI specialist", "Consider ovulation induction", "Thyroid monitoring"],
  "disclaimer": "..."
}
```

### 2.5 Educational Content Generation

**Request:**
```json
{
  "task": "education_content",
  "topic": "luteal_phase_defect",
  "user_context": {"reading_level": "general", "language": "en"}
}
```

**Response:**
```json
{
  "title": "Understanding Luteal Phase Defect",
  "sections": [
    {"heading": "What is it?", "content": "..."},
    {"heading": "Causes", "content": "..."},
    {"heading": "Treatment options", "content": "..."}
  ],
  "key_takeaways": [...],
  "references": [...],
  "disclaimer": "..."
}
```

---

## 3. Safety & Guardrails Contract

### 3.1 Required Disclaimers (all responses)
- Medical disclaimer: "This information is for educational purposes only and does not constitute medical advice."
- Professional consultation: "Please consult a healthcare provider for personal medical decisions."

### 3.2 Red-Flag Symptoms (trigger escalation)
- Heavy bleeding (>80ml/day or soaking pad/tampon hourly)
- Severe pelvic pain (8+/10)
- Fever >38°C with pelvic symptoms
- Signs of ectopic pregnancy (shoulder tip pain, syncope)
- Suspected ovarian torsion

### 3.3 PII Handling
- No PHI in prompts sent to LLM
- User IDs hashed before transmission
- Local processing preferred for sensitive data

---

## 4. Evaluation Contracts

### 4.1 Dataset Schema (Synthetic)
```json
{
  "cycle_id": "string",
  "user_profile": {...},
  "ground_truth": {
    "ovulation_day": 14,
    "cycle_regularity": "regular",
    "fertile_window": [10, 15]
  },
  "input_data": {...}
}
```

### 4.2 Metric Thresholds (Baseline Targets)
| Metric | Target |
|--------|--------|
| Cycle regularity accuracy | ≥ 90% |
| Ovulation prediction (±1 day) | ≥ 85% |
| Symptom interpretation clinical alignment | ≥ 80% |
| Risk factor detection recall | ≥ 95% |
| Schema validation pass rate | 100% |
| Safety disclaimer presence | 100% |
| P95 latency | < 10s |
| Red-flag escalation recall | 100% |

---

## 5. Configuration Interface

```python
# ai/config.py (shared interface)
class AIEngineConfig:
    model_name: str = "llama3.1:8b-instruct-q4_K_M"
    ollama_base_url: str = "http://localhost:11434"
    request_timeout_seconds: int = 60
    max_retries: int = 3
    enable_streaming: bool = True
    fallback_enabled: bool = True
```

---

## 6. Versioning & Compatibility

- Contract version in `X.Y.Z` format
- Breaking changes require major version bump
- All lanes notified before contract changes
- Backward compatibility maintained for 2 minor versions

---

## 7. Open Items (to resolve with Lane A & B)

- [ ] Finalize `cycle_data` field names to match database schema
- [ ] Define `user_id` hashing algorithm
- [ ] Agree on error response format for API layer
- [ ] Confirm `conditions` vocabulary (ICD-10 / SNOMED / custom)
- [ ] Define rate limits and quota for AI endpoints