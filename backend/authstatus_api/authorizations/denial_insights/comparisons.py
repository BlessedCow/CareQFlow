from __future__ import annotations

from collections import Counter, defaultdict
from statistics import median
from typing import Any, Literal

from authstatus_api.authorizations.data_quality import (
    day_issues,
    dimension,
    quality_summary,
)
from authstatus_api.authorizations.denial_insights.aggregation import (
    classify_decision,
    is_follow_up_outcome,
    sample_state,
    summarize_decisions,
    summarize_follow_up_cases,
)
from authstatus_api.authorizations.denial_insights.evidence import wilson_interval

ComparisonAxis = Literal["payer", "plan", "facility", "payer_facility"]
ComparisonChoice = ComparisonAxis | Literal["p2p_reviewer"]
FIELDS = {
    "payer": ("insurance",),
    "plan": ("insurance", "insurance_plan"),
    "facility": ("facility",),
    "payer_facility": ("insurance", "facility"),
}
Record = dict[str, Any]


def _duration(rows: list[Record]) -> Record:
    valid = [
        row
        for row in rows
        if row.get("snapshot_role") != "follow_up"
        and not is_follow_up_outcome(row.get("outcome"))
        and not day_issues(row)
    ]
    requested = sum(row["requested_days"] for row in valid)
    approved = sum(row["approved_days"] for row in valid)
    lengths = [row["approved_days"] for row in valid if row["approved_days"] > 0]
    grants = len(lengths)
    return {
        "valid_count": len(valid),
        "grant_count": grants,
        "approved_day_share": round(approved / requested, 4) if requested else None,
        "median_granted_days": median(lengths) if lengths else None,
        "min_granted_days": min(lengths, default=None),
        "max_granted_days": max(lengths, default=None),
        "requested_days": requested,
        "approved_days": approved,
        "denied_days": sum(row["denied_days"] for row in valid),
        "mean_granted_days": round(approved / grants, 2) if grants else None,
    }


def build_comparisons(
    records: list[Record],
    axis: ComparisonAxis,
    follow_ups: dict[int, dict[str, Record]],
    *,
    preliminary_minimum: int,
    standard_minimum: int,
) -> list[Record]:
    """Compare with the pooled decisions of other known groups in the same stratum."""
    if axis not in FIELDS:
        raise ValueError("Unsupported comparison.")
    groups: dict[tuple[str, ...], list[Record]] = defaultdict(list)
    labels = {}
    classified: Counter[tuple[str, ...]] = Counter()
    denied: Counter[tuple[str, ...]] = Counter()
    for row in records:
        review = dimension(row.get("review_type"))
        if review == "Unknown":
            review = dimension(row.get("auth_type"))
        values = (
            review.replace("_", " "),
            dimension(row.get("loc")),
            *(dimension(row.get(field)) for field in FIELDS[axis]),
        )
        key = tuple(value.casefold() for value in values)
        labels.setdefault(key, values)
        groups[key].append(row)
        if "unknown" not in key:
            outcome = classify_decision(row)
            classified[key[:-1]] += int(outcome.approved or outcome.adverse)
            denied[key[:-1]] += int(outcome.denied)

    durations = {key: _duration(rows) for key, rows in groups.items()}
    grant_counts: Counter[tuple[str, ...]] = Counter()
    grant_days: Counter[tuple[str, ...]] = Counter()
    for key, duration in durations.items():
        if "unknown" not in key:
            grant_counts[key[:-1]] += duration["grant_count"]
            grant_days[key[:-1]] += duration["approved_days"]

    result = []
    for key, rows in sorted(groups.items()):
        review, loc, *names = labels[key]
        summary = summarize_decisions(rows)
        n = len(rows) - summary["unclassified_count"]
        d = summary["denied_count"]
        peer_n = classified[key[:-1]] - n if "unknown" not in key else 0
        peer_d = denied[key[:-1]] - d if peer_n else 0
        enough = min(n, peer_n) >= preliminary_minimum
        duration = durations[key]
        grants = duration["grant_count"]
        peer_grants = grant_counts[key[:-1]] - grants if "unknown" not in key else 0
        peer_mean = None
        difference = None
        if min(grants, peer_grants) >= preliminary_minimum:
            peer_mean = (grant_days[key[:-1]] - duration["approved_days"]) / peer_grants
            difference = round(duration["approved_days"] / grants - peer_mean, 2)
        duration.update(
            grant_sample_state=sample_state(
                grants,
                preliminary_minimum=preliminary_minimum,
                standard_minimum=standard_minimum,
            ),
            peer_grant_count=peer_grants,
            peer_mean_granted_days=(
                round(peer_mean, 2) if peer_mean is not None else None
            ),
            difference_days=difference,
        )
        reasons = Counter(
            dimension(row.get("denial_reason_category"))
            for row in rows
            if classify_decision(row).denied
        )
        result.append(
            {
                "names": names,
                "review": review,
                "loc": loc,
                "summary": summary,
                "classified_count": n,
                "sample_state": sample_state(
                    n,
                    preliminary_minimum=preliminary_minimum,
                    standard_minimum=standard_minimum,
                ),
                "interval": wilson_interval(d, n),
                "peer_count": peer_n,
                "peer_denied": peer_d,
                "peer_rate": round(peer_d / peer_n, 4) if enough else None,
                "difference_points": (
                    round(100 * (d / n - peer_d / peer_n), 2) if enough else None
                ),
                "denial_categories": dict(
                    sorted(reasons.items(), key=lambda item: (-item[1], item[0]))
                ),
                "duration": duration,
                "quality": quality_summary(rows),
                "follow_ups": {
                    kind: summarize_follow_up_cases(
                        (
                            follow_ups[row["id"]][kind]
                            for row in rows
                            if row["id"] in follow_ups
                        ),
                        review_type=kind,
                    )
                    for kind in ("p2p", "appeal")
                },
            }
        )
    return result
