"""Synthetic Dataset Generator for Fertility AI Evaluation.

Generates realistic synthetic cycle data for testing AI models.
"""

import json
import random
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Any
from datetime import date, timedelta


@dataclass
class SyntheticCycle:
    """A single synthetic menstrual cycle."""
    cycle_length: int
    period_length: int
    luteal_phase: int
    ovulation_day: int
    bbt_readings: list[float]
    opk_results: list[dict]
    symptoms: list[dict]
    cervical_mucus: list[str]


@dataclass
class SyntheticUser:
    """A synthetic user profile with cycle history."""
    user_id: str
    age: int
    bmi: float
    conditions: list[str]
    medications: list[str]
    trying_to_conceive: bool
    cycles: list[SyntheticCycle]
    pregnancy_history: dict


class SyntheticDataGenerator:
    """Generates synthetic fertility tracking data for evaluation."""

    def __init__(self, seed: int = 42):
        self.rng = random.Random(seed)

        # Population parameters
        self.age_distribution = {
            "min": 18,
            "max": 45,
            "mean": 30,
            "std": 5,
        }
        self.bmi_distribution = {
            "min": 17,
            "max": 40,
            "mean": 24,
            "std": 4,
        }

        # Condition prevalences
        self.conditions = {
            "PCOS": 0.10,
            "endometriosis": 0.08,
            "hypothyroidism": 0.05,
            "hyperthyroidism": 0.01,
            "diabetes_type_1": 0.005,
            "diabetes_type_2": 0.02,
            "hyperprolactinemia": 0.02,
            "uterine_fibroids": 0.15,
            "none": 0.60,
        }

    def generate_user(self, user_id: str) -> SyntheticUser:
        """Generate a complete synthetic user."""
        age = self._sample_age()
        bmi = self._sample_bmi()
        conditions = self._sample_conditions()
        medications = self._sample_medications(conditions)

        # Generate 3-12 cycles
        num_cycles = self.rng.randint(3, 12)
        cycles = []
        for i in range(num_cycles):
            cycle = self._generate_cycle(conditions, age, bmi)
            cycles.append(cycle)

        # Pregnancy history
        preg_history = self._generate_pregnancy_history(age, conditions)

        return SyntheticUser(
            user_id=user_id,
            age=age,
            bmi=round(bmi, 1),
            conditions=conditions,
            medications=medications,
            trying_to_conceive=self.rng.random() < 0.7,
            cycles=cycles,
            pregnancy_history=preg_history,
        )

    def _sample_age(self) -> int:
        return max(18, min(45, int(self.rng.gauss(30, 5))))

    def _sample_bmi(self) -> float:
        return max(17, min(40, self.rng.gauss(24, 4)))

    def _sample_conditions(self) -> list[str]:
        conditions = []
        for cond, prob in self.conditions.items():
            if cond != "none" and self.rng.random() < prob:
                conditions.append(cond)
        return conditions if conditions else ["none"]

    def _sample_medications(self, conditions: list[str]) -> list[str]:
        meds = []
        if "hypothyroidism" in conditions:
            meds.append("levothyroxine")
        if "hyperthyroidism" in conditions:
            meds.append("methimazole")
        if "PCOS" in conditions and self.rng.random() < 0.3:
            meds.append("metformin")
        if "endometriosis" in conditions and self.rng.random() < 0.2:
            meds.append("hormonal_contraceptive")
        return meds

    def _generate_cycle(self, conditions: list[str], age: int, bmi: float) -> SyntheticCycle:
        """Generate a single cycle with realistic parameters."""
        # Base cycle length
        if "PCOS" in conditions:
            base_length = self.rng.randint(35, 60)
            variation = self.rng.randint(10, 20)
        elif "endometriosis" in conditions:
            base_length = self.rng.randint(26, 32)
            variation = self.rng.randint(2, 5)
        else:
            base_length = self.rng.randint(25, 32)
            variation = self.rng.randint(0, 4)

        cycle_length = base_length + self.rng.randint(-variation, variation)
        cycle_length = max(21, min(60, cycle_length))

        # Period length
        period_length = self.rng.randint(3, 7)
        if "uterine_fibroids" in conditions:
            period_length += self.rng.randint(0, 3)

        # Luteal phase
        if "PCOS" in conditions and self.rng.random() < 0.3:
            luteal_phase = self.rng.randint(6, 11)  # Short luteal phase
        else:
            luteal_phase = self.rng.randint(11, 16)

        ovulation_day = cycle_length - luteal_phase
        ovulation_day = max(10, min(cycle_length - 8, ovulation_day))

        # BBT readings (pre-ovulatory low, post-ovulatory high)
        bbt_readings = self._generate_bbt(cycle_length, ovulation_day)

        # OPK results
        opk_results = self._generate_opk(cycle_length, ovulation_day)

        # Symptoms
        symptoms = self._generate_symptoms(cycle_length, ovulation_day)

        # Cervical mucus
        cervical_mucus = self._generate_cervical_mucus(cycle_length, ovulation_day)

        return SyntheticCycle(
            cycle_length=cycle_length,
            period_length=period_length,
            luteal_phase=luteal_phase,
            ovulation_day=ovulation_day,
            bbt_readings=bbt_readings,
            opk_results=opk_results,
            symptoms=symptoms,
            cervical_mucus=cervical_mucus,
        )

    def _generate_bbt(self, cycle_length: int, ovulation_day: int) -> list[float]:
        """Generate realistic BBT readings."""
        readings = []
        pre_ov_temp = round(self.rng.uniform(36.1, 36.5), 1)
        post_ov_temp = round(pre_ov_temp + self.rng.uniform(0.25, 0.5), 1)

        for day in range(1, cycle_length + 1):
            if day < ovulation_day:
                # Pre-ovulatory phase
                temp = pre_ov_temp + self.rng.uniform(-0.1, 0.1)
            elif day == ovulation_day:
                # Ovulation day - often a dip
                temp = pre_ov_temp - self.rng.uniform(0.05, 0.15)
            else:
                # Post-ovulatory phase
                days_post = day - ovulation_day
                if days_post <= 3:
                    # Rising phase
                    temp = pre_ov_temp + (post_ov_temp - pre_ov_temp) * (days_post / 3)
                else:
                    temp = post_ov_temp + self.rng.uniform(-0.1, 0.1)

                # Pre-menstrual drop
                if day > cycle_length - 2:
                    temp -= self.rng.uniform(0.1, 0.3)

            readings.append(round(max(35.5, min(37.5, temp)), 2))

        return readings

    def _generate_opk(self, cycle_length: int, ovulation_day: int) -> list[dict]:
        """Generate OPK results."""
        results = []
        # OPK turns positive 1-2 days before ovulation
        peak_day = ovulation_day - self.rng.randint(1, 2)

        for day in range(max(1, peak_day - 3), min(cycle_length, peak_day + 3)):
            if day == peak_day:
                result = "positive"
            elif day == peak_day + 1 and self.rng.random() < 0.5:
                result = "positive"  # Sometimes 2 days positive
            else:
                result = "negative"

            results.append({"day": day, "result": result})

        return results

    def _generate_symptoms(self, cycle_length: int, ovulation_day: int) -> list[dict]:
        """Generate cycle symptoms."""
        symptoms = []
        symptom_pool = {
            "menstrual": ["cramping", "bloating", "fatigue", "mood_changes", "breast_tenderness"],
            "ovulatory": ["ewcm", "mild_cramping", "increased_libido", "ovulation_pain"],
            "luteal": ["breast_tenderness", "bloating", "mood_changes", "fatigue", "food_cravings", "acne"],
            "premenstrual": ["cramping", "breast_tenderness", "bloating", "mood_changes", "fatigue", "headache"],
        }

        # Menstrual symptoms (days 1 to period_length)
        period_length = self.rng.randint(3, 7)
        for day in range(1, period_length + 1):
            for sym in self.rng.sample(symptom_pool["menstrual"], self.rng.randint(1, 3)):
                symptoms.append({
                    "day": day,
                    "type": sym,
                    "severity": self.rng.randint(1, 5),
                })

        # Ovulatory symptoms
        for day in range(ovulation_day - 2, ovulation_day + 1):
            if 1 <= day <= cycle_length:
                for sym in self.rng.sample(symptom_pool["ovulatory"], self.rng.randint(0, 2)):
                    symptoms.append({
                        "day": day,
                        "type": sym,
                        "severity": self.rng.randint(1, 4),
                    })

        # Luteal phase symptoms
        for day in range(ovulation_day + 1, cycle_length - 2):
            for sym in self.rng.sample(symptom_pool["luteal"], self.rng.randint(0, 2)):
                symptoms.append({
                    "day": day,
                    "type": sym,
                    "severity": self.rng.randint(1, 4),
                })

        # Premenstrual symptoms
        for day in range(cycle_length - 3, cycle_length + 1):
            for sym in self.rng.sample(symptom_pool["premenstrual"], self.rng.randint(1, 3)):
                symptoms.append({
                    "day": day,
                    "type": sym,
                    "severity": self.rng.randint(2, 6),
                })

        return symptoms

    def _generate_cervical_mucus(self, cycle_length: int, ovulation_day: int) -> list[str]:
        """Generate cervical mucus observations."""
        mucus = []
        stages = ["dry", "sticky", "creamy", "watery", "ewcm"]

        for day in range(1, cycle_length + 1):
            if day <= 5:
                # Menstrual phase
                mucus.append("menstrual")
            elif day < ovulation_day - 3:
                # Early follicular
                mucus.append(self.rng.choice(["dry", "sticky"]))
            elif day < ovulation_day - 1:
                # Late follicular
                mucus.append(self.rng.choice(["creamy", "watery"]))
            elif day <= ovulation_day:
                # Peri-ovulatory
                mucus.append("ewcm")
            elif day < ovulation_day + 3:
                # Early luteal
                mucus.append(self.rng.choice(["watery", "creamy"]))
            else:
                # Late luteal
                mucus.append(self.rng.choice(["sticky", "dry"]))

        return mucus

    def _generate_pregnancy_history(self, age: int, conditions: list[str]) -> dict:
        """Generate pregnancy history."""
        # Probability increases with age and conditions
        base_prob = 0.3
        if age > 35:
            base_prob += 0.2
        if "PCOS" in conditions or "endometriosis" in conditions:
            base_prob += 0.15

        has_pregnancy = self.rng.random() < base_prob

        if not has_pregnancy:
            return {"live_births": 0, "miscarriages": 0, "ectopic": 0, "terminations": 0}

        live_births = 0
        miscarriages = 0
        ectopic = 0
        terminations = 0

        num_pregnancies = self.rng.randint(1, 3)
        for _ in range(num_pregnancies):
            outcome = self.rng.random()
            if outcome < 0.65:
                live_births += 1
            elif outcome < 0.80:
                miscarriages += 1
            elif outcome < 0.95:
                terminations += 1
            else:
                ectopic += 1

        return {
            "live_births": live_births,
            "miscarriages": miscarriages,
            "ectopic": ectopic,
            "terminations": terminations,
        }


def generate_dataset(num_users: int = 100, output_dir: Path | None = None) -> list[SyntheticUser]:
    """Generate a synthetic dataset."""
    generator = SyntheticDataGenerator()
    users = []

    for i in range(num_users):
        user = generator.generate_user(f"synth_{i:04d}")
        users.append(user)

    if output_dir:
        output_dir.mkdir(parents=True, exist_ok=True)
        # Save as JSONL
        with open(output_dir / "synthetic_users.jsonl", "w") as f:
            for user in users:
                f.write(json.dumps(asdict(user)) + "\n")

        # Save summary
        summary = {
            "num_users": num_users,
            "age_range": [min(u.age for u in users), max(u.age for u in users)],
            "conditions_distribution": {},
            "avg_cycles_per_user": sum(len(u.cycles) for u in users) / num_users,
        }

        # Count conditions
        from collections import Counter
        cond_counter = Counter()
        for u in users:
            for c in u.conditions:
                cond_counter[c] += 1
        summary["conditions_distribution"] = dict(cond_counter)

        with open(output_dir / "dataset_summary.json", "w") as f:
            json.dump(summary, f, indent=2)

    return users


def load_dataset(input_path: Path) -> list[SyntheticUser]:
    """Load synthetic dataset from JSONL."""
    users = []
    with open(input_path) as f:
        for line in f:
            data = json.loads(line)
            # Reconstruct nested dataclasses
            cycles = [SyntheticCycle(**c) for c in data["cycles"]]
            data["cycles"] = cycles
            users.append(SyntheticUser(**data))
    return users


if __name__ == "__main__":
    # Generate sample dataset
    output = Path("evals/fertility/datasets/synthetic")
    users = generate_dataset(50, output)
    print(f"Generated {len(users)} synthetic users in {output}")