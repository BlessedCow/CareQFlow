from __future__ import annotations

from collections import Counter
from datetime import UTC, date, datetime
from math import isfinite
from typing import Any

from authstatus_api.authorizations.assessment_instruments import (
    get_assessment_instrument,
    validate_registered_assessment,
)
from authstatus_api.authorizations.denial_insights.aggregation import (
    APPROVED_OUTCOMES,
    DENIED_OUTCOMES,
    PARTIAL_OUTCOMES,
    classify_decision,
)

Record = dict[str, Any]
KNOWN_OUTCOMES = APPROVED_OUTCOMES | DENIED_OUTCOMES | PARTIAL_OUTCOMES
UNREGISTERED_INSTRUMENT_ISSUE = "Unregistered instrument. Score range cannot be verified"


def dimension(value: Any) -> str:
    text = " ".join(str(value or "").split())
    return "Unknown" if text.casefold() in {"", "unknown", "n/a", "unspecified"} else text


def _timestamp(value: Any) -> datetime | None:
    try:
        return datetime.fromisoformat(str(value).strip())
    except (ValueError, OverflowError):
        return None


def _time_key(value: str) -> str | None:
    instant = _timestamp(value)
    if instant is None:
        return None
    if len(value.strip()) == 10:
        return instant.date().isoformat()
    try:
        return (instant.astimezone(UTC) if instant.tzinfo else instant).isoformat()
    except OverflowError:
        return None


def validate_assessment_history(
    rows: list[Record],
    admission_date: str | None,
    documented: set[int],
    *,
    date_of_birth: str | None = None,
) -> list[Record]:
    """Check the current history without rewriting scores or choosing between duplicates."""
    admission = _timestamp(admission_date)
    birth = _timestamp(date_of_birth)
    today = date.today()
    keys = []
    for row in rows:
        definition = get_assessment_instrument(row["instrument"])
        instrument = definition.instrument if definition else dimension(row["instrument"]).casefold()
        version = row.get("instrument_version")
        method = row.get("scoring_method")
        instant = _time_key(row["assessed_at"])
        keys.append((instrument, version, method, instant))
        issues: list[str] = []
        assessed = _timestamp(row["assessed_at"])
        if assessed is None or instant is None:
            issues.append("Invalid assessment date")
        else:
            if assessed.date() > today:
                issues.append("Assessment date cannot be in the future")
            if birth and assessed.date() < birth.date():
                issues.append("Assessment date precedes date of birth")
            if admission_date and admission is None:
                issues.append("Invalid admission date")
            elif admission and assessed.date() < admission.date() and row["id"] not in documented:
                issues.append("Pre-admission assessment has no linked PDF")
        score = row["score"]
        invalid_score = score is not None and (
            isinstance(score, bool) or not isinstance(score, (int, float)) or not isfinite(score)
        )
        if invalid_score:
            issues.append("Invalid numeric assessment score")
        if definition is None:
            issues.append(UNREGISTERED_INSTRUMENT_ISSUE)
        elif not invalid_score:
            try:
                validate_registered_assessment(
                    definition,
                    score=row["score"],
                    instrument_version=version,
                    scoring_method=method,
                    results=row["results"],
                )
            except (TypeError, ValueError, OverflowError):
                issues.append("Check score, components, version and scoring method for this instrument")
        original = row.get("original_score")
        if original and (row["instrument"] != original["instrument"] or score != original["score"]):
            issues.append("Recorded result differs from original extracted score")
        if row["score"] is None and not row["results"]:
            issues.append("No score or component results")
        row["quality_issues"] = issues

    counts = Counter(keys)
    for row, key in zip(rows, keys, strict=True):
        if key[-1] and counts[key] > 1:
            row["quality_issues"].append("Possible duplicate assessment for this instrument and time")
    return rows


def day_issues(row: Record) -> list[str]:
    if row.get("snapshot_role") == "follow_up":
        return []
    requested, approved, denied = (
        int(row.get(name) or 0) for name in ("requested_days", "approved_days", "denied_days")
    )
    if min(requested, approved, denied) < 0:
        return ["Negative day count"]
    issues = []
    classification = classify_decision(row)
    if not requested:
        issues.append("Requested days missing or zero")
    elif approved + denied > requested or (not classification.partial and approved + denied != requested):
        issues.append("Approved and denied days do not add up to requested days")
    split_expected = classification.partial and dimension(row.get("outcome")).casefold() != "modified loc"
    if (
        (classification.approved and denied)
        or (classification.denied and approved)
        or (split_expected and not (0 < approved < requested))
    ):
        issues.append("Day allocation conflicts with decision outcome")
    return issues


def decision_issues(row: Record) -> list[str]:
    classification = classify_decision(row)
    fields = {
        "insurance": "payer",
        "facility": "facility",
        "loc": "level of care",
        "auth_type": "review type",
    }
    has_denial = classification.denied or (classification.partial and int(row.get("denied_days") or 0) > 0)
    if has_denial and row.get("snapshot_role") != "follow_up":
        fields.update(denial_reason_category="denial category", denial_source="denial source")
    issues = [f"Missing {label}" for key, label in fields.items() if dimension(row.get(key)) == "Unknown"]
    if not classification.approved and not classification.adverse:
        issues.append("Unclassified outcome")
    elif dimension(row.get("outcome")).casefold() not in KNOWN_OUTCOMES:
        issues.append("Outcome inferred from days")
    issues.extend(day_issues(row))
    loc_days = row.get("days_at_current_loc")
    total = row.get("total_treatment_days")
    if any(value is not None and value < 0 for value in (loc_days, total)):
        issues.append("Negative treatment duration")
    elif loc_days is not None and total is not None and loc_days > total:
        issues.append("Days at current level of care exceed total treatment days")
    decision = _timestamp(row.get("decision_at"))
    if decision is None:
        issues.append("Invalid decision date")
    if row.get("snapshot_role") == "follow_up":
        follow_up = _timestamp(row.get("follow_up_decision_at"))
        if not row.get("root_snapshot_id") or not row.get("parent_snapshot_id"):
            issues.append("Missing follow-up lineage")
        if follow_up is None:
            issues.append("Missing or invalid follow-up date")
        elif decision and follow_up.date() < decision.date():
            issues.append("Follow-up precedes original decision")
    if row.get("review_type") == "retro" and row.get("snapshot_role") == "root":
        start, end = _timestamp(row.get("reviewed_from")), _timestamp(row.get("reviewed_to"))
        if not start or not end or start.date() > end.date():
            issues.append("Missing or invalid retrospective review period")
    evidence = row.get("clinical_evidence") or {}
    if (evidence.get("matching_time_count") or row.get("matching_time_count") or 0) > 1:
        issues.append("Multiple scores at the selected assessment time")
    if evidence.get("assessment_state") in {"modified", "deleted"}:
        issues.append("Source assessment has changed or been removed since capture")
    if any(not doc["still_linked"] for doc in evidence.get("documents") or []):
        issues.append("A supporting document is no longer linked")
    if row.get("clinical_context_origin") == "Evidence unavailable" or (
        "clinical_evidence" in row and row["clinical_evidence"] is None
    ):
        issues.append("Clinical evidence unavailable")
    return issues


def review_decisions(rows: list[Record]) -> list[Record]:
    """Flag repeats within one filtered population before splitting it into comparison groups."""
    keys = []
    for row in rows:
        instant = _time_key(row.get("follow_up_decision_at") or row["decision_at"])
        keys.append(
            (
                row["auth_id"],
                row.get("auth_event_id"),
                dimension(row.get("review_type")).casefold(),
                dimension(row.get("auth_type")).casefold(),
                dimension(row.get("loc")).casefold(),
                dimension(row.get("outcome")).casefold(),
                instant,
            )
        )
    counts = Counter(keys)
    reviewed = []
    for row, key in zip(rows, keys, strict=True):
        issues = decision_issues(row)
        if key[-1] and counts[key] > 1:
            issues.append("Possible repeated decision for the same review and time")
        reviewed.append({**row, "quality_issues": issues})
    return reviewed


def quality_summary(rows: list[Record]) -> Record:
    counts: Counter[str] = Counter()
    origins: Counter[str] = Counter()
    flagged = 0
    for row in rows:
        issues = row["quality_issues"] if "quality_issues" in row else decision_issues(row)
        flagged += bool(issues)
        counts.update(issues)
        origins[row.get("clinical_context_origin") or "Evidence unavailable"] += 1
    return {
        "decision_count": len(rows),
        "flagged_count": flagged,
        "issues": dict(sorted(counts.items())),
        "evidence": dict(sorted(origins.items())),
    }
