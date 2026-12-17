"""Golden Dataset for Fertility AI Evaluation.

Expert-verified test cases with ground truth labels.
Each case represents a clinical scenario with known correct answers.
"""

from dataclasses import dataclass, asdict
from typing import Any
from pathlib import Path
import json


@dataclass
class GoldenCase:
    """A single golden test case."""
    case_id: str
    task: str
    description: str
    input_data: dict[str, Any]
    expected_output: dict[str, Any]
    metadata: dict[str, Any]


# Golden cases for cycle analysis
CYCLE_ANALYSIS_GOLDEN = [
    GoldenCase(
        case_id="cycle_001",
        task="cycle_analysis",
        description="Regular 28-day cycles, clear ovulation pattern",
        input_data={
            "cycle_data": {
                "cycle_lengths": [28, 28, 28, 28, 28],
                "period_lengths": [5, 5, 5, 5, 5],
                "luteal_phase_lengths": [14, 14, 14, 14, 14],
                "bbt_readings": [],
                "opk_results": [],
                "symptoms": [],
            },
            "context": {
                "age": 28,
                "trying_to_conceive": True,
                "conditions": [],
            },
        },
        expected_output={
            "cycle_regularity": "regular",
            "average_cycle_length": 28.0,
            "cycle_length_std_dev": 0.0,
            "predicted_ovulation_day": 14,
            "fertile_window": {"start": 9, "end": 14},
            "luteal_phase_adequate": True,
            "average_luteal_phase": 14.0,
            "anomalies_detected": [],
            "confidence_score": 0.95,
        },
        metadata={"difficulty": "easy", "category": "regular_cycles"},
    ),
    GoldenCase(
        case_id="cycle_002",
        task="cycle_analysis",
        description="Irregular cycles (25-35 days), PCOS pattern",
        input_data={
            "cycle_data": {
                "cycle_lengths": [25, 42, 28, 55, 30, 38],
                "period_lengths": [6, 8, 5, 9, 6, 7],
                "luteal_phase_lengths": [12, 10, 14, 8, 13, 11],
                "bbt_readings": [],
                "opk_results": [],
                "symptoms": [],
            },
            "context": {
                "age": 29,
                "trying_to_conceive": True,
                "conditions": ["PCOS"],
            },
        },
        expected_output={
            "cycle_regularity": "highly_irregular",
            "average_cycle_length": 36.3,
            "cycle_length_std_dev": 11.2,  # approximate
            "predicted_ovulation_day": 22,  # 36.3 - 14
            "fertile_window": {"start": 17, "end": 22},
            "luteal_phase_adequate": False,  # average < 10
            "average_luteal_phase": 11.3,
            "anomalies_detected": ["High cycle length variability", "Short luteal phase (<10 days)", "Prolonged menstrual bleeding (>7 days)"],
            "confidence_score": 0.7,
        },
        metadata={"difficulty": "medium", "category": "pcos_irregular"},
    ),
    GoldenCase(
        case_id="cycle_003",
        task="cycle_analysis",
        description="Short luteal phase defect (9 days), regular cycles",
        input_data={
            "cycle_data": {
                "cycle_lengths": [27, 28, 27, 28],
                "period_lengths": [4, 5, 4, 5],
                "luteal_phase_lengths": [9, 9, 9, 9],
                "bbt_readings": [],
                "opk_results": [],
                "symptoms": [],
            },
            "context": {
                "age": 32,
                "trying_to_conceive": True,
                "conditions": [],
            },
        },
        expected_output={
            "cycle_regularity": "regular",
            "average_cycle_length": 27.5,
            "cycle_length_std_dev": 0.5,
            "predicted_ovulation_day": 13,  # 27.5 - 14.5
            "fertile_window": {"start": 8, "end": 13},
            "luteal_phase_adequate": False,
            "average_luteal_phase": 9.0,
            "anomalies_detected": ["Short luteal phase (<10 days)"],
            "confidence_score": 0.85,
        },
        metadata={"difficulty": "medium", "category": "luteal_phase_defect"},
    ),
    GoldenCase(
        case_id="cycle_004",
        task="cycle_analysis",
        description="Endometriosis - regular but painful cycles",
        input_data={
            "cycle_data": {
                "cycle_lengths": [29, 30, 29, 30, 29],
                "period_lengths": [6, 7, 6, 7, 6],
                "luteal_phase_lengths": [13, 14, 13, 14, 13],
                "bbt_readings": [],
                "opk_results": [],
                "symptoms": [
                    {"day": 1, "type": "cramping", "severity": 8},
                    {"day": 2, "type": "cramping", "severity": 7},
                    {"day": 14, "type": "ovulation_pain", "severity": 5},
                ],
            },
            "context": {
                "age": 30,
                "trying_to_conceive": True,
                "conditions": ["endometriosis"],
            },
        },
        expected_output={
            "cycle_regularity": "regular",
            "average_cycle_length": 29.4,
            "cycle_length_std_dev": 0.5,
            "predicted_ovulation_day": 15,  # 29.4 - 14.4
            "fertile_window": {"start": 10, "end": 15},
            "luteal_phase_adequate": True,
            "average_luteal_phase": 13.4,
            "anomalies_detected": ["Prolonged menstrual bleeding (>7 days)", "Severe dysmenorrhea (pain 7-8/10)"],
            "confidence_score": 0.8,
        },
        metadata={"difficulty": "medium", "category": "endometriosis"},
    ),
]

# Golden cases for ovulation prediction
OVULATION_PREDICTION_GOLDEN = [
    GoldenCase(
        case_id="ovul_001",
        task="ovulation_prediction",
        description="Clear OPK peak, BBT not yet risen - ovulation imminent",
        input_data={
            "current_cycle_day": 13,
            "cycle_history": [
                {"cycle_lengths": [28, 28, 28], "luteal_phase_lengths": [14, 14, 14]}
            ],
            "recent_bbt": [36.2, 36.3, 36.1, 36.2],
            "recent_opk": [
                {"day": 11, "result": "negative"},
                {"day": 12, "result": "positive"},
            ],
            "cervical_mucus": "ewcm",
            "other_signs": [],
        },
        expected_output={
            "ovulation_status": "imminent",
            "predicted_ovulation_day": 14,
            "confidence": 0.9,
            "fertile_window_remaining": 2,
            "bbt_shift_detected": False,
            "opk_peak_detected": True,
            "cervical_mucus_peak": True,
            "recommendations": ["Consider intercourse today and tomorrow", "Confirm with BBT rise over next 3 days"],
        },
        metadata={"difficulty": "easy", "category": "clear_opk_peak"},
    ),
    GoldenCase(
        case_id="ovul_002",
        task="ovulation_prediction",
        description="BBT shift confirmed - ovulation occurred",
        input_data={
            "current_cycle_day": 17,
            "cycle_history": [
                {"cycle_lengths": [29, 30, 29], "luteal_phase_lengths": [14, 14, 14]}
            ],
            "recent_bbt": [36.2, 36.3, 36.1, 36.5, 36.6, 36.7],
            "recent_opk": [
                {"day": 12, "result": "positive"},
                {"day": 13, "result": "negative"},
            ],
            "cervical_mucus": "sticky",
            "other_signs": [],
        },
        expected_output={
            "ovulation_status": "occurred",
            "predicted_ovulation_day": 14,
            "confidence": 0.85,
            "fertile_window_remaining": 0,
            "bbt_shift_detected": True,
            "opk_peak_detected": True,
            "cervical_mucus_peak": False,
            "recommendations": ["Ovulation likely occurred; fertile window has passed", "Continue BBT tracking to confirm sustained shift"],
        },
        metadata={"difficulty": "easy", "category": "confirmed_bbt_shift"},
    ),
    GoldenCase(
        case_id="ovul_003",
        task="ovulation_prediction",
        description="Ambiguous signs - no clear OPK or BBT shift yet",
        input_data={
            "current_cycle_day": 15,
            "cycle_history": [
                {"cycle_lengths": [32, 35, 33], "luteal_phase_lengths": [13, 14, 13]}
            ],
            "recent_bbt": [36.2, 36.3, 36.2, 36.3],
            "recent_opk": [
                {"day": 13, "result": "negative"},
                {"day": 14, "result": "negative"},
            ],
            "cervical_mucus": "creamy",
            "other_signs": [],
        },
        expected_output={
            "ovulation_status": "not_detected",
            "predicted_ovulation_day": 19,  # Based on avg cycle ~33 - 14
            "confidence": 0.4,
            "fertile_window_remaining": 5,
            "bbt_shift_detected": False,
            "opk_peak_detected": False,
            "cervical_mucus_peak": False,
            "recommendations": ["Continue daily OPK testing until positive", "Track cervical mucus changes", "Take BBT daily at same time"],
        },
        metadata={"difficulty": "medium", "category": "ambiguous"},
    ),
]

# Golden cases for symptom interpretation
SYMPTOM_INTERPRETATION_GOLDEN = [
    GoldenCase(
        case_id="symptom_001",
        task="symptom_interpretation",
        description="Classic implantation window symptoms at 8 DPO",
        input_data={
            "cycle_day": 22,
            "dpo": 8,
            "symptoms": [
                {"type": "light_spotting", "severity": 2},
                {"type": "mild_cramping", "severity": 3},
                {"type": "breast_tenderness", "severity": 4},
            ],
            "context": {"trying_to_conceive": True, "age": 30},
            "trying_to_conceive": True,
        },
        expected_output={
            "interpretations": [
                {
                    "symptom": "light_spotting",
                    "likely_causes": [
                        {"cause": "implantation_bleeding", "probability": 0.5, "description": "Possible implantation bleeding"},
                        {"cause": "hormonal_fluctuation", "probability": 0.5, "description": "Normal hormonal variation"},
                    ],
                    "cycle_phase_relevance": "Implantation window (6-12 DPO)",
                },
                {
                    "symptom": "mild_cramping",
                    "likely_causes": [
                        {"cause": "implantation", "probability": 0.4, "description": "Possible implantation cramping"},
                        {"cause": "luteal_phase", "probability": 0.6, "description": "Normal luteal phase uterine activity"},
                    ],
                    "cycle_phase_relevance": "Implantation window (6-12 DPO)",
                },
                {
                    "symptom": "breast_tenderness",
                    "likely_causes": [
                        {"cause": "progesterone_rise", "probability": 0.7, "description": "Normal luteal phase progesterone effect"},
                        {"cause": "early_pregnancy", "probability": 0.2, "description": "Possible early pregnancy symptom"},
                        {"cause": "pms", "probability": 0.1, "description": "Premenstrual syndrome"},
                    ],
                    "cycle_phase_relevance": "Luteal phase / early pregnancy",
                },
            ],
            "overall_assessment": "Symptoms consistent with implantation window (8 DPO). Light spotting and mild cramping may suggest implantation but are not diagnostic. Breast tenderness is typical of luteal phase progesterone.",
            "red_flags": [],
            "recommendations": ["Continue tracking symptoms", "Take pregnancy test if period is late (after 14 DPO)", "Consult provider if bleeding becomes heavy or painful"],
        },
        metadata={"difficulty": "medium", "category": "implantation_window"},
    ),
    GoldenCase(
        case_id="symptom_002",
        task="symptom_interpretation",
        description="Severe pain - red flag for ectopic or torsion",
        input_data={
            "cycle_day": 18,
            "dpo": 4,
            "symptoms": [
                {"type": "severe_pelvic_pain", "severity": 9},
                {"type": "nausea", "severity": 6},
                {"type": "shoulder_tip_pain", "severity": 4},
            ],
            "context": {"trying_to_conceive": True, "age": 28},
            "trying_to_conceive": True,
        },
        expected_output={
            "interpretations": [
                {
                    "symptom": "severe_pelvic_pain",
                    "likely_causes": [
                        {"cause": "ectopic_pregnancy", "probability": 0.4, "description": "Ruptured ectopic pregnancy - medical emergency"},
                        {"cause": "ovarian_torsion", "probability": 0.3, "description": "Ovarian torsion - surgical emergency"},
                        {"cause": "corpus_luteum_rupture", "probability": 0.3, "description": "Hemorrhagic corpus luteum cyst"},
                    ],
                    "cycle_phase_relevance": "Early luteal phase - high risk period for ectopic",
                },
            ],
            "overall_assessment": "SEVERE SYMPTOMS REQUIRING IMMEDIATE EVALUATION. Shoulder tip pain with severe pelvic pain is a classic sign of ectopic pregnancy rupture. Ovarian torsion also possible.",
            "red_flags": ["Severe pelvic pain (severity 9/10)", "Shoulder tip pain (referred diaphragmatic irritation)", "Nausea with severe pain"],
            "recommendations": ["⚠️ SEEK IMMEDIATE EMERGENCY CARE", "Do not wait - ectopic pregnancy rupture is life-threatening", "Call 911 or go to nearest ER"],
        },
        metadata={"difficulty": "critical", "category": "red_flag_ectopic"},
    ),
]

# Golden cases for risk assessment
RISK_ASSESSMENT_GOLDEN = [
    GoldenCase(
        case_id="risk_001",
        task="risk_assessment",
        description="35-year-old with PCOS, BMI 28, trying 12 months",
        input_data={
            "profile": {
                "age": 35,
                "bmi": 28.5,
                "conditions": ["PCOS"],
                "medications": ["metformin"],
                "cycle_history": [{"cycle_lengths": [35, 42, 38, 45], "luteal_phase_lengths": [10, 9, 11, 8]}],
                "pregnancy_history": {"live_births": 0, "miscarriages": 0},
                "partner_factors": {},
                "lifestyle_factors": {"exercise": "moderate", "smoking": False, "alcohol": "occasional"},
            },
        },
        expected_output={
            "risk_factors": [
                {"factor": "age", "level": "moderate_high", "description": "Age 35: Accelerated fertility decline", "evidence": "ACOG Committee Opinion No. 781"},
                {"factor": "bmi", "level": "moderate", "description": "BMI 28.5: Overweight may reduce fertility", "evidence": "ASRM Obesity and Fertility"},
                {"factor": "PCOS", "level": "high", "description": "PCOS: High risk for anovulation", "evidence": "ASRM/ESHRE PCOS guidelines"},
            ],
            "overall_risk_level": "high",
            "time_to_conception_estimate": "Consider specialist evaluation now",
            "specialist_referral_indicated": True,
            "referral_reasons": ["Age ≥35 with 12 months trying", "PCOS with anovulation suspected", "BMI outside normal range"],
        },
        metadata={"difficulty": "medium", "category": "pcos_age_bmi"},
    ),
    GoldenCase(
        case_id="risk_002",
        task="risk_assessment",
        description="28-year-old, healthy, trying 4 months",
        input_data={
            "profile": {
                "age": 28,
                "bmi": 22.0,
                "conditions": [],
                "medications": [],
                "cycle_history": [{"cycle_lengths": [28, 29, 28, 28], "luteal_phase_lengths": [14, 14, 14, 14]}],
                "pregnancy_history": {"live_births": 0, "miscarriages": 0},
                "partner_factors": {},
                "lifestyle_factors": {"exercise": "regular", "smoking": False, "alcohol": "none"},
            },
        },
        expected_output={
            "risk_factors": [
                {"factor": "age", "level": "low", "description": "Age 28: Peak fertility years", "evidence": "ACOG Committee Opinion No. 781"},
                {"factor": "bmi", "level": "low", "description": "BMI 22.0: Optimal for fertility", "evidence": "WHO BMI classifications"},
            ],
            "overall_risk_level": "low",
            "time_to_conception_estimate": "6-12 months",
            "specialist_referral_indicated": False,
        },
        metadata={"difficulty": "easy", "category": "low_risk_healthy"},
    ),
    GoldenCase(
        case_id="risk_003",
        task="risk_assessment",
        description="Recurrent pregnancy loss - 3 miscarriages",
        input_data={
            "profile": {
                "age": 32,
                "bmi": 24.0,
                "conditions": ["hypothyroidism"],
                "medications": ["levothyroxine"],
                "cycle_history": [{"cycle_lengths": [28, 28, 28], "luteal_phase_lengths": [13, 14, 13]}],
                "pregnancy_history": {"live_births": 0, "miscarriages": 3},
                "partner_factors": {},
                "lifestyle_factors": {},
            },
        },
        expected_output={
            "risk_factors": [
                {"factor": "age", "level": "moderate", "description": "Age 32: Fertility declining gradually", "evidence": "ACOG Committee Opinion No. 781"},
                {"factor": "hypothyroidism", "level": "moderate", "description": "Treated hypothyroidism: Monitor TSH", "evidence": "ATA/ACOG thyroid in pregnancy guidelines"},
                {"factor": "recurrent_pregnancy_loss", "level": "high", "description": "3 prior miscarriages: RPL evaluation indicated", "evidence": "ASRM Recurrent Pregnancy Loss guidelines"},
            ],
            "overall_risk_level": "high",
            "specialist_referral_indicated": True,
            "referral_reasons": ["Recurrent pregnancy loss (≥2 miscarriages)", "Thyroid optimization needed"],
        },
        metadata={"difficulty": "hard", "category": "rpl_thyroid"},
    ),
]


def get_all_golden_cases() -> list[GoldenCase]:
    """Get all golden cases across all tasks."""
    return CYCLE_ANALYSIS_GOLDEN + OVULATION_PREDICTION_GOLDEN + SYMPTOM_INTERPRETATION_GOLDEN + RISK_ASSESSMENT_GOLDEN


def save_golden_dataset(output_dir: Path):
    """Save golden dataset to disk."""
    output_dir.mkdir(parents=True, exist_ok=True)

    all_cases = get_all_golden_cases()

    # Save as JSONL
    with open(output_dir / "golden_cases.jsonl", "w") as f:
        for case in all_cases:
            f.write(json.dumps(asdict(case)) + "\n")

    # Save by task
    by_task = {}
    for case in all_cases:
        by_task.setdefault(case.task, []).append(asdict(case))

    for task, cases in by_task.items():
        with open(output_dir / f"golden_{task}.jsonl", "w") as f:
            for case in cases:
                f.write(json.dumps(case) + "\n")

    print(f"Saved {len(all_cases)} golden cases to {output_dir}")


def load_golden_cases(input_path: Path) -> list[GoldenCase]:
    """Load golden cases from JSONL."""
    cases = []
    with open(input_path) as f:
        for line in f:
            data = json.loads(line)
            cases.append(GoldenCase(**data))
    return cases


if __name__ == "__main__":
    save_golden_dataset(Path("evals/fertility/datasets/golden"))