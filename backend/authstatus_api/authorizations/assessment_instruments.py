from __future__ import annotations

import re
from dataclasses import dataclass
from math import isfinite
from typing import Any


@dataclass(frozen=True, slots=True)
class ScoreBand:
    max_score: float
    label: str


@dataclass(frozen=True, slots=True)
class AssessmentComponent:
    component_key: str
    label: str
    min_score: float | None = None
    max_score: float | None = None
    whole_number: bool = True
    score_step: int | None = None
    allowed_scores: tuple[int, ...] = ()
    coded_values: tuple[str, ...] = ()
    required: bool = True
    score_bands: tuple[ScoreBand, ...] = ()

    def accepts_result(self, result: dict[str, Any]) -> bool:
        numeric_value = result.get("numeric_value")
        coded_value = result.get("coded_value")

        if self.coded_values:
            return numeric_value is None and coded_value in self.coded_values

        if numeric_value is None or coded_value is not None:
            return False

        if self.min_score is None or self.max_score is None:
            return False

        score = float(numeric_value)

        if not isfinite(score):
            return False

        if not self.min_score <= score <= self.max_score:
            return False

        if self.whole_number and not score.is_integer():
            return False

        if self.score_step is not None and score % self.score_step != 0:
            return False

        return not self.allowed_scores or score in self.allowed_scores


@dataclass(frozen=True, slots=True)
class AssessmentResultFormat:
    scoring_method: str
    label: str
    components: tuple[AssessmentComponent, ...]


@dataclass(frozen=True, slots=True)
class AssessmentInstrument:
    instrument: str
    category: str
    min_score: float | None = None
    max_score: float | None = None
    whole_number: bool = True
    version_required: bool = False
    version_options: tuple[str, ...] = ()
    aliases: tuple[str, ...] = ()
    score_guidance: str | None = None
    score_bands: tuple[ScoreBand, ...] = ()
    result_formats: tuple[AssessmentResultFormat, ...] = ()
    optional_components: tuple[AssessmentComponent, ...] = ()

    def accepts_score(self, score: float) -> bool:
        if self.min_score is None or self.max_score is None:
            return False

        if not isfinite(score):
            return False

        if not self.min_score <= score <= self.max_score:
            return False

        return not self.whole_number or float(score).is_integer()


DASS_SEVERITY_LABELS = (
    "Within reference range",
    "Mild symptom range",
    "Moderate symptom range",
    "Severe symptom range",
    "Extremely severe symptom range",
)


def _create_dass_format(
    *,
    doubled: bool,
) -> AssessmentResultFormat:
    component_definitions = (
        ("depression", "Depression", (9, 13, 20, 27, 42)),
        ("anxiety", "Anxiety", (7, 9, 14, 19, 42)),
        ("stress", "Stress", (14, 18, 25, 33, 42)),
    )

    components = tuple(
        AssessmentComponent(
            component_key=key,
            label=label,
            min_score=0,
            max_score=42 if doubled else 21,
            score_step=2 if doubled else 1,
            score_bands=tuple(
                ScoreBand(
                    max_score=upper if doubled else upper // 2,
                    label=severity,
                )
                for upper, severity in zip(
                    upper_bounds,
                    DASS_SEVERITY_LABELS,
                    strict=True,
                )
            ),
        )
        for key, label, upper_bounds in component_definitions
    )

    return AssessmentResultFormat(
        scoring_method="doubled_subscale" if doubled else "raw_subscale",
        label="Doubled subscale scores" if doubled else "Raw subscale scores",
        components=components,
    )


def _optional_score(
    key: str,
    label: str,
    maximum: int,
    allowed_scores: tuple[int, ...] = (),
) -> AssessmentComponent:
    return AssessmentComponent(
        component_key=key,
        label=label,
        min_score=0,
        max_score=maximum,
        allowed_scores=allowed_scores,
        required=False,
    )


# Documented score components only; no administration questions or scoring anchors.
# COWS: Wesson and Ling (2003), NIDA clinical form.
COWS_COMPONENTS = (
    _optional_score("pulse", "Pulse score", 4, (0, 1, 2, 4)),
    _optional_score("sweating", "Sweating", 4),
    _optional_score("restlessness", "Restlessness", 5, (0, 1, 3, 5)),
    _optional_score("pupils", "Pupil dilation", 5, (0, 1, 2, 5)),
    _optional_score("joint_aches", "Joint or bone discomfort", 4, (0, 1, 2, 4)),
    _optional_score("nasal_tearing", "Nasal or eye watering", 4, (0, 1, 2, 4)),
    _optional_score("gi_upset", "GI symptoms", 5, (0, 1, 2, 3, 5)),
    _optional_score("tremor", "Hand tremor", 4, (0, 1, 2, 4)),
    _optional_score("yawning", "Yawning", 4, (0, 1, 2, 4)),
    _optional_score("anxiety_irritability", "Anxiety or irritability", 4, (0, 1, 2, 4)),
    _optional_score("gooseflesh", "Piloerection", 5, (0, 3, 5)),
)
# CIWA-Ar: Sullivan et al. (1989), VA-hosted clinical form.
CIWA_AR_COMPONENTS = (
    _optional_score("nausea", "Nausea/vomiting", 7),
    _optional_score("tremor", "Tremor", 7),
    _optional_score("sweating", "Sweating", 7),
    _optional_score("anxiety", "Anxiety", 7),
    _optional_score("agitation", "Agitation", 7),
    _optional_score("tactile", "Tactile symptoms", 7),
    _optional_score("auditory", "Auditory symptoms", 7),
    _optional_score("visual", "Visual symptoms", 7),
    _optional_score("headache", "Head discomfort", 7),
    _optional_score("orientation", "Orientation", 4),
)
# CIWA-B: the first 20 scored items contribute to the documented total.
# Numbered keys avoid reproducing questionnaire text.
CIWA_B_COMPONENTS = tuple(
    _optional_score(f"item_{index:02d}", f"Item {index}", 4)
    for index in range(1, 21)
)


ASSESSMENT_INSTRUMENTS: tuple[AssessmentInstrument, ...] = (
    AssessmentInstrument(
        instrument="AUDIT",
        category="Substance use",
        min_score=0,
        max_score=40,
        score_guidance=(
            "WHO reference zones are screening guidance. "
            "Interpretation depends on clinical context."
        ),
        score_bands=(
            ScoreBand(7, "WHO Zone I - Lower-risk screening range"),
            ScoreBand(15, "WHO Zone II - Elevated-risk screening range"),
            ScoreBand(19, "WHO Zone III - Higher-risk screening range"),
            ScoreBand(40, "WHO Zone IV - Further diagnostic evaluation indicated"),
        ),
    ),
    AssessmentInstrument(
        instrument="AUDIT-C",
        category="Substance use",
        min_score=0,
        max_score=12,
        score_guidance=(
            "Higher scores indicate greater alcohol-use risk. "
            "Screening cutoffs vary by population and clinical protocol."
        ),
    ),
    AssessmentInstrument(
        instrument="BDI (edition unspecified)",
        category="Mood",
        min_score=0,
        max_score=63,
        aliases=("BDI", "Beck Depression Inventory", "Beck's Depression Inventory"),
        score_guidance=(
            "Documented inventory score. Confirm the administered edition "
            "before applying edition-specific interpretation."
        ),
    ),
    AssessmentInstrument(
        instrument="BDI-II",
        aliases=("BDI2", "Beck Depression Inventory II", "Beck's Depression Inventory II"),
        category="Mood",
        min_score=0,
        max_score=63,
        score_guidance=(
            "Documented depressive symptom score. "
            "Refer to the authorized assessment report for interpretation."
        ),
    ),
    AssessmentInstrument(
        instrument="CAGE",
        category="Substance use",
        min_score=0,
        max_score=4,
        score_guidance="Alcohol-use screening score. A screening result does not establish a diagnosis.",
    ),
    AssessmentInstrument(
        instrument="CAGE-AID",
        category="Substance use",
        min_score=0,
        max_score=4,
        score_guidance=(
            "Alcohol and drug-use screening score. A screening result does not establish a diagnosis."
        ),
    ),
    AssessmentInstrument(
        instrument="CIWA-Ar",
        category="Withdrawal",
        min_score=0,
        max_score=67,
        optional_components=CIWA_AR_COMPONENTS,
        score_guidance=(
            "ASAM reference ranges. The score alone does not establish "
            "withdrawal complications or level of care."
        ),
        score_bands=(
            ScoreBand(9, "Mild-range alcohol withdrawal score"),
            ScoreBand(18, "Moderate-range alcohol withdrawal score"),
            ScoreBand(67, "Severe-range alcohol withdrawal score"),
        ),
    ),
    AssessmentInstrument(
        instrument="CIWA-B",
        category="Withdrawal",
        min_score=0,
        max_score=80,
        optional_components=CIWA_B_COMPONENTS,
        score_guidance=(
            "Higher scores indicate greater measured withdrawal symptoms. "
            "Standardized severity cutoffs have limited validation."
        ),
    ),
    AssessmentInstrument(
        instrument="COWS",
        category="Withdrawal",
        min_score=0,
        max_score=48,
        optional_components=COWS_COMPONENTS,
        score_guidance=(
            "Withdrawal severity reference range. "
            "The score alone does not determine treatment or level of care."
        ),
        score_bands=(
            ScoreBand(4, "Below mild withdrawal score range"),
            ScoreBand(12, "Mild opioid withdrawal score"),
            ScoreBand(24, "Moderate opioid withdrawal score"),
            ScoreBand(36, "Moderately severe opioid withdrawal score"),
            ScoreBand(48, "Severe opioid withdrawal score"),
        ),
    ),
    AssessmentInstrument(
        instrument="C-SSRS",
        category="Suicide risk screening",
        version_required=True,
        version_options=(
            "Lifetime/Recent",
            "Since Last Visit",
            "Screener",
            "Screener - Lifetime/Recent",
            "Screener - Since Last Contact",
            "Risk Assessment",
        ),
        aliases=("SSRS",),
        result_formats=(
            AssessmentResultFormat(
                scoring_method="documented_risk",
                label="Documented risk classification",
                components=(
                    AssessmentComponent(
                        component_key="documented_risk_level",
                        label="Documented risk level",
                        coded_values=(
                            "low",
                            "moderate",
                            "high",
                            "not_documented",
                        ),
                    ),
                ),
            ),
        ),
    ),
    AssessmentInstrument(
        instrument="DASS-21",
        category="Mood and anxiety",
        result_formats=(
            _create_dass_format(doubled=False),
            _create_dass_format(doubled=True),
        ),
    ),
    AssessmentInstrument(
        instrument="DAST-10",
        aliases=("Drug Use Questionnaire (DAST-10)", "Drug Abuse Screening Test (DAST-10)"),
        category="Substance use",
        min_score=0,
        max_score=10,
        score_bands=(
            ScoreBand(0, "No reported problems"),
            ScoreBand(2, "Low level"),
            ScoreBand(5, "Moderate level"),
            ScoreBand(8, "Substantial level"),
            ScoreBand(10, "Severe level"),
        ),
    ),
    AssessmentInstrument(
        instrument="DLA-20 Average",
        category="Functional assessment",
        min_score=1,
        max_score=7,
        whole_number=False,
        score_guidance=(
            "Documented average functional assessment score. "
            "Refer to the assessment report for clinical interpretation."
        ),
    ),
    AssessmentInstrument(
        instrument="GAD-2",
        category="Anxiety screening",
        min_score=0,
        max_score=6,
        aliases=("Generalized Anxiety Disorder-2", "Generalized Anxiety Disorder 2-item"),
        score_guidance="Brief screening score; not a diagnosis or a substitute for the GAD-7.",
    ),
    AssessmentInstrument(
        instrument="GAD-7",
        category="Anxiety",
        min_score=0,
        max_score=21,
        score_bands=(
            ScoreBand(4, "Minimal anxiety symptoms"),
            ScoreBand(9, "Mild anxiety symptoms"),
            ScoreBand(14, "Moderate anxiety symptoms"),
            ScoreBand(21, "Severe anxiety symptoms"),
        ),
    ),
    AssessmentInstrument(
        instrument="ISI",
        category="Sleep",
        min_score=0,
        max_score=28,
        aliases=("Insomnia Severity Index",),
        score_bands=(
            ScoreBand(7, "Minimal insomnia symptom range"),
            ScoreBand(14, "Subthreshold insomnia symptom range"),
            ScoreBand(21, "Moderate insomnia symptom range"),
            ScoreBand(28, "Severe insomnia symptom range"),
        ),
    ),
    AssessmentInstrument(
        instrument="MDQ",
        category="Mood disorder screening",
        version_required=True,
        version_options=("Standard",),
        result_formats=(
            AssessmentResultFormat(
                scoring_method="documented_screening",
                label="Documented screening outcome",
                components=(
                    AssessmentComponent(
                        component_key="screening_result",
                        label="Documented screening result",
                        coded_values=(
                            "positive",
                            "negative",
                            "indeterminate",
                        ),
                    ),
                ),
            ),
        ),
    ),
    AssessmentInstrument(
        instrument="MoCA Standard",
        category="Cognition",
        min_score=0,
        max_score=30,
        version_options=("7.1", "8.1", "8.2", "8.3"),
        score_guidance=(
            "Documented cognitive assessment score. "
            "Interpretation depends on the administered version "
            "and applicable clinical context."
        ),
    ),
    AssessmentInstrument(
        instrument="PC-PTSD-5",
        category="Trauma and PTSD screening",
        min_score=0,
        max_score=5,
        score_guidance=(
            "Screening thresholds depend on the population and purpose. "
            "A screening result does not establish a PTSD diagnosis."
        ),
        score_bands=(
            ScoreBand(2, "Below commonly studied cutoffs of 3 and 4"),
            ScoreBand(3, "Meets screening cutoff of 3, but not 4"),
            ScoreBand(5, "Meets screening cutoffs of 3 and 4"),
        ),
    ),
    AssessmentInstrument(
        instrument="PCL-5",
        category="Trauma and PTSD",
        min_score=0,
        max_score=80,
        version_options=("Past Week", "Past Month"),
        score_guidance=(
            "Higher scores indicate greater reported PTSD symptom burden. "
            "Commonly studied past-month screening cutoffs range from 31 to 33. "
            "Validated categorical severity ranges are not established."
        ),
    ),
    AssessmentInstrument(
        instrument="PHQ-2",
        category="Depression screening",
        min_score=0,
        max_score=6,
        aliases=("Patient Health Questionnaire-2", "Patient Health Questionnaire 2-item"),
        score_guidance="Brief screening score; not a diagnosis or a substitute for the PHQ-9.",
    ),
    AssessmentInstrument(
        instrument="PHQ-9",
        category="Depression",
        min_score=0,
        max_score=27,
        score_bands=(
            ScoreBand(4, "Minimal depressive symptoms"),
            ScoreBand(9, "Mild depressive symptoms"),
            ScoreBand(14, "Moderate depressive symptoms"),
            ScoreBand(19, "Moderately severe depressive symptoms"),
            ScoreBand(27, "Severe depressive symptoms"),
        ),
    ),
)


def _normalize_instrument_name(name: str) -> str:
    return re.sub(r"[\s-]+", "", name.casefold())


_INSTRUMENT_BY_NAME = {
    _normalize_instrument_name(name): instrument
    for instrument in ASSESSMENT_INSTRUMENTS
    for name in (instrument.instrument, *instrument.aliases)
}


def get_assessment_instrument(name: str) -> AssessmentInstrument | None:
    return _INSTRUMENT_BY_NAME.get(_normalize_instrument_name(name))


def validate_registered_assessment(
    definition: AssessmentInstrument,
    *,
    score: float | None,
    instrument_version: str | None,
    scoring_method: str | None,
    results: list[dict[str, Any]],
) -> None:
    if definition.version_required and not instrument_version:
        raise ValueError(f"{definition.instrument} requires an instrument version.")

    if instrument_version is not None:
        if instrument_version not in definition.version_options:
            raise ValueError(
                f"Unsupported instrument version for {definition.instrument}."
            )

    if not definition.result_formats:
        if score is None:
            raise ValueError(f"{definition.instrument} requires an overall numeric score.")

        if results and not definition.optional_components:
            raise ValueError(
                f"{definition.instrument} requires an overall numeric score without component results."
            )

        if not definition.accepts_score(score):
            score_type = "whole number" if definition.whole_number else "number"

            raise ValueError(
                f"{definition.instrument} score must be a {score_type} "
                f"between {definition.min_score:g} and "
                f"{definition.max_score:g}."
            )

        validate_optional_components(definition, score, results)
        return

    if score is not None:
        raise ValueError(
            f"{definition.instrument} requires structured component results "
            "without an overall numeric score."
        )

    result_format = next(
        (
            candidate
            for candidate in definition.result_formats
            if candidate.scoring_method == scoring_method
        ),
        None,
    )

    if result_format is None:
        raise ValueError(
            f"{definition.instrument} requires a supported scoring method."
        )

    components = {
        component.component_key: component for component in result_format.components
    }

    received: set[str] = set()

    for result in results:
        component_key = result["component_key"]
        component = components.get(component_key)

        if component is None:
            raise ValueError(f"Unsupported component for {definition.instrument}.")

        if not component.accepts_result(result):
            raise ValueError(
                f"Invalid result for {definition.instrument} " f"{component.label}."
            )

        received.add(component_key)

    missing = [
        component.label
        for component in result_format.components
        if component.required and component.component_key not in received
    ]

    if missing:
        raise ValueError(
            f"{definition.instrument} requires results for: " + ", ".join(missing) + "."
        )



def validate_optional_components(
    definition: AssessmentInstrument,
    score: float,
    results: list[dict[str, Any]],
) -> None:
    components = {component.component_key: component for component in definition.optional_components}
    seen: set[str] = set()
    subtotal = 0.0
    for result in results:
        key = result["component_key"]
        component = components.get(key)
        if component is None or key in seen or not component.accepts_result(result):
            raise ValueError(f"Invalid documented component result for {definition.instrument}.")
        seen.add(key)
        subtotal += float(result["numeric_value"])

    if subtotal > score or (components and len(seen) == len(components) and subtotal != score):
        raise ValueError("Documented component scores do not agree with the overall score.")
