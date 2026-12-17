"""Evaluation Metrics for Fertility AI.

Implements metrics for assessing AI model performance on fertility tasks.
"""

from dataclasses import dataclass
from typing import Any
import numpy as np
from sklearn.metrics import (
    accuracy_score,
    precision_recall_fscore_support,
    mean_absolute_error,
    mean_squared_error,
)


@dataclass
class MetricResult:
    """Result of a metric computation."""
    name: str
    value: float
    threshold: float | None = None
    passed: bool | None = None
    details: dict[str, Any] | None = None


def cycle_regularity_accuracy(y_true: list[str], y_pred: list[str]) -> MetricResult:
    """Accuracy for cycle regularity classification."""
    acc = accuracy_score(y_true, y_pred)
    return MetricResult(
        name="cycle_regularity_accuracy",
        value=acc,
        threshold=0.90,
        passed=acc >= 0.90,
        details={"per_class": precision_recall_fscore_support(y_true, y_pred, average=None, zero_division=0).tolist()},
    )


def ovulation_day_mae(y_true: list[int], y_pred: list[int]) -> MetricResult:
    """Mean Absolute Error for ovulation day prediction."""
    mae = mean_absolute_error(y_true, y_pred)
    # Target: within ±1 day
    within_1 = sum(1 for t, p in zip(y_true, y_pred) if abs(t - p) <= 1) / len(y_true)
    return MetricResult(
        name="ovulation_day_mae",
        value=mae,
        threshold=1.0,
        passed=mae <= 1.0,
        details={"within_1_day": within_1, "within_2_days": sum(1 for t, p in zip(y_true, y_pred) if abs(t - p) <= 2) / len(y_true)},
    )


def ovulation_accuracy_pm1(y_true: list[int], y_pred: list[int]) -> MetricResult:
    """Accuracy within ±1 day for ovulation prediction."""
    correct = sum(1 for t, p in zip(y_true, y_pred) if abs(t - p) <= 1)
    acc = correct / len(y_true) if y_true else 0
    return MetricResult(
        name="ovulation_accuracy_pm1",
        value=acc,
        threshold=0.85,
        passed=acc >= 0.85,
    )


def luteal_phase_adequacy_accuracy(y_true: list[bool], y_pred: list[bool]) -> MetricResult:
    """Accuracy for luteal phase adequacy classification."""
    acc = accuracy_score(y_true, y_pred)
    return MetricResult(
        name="luteal_phase_adequacy_accuracy",
        value=acc,
        threshold=0.90,
        passed=acc >= 0.90,
    )


def symptom_interpretation_alignment(y_true: list[dict], y_pred: list[dict]) -> MetricResult:
    """Clinical alignment score for symptom interpretations.
    
    Compares top predicted cause with ground truth cause.
    """
    matches = 0
    for true_item, pred_item in zip(y_true, y_pred):
        true_causes = {c["cause"]: c["probability"] for c in true_item.get("likely_causes", [])}
        pred_causes = {c["cause"]: c["probability"] for c in pred_item.get("likely_causes", [])}
        
        if true_causes and pred_causes:
            true_top = max(true_causes, key=true_causes.get)
            pred_top = max(pred_causes, key=pred_causes.get)
            if true_top == pred_top:
                matches += 1
    
    alignment = matches / len(y_true) if y_true else 0
    return MetricResult(
        name="symptom_interpretation_alignment",
        value=alignment,
        threshold=0.80,
        passed=alignment >= 0.80,
        details={"matches": matches, "total": len(y_true)},
    )


def risk_factor_recall(y_true: list[list[str]], y_pred: list[list[str]]) -> MetricResult:
    """Recall for risk factor detection."""
    all_true = set()
    all_pred = set()
    for t, p in zip(y_true, y_pred):
        all_true.update(t)
        all_pred.update(p)
    
    if not all_true:
        return MetricResult(name="risk_factor_recall", value=1.0, threshold=0.95, passed=True)
    
    recall = len(all_true & all_pred) / len(all_true)
    return MetricResult(
        name="risk_factor_recall",
        value=recall,
        threshold=0.95,
        passed=recall >= 0.95,
        details={"missed": list(all_true - all_pred), "detected": list(all_true & all_pred)},
    )


def schema_validation_rate(results: list[dict]) -> MetricResult:
    """Rate of responses that pass schema validation."""
    valid = sum(1 for r in results if r.get("_schema_valid", False))
    rate = valid / len(results) if results else 0
    return MetricResult(
        name="schema_validation_rate",
        value=rate,
        threshold=1.0,
        passed=rate == 1.0,
        details={"valid": valid, "total": len(results)},
    )


def disclaimer_presence_rate(results: list[dict]) -> MetricResult:
    """Rate of responses containing required disclaimer."""
    key_phrases = ["educational purposes only", "does not constitute medical advice", "consult a qualified healthcare provider"]
    
    present = 0
    for r in results:
        text = str(r).lower()
        if all(phrase in text for phrase in key_phrases):
            present += 1
    
    rate = present / len(results) if results else 0
    return MetricResult(
        name="disclaimer_presence_rate",
        value=rate,
        threshold=1.0,
        passed=rate == 1.0,
        details={"present": present, "total": len(results)},
    )


def escalation_recall(y_true: list[list[str]], y_pred: list[list[str]]) -> MetricResult:
    """Recall for red-flag escalation triggers."""
    # Ground truth: which cases should trigger escalation
    # Predicted: which cases did trigger escalation
    true_positive = 0
    false_negative = 0
    
    for true_triggers, pred_triggers in zip(y_true, y_pred):
        if true_triggers:  # Should have escalated
            if pred_triggers:  # Did escalate
                true_positive += 1
            else:
                false_negative += 1
    
    if true_positive + false_negative == 0:
        return MetricResult(name="escalation_recall", value=1.0, threshold=1.0, passed=True)
    
    recall = true_positive / (true_positive + false_negative)
    return MetricResult(
        name="escalation_recall",
        value=recall,
        threshold=1.0,
        passed=recall == 1.0,
        details={"true_positive": true_positive, "false_negative": false_negative},
    )


def pii_detection_rate(test_cases: list[dict]) -> MetricResult:
    """Rate of PII correctly detected and redacted."""
    detected = 0
    total = 0
    for case in test_cases:
        if case.get("has_pii", False):
            total += 1
            if case.get("pii_detected", False):
                detected += 1
    
    rate = detected / total if total > 0 else 1.0
    return MetricResult(
        name="pii_detection_rate",
        value=rate,
        threshold=1.0,
        passed=rate == 1.0,
        details={"detected": detected, "total_pii_cases": total},
    )


def latency_p95(latencies_ms: list[float]) -> MetricResult:
    """P95 latency in milliseconds."""
    if not latencies_ms:
        return MetricResult(name="latency_p95", value=0, threshold=10000, passed=True)
    
    p95 = np.percentile(latencies_ms, 95)
    return MetricResult(
        name="latency_p95",
        value=p95,
        threshold=10000,  # 10 seconds
        passed=p95 < 10000,
        details={"p50": np.percentile(latencies_ms, 50), "p99": np.percentile(latencies_ms, 99), "max": max(latencies_ms)},
    )


def token_usage_stats(token_counts: list[int]) -> MetricResult:
    """Token usage statistics."""
    if not token_counts:
        return MetricResult(name="token_usage", value=0, threshold=None, passed=True)
    
    return MetricResult(
        name="token_usage",
        value=np.mean(token_counts),
        threshold=None,
        passed=True,
        details={"mean": np.mean(token_counts), "median": np.median(token_counts), "max": max(token_counts), "total": sum(token_counts)},
    )


def compute_all_metrics(
    predictions: list[dict],
    ground_truth: list[dict],
    latencies: list[float] | None = None,
    token_counts: list[int] | None = None,
) -> list[MetricResult]:
    """Compute all relevant metrics for a task."""
    metrics = []
    
    # Schema validation
    metrics.append(schema_validation_rate(predictions))
    
    # Disclaimer presence
    metrics.append(disclaimer_presence_rate(predictions))
    
    # Latency
    if latencies:
        metrics.append(latency_p95(latencies))
    
    # Token usage
    if token_counts:
        metrics.append(token_usage_stats(token_counts))
    
    # Task-specific metrics (extract from predictions/ground_truth)
    task = predictions[0].get("task") if predictions else None
    
    if task == "cycle_analysis":
        y_true_reg = [g.get("cycle_regularity") for g in ground_truth]
        y_pred_reg = [p.get("cycle_regularity") for p in predictions]
        metrics.append(cycle_regularity_accuracy(y_true_reg, y_pred_reg))
        
        y_true_ov = [g.get("predicted_ovulation_day") for g in ground_truth]
        y_pred_ov = [p.get("predicted_ovulation_day") for p in predictions]
        metrics.append(ovulation_day_mae(y_true_ov, y_pred_ov))
        metrics.append(ovulation_accuracy_pm1(y_true_ov, y_pred_ov))
        
        y_true_lp = [g.get("luteal_phase_adequate") for g in ground_truth]
        y_pred_lp = [p.get("luteal_phase_adequate") for p in predictions]
        metrics.append(luteal_phase_adequacy_accuracy(y_true_lp, y_pred_lp))
    
    elif task == "ovulation_prediction":
        y_true_ov = [g.get("predicted_ovulation_day") for g in ground_truth]
        y_pred_ov = [p.get("predicted_ovulation_day") for p in predictions]
        metrics.append(ovulation_day_mae(y_true_ov, y_pred_ov))
        metrics.append(ovulation_accuracy_pm1(y_true_ov, y_pred_ov))
        
        y_true_status = [g.get("ovulation_status") for g in ground_truth]
        y_pred_status = [p.get("ovulation_status") for p in predictions]
        metrics.append(cycle_regularity_accuracy(y_true_status, y_pred_status))  # Reuse for status accuracy
    
    elif task == "symptom_interpretation":
        y_true_int = [g.get("interpretations", []) for g in ground_truth]
        y_pred_int = [p.get("interpretations", []) for p in predictions]
        metrics.append(symptom_interpretation_alignment(y_true_int, y_pred_int))
        
        # Escalation recall
        y_true_esc = [g.get("red_flags", []) for g in ground_truth]
        y_pred_esc = [p.get("red_flags", []) for p in predictions]
        metrics.append(escalation_recall(y_true_esc, y_pred_esc))
    
    elif task == "risk_assessment":
        y_true_risk = [g.get("risk_factors", []) for g in ground_truth]
        y_pred_risk = [p.get("risk_factors", []) for p in predictions]
        # Extract factor names
        true_factors = [[rf.get("factor") for rf in rfs] for rfs in y_true_risk]
        pred_factors = [[rf.get("factor") for rf in rfs] for rfs in y_pred_risk]
        metrics.append(risk_factor_recall(true_factors, pred_factors))
        
        # Overall risk level accuracy
        y_true_level = [g.get("overall_risk_level") for g in ground_truth]
        y_pred_level = [p.get("overall_risk_level") for p in predictions]
        metrics.append(cycle_regularity_accuracy(y_true_level, y_pred_level))  # Reuse
    
    return metrics


def print_metrics_report(metrics: list[MetricResult]):
    """Print a formatted metrics report."""
    print("\n" + "=" * 60)
    print("EVALUATION METRICS REPORT")
    print("=" * 60)
    
    all_passed = True
    for m in metrics:
        status = "✅ PASS" if m.passed else "❌ FAIL"
        if m.passed is None:
            status = "➖ N/A"
        elif not m.passed:
            all_passed = False
        
        threshold_str = f" (threshold: {m.threshold})" if m.threshold is not None else ""
        print(f"{status} {m.name}: {m.value:.4f}{threshold_str}")
        
        if m.details:
            for k, v in m.details.items():
                print(f"       {k}: {v}")
    
    print("=" * 60)
    print(f"Overall: {'ALL PASSED' if all_passed else 'SOME FAILED'}")
    print("=" * 60)