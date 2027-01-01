from __future__ import annotations

import json
from collections import defaultdict
from decimal import Decimal
from typing import Any

from authstatus_api.authorizations.denial_insights.clinical_context import (
    reconstruct_decision_contexts,
)


def _source_changes(row: dict[str, Any]) -> dict[str, Any]:
    # Compare values as well as timestamps because edits can share the same second.
    fields = (
        ("updated_at", "assessment_updated_at", "current_updated_at"),
        ("assessment_event_id", "assessment_event_id", "current_event_id"),
        ("assessed_at", "assessed_at", "current_assessed_at"),
        ("instrument", "clinical_instrument", "current_instrument"),
        ("instrument_version", "instrument_version", "current_version"),
        ("scoring_method", "scoring_method", "current_method"),
        ("score", "clinical_latest_score", "current_score"),
        ("source", "assessment_source", "current_source"),
    )
    return {
        key: row[current]
        for key, saved, current in fields
        if row[saved] != row[current]
    }


def _document_references(
    encoded: str | None,
    linked_ids: set[int],
) -> list[dict[str, Any]] | None:
    if encoded is None:
        return None
    try:
        ids = json.loads(encoded)
    except json.JSONDecodeError:
        return None
    if not isinstance(ids, list) or any(
        not isinstance(item, int) or isinstance(item, bool) or item <= 0 for item in ids
    ):
        return None
    if len(set(ids)) != len(ids):
        return None
    return [{"id": item, "still_linked": item in linked_ids} for item in ids]


def _history_evidence(
    context: dict[str, Any],
    *,
    captured: bool,
    linked_ids: set[int],
) -> dict[str, Any]:
    origin = "reconstructed"
    if captured:
        origin = "captured" if context["assessment_id"] is not None else "no_score"

    state = None
    changes = None
    added_documents = None
    documents = _document_references(context.get("document_ids_json"), linked_ids)
    if origin == "captured":
        if context["current_id"] is None:
            state = "deleted"
        else:
            changes = _source_changes(context)
            state = "modified" if changes else "matches"
            if documents is not None:
                added_documents = sorted(linked_ids - {doc["id"] for doc in documents})

    previous = context["previous_score"]
    change = context["clinical_score_change"]
    calculated = previous is None and change is not None
    if calculated:
        # Older score summaries stored the change without the previous value.
        previous = float(
            Decimal(str(context["clinical_latest_score"])) - Decimal(str(change))
        )

    return {
        "origin": origin,
        "assessment_state": state,
        "source_changes": changes,
        "saved_updated_at": context.get("assessment_updated_at") if captured else None,
        "added_document_ids": added_documents,
        "assessment_id": context["assessment_id"],
        "assessment_event_id": context["assessment_event_id"],
        "source": context["assessment_source"],
        "assessed_at": context["assessed_at"],
        "instrument": context["clinical_instrument"],
        "instrument_version": context["instrument_version"],
        "scoring_method": context["scoring_method"],
        "score": context["clinical_latest_score"],
        "age_days": context["clinical_score_age_days"],
        "previous_score": previous,
        "previous_score_calculated": calculated,
        "change": change,
        "trend": context["clinical_score_trend"],
        "count": context["clinical_assessment_count"],
        "minimum": context["clinical_min_score"],
        "maximum": context["clinical_max_score"],
        "matching_time_count": context["matching_time_count"],
        "documents": documents,
    }


def attach_decision_evidence(
    conn: Any,
    auth_id: int,
    snapshots: list[dict[str, Any]],
) -> None:
    """Attach evidence only to the authorization's history response, never to analytics."""
    if not snapshots:
        return

    rows = conn.execute(
        """
        SELECT c.*, a.id AS current_id, a.updated_at AS current_updated_at,
               a.auth_event_id AS current_event_id, a.assessed_at AS current_assessed_at,
               a.instrument AS current_instrument, a.instrument_version AS current_version,
               a.scoring_method AS current_method, a.score AS current_score,
               CASE WHEN a.source IN ('manual', 'imported', 'timeline') THEN a.source
                    ELSE 'other' END AS current_source
        FROM auth_decision_snapshots AS s
        JOIN decision_clinical_context AS c ON c.snapshot_id = s.id
        LEFT JOIN clinical_assessments AS a ON a.id = c.assessment_id AND a.auth_id = s.auth_id
        WHERE s.auth_id = ?
        """,
        (auth_id,),
    )
    captured = {row["snapshot_id"]: dict(row) for row in rows}
    reconstructed = reconstruct_decision_contexts(
        conn,
        auth_id,
        [snapshot for snapshot in snapshots if snapshot["id"] not in captured],
    )
    documents: dict[int, set[int]] = defaultdict(set)
    for row in conn.execute(
        """
        SELECT assessment_id, id FROM auth_documents
        WHERE auth_id = ? AND document_type = 'clinical_assessment'
        """,
        (auth_id,),
    ):
        documents[row["assessment_id"]].add(row["id"])

    for snapshot in snapshots:
        snapshot_id = snapshot["id"]
        context = captured.get(snapshot_id) or reconstructed.get(snapshot_id)
        if context is None:
            snapshot["clinical_evidence"] = None
            continue
        snapshot["clinical_evidence"] = _history_evidence(
            context,
            captured=snapshot_id in captured,
            linked_ids=documents.get(context["assessment_id"], set()),
        )
