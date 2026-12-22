from __future__ import annotations

import json
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db


def _parse_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.strip())

    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)

    return parsed.astimezone(UTC)


def _assessment_row_to_dict(row: Any) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "auth_id": int(row["auth_id"]),
        "auth_event_id": (
            int(row["auth_event_id"]) if row["auth_event_id"] is not None else None
        ),
        "instrument": str(row["instrument"]),
        "score": float(row["score"]),
        "assessed_at": str(row["assessed_at"]),
        "instrument_version": row["instrument_version"],
        "scoring_method": row["scoring_method"],
        "source": row["source"],
        "updated_at": row["updated_at"],
    }


def _select_latest_assessment(
    assessments: list[dict[str, Any]],
    *,
    decision_at: datetime,
    auth_event_id: int | None,
) -> tuple[
    dict[str, Any] | None,
    list[dict[str, Any]],
]:
    eligible = [
        assessment
        for assessment in assessments
        if _parse_timestamp(str(assessment["assessed_at"])) <= decision_at
    ]

    if not eligible:
        return None, []

    if auth_event_id is not None:
        event_assessments = [
            assessment
            for assessment in eligible
            if assessment["auth_event_id"] == auth_event_id
        ]

        if event_assessments:
            eligible = event_assessments

    latest = max(
        eligible,
        key=lambda assessment: (
            _parse_timestamp(str(assessment["assessed_at"])),
            int(assessment["id"]),
        ),
    )

    same_instrument = [
        assessment
        for assessment in eligible
        if assessment["instrument"] == latest["instrument"]
        and assessment["instrument_version"] == latest["instrument_version"]
        and assessment["scoring_method"] == latest["scoring_method"]
    ]

    same_instrument.sort(
        key=lambda assessment: (
            _parse_timestamp(str(assessment["assessed_at"])),
            int(assessment["id"]),
        )
    )

    return latest, same_instrument


def _clinical_history_features(
    assessments: list[dict[str, Any]],
) -> dict[str, Any]:
    if not assessments:
        return {
            "clinical_score_change": None,
            "clinical_score_trend": None,
            "clinical_assessment_count": 0,
            "clinical_min_score": None,
            "clinical_max_score": None,
        }

    scores = [float(assessment["score"]) for assessment in assessments]

    score_change: float | None = None
    trend: str | None = None

    if len(scores) >= 2:
        score_change = scores[-1] - scores[-2]

        if score_change > 0:
            trend = "increasing"
        elif score_change < 0:
            trend = "decreasing"
        else:
            trend = "stable"

    return {
        "clinical_score_change": score_change,
        "clinical_score_trend": trend,
        "clinical_assessment_count": len(scores),
        "clinical_min_score": min(scores),
        "clinical_max_score": max(scores),
    }


def _load_scored_assessments(
    conn: Any,
    auth_ids: list[int],
) -> dict[int, list[dict[str, Any]]]:
    by_auth: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for start in range(0, len(auth_ids), 500):
        batch = auth_ids[start : start + 500]
        placeholders = ", ".join("?" for _ in batch)
        # Only generated placeholders are interpolated. IDs are bound separately.
        query = f"""
            SELECT id, auth_id, auth_event_id, instrument, score, assessed_at,
                   instrument_version, scoring_method, source, updated_at
            FROM clinical_assessments
            WHERE auth_id IN ({placeholders}) AND score IS NOT NULL
            """  # nosec B608
        for row in conn.execute(query, batch):
            assessment = _assessment_row_to_dict(row)
            by_auth[assessment["auth_id"]].append(assessment)
    return by_auth


def _derive_context(
    snapshot: dict[str, Any],
    assessments: list[dict[str, Any]],
) -> dict[str, Any]:
    cutoff = _parse_timestamp(snapshot.get("follow_up_decision_at") or snapshot["decision_at"])
    latest, history = _select_latest_assessment(
        assessments,
        decision_at=cutoff,
        auth_event_id=snapshot.get("auth_event_id"),
    )
    age_days = (cutoff - _parse_timestamp(latest["assessed_at"])).days if latest else None

    selected = latest or {}
    source = selected.get("source")
    matching_time_count = None
    if latest:
        latest_time = _parse_timestamp(latest["assessed_at"])
        matching_time_count = sum(
            _parse_timestamp(item["assessed_at"]) == latest_time for item in history
        )
    return {
        "previous_score": history[-2]["score"] if len(history) >= 2 else None,
        "matching_time_count": matching_time_count,
        "assessment_id": selected.get("id"),
        "assessment_event_id": selected.get("auth_event_id"),
        "assessment_source": source if source in {None, "manual", "imported", "timeline"} else "other",
        "assessed_at": selected.get("assessed_at"),
        "assessment_updated_at": selected.get("updated_at"),
        "instrument_version": selected.get("instrument_version"),
        "scoring_method": selected.get("scoring_method"),
        "clinical_instrument": selected.get("instrument"),
        "clinical_latest_score": selected.get("score"),
        "clinical_score_age_days": age_days,
        **_clinical_history_features(history),
    }


def capture_snapshot_clinical_context(conn: Any, snapshot_id: int) -> None:
    """Capture the eligible score summary in the snapshot's write transaction."""
    row = conn.execute(
        """
        SELECT auth_id, auth_event_id, decision_at, follow_up_decision_at
        FROM auth_decision_snapshots
        WHERE id = ?
        """,
        (snapshot_id,),
    ).fetchone()
    if row is None:
        raise RuntimeError("Unable to load the decision for clinical context capture.")

    auth_id = int(row["auth_id"])
    assessments = _load_scored_assessments(conn, [auth_id])
    context = _derive_context(dict(row), assessments.get(auth_id, []))
    context["document_ids_json"] = None
    if context["assessment_id"] is not None:
        documents = conn.execute(
            """
            SELECT id FROM auth_documents
            WHERE auth_id = ? AND assessment_id = ? AND document_type = 'clinical_assessment'
            ORDER BY id
            """,
            (auth_id, context["assessment_id"]),
        )
        context["document_ids_json"] = json.dumps([document["id"] for document in documents])
    conn.execute(
        """
        INSERT INTO decision_clinical_context (
            snapshot_id, assessment_id, assessment_event_id, assessment_source,
            assessed_at, assessment_updated_at, instrument_version, scoring_method,
            clinical_instrument, clinical_latest_score, clinical_score_age_days,
            clinical_score_change, clinical_score_trend, clinical_assessment_count,
            clinical_min_score, clinical_max_score,
            previous_score, matching_time_count, document_ids_json
        ) VALUES (
            :snapshot_id, :assessment_id, :assessment_event_id, :assessment_source,
            :assessed_at, :assessment_updated_at, :instrument_version, :scoring_method,
            :clinical_instrument, :clinical_latest_score, :clinical_score_age_days,
            :clinical_score_change, :clinical_score_trend, :clinical_assessment_count,
            :clinical_min_score, :clinical_max_score,
            :previous_score, :matching_time_count, :document_ids_json
        )
        """,
        {"snapshot_id": snapshot_id, **context},
    )


def reconstruct_decision_contexts(
    conn: Any,
    auth_id: int,
    snapshots: list[dict[str, Any]],
) -> dict[int, dict[str, Any]]:
    if not snapshots:
        return {}
    try:
        assessments = _load_scored_assessments(conn, [auth_id]).get(auth_id, [])
    except (ValueError, OverflowError):
        return {}

    contexts = {}
    for snapshot in snapshots:
        try:
            contexts[snapshot["id"]] = _derive_context(snapshot, assessments)
        except (ValueError, OverflowError):
            # Unusable historical timestamps must not hide the rest of the decision chain.
            continue
    return contexts


def _load_captured_contexts(
    conn: Any,
    snapshot_ids: list[int],
) -> dict[tuple[int, int], dict[str, Any]]:
    contexts = {}
    for start in range(0, len(snapshot_ids), 500):
        batch = snapshot_ids[start : start + 500]
        placeholders = ", ".join("?" for _ in batch)
        # Only generated placeholders are interpolated. IDs are bound separately.
        query = f"""
            SELECT s.auth_id, c.snapshot_id, c.clinical_instrument, c.clinical_latest_score,
                   c.clinical_score_age_days, c.clinical_score_change, c.clinical_score_trend,
                   c.clinical_assessment_count, c.clinical_min_score, c.clinical_max_score,
                   c.matching_time_count
            FROM decision_clinical_context AS c
            JOIN auth_decision_snapshots AS s ON s.id = c.snapshot_id
            WHERE c.snapshot_id IN ({placeholders})
            """  # nosec B608
        for row in conn.execute(query, batch):
            contexts[(row["auth_id"], row["snapshot_id"])] = dict(row)
    return contexts


def enrich_snapshots_with_clinical_context(
    snapshots: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if not snapshots:
        return []

    init_db()
    keys = [(int(s["auth_id"]), int(s["id"])) for s in snapshots]

    with get_conn() as conn:
        captured = _load_captured_contexts(conn, [key[1] for key in keys])
        legacy_ids = sorted({key[0] for key in keys if key not in captured})
        assessments = _load_scored_assessments(conn, legacy_ids)

    results = []
    for snapshot, key in zip(snapshots, keys, strict=True):
        context = captured.get(key)
        if context is None:
            try:
                context = _derive_context(snapshot, assessments.get(key[0], []))
                origin = "Reconstructed from current records"
            except (ValueError, OverflowError):
                context = {}
                origin = "Evidence unavailable"
        elif context["clinical_assessment_count"] == 0:
            origin = "No eligible score at capture"
        else:
            origin = "Captured with decision"

        enriched = dict(snapshot)
        enriched["clinical_context_origin"] = origin
        enriched["matching_time_count"] = context.get("matching_time_count")
        enriched.update({name: value for name, value in context.items() if name.startswith("clinical_")})
        results.append(enriched)

    return results
