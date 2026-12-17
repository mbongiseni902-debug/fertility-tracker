"""Main Inference Engine for Fertility AI.

Orchestrates LLM client, prompt templates, guardrails, and schemas
to provide a unified interface for all AI tasks.
"""

import json
import logging
import time
from typing import Any

from ai.config import get_config, get_task_disclaimer
from ai.guardrails.safety import get_guardrails
from ai.prompts.templates import render_prompt
from ai.services.llm_client import get_llm_client
from ai.services.schemas import (
    AIRequest,
    AIResponse,
    TaskType,
    validate_request,
    validate_response,
    get_response_model,
)

logger = logging.getLogger(__name__)


class InferenceError(Exception):
    """Custom exception for inference failures."""
    def __init__(self, message: str, task: str, recoverable: bool = True):
        super().__init__(message)
        self.task = task
        self.recoverable = recoverable


class InferenceEngine:
    """Main inference engine for fertility AI tasks."""

    def __init__(self):
        self.config = get_config()
        self.guardrails = get_guardrails()

    async def process(
        self,
        request_data: dict,
        user_id: str | None = None,
    ) -> AIResponse:
        """Process an AI request through the full pipeline."""
        start_time = time.perf_counter()

        # Validate request
        try:
            request = validate_request(request_data)
        except Exception as e:
            logger.error(f"Request validation failed: {e}")
            raise InferenceError(f"Invalid request: {e}", task=request_data.get("task", "unknown"), recoverable=False)

        task = request.task

        # Input guardrails
        input_text = json.dumps(request_data)
        input_result = self.guardrails.process_input(input_text, user_id or request.user_id)
        if not input_result.passed:
            logger.warning(f"Input guardrail issues: {input_result.issues}")

        # Use redacted input for prompt
        safe_request_data = request_data.copy()
        if input_result.redacted_text:
            try:
                safe_request_data = json.loads(input_result.redacted_text)
            except json.JSONDecodeError:
                pass

        # Render prompt
        prompt = self._render_task_prompt(task, safe_request_data)

        # Get system prompt
        system_prompt = self._get_system_prompt()

        # Call LLM
        try:
            llm_client = await get_llm_client()
            llm_response = await llm_client.generate(
                prompt=prompt,
                task=task,
                system_prompt=system_prompt,
            )
        except Exception as e:
            logger.error(f"LLM generation failed: {e}")
            if self.config.fallback_enabled:
                return await self._fallback_response(task, safe_request_data)
            raise InferenceError(f"LLM unavailable: {e}", task=task, recoverable=True)

        # Parse and validate response
        try:
            response_data = self._parse_llm_response(llm_response.content, task)
        except Exception as e:
            logger.error(f"Response parsing failed: {e}")
            if self.config.fallback_enabled:
                return await self._fallback_response(task, safe_request_data)
            raise InferenceError(f"Invalid LLM response: {e}", task=task, recoverable=True)

        # Output guardrails
        output_text = json.dumps(response_data)
        output_result = self.guardrails.process_output(output_text, task)
        if not output_result.passed:
            logger.warning(f"Output guardrail issues: {output_result.issues}")

        # Apply guardrail modifications
        if output_result.redacted_text:
            try:
                response_data = json.loads(output_result.redacted_text)
            except json.JSONDecodeError:
                pass

        # Final validation
        try:
            response = validate_response(response_data, task)
        except Exception as e:
            logger.error(f"Response validation failed: {e}")
            if self.config.fallback_enabled:
                return await self._fallback_response(task, safe_request_data)
            raise InferenceError(f"Response validation failed: {e}", task=task, recoverable=True)

        latency_ms = int((time.perf_counter() - start_time) * 1000)
        logger.info(f"Task {task} completed in {latency_ms}ms")

        return response

    def _render_task_prompt(self, task: TaskType, request_data: dict) -> str:
        """Render the prompt for a specific task."""
        if task == TaskType.CYCLE_ANALYSIS:
            cd = request_data.get("cycle_data", {})
            ctx = request_data.get("context", {})
            return render_prompt(
                "cycle_analysis",
                cycle_lengths=cd.get("cycle_lengths", []),
                period_lengths=cd.get("period_lengths", []),
                luteal_phase_lengths=cd.get("luteal_phase_lengths", []),
                bbt_readings=cd.get("bbt_readings", []),
                opk_results=cd.get("opk_results", []),
                symptoms=cd.get("symptoms", []),
                age=ctx.get("age", "unknown"),
                trying_to_conceive=ctx.get("trying_to_conceive", True),
                conditions=ctx.get("conditions", []),
            )
        elif task == TaskType.OVULATION_PREDICTION:
            return render_prompt(
                "ovulation_prediction",
                current_cycle_day=request_data.get("current_cycle_day", 1),
                cycle_history=request_data.get("cycle_history", []),
                recent_bbt=request_data.get("recent_bbt", []),
                recent_opk=request_data.get("recent_opk", []),
                cervical_mucus=request_data.get("cervical_mucus", "unknown"),
                other_signs=request_data.get("other_signs", []),
            )
        elif task == TaskType.SYMPTOM_INTERPRETATION:
            ctx = request_data.get("context", {})
            return render_prompt(
                "symptom_interpretation",
                cycle_day=request_data.get("cycle_day", 1),
                dpo=request_data.get("dpo", "unknown"),
                symptoms=request_data.get("symptoms", []),
                context=ctx,
                trying_to_conceive=request_data.get("trying_to_conceive", True),
            )
        elif task == TaskType.RISK_ASSESSMENT:
            profile = request_data.get("profile", {})
            return render_prompt(
                "risk_assessment",
                age=profile.get("age", "unknown"),
                bmi=profile.get("bmi", "unknown"),
                conditions=profile.get("conditions", []),
                medications=profile.get("medications", []),
                cycle_history=profile.get("cycle_history", []),
                pregnancy_history=profile.get("pregnancy_history", {}),
                partner_factors=profile.get("partner_factors", {}),
                lifestyle_factors=profile.get("lifestyle_factors", {}),
            )
        elif task == TaskType.EDUCATION_CONTENT:
            ctx = request_data.get("user_context", {})
            return render_prompt(
                "education_content",
                topic=request_data.get("topic", ""),
                audience="general",
                reading_level=request_data.get("reading_level", "general"),
                language=request_data.get("language", "en"),
                questions=request_data.get("specific_questions", []),
            )
        else:
            raise ValueError(f"Unknown task: {task}")

    def _get_system_prompt(self) -> str:
        """Get the system prompt."""
        from ai.prompts.templates import get_system_prompt
        return get_system_prompt()

    def _parse_llm_response(self, content: str, task: TaskType) -> dict:
        """Parse LLM response content as JSON."""
        # Try to extract JSON from response
        content = content.strip()

        # Handle code blocks
        if content.startswith("```json"):
            content = content[7:]
        if content.startswith("```"):
            content = content[3:]
        if content.endswith("```"):
            content = content[:-3]

        content = content.strip()

        # Parse JSON
        response_data = json.loads(content)

        # Ensure task field is present
        response_data["task"] = task

        # Ensure disclaimer is present
        if "disclaimer" not in response_data:
            response_data["disclaimer"] = get_task_disclaimer(task)

        return response_data

    async def _fallback_response(self, task: TaskType, request_data: dict) -> AIResponse:
        """Generate a deterministic fallback response when LLM is unavailable."""
        logger.info(f"Using fallback for task: {task}")

        if task == TaskType.CYCLE_ANALYSIS:
            return self._fallback_cycle_analysis(request_data)
        elif task == TaskType.OVULATION_PREDICTION:
            return self._fallback_ovulation_prediction(request_data)
        elif task == TaskType.SYMPTOM_INTERPRETATION:
            return self._fallback_symptom_interpretation(request_data)
        elif task == TaskType.RISK_ASSESSMENT:
            return self._fallback_risk_assessment(request_data)
        elif task == TaskType.EDUCATION_CONTENT:
            return self._fallback_education_content(request_data)
        else:
            raise InferenceError(f"No fallback for task: {task}", task=task, recoverable=False)

    def _fallback_cycle_analysis(self, request_data: dict) -> AIResponse:
        """Rule-based cycle analysis fallback."""
        from ai.services.schemas import CycleAnalysisResponse, CycleRegularity, FertileWindow

        cd = request_data.get("cycle_data", {})
        lengths = cd.get("cycle_lengths", [28])
        period_lengths = cd.get("period_lengths", [5])
        luteal = cd.get("luteal_phase_lengths", [14])

        avg_length = sum(lengths) / len(lengths)
        std_dev = (sum((x - avg_length) ** 2 for x in lengths) / len(lengths)) ** 0.5 if len(lengths) > 1 else 0

        if std_dev <= 2:
            regularity = CycleRegularity.REGULAR
        elif std_dev <= 7:
            regularity = CycleRegularity.IRREGULAR
        else:
            regularity = CycleRegularity.HIGHLY_IRREGULAR

        avg_luteal = sum(luteal) / len(luteal) if luteal else 14
        luteal_adequate = avg_luteal >= 10
        ovulation_day = int(round(avg_length - 14))

        anomalies = []
        if std_dev > 7:
            anomalies.append("High cycle length variability")
        if avg_luteal < 10:
            anomalies.append("Short luteal phase (<10 days)")
        if any(p > 7 for p in period_lengths):
            anomalies.append("Prolonged menstrual bleeding (>7 days)")

        return CycleAnalysisResponse(
            cycle_regularity=regularity,
            average_cycle_length=avg_length,
            cycle_length_std_dev=std_dev,
            predicted_ovulation_day=ovulation_day,
            fertile_window=FertileWindow(start=max(1, ovulation_day - 5), end=ovulation_day),
            luteal_phase_adequate=luteal_adequate,
            average_luteal_phase=avg_luteal,
            anomalies_detected=anomalies,
            confidence_score=0.6 if len(lengths) >= 3 else 0.4,
            evidence_basis="Rule-based calculation using average cycle length minus 14 days for ovulation estimation.",
            limitations="Fallback mode: LLM unavailable. Based only on cycle length averages. Does not incorporate BBT, OPK, or symptom data.",
            disclaimer=get_task_disclaimer(TaskType.CYCLE_ANALYSIS),
        )

    def _fallback_ovulation_prediction(self, request_data: dict) -> AIResponse:
        """Rule-based ovulation prediction fallback."""
        from ai.services.schemas import OvulationPredictionResponse, OvulationStatus

        current_day = request_data.get("current_cycle_day", 1)
        recent_opk = request_data.get("recent_opk", [])
        recent_bbt = request_data.get("recent_bbt", [])
        cervical_mucus = request_data.get("cervical_mucus", "")

        # Check for OPK peak
        opk_peak = False
        for i, opk in enumerate(recent_opk):
            if opk.get("result") == "positive":
                if i == 0 or recent_opk[i-1].get("result") == "negative":
                    opk_peak = True
                    break

        # Check for BBT shift (simplified)
        bbt_shift = False
        if len(recent_bbt) >= 3:
            early_avg = sum(recent_bbt[:len(recent_bbt)//2]) / (len(recent_bbt)//2)
            late_avg = sum(recent_bbt[len(recent_bbt)//2:]) / (len(recent_bbt) - len(recent_bbt)//2)
            if late_avg - early_avg >= 0.2:
                bbt_shift = True

        # Check for EWCM
        ewcm_peak = "ewcm" in cervical_mucus.lower() or "egg.white" in cervical_mucus.lower()

        if opk_peak:
            status = OvulationStatus.IMMINENT
            confidence = 0.7
        elif bbt_shift:
            status = OvulationStatus.OCCURRED
            confidence = 0.75
        elif ewcm_peak:
            status = OvulationStatus.IMMINENT
            confidence = 0.6
        else:
            status = OvulationStatus.NOT_DETECTED
            confidence = 0.3

        recommendations = []
        if status == OvulationStatus.IMMINENT:
            recommendations.append("Consider intercourse today and tomorrow")
            recommendations.append("Confirm ovulation with BBT rise over next 3 days")
        elif status == OvulationStatus.OCCURRED:
            recommendations.append("Ovulation likely occurred; fertile window has passed")
            recommendations.append("Continue BBT tracking to confirm sustained shift")
        else:
            recommendations.append("Continue daily OPK testing until positive")
            recommendations.append("Track cervical mucus changes")
            recommendations.append("Take BBT daily at same time")

        return OvulationPredictionResponse(
            ovulation_status=status,
            predicted_ovulation_day=current_day + 1 if status == OvulationStatus.IMMINENT else current_day - 1,
            confidence=confidence,
            fertile_window_remaining=2 if status == OvulationStatus.IMMINENT else 0,
            bbt_shift_detected=bbt_shift,
            opk_peak_detected=opk_peak,
            cervical_mucus_peak=ewcm_peak,
            recommendations=recommendations,
            evidence_basis="Rule-based: OPK peak predicts ovulation in 24-36h; BBT shift confirms ovulation occurred; EWCM precedes ovulation by 1-2 days.",
            limitations="Fallback mode: LLM unavailable. Simplified rules without full cycle history integration.",
            disclaimer=get_task_disclaimer(TaskType.OVULATION_PREDICTION),
        )

    def _fallback_symptom_interpretation(self, request_data: dict) -> AIResponse:
        """Rule-based symptom interpretation fallback."""
        from ai.services.schemas import (
            SymptomInterpretationResponse,
            SymptomInterpretationDetail,
            SymptomCause,
        )

        symptoms = request_data.get("symptoms", [])
        dpo = request_data.get("dpo")
        cycle_day = request_data.get("cycle_day", 1)

        interpretations = []
        red_flags = []

        for s in symptoms:
            symptom_type = s.get("type", "").lower()
            severity = s.get("severity", 1)

            causes = []

            if symptom_type in ["breast tenderness", "breast pain", "sore breasts"]:
                causes = [
                    SymptomCause(cause="progesterone_rise", probability=0.7, description="Normal luteal phase progesterone effect"),
                    SymptomCause(cause="early_pregnancy", probability=0.2, description="Possible early pregnancy symptom"),
                    SymptomCause(cause="pms", probability=0.1, description="Premenstrual syndrome"),
                ]
            elif symptom_type in ["cramping", "mild cramping", "pelvic cramping"]:
                if dpo and 6 <= dpo <= 12:
                    causes = [
                        SymptomCause(cause="implantation", probability=0.4, description="Possible implantation cramping (6-12 DPO)"),
                        SymptomCause(cause="luteal_phase", probability=0.6, description="Normal luteal phase uterine activity"),
                    ]
                else:
                    causes = [
                        SymptomCause(cause="luteal_phase", probability=0.7, description="Normal luteal phase"),
                        SymptomCause(cause="ovulation", probability=0.2, description="If near mid-cycle"),
                        SymptomCause(cause="menstrual_onset", probability=0.1, description="Approaching menstruation"),
                    ]
            elif symptom_type in ["spotting", "light bleeding", "light spotting"]:
                if dpo and 6 <= dpo <= 12:
                    causes = [
                        SymptomCause(cause="implantation_bleeding", probability=0.5, description="Possible implantation bleeding"),
                        SymptomCause(cause="hormonal_fluctuation", probability=0.5, description="Normal hormonal variation"),
                    ]
                else:
                    causes = [
                        SymptomCause(cause="breakthrough_bleeding", probability=0.6, description="Hormonal breakthrough bleeding"),
                        SymptomCause(cause="cycle_irregularity", probability=0.4, description="Related to cycle variability"),
                    ]
            elif symptom_type in ["bloating", "abdominal bloating"]:
                causes = [
                    SymptomCause(cause="progesterone", probability=0.8, description="Progesterone-related water retention"),
                    SymptomCause(cause="pms", probability=0.2, description="Premenstrual bloating"),
                ]
            elif symptom_type in ["mood changes", "mood swings", "irritability"]:
                causes = [
                    SymptomCause(cause="hormonal_fluctuation", probability=0.7, description="Normal luteal phase hormonal changes"),
                    SymptomCause(cause="pms", probability=0.3, description="Premenstrual syndrome"),
                ]
            elif symptom_type in ["fatigue", "tiredness"]:
                causes = [
                    SymptomCause(cause="progesterone", probability=0.6, description="Progesterone sedative effect"),
                    SymptomCause(cause="early_pregnancy", probability=0.3, description="Possible early pregnancy"),
                    SymptomCause(cause="sleep_disruption", probability=0.1, description="Non-hormonal factors"),
                ]
            elif symptom_type in ["nausea", "morning sickness"]:
                if dpo and dpo >= 10:
                    causes = [
                        SymptomCause(cause="early_pregnancy", probability=0.6, description="Possible early pregnancy nausea"),
                        SymptomCause(cause="progesterone", probability=0.4, description="Progesterone gastrointestinal effects"),
                    ]
                else:
                    causes = [
                        SymptomCause(cause="progesterone", probability=0.7, description="Progesterone GI effects"),
                        SymptomCause(cause="other", probability=0.3, description="Non-cycle related causes"),
                    ]
            else:
                causes = [
                    SymptomCause(cause="unknown", probability=1.0, description="Symptom not specifically categorized"),
                ]

            # Check for red flags
            if severity >= 8:
                red_flags.append(f"Severe {symptom_type} (severity {severity}/10)")

            interpretations.append(SymptomInterpretationDetail(
                symptom=symptom_type,
                likely_causes=causes,
                cycle_phase_relevance=f"Cycle day {cycle_day}" + (f", {dpo} DPO" if dpo else ""),
            ))

        overall = "Symptoms are consistent with normal luteal phase hormonal changes. " \
                  "Some symptoms may overlap with early pregnancy but cannot confirm pregnancy." \
                  if dpo and dpo > 0 else \
                  "Symptoms should be interpreted in context of full cycle tracking data."

        return SymptomInterpretationResponse(
            interpretations=interpretations,
            overall_assessment=overall,
            red_flags=red_flags,
            recommendations=[
                "Continue tracking symptoms daily",
                "Take a pregnancy test if period is late",
                "Consult provider if symptoms are severe or concerning",
            ],
            evidence_basis="Rule-based: Symptom patterns mapped to hormonal phases (estrogen-dominant follicular, progesterone-dominant luteal) and implantation window (6-12 DPO).",
            limitations="Fallback mode: LLM unavailable. Generic interpretations without personalized medical history integration.",
            disclaimer=get_task_disclaimer(TaskType.SYMPTOM_INTERPRETATION),
        )

    def _fallback_risk_assessment(self, request_data: dict) -> AIResponse:
        """Rule-based risk assessment fallback."""
        from ai.services.schemas import (
            RiskAssessmentResponse,
            RiskFactor,
            RiskLevel,
            Recommendation,
            Priority,
        )

        profile = request_data.get("profile", {})
        age = profile.get("age")
        bmi = profile.get("bmi")
        conditions = profile.get("conditions", [])
        pregnancy_history = profile.get("pregnancy_history", {})

        risk_factors = []
        overall_risk = RiskLevel.LOW

        # Age
        if age is not None:
            if age < 30:
                level = RiskLevel.LOW
                desc = "Peak fertility years"
            elif age < 35:
                level = RiskLevel.MODERATE
                desc = "Fertility begins gradual decline"
                overall_risk = RiskLevel.MODERATE
            elif age < 38:
                level = RiskLevel.MODERATE_HIGH
                desc = "Accelerated fertility decline"
                overall_risk = RiskLevel.MODERATE_HIGH
            elif age < 41:
                level = RiskLevel.HIGH
                desc = "Significantly reduced fertility"
                overall_risk = RiskLevel.HIGH
            else:
                level = RiskLevel.HIGH
                desc = "Very low natural fertility"
                overall_risk = RiskLevel.HIGH

            risk_factors.append(RiskFactor(
                factor="age",
                level=level,
                description=f"Age {age}: {desc}",
                evidence="ACOG Committee Opinion No. 781; ASRM Age and Fertility Guide",
            ))

        # BMI
        if bmi is not None:
            if 18.5 <= bmi <= 24.9:
                level = RiskLevel.LOW
                desc = "Optimal BMI for fertility"
            elif bmi < 18.5:
                level = RiskLevel.MODERATE
                desc = "Underweight may affect ovulation"
                overall_risk = max(overall_risk, RiskLevel.MODERATE, key=lambda x: x.value)
            elif bmi < 30:
                level = RiskLevel.MODERATE
                desc = "Overweight may reduce fertility"
                overall_risk = max(overall_risk, RiskLevel.MODERATE, key=lambda x: x.value)
            else:
                level = RiskLevel.HIGH
                desc = "Obesity significantly impacts fertility"
                overall_risk = max(overall_risk, RiskLevel.HIGH, key=lambda x: x.value)

            risk_factors.append(RiskFactor(
                factor="bmi",
                level=level,
                description=f"BMI {bmi}: {desc}",
                evidence="ASRM Obesity and Fertility; WHO BMI classifications",
            ))

        # Conditions
        condition_risk = {
            "pcos": (RiskLevel.HIGH, "May cause anovulation and irregular cycles"),
            "endometriosis": (RiskLevel.MODERATE_HIGH, "Can affect egg quality, implantation, and tubal function"),
            "thyroid": (RiskLevel.MODERATE, "Untreated thyroid disorders affect ovulation"),
            "hypothyroidism": (RiskLevel.MODERATE, "Untreated hypothyroidism affects ovulation"),
            "hyperthyroidism": (RiskLevel.MODERATE, "Untreated hyperthyroidism affects ovulation"),
            "diabetes": (RiskLevel.MODERATE_HIGH, "Poorly controlled diabetes affects fertility"),
            "pcos": (RiskLevel.HIGH, "Polycystic ovary syndrome: anovulation risk"),
        }

        for cond in conditions:
            cond_lower = cond.lower()
            for key, (level, desc) in condition_risk.items():
                if key in cond_lower:
                    risk_factors.append(RiskFactor(
                        factor=cond,
                        level=level,
                        description=desc,
                        evidence="ASRM/ESHRE guidelines for condition-specific fertility impact",
                    ))
                    overall_risk = max(overall_risk, level, key=lambda x: x.value)
                    break

        # Pregnancy history
        miscarriages = pregnancy_history.get("miscarriages", 0)
        if miscarriages >= 2:
            risk_factors.append(RiskFactor(
                factor="recurrent_pregnancy_loss",
                level=RiskLevel.HIGH,
                description=f"{miscarriages} prior miscarriages: recurrent pregnancy loss evaluation indicated",
                evidence="ASRM Recurrent Pregnancy Loss guidelines",
            ))
            overall_risk = RiskLevel.HIGH
        elif miscarriages == 1:
            risk_factors.append(RiskFactor(
                factor="prior_miscarriage",
                level=RiskLevel.MODERATE,
                description="One prior miscarriage: slightly elevated recurrence risk (~20%)",
                evidence="ACOG Practice Bulletin No. 200",
            ))
            overall_risk = max(overall_risk, RiskLevel.MODERATE, key=lambda x: x.value)

        # Time to conception estimate
        if overall_risk == RiskLevel.LOW:
            ttc = "6-12 months"
        elif overall_risk == RiskLevel.MODERATE:
            ttc = "12-18 months"
        elif overall_risk == RiskLevel.MODERATE_HIGH:
            ttc = "12-24 months; consider evaluation at 6 months"
        else:
            ttc = "Consider specialist evaluation now"

        # Recommendations
        recommendations = []
        if age and age >= 35:
            recommendations.append(Recommendation(
                action="Consult reproductive endocrinologist after 6 months of trying",
                priority=Priority.HIGH,
                rationale="Age-related fertility decline accelerates after 35",
            ))
        if bmi and (bmi < 18.5 or bmi >= 30):
            recommendations.append(Recommendation(
                action="Optimize BMI through nutrition and exercise guidance",
                priority=Priority.HIGH,
                rationale="BMI normalization improves ovulation and pregnancy rates",
            ))
        if "pcos" in [c.lower() for c in conditions]:
            recommendations.append(Recommendation(
                action="Consider ovulation induction evaluation (letrozole first-line)",
                priority=Priority.HIGH,
                rationale="PCOS is leading cause of anovulatory infertility",
            ))
        recommendations.append(Recommendation(
            action="Prenatal vitamin with folate 400-800mcg daily",
            priority=Priority.HIGH,
            rationale="Reduces neural tube defect risk",
        ))
        recommendations.append(Recommendation(
            action="Track cycles with BBT and OPK to confirm ovulation",
            priority=Priority.MEDIUM,
            rationale="Confirms ovulatory cycles and times intercourse",
        ))

        specialist_referral = overall_risk in [RiskLevel.MODERATE_HIGH, RiskLevel.HIGH] or age and age >= 35

        return RiskAssessmentResponse(
            risk_factors=risk_factors,
            overall_risk_level=overall_risk,
            time_to_conception_estimate=ttc,
            recommendations=recommendations,
            specialist_referral_indicated=specialist_referral,
            referral_reasons=[
                "Age ≥35 with 6 months trying",
                "PCOS or anovulation suspected",
                "Recurrent pregnancy loss",
                "BMI outside normal range",
            ] if specialist_referral else [],
            evidence_basis="Rule-based: Age (ACOG/ASRM), BMI (WHO/ASRM), Conditions (ASRM/ESHRE), Pregnancy history (ACOG RPL guidelines).",
            limitations="Fallback mode: LLM unavailable. Population-level risk estimates only. Individual assessment requires clinical evaluation.",
            disclaimer=get_task_disclaimer(TaskType.RISK_ASSESSMENT),
        )

    def _fallback_education_content(self, request_data: dict) -> AIResponse:
        """Rule-based education content fallback."""
        from ai.services.schemas import (
            EducationContentResponse,
            EducationSection,
            Reference,
        )

        topic = request_data.get("topic", "fertility")

        # Generic content for common topics
        content_map = {
            "luteal_phase_defect": {
                "title": "Understanding Luteal Phase Defect",
                "summary": "Luteal phase defect (LPD) refers to a shortened luteal phase or inadequate progesterone production, which may affect implantation and early pregnancy maintenance.",
                "sections": [
                    {"heading": "What is Luteal Phase Defect?", "content": "The luteal phase is the period between ovulation and the start of menstruation, typically 12-14 days. LPD occurs when this phase is shorter than 10 days or when progesterone levels are insufficient to maintain the uterine lining.", "key_points": ["Normal luteal phase: 12-14 days", "LPD defined as: <10 days or low progesterone", "Affects implantation window"]},
                    {"heading": "Causes", "content": "LPD can result from inadequate follicular development, thyroid disorders, hyperprolactinemia, stress, excessive exercise, or low body weight.", "key_points": ["Poor follicular development", "Thyroid dysfunction", "Elevated prolactin", "Stress and weight factors"]},
                    {"heading": "Diagnosis", "content": "Diagnosis typically involves tracking basal body temperature (BBT), serum progesterone testing 7 days post-ovulation, and endometrial biopsy (rarely used now).", "key_points": ["BBT tracking shows shortened luteal phase", "Progesterone <10 ng/mL at 7 DPO suggests LPD", "Endometrial biopsy is historical standard"]},
                    {"heading": "Treatment Options", "content": "Treatment addresses underlying cause and may include progesterone supplementation, clomiphene/letrozole for follicular development, thyroid medication, or lifestyle modifications.", "key_points": ["Progesterone supplementation (vaginal/oral/injectable)", "Ovulation induction for follicular improvement", "Treat underlying thyroid/prolactin issues", "Lifestyle: stress reduction, adequate nutrition"]},
                ],
                "key_takeaways": [
                    "LPD is a potential but treatable cause of infertility",
                    "Diagnosis requires cycle tracking and/or hormone testing",
                    "Treatment is tailored to underlying cause",
                    "Many women with LPD conceive with appropriate treatment",
                ],
            },
            "pcos": {
                "title": "Understanding PCOS and Fertility",
                "summary": "Polycystic ovary syndrome (PCOS) is a common endocrine disorder affecting 5-10% of reproductive-age women and is a leading cause of anovulatory infertility.",
                "sections": [
                    {"heading": "What is PCOS?", "content": "PCOS is diagnosed by Rotterdam criteria: 2 of 3 - irregular cycles, hyperandrogenism (clinical or biochemical), polycystic ovaries on ultrasound.", "key_points": ["Rotterdam criteria: 2 of 3 features", "Irregular/absent ovulation", "Elevated androgens", "Polycystic ovarian morphology"]},
                    {"heading": "Impact on Fertility", "content": "PCOS causes irregular or absent ovulation, making conception difficult. Insulin resistance and elevated androgens affect egg quality and endometrial receptivity.", "key_points": ["Anovulation = primary fertility barrier", "Insulin resistance affects egg quality", "Endometrial receptivity may be reduced"]},
                    {"heading": "Treatment Options", "content": "First-line: lifestyle modification (weight loss 5-10% restores ovulation in many). Ovulation induction: letrozole (first-line), clomiphene, gonadotropins. Metformin for insulin resistance. IVF for refractory cases.", "key_points": ["Lifestyle: 5-10% weight loss often restores ovulation", "Letrozole: first-line ovulation induction", "Metformin: adjunct for insulin resistance", "IVF: high success rates if needed"]},
                ],
                "key_takeaways": [
                    "PCOS is the most common cause of anovulatory infertility",
                    "Lifestyle changes are first-line and often effective",
                    "Letrozole is preferred over clomiphene for ovulation induction",
                    "Most women with PCOS conceive with treatment",
                ],
            },
        }

        topic_content = content_map.get(topic.lower(), {
            "title": f"Understanding {topic.replace('_', ' ').title()}",
            "summary": f"This educational content covers {topic}. Please consult a healthcare provider for personalized information.",
            "sections": [
                {"heading": "Overview", "content": f"Information about {topic} is being generated. Please check back or consult your provider.", "key_points": ["Content generation in progress", "Consult healthcare provider for personal advice"]},
            ],
            "key_takeaways": ["Content unavailable in fallback mode", "Please consult a qualified healthcare provider"],
        })

        return EducationContentResponse(
            title=topic_content["title"],
            summary=topic_content["summary"],
            sections=[EducationSection(**s) for s in topic_content["sections"]],
            key_takeaways=topic_content["key_takeaways"],
            references=[
                Reference(
                    title="ACOG Committee Opinion: Female Age-Related Fertility Decline",
                    source="American College of Obstetricians and Gynecologists",
                    year=2022,
                    url="https://www.acog.org/clinical/clinical-guidance/committee-opinion/articles/2022/03/female-age-related-fertility-decline",
                ),
                Reference(
                    title="ASRM Practice Committee: Treatment of Infertility in PCOS",
                    source="American Society for Reproductive Medicine",
                    year=2023,
                    url="https://www.asrm.org/globalassets/asrm/asrm-content/news-and-publications/practice-guidelines/for-non-members/pcos_treatment.pdf",
                ),
            ],
            glossary={
                "luteal phase": "The phase of the menstrual cycle between ovulation and menstruation, dominated by progesterone",
                "ovulation": "Release of a mature egg from the ovary",
                "anovulation": "Absence of ovulation in a menstrual cycle",
                "DPO": "Days past ovulation",
                "BBT": "Basal body temperature",
                "OPK": "Ovulation predictor kit",
            },
            disclaimer=get_task_disclaimer(TaskType.EDUCATION_CONTENT),
        )


# Global engine instance
_engine: InferenceEngine | None = None


def get_inference_engine() -> InferenceEngine:
    """Get the global inference engine instance."""
    global _engine
    if _engine is None:
        _engine = InferenceEngine()
    return _engine