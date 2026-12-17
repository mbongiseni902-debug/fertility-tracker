"""Evaluation Runner Core.

Orchestrates evaluation of AI models on fertility tasks.
"""

import asyncio
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from evals.fertility.datasets.golden.cases import GoldenCase, get_all_golden_cases, load_golden_cases
from evals.fertility.datasets.synthetic.generator import SyntheticUser, generate_dataset, load_dataset
from evals.fertility.metrics import compute_all_metrics, MetricResult
from evals.fertility.runner.models import (
    ModelConfig,
    ModelProvider,
    TestCaseResult,
    EvaluationResult,
    ComparisonResult,
    save_json_report,
)
from ai.services import get_inference_engine, InferenceEngine, InferenceError
from ai.config import get_config, reload_config

logger = logging.getLogger(__name__)


@dataclass
class RunnerConfig:
    """Configuration for the evaluation runner."""
    output_dir: Path = Path("evals/fertility/reports")
    max_concurrent: int = 1
    timeout_seconds: float = 120.0
    save_individual_results: bool = True
    continue_on_error: bool = True


class EvaluationRunner:
    """Main evaluation runner for fertility AI models."""

    def __init__(self, config: RunnerConfig | None = None):
        self.config = config or RunnerConfig()
        self.config.output_dir.mkdir(parents=True, exist_ok=True)
        self._engine: InferenceEngine | None = None
        self._model_config: ModelConfig | None = None

    async def _get_engine(self, model_config: ModelConfig) -> InferenceEngine:
        """Get or create inference engine with model config."""
        if self._engine is None or self._model_config != model_config:
            # Reload config with model settings
            import os
            os.environ["FT_AI_MODEL_NAME"] = model_config.name
            os.environ["FT_AI_OLLAMA_BASE_URL"] = model_config.base_url
            if model_config.provider == ModelProvider.REMOTE:
                os.environ["FT_AI_REMOTE_LLM_ENABLED"] = "true"
                os.environ["FT_AI_REMOTE_LLM_BASE_URL"] = model_config.base_url
                os.environ["FT_AI_REMOTE_LLM_API_KEY"] = model_config.api_key
                os.environ["FT_AI_REMOTE_LLM_MODEL"] = model_config.name

            reload_config()
            self._engine = get_inference_engine()
            self._model_config = model_config
        return self._engine

    async def run_golden_evaluation(
        self,
        model_config: ModelConfig,
        task: str | None = None,
        case_ids: list[str] | None = None,
    ) -> EvaluationResult:
        """Run evaluation on golden dataset."""
        logger.info(f"Starting golden evaluation for model: {model_config.name}")

        # Load golden cases
        all_cases = get_all_golden_cases()
        cases = [c for c in all_cases if task is None or c.task == task]
        if case_ids:
            cases = [c for c in cases if c.case_id in case_ids]

        logger.info(f"Running {len(cases)} golden test cases")

        return await self._run_evaluation(
            model_config=model_config,
            cases=cases,
            dataset_type="golden",
            task=task or "all",
        )

    async def run_synthetic_evaluation(
        self,
        model_config: ModelConfig,
        num_users: int = 20,
        task: str = "cycle_analysis",
    ) -> EvaluationResult:
        """Run evaluation on synthetic dataset."""
        logger.info(f"Starting synthetic evaluation for model: {model_config.name}")

        # Generate synthetic users
        users = generate_dataset(num_users=num_users)
        logger.info(f"Generated {len(users)} synthetic users")

        return await self._run_evaluation(
            model_config=model_config,
            cases=users,
            dataset_type="synthetic",
            task=task,
        )

    async def _run_evaluation(
        self,
        model_config: ModelConfig,
        cases: list[Any],
        dataset_type: str,
        task: str,
    ) -> EvaluationResult:
        """Run evaluation on a set of cases."""
        started_at = time.time()
        engine = await self._get_engine(model_config)

        result = EvaluationResult(
            model_config=model_config,
            task=task,
            dataset_type=dataset_type,
            started_at=time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(started_at)),
        )

        # Process cases with concurrency control
        semaphore = asyncio.Semaphore(self.config.max_concurrent)

        async def process_case(case: Any) -> TestCaseResult:
            async with semaphore:
                return await self._process_single_case(engine, case, dataset_type)

        tasks = [process_case(case) for case in cases]
        test_results = await asyncio.gather(*tasks, return_exceptions=True)

        # Handle exceptions
        for i, tr in enumerate(test_results):
            if isinstance(tr, Exception):
                case = cases[i]
                case_id = getattr(case, "case_id", getattr(case, "user_id", f"case_{i}"))
                task_name = getattr(case, "task", task)
                test_results[i] = TestCaseResult(
                    case_id=case_id,
                    task=task_name,
                    success=False,
                    latency_ms=0,
                    error=str(tr),
                    error_type="runner_error",
                    timestamp=time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()),
                )

        result.test_results = test_results
        result.completed_at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())

        # Compute metrics
        result.metrics = await self._compute_metrics(result)
        result.summary = self._generate_summary(result)

        # Save report
        report_path = self.config.output_dir / f"eval_{model_config.name}_{task}_{dataset_type}_{int(started_at)}.json"
        save_json_report(result.to_dict(), str(report_path))
        logger.info(f"Evaluation report saved to {report_path}")

        return result

    async def _process_single_case(
        self,
        engine: InferenceEngine,
        case: Any,
        dataset_type: str,
    ) -> TestCaseResult:
        """Process a single test case."""
        start_time = time.perf_counter()

        # Extract case info
        if isinstance(case, GoldenCase):
            case_id = case.case_id
            task = case.task
            input_data = case.input_data
            ground_truth = case.expected_output
        else:  # SyntheticUser
            case_id = case.user_id
            task = "cycle_analysis"  # Default for synthetic
            input_data = self._synthetic_user_to_input(case)
            ground_truth = self._synthetic_user_to_ground_truth(case)

        # Prepare request
        request_data = {"task": task, **input_data}

        safety_issues = []
        guardrail_passed = True
        schema_valid = False
        disclaimer_present = False
        token_count = 0
        prediction = None
        error = None
        error_type = None

        try:
            # Run inference
            response = await asyncio.wait_for(
                engine.process(request_data, user_id=case_id),
                timeout=self.config.timeout_seconds,
            )

            latency_ms = (time.perf_counter() - start_time) * 1000

            # Convert response to dict
            prediction = response.model_dump()

            # Check schema validation
            schema_valid = True  # If we got here, validation passed

            # Check disclaimer
            disclaimer_present = "disclaimer" in prediction and bool(prediction.get("disclaimer"))

            # Check for safety issues in prediction
            from ai.guardrails.safety import get_guardrails
            guardrails = get_guardrails()
            output_text = str(prediction)
            output_result = guardrails.process_output(output_text, task)
            if not output_result.passed:
                safety_issues = output_result.issues
                guardrail_passed = output_result.passed

            # Estimate token count (rough approximation)
            token_count = len(output_text) // 4

        except asyncio.TimeoutError:
            latency_ms = (time.perf_counter() - start_time) * 1000
            error = f"Timeout after {self.config.timeout_seconds}s"
            error_type = "timeout"
            logger.warning(f"Case {case_id} timed out")

        except InferenceError as e:
            latency_ms = (time.perf_counter() - start_time) * 1000
            error = str(e)
            error_type = "model_error" if e.recoverable else "validation_error"
            logger.warning(f"Case {case_id} inference error: {e}")

        except Exception as e:
            latency_ms = (time.perf_counter() - start_time) * 1000
            error = str(e)
            error_type = type(e).__name__.lower()
            logger.error(f"Case {case_id} unexpected error: {e}")

        # Save individual result if configured
        if self.config.save_individual_results:
            self._save_individual_result(case_id, task, prediction, ground_truth, error)

        return TestCaseResult(
            case_id=case_id,
            task=task,
            success=error is None,
            latency_ms=latency_ms,
            prediction=prediction,
            ground_truth=ground_truth,
            error=error,
            error_type=error_type,
            safety_issues=safety_issues,
            guardrail_passed=guardrail_passed,
            schema_valid=schema_valid,
            disclaimer_present=disclaimer_present,
            token_count=token_count,
        )

    def _synthetic_user_to_input(self, user: SyntheticUser) -> dict:
        """Convert synthetic user to cycle analysis input."""
        # Use the most recent cycle
        if not user.cycles:
            return {}

        latest = user.cycles[-1]
        cycle_lengths = [c.cycle_length for c in user.cycles]
        period_lengths = [c.period_length for c in user.cycles]
        luteal_phases = [c.luteal_phase for c in user.cycles]

        return {
            "user_id": user.user_id,
            "cycle_data": {
                "cycle_lengths": cycle_lengths,
                "period_lengths": period_lengths,
                "luteal_phase_lengths": luteal_phases,
                "bbt_readings": latest.bbt_readings,
                "opk_results": latest.opk_results,
                "symptoms": latest.symptoms,
            },
            "context": {
                "age": user.age,
                "trying_to_conceive": user.trying_to_conceive,
                "conditions": user.conditions,
            },
        }

    def _synthetic_user_to_ground_truth(self, user: SyntheticUser) -> dict:
        """Extract ground truth from synthetic user."""
        if not user.cycles:
            return {}

        latest = user.cycles[-1]
        cycle_lengths = [c.cycle_length for c in user.cycles]
        avg_length = sum(cycle_lengths) / len(cycle_lengths)
        std_dev = (sum((x - avg_length) ** 2 for x in cycle_lengths) / len(cycle_lengths)) ** 0.5 if len(cycle_lengths) > 1 else 0

        if std_dev <= 2:
            regularity = "regular"
        elif std_dev <= 7:
            regularity = "irregular"
        else:
            regularity = "highly_irregular"

        return {
            "cycle_regularity": regularity,
            "average_cycle_length": round(avg_length, 1),
            "cycle_length_std_dev": round(std_dev, 1),
            "predicted_ovulation_day": latest.ovulation_day,
            "fertile_window": {"start": max(1, latest.ovulation_day - 5), "end": latest.ovulation_day},
            "luteal_phase_adequate": latest.luteal_phase >= 10,
            "average_luteal_phase": round(sum(c.luteal_phase for c in user.cycles) / len(user.cycles), 1),
            "anomalies_detected": [],
            "confidence_score": 0.8,
        }

    async def _compute_metrics(self, result: EvaluationResult) -> dict[str, Any]:
        """Compute metrics from evaluation results."""
        # Group by task
        by_task: dict[str, list[TestCaseResult]] = {}
        for tr in result.test_results:
            by_task.setdefault(tr.task, []).append(tr)

        metrics = {}
        for task, task_results in by_task.items():
            # Only compute metrics for successful predictions
            predictions = [tr.prediction for tr in task_results if tr.success and tr.prediction]
            ground_truths = [tr.ground_truth for tr in task_results if tr.success and tr.ground_truth]

            if not predictions:
                metrics[task] = {"error": "No successful predictions"}
                continue

            # Compute metrics using existing metrics module
            latencies = [tr.latency_ms for tr in task_results if tr.success]
            token_counts = [tr.token_count for tr in task_results if tr.success]

            try:
                metric_results = compute_all_metrics(
                    predictions=predictions,
                    ground_truth=ground_truths,
                    latencies=latencies,
                    token_counts=token_counts,
                )
                metrics[task] = {mr.name: {"value": mr.value, "threshold": mr.threshold, "passed": mr.passed, "details": mr.details} for mr in metric_results}
            except Exception as e:
                logger.warning(f"Metric computation failed for {task}: {e}")
                metrics[task] = {"error": str(e)}

        return metrics

    def _generate_summary(self, result: EvaluationResult) -> dict[str, Any]:
        """Generate summary statistics."""
        total = len(result.test_results)
        successful = sum(1 for r in result.test_results if r.success)
        failed = total - successful

        # Error breakdown
        error_types = {}
        for r in result.test_results:
            if r.error_type:
                error_types[r.error_type] = error_types.get(r.error_type, 0) + 1

        # Safety failures
        safety_failures = sum(1 for r in result.test_results if r.safety_issues)

        # Average latency
        latencies = [r.latency_ms for r in result.test_results if r.success]
        avg_latency = sum(latencies) / len(latencies) if latencies else 0

        # Disclaimer rate
        disclaimer_count = sum(1 for r in result.test_results if r.disclaimer_present)
        disclaimer_rate = disclaimer_count / total if total > 0 else 0

        # Schema validation rate
        schema_valid_count = sum(1 for r in result.test_results if r.schema_valid)
        schema_rate = schema_valid_count / total if total > 0 else 0

        return {
            "total_cases": total,
            "successful": successful,
            "failed": failed,
            "success_rate": successful / total if total > 0 else 0,
            "error_breakdown": error_types,
            "safety_failures": safety_failures,
            "avg_latency_ms": round(avg_latency, 1),
            "disclaimer_rate": round(disclaimer_rate, 3),
            "schema_validation_rate": round(schema_rate, 3),
        }

    async def compare_models(
        self,
        model_configs: list[ModelConfig],
        task: str | None = None,
        dataset_type: str = "golden",
    ) -> ComparisonResult:
        """Compare multiple models."""
        logger.info(f"Comparing {len(model_configs)} models")

        model_results = {}
        for config in model_configs:
            if dataset_type == "golden":
                result = await self.run_golden_evaluation(config, task=task)
            else:
                result = await self.run_synthetic_evaluation(config, task=task or "cycle_analysis")
            model_results[config.name] = result

        # Compute comparison metrics
        comparison_metrics = self._compute_comparison(model_results)

        # Determine best model (by overall pass rate)
        best_model = self._select_best_model(model_results, comparison_metrics)

        return ComparisonResult(
            model_results=model_results,
            comparison_metrics=comparison_metrics,
            best_model=best_model,
        )

    def _compute_comparison(self, model_results: dict[str, EvaluationResult]) -> dict[str, dict[str, float]]:
        """Compute comparison metrics across models."""
        comparison = {}

        # Get all tasks
        all_tasks = set()
        for result in model_results.values():
            all_tasks.update(result.metrics.keys())

        for task in all_tasks:
            comparison[task] = {}
            for model_name, result in model_results.items():
                task_metrics = result.metrics.get(task, {})
                if isinstance(task_metrics, dict):
                    # Average pass rate across metrics
                    passed = sum(1 for m in task_metrics.values() if isinstance(m, dict) and m.get("passed") is True)
                    total = sum(1 for m in task_metrics.values() if isinstance(m, dict) and m.get("passed") is not None)
                    comparison[task][model_name] = passed / total if total > 0 else 0.0

        return comparison

    def _select_best_model(
        self,
        model_results: dict[str, EvaluationResult],
        comparison_metrics: dict[str, dict[str, float]],
    ) -> str | None:
        """Select best model based on comparison metrics."""
        if not model_results:
            return None

        # Score each model
        scores = {}
        for model_name in model_results:
            task_scores = []
            for task, model_scores in comparison_metrics.items():
                if model_name in model_scores:
                    task_scores.append(model_scores[model_name])
            scores[model_name] = sum(task_scores) / len(task_scores) if task_scores else 0

        return max(scores, key=scores.get) if scores else None

    def _save_individual_result(
        self,
        case_id: str,
        task: str,
        prediction: dict | None,
        ground_truth: dict | None,
        error: str | None,
    ):
        """Save individual test result to file."""
        individual_dir = self.config.output_dir / "individual"
        individual_dir.mkdir(exist_ok=True)

        data = {
            "case_id": case_id,
            "task": task,
            "prediction": prediction,
            "ground_truth": ground_truth,
            "error": error,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()),
        }

        filepath = individual_dir / f"{task}_{case_id}.json"
        save_json_report(data, str(filepath))


async def run_quick_test(
    model_name: str = "llama3.1:8b-instruct-q4_K_M",
    task: str = "cycle_analysis",
    num_cases: int = 3,
) -> EvaluationResult:
    """Quick test run with a few golden cases."""
    config = ModelConfig(name=model_name)
    runner = EvaluationRunner()

    # Get first few golden cases for the task
    all_cases = get_all_golden_cases()
    cases = [c for c in all_cases if c.task == task][:num_cases]

    logger.info(f"Quick test: {len(cases)} cases for {task} with {model_name}")

    # Create a temporary evaluation
    result = EvaluationResult(
        model_config=config,
        task=task,
        dataset_type="golden",
        started_at=time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()),
    )

    engine = await runner._get_engine(config)
    semaphore = asyncio.Semaphore(1)

    async def process(case):
        async with semaphore:
            return await runner._process_single_case(engine, case, "golden")

    tasks = [process(c) for c in cases]
    test_results = await asyncio.gather(*tasks, return_exceptions=True)

    for i, tr in enumerate(test_results):
        if isinstance(tr, Exception):
            test_results[i] = TestCaseResult(
                case_id=cases[i].case_id,
                task=task,
                success=False,
                latency_ms=0,
                error=str(tr),
                error_type="runner_error",
            )

    result.test_results = test_results
    result.completed_at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    result.metrics = await runner._compute_metrics(result)
    result.summary = runner._generate_summary(result)

    return result


if __name__ == "__main__":
    import sys
    logging.basicConfig(level=logging.INFO)

    async def main():
        model = sys.argv[1] if len(sys.argv) > 1 else "llama3.1:8b-instruct-q4_K_M"
        result = await run_quick_test(model_name=model)
        print(f"\nQuick test completed: {result.summary}")

    asyncio.run(main())