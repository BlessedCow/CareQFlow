from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from statistics import median
from typing import Any

DIMENSION_FIELDS = frozenset(
    {
        "facility",
        "insurance",
        "insurance_plan",
        "loc",
        "auth_type",
        "outcome",
        "denial_reason_category",
        "denial_source",
        "source",
        "days_at_current_loc",
        "total_treatment_days",
        "clinical_context_origin",
        "clinical_instrument",
        "clinical_latest_score",
        "clinical_score_age_days",
        "clinical_score_change",
        "clinical_score_trend",
        "clinical_assessment_count",
        "clinical_min_score",
        "clinical_max_score",
    }
)

APPROVED_OUTCOMES = frozenset(
    {
        "approved",
        "peer to peer overturned",
        "p2p approved",
        "p2p overturned",
        "appeal approved",
        "appeal overturned",
        "retro approved",
    }
)

PARTIAL_OUTCOMES = frozenset(
    {
        "partial",
        "partially approved",
        "partial approval",
        "modified loc",
        "retro partially approved",
    }
)

DENIED_OUTCOMES = frozenset(
    {
        "denied",
        "administrative denied",
        "administratively denied",
        "final upheld",
        "denial upheld",
        "p2p denied",
        "p2p upheld",
        "appeal denied",
        "appeal upheld",
        "retro denied",
    }
)


@dataclass(frozen=True)
class DecisionClassification:
    approved: bool
    partial: bool
    denied: bool
    adverse: bool


def _normalize_text(value: Any) -> str:
    if value is None:
        return ""

    return " ".join(str(value).strip().lower().split())


def is_follow_up_outcome(outcome: Any) -> bool:
    normalized = _normalize_text(outcome)

    return normalized.startswith(
        (
            "p2p ",
            "peer to peer ",
            "appeal ",
            "retro ",
        )
    )


def _display_dimension_value(value: Any) -> str:
    if value is None:
        return "Unknown"

    normalized = str(value).strip()

    if not normalized:
        return "Unknown"

    return normalized


def classify_decision(
    snapshot: dict[str, Any],
) -> DecisionClassification:
    outcome = _normalize_text(snapshot.get("outcome"))

    requested_days = int(snapshot.get("requested_days") or 0)
    approved_days = int(snapshot.get("approved_days") or 0)
    denied_days = int(snapshot.get("denied_days") or 0)

    explicitly_approved = outcome in APPROVED_OUTCOMES
    explicitly_partial = outcome in PARTIAL_OUTCOMES
    explicitly_denied = outcome in DENIED_OUTCOMES

    has_approved_days = approved_days > 0
    has_denied_days = denied_days > 0

    if explicitly_partial:
        approved = False
        partial = True
        denied = False
    elif explicitly_denied:
        approved = False
        partial = False
        denied = True
    elif explicitly_approved:
        approved = True
        partial = False
        denied = False
    else:
        partial = (has_approved_days and has_denied_days) or (
            requested_days > 0 and 0 < approved_days < requested_days
        )

        denied = has_denied_days and not partial and approved_days == 0
        approved = approved_days > 0 and not partial and not denied

    adverse = denied or partial

    return DecisionClassification(
        approved=approved,
        partial=partial,
        denied=denied,
        adverse=adverse,
    )


def _percentage(
    numerator: int,
    denominator: int,
) -> float | None:
    if denominator == 0:
        return None

    return round(
        numerator / denominator,
        4,
    )


def summarize_follow_up_cases(
    cases: Iterable[dict[str, Any]],
    *,
    review_type: str,
) -> dict[str, Any]:
    records = [record for record in cases if bool(record.get("eligible"))]

    initiated_count = 0
    pending_count = 0
    resolved_count = 0
    approved_count = 0
    denied_count = 0
    upheld_count = 0
    overturned_count = 0
    partially_approved_count = 0

    elapsed_days: list[int] = []
    paths = {
        name: {"resolved_count": 0, "overturned_count": 0}
        for name in ("direct", "after_p2p", "unknown")
    }
    normalized_review_type = _normalize_text(review_type)

    for record in records:
        initiated = bool(record.get("initiated"))
        pending = bool(record.get("pending"))
        resolved = bool(record.get("resolved"))

        initiated_count += int(initiated)
        pending_count += int(pending)
        resolved_count += int(resolved)

        if not resolved:
            continue

        outcome = _normalize_text(record.get("outcome"))

        prefix = f"{normalized_review_type} "

        if outcome.startswith(prefix):
            outcome = outcome[len(prefix) :]

        if normalized_review_type == "p2p":
            outcome = outcome.removeprefix("peer to peer ")
        if normalized_review_type == "appeal":
            path = paths.get(record.get("route"), paths["unknown"])
            path["resolved_count"] += 1
            path["overturned_count"] += int(outcome == "overturned")

        try:
            start = date.fromisoformat(str(record.get("root_date"))[:10])
            end = date.fromisoformat(str(record.get("resolved_date"))[:10])
        except ValueError:
            pass
        else:
            if end >= start:
                elapsed_days.append((end - start).days)

        if outcome == "approved":
            approved_count += 1
        elif outcome == "denied":
            denied_count += 1
        elif outcome == "upheld":
            upheld_count += 1
        elif outcome == "overturned":
            overturned_count += 1
        elif outcome in {
            "partially approved",
            "partial",
            "partial approval",
        }:
            partially_approved_count += 1

    if normalized_review_type in {"p2p", "appeal"}:
        overturn_rate = _percentage(
            overturned_count,
            resolved_count,
        )
    else:
        overturn_rate = None

    return {
        "eligible_count": len(records),
        "initiated_count": initiated_count,
        "pending_count": pending_count,
        "resolved_count": resolved_count,
        "approved_count": approved_count,
        "denied_count": denied_count,
        "upheld_count": upheld_count,
        "overturned_count": overturned_count,
        "partially_approved_count": partially_approved_count,
        "overturn_rate": overturn_rate,
        "resolution_rate": _percentage(resolved_count, initiated_count),
        "timed_count": len(elapsed_days),
        "median_days_from_decision": median(elapsed_days) if elapsed_days else None,
        "appeal_paths": paths if normalized_review_type == "appeal" else None,
    }


def summarize_decisions(
    snapshots: Iterable[dict[str, Any]],
) -> dict[str, Any]:
    records = list(snapshots)

    approved_count = 0
    partial_count = 0
    denied_count = 0
    adverse_count = 0
    unclassified_count = 0

    requested_days = 0
    approved_days = 0
    denied_days = 0

    for snapshot in records:
        classification = classify_decision(snapshot)

        approved_count += int(classification.approved)
        partial_count += int(classification.partial)
        denied_count += int(classification.denied)
        adverse_count += int(classification.adverse)

        if not (
            classification.approved or classification.partial or classification.denied
        ):
            unclassified_count += 1

        if not is_follow_up_outcome(snapshot.get("outcome")):
            requested_days += int(snapshot.get("requested_days") or 0)
            approved_days += int(snapshot.get("approved_days") or 0)
            denied_days += int(snapshot.get("denied_days") or 0)

    decision_count = len(records)
    classified_count = decision_count - unclassified_count

    return {
        "decision_count": decision_count,
        "approved_count": approved_count,
        "partial_count": partial_count,
        "denied_count": denied_count,
        "adverse_count": adverse_count,
        "unclassified_count": unclassified_count,
        "observed_denial_rate": _percentage(
            denied_count,
            classified_count,
        ),
        "observed_partial_rate": _percentage(
            partial_count,
            classified_count,
        ),
        "observed_adverse_rate": _percentage(
            adverse_count,
            classified_count,
        ),
        "requested_days": requested_days,
        "approved_days": approved_days,
        "denied_days": denied_days,
    }


def group_decisions(
    snapshots: Iterable[dict[str, Any]],
    dimensions: Sequence[str],
) -> list[dict[str, Any]]:
    invalid_dimensions = [
        dimension for dimension in dimensions if dimension not in DIMENSION_FIELDS
    ]

    if invalid_dimensions:
        names = ", ".join(sorted(invalid_dimensions))
        raise ValueError(f"Unsupported analytics dimensions: {names}")

    records = list(snapshots)

    if not dimensions:
        return [
            {
                "dimensions": {},
                **summarize_decisions(records),
            }
        ]

    groups: dict[
        tuple[str, ...],
        list[dict[str, Any]],
    ] = {}

    for snapshot in records:
        key = tuple(
            _display_dimension_value(snapshot.get(dimension))
            for dimension in dimensions
        )

        groups.setdefault(
            key,
            [],
        ).append(snapshot)

    result: list[dict[str, Any]] = []

    for key, group_records in groups.items():
        dimension_values = {
            dimension: key[index] for index, dimension in enumerate(dimensions)
        }

        result.append(
            {
                "dimensions": dimension_values,
                **summarize_decisions(group_records),
            }
        )

    return sorted(
        result,
        key=lambda item: tuple(
            str(
                item["dimensions"].get(
                    dimension,
                    "",
                )
            ).casefold()
            for dimension in dimensions
        ),
    )


def sample_state(
    decision_count: int,
    *,
    preliminary_minimum: int = 5,
    standard_minimum: int = 20,
) -> str:
    if preliminary_minimum < 1:
        raise ValueError("preliminary_minimum must be at least 1.")

    if standard_minimum < preliminary_minimum:
        raise ValueError("standard_minimum cannot be lower than preliminary_minimum.")

    if decision_count < preliminary_minimum:
        return "insufficient"

    if decision_count < standard_minimum:
        return "preliminary"

    return "standard"


def add_sample_states(
    groups: Iterable[dict[str, Any]],
    *,
    preliminary_minimum: int = 5,
    standard_minimum: int = 20,
) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []

    for group in groups:
        enriched = dict(group)

        decision_count = int(group["decision_count"])
        unclassified_count = int(group.get("unclassified_count") or 0)
        classified_count = max(
            decision_count - unclassified_count,
            0,
        )

        enriched["sample_state"] = sample_state(
            classified_count,
            preliminary_minimum=preliminary_minimum,
            standard_minimum=standard_minimum,
        )
        result.append(enriched)

    return result
