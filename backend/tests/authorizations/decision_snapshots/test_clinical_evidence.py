from __future__ import annotations

import json

import pytest

from authstatus_api.authorizations.clinical_assessments import (
    create_clinical_assessment,
    delete_clinical_assessment,
    update_clinical_assessment,
)
from authstatus_api.authorizations.decision_snapshots import (
    _create_automatic_follow_up_snapshot,
    create_auth_decision_snapshot,
    list_auth_decision_snapshots,
)
from authstatus_api.authorizations.documents import (
    ASSESSMENT_DOCUMENT_TYPE,
    create_auth_document,
    delete_auth_document,
)
from authstatus_api.authorizations.records import create_auth
from authstatus_api.crypto import generate_encryption_key
from authstatus_api.persistence.connections import get_conn
from authstatus_api.schemas import AuthDecisionSnapshotListResponse
from authstatus_api.settings import get_settings


@pytest.fixture
def auth_id(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "evidence.db"))
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()
    yield _pending_auth()
    get_settings.cache_clear()


def _pending_auth() -> int:
    auth = create_auth(
        {
            "facility": "Facility A",
            "client_name": "Test Client",
            "loc": "RTC",
            "submission_methods": "Fax",
            "auth_type": "Concurrent",
            "status": "Pending",
        }
    )
    assert auth is not None
    return auth["id"]


def _assessment(auth_id, score, date, **fields):
    record = create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": score, "assessed_at": date, **fields},
    )
    assert record is not None
    return record


def _decision(auth_id, when="2025-04-04"):
    record = create_auth_decision_snapshot(
        auth_id, {"outcome": "Denied", "decision_at": when}
    )
    assert record is not None
    return record["id"]


def _history(auth_id):
    snapshots = list_auth_decision_snapshots(auth_id)
    assert snapshots is not None
    validated = AuthDecisionSnapshotListResponse(snapshots=snapshots)
    return {
        item.id: item.clinical_evidence.model_dump() for item in validated.snapshots
    }


def _attach(auth_id, assessment_id):
    document = create_auth_document(
        auth_id,
        assessment_id=assessment_id,
        document_type=ASSESSMENT_DOCUMENT_TYPE,
        original_filename="synthetic-evidence.pdf",
        pdf_bytes=b"%PDF-1.7\nsynthetic document",
    )
    assert document is not None
    return document["id"]


def test_history_preserves_source_values_across_correction_and_deletion(auth_id):
    _assessment(auth_id, 0, "2025-04-01")
    latest = _assessment(auth_id, 12, "2025-04-02", source="imported")
    document_id = _attach(auth_id, latest["id"])
    decision = _decision(auth_id)
    saved = _history(auth_id)[decision]
    assert saved["origin"] == "captured"
    assert saved["source_changes"] == {}
    assert saved["saved_updated_at"] == latest["updated_at"]
    assert saved["added_document_ids"] == []
    assert saved["assessment_state"] == "matches"
    assert saved["assessment_id"] == latest["id"]
    assert saved["source"] == "imported"
    assert saved["age_days"] == 2
    assert saved["previous_score"] == saved["minimum"] == 0
    assert saved["previous_score_calculated"] is False
    assert saved["score"] == saved["maximum"] == saved["change"] == 12
    assert saved["trend"] == "increasing"
    assert saved["count"] == 2
    assert saved["documents"] == [{"id": document_id, "still_linked": True}]
    assert "synthetic-evidence.pdf" not in json.dumps(saved)

    assert update_clinical_assessment(auth_id, latest["id"], {"score": 9})
    with get_conn() as conn:
        conn.execute(
            "UPDATE clinical_assessments SET updated_at = ? WHERE id = ?",
            (latest["updated_at"], latest["id"]),
        )
    assert _history(auth_id)[decision] == {
        **saved,
        "assessment_state": "modified",
        "source_changes": {"score": 9},
    }
    assert delete_auth_document(auth_id, document_id, assessment_id=latest["id"])
    replacement = _attach(auth_id, latest["id"])
    removed = [{"id": document_id, "still_linked": False}]
    corrected = _history(auth_id)[decision]
    assert corrected["documents"] == removed
    assert corrected["added_document_ids"] == [replacement]
    assert delete_clinical_assessment(auth_id, latest["id"], delete_documents=True)
    assert _history(auth_id)[decision] == {
        **saved,
        "assessment_state": "deleted",
        "documents": removed,
        "source_changes": None,
        "added_document_ids": None,
    }


def test_history_distinguishes_backdated_input_from_reconstruction(auth_id):
    decision = _decision(auth_id)
    with get_conn() as conn:
        legacy = conn.execute(
            """
            INSERT INTO auth_decision_snapshots (
                auth_id, facility, loc, auth_type, outcome, decision_at, created_at, updated_at
            ) VALUES (?, 'Facility A', 'RTC', 'Concurrent', 'Denied', '2025-04-04', '2025', '2025')
            """,
            (auth_id,),
        ).lastrowid
    other = _pending_auth()
    foreign = _assessment(other, 14, "2025-04-03")
    _attach(other, foreign["id"])
    assert _history(auth_id)[legacy]["count"] == 0
    record = _assessment(auth_id, 0, "2025-04-01")
    _attach(auth_id, record["id"])
    history = _history(auth_id)
    assert history[decision]["origin"] == "no_score"
    assert history[decision]["score"] is None
    assert history[decision]["count"] == 0
    assert history[legacy]["origin"] == "reconstructed"
    assert history[legacy]["score"] == 0
    assert history[legacy]["documents"] is None
    assert history[legacy]["assessment_state"] is None
    for item in history.values():
        assert item["source_changes"] is None
        assert item["added_document_ids"] is None
        assert item["saved_updated_at"] is None


def test_history_keeps_follow_up_timing_and_comparable_scores_separate(auth_id):
    _assessment(
        auth_id, 10, "2025-04-01", instrument="PCL-5", instrument_version="Past Week"
    )
    original = _decision(auth_id, "2025-04-02")
    identity = {
        "instrument": "PCL-5",
        "instrument_version": "Past Month",
        "scoring_method": "total",
    }
    _assessment(auth_id, 11, "2025-04-02T09:30:00Z", **identity)
    latest = _assessment(auth_id, 8, "2025-04-02T02:30:00-07:00", **identity)
    _assessment(auth_id, 15, "2025-04-02T09:30:01Z", **identity)
    follow_up = _create_automatic_follow_up_snapshot(
        auth_id,
        review_type="p2p",
        outcome="P2P Upheld",
        follow_up_decision_at="2025-04-02T09:30:00Z",
        auth_event_id=None,
    )
    assert follow_up is not None
    history = _history(auth_id)
    assert history[original]["score"] == 10
    assert history[original]["previous_score"] is None
    evidence = history[follow_up["id"]]
    assert evidence["instrument_version"] == "Past Month"
    assert evidence["scoring_method"] == "total"
    assert evidence["assessment_id"] == latest["id"]
    assert evidence["score"] == 8
    assert evidence["previous_score"] == 11
    assert evidence["change"] == -3
    assert evidence["age_days"] == 0
    assert evidence["matching_time_count"] == evidence["count"] == 2
    assert evidence["documents"] == []


def test_invalid_legacy_timestamp_does_not_hide_valid_decisions(auth_id):
    current = _decision(auth_id)
    with get_conn() as conn:
        older = conn.execute(
            """
            INSERT INTO auth_decision_snapshots (
                auth_id, facility, loc, auth_type, outcome, decision_at, created_at, updated_at
            ) VALUES (?, 'Facility A', 'RTC', 'Initial', 'Denied', 'unknown', '2025', '2025')
            """,
            (auth_id,),
        ).lastrowid

    snapshots = list_auth_decision_snapshots(auth_id)
    assert snapshots is not None
    response = AuthDecisionSnapshotListResponse(snapshots=snapshots)
    evidence = {item.id: item.clinical_evidence for item in response.snapshots}
    assert evidence[older] is None
    assert evidence[current].origin == "no_score"


def test_source_comparison_separates_later_links_and_current_values(auth_id):
    record = _assessment(auth_id, 7, "2025-04-01")
    decision = _decision(auth_id)
    added = _attach(auth_id, record["id"])
    linked = _history(auth_id)[decision]
    assert linked["assessment_state"] == "matches"
    assert linked["documents"] == []
    assert linked["added_document_ids"] == [added]
    update_clinical_assessment(
        auth_id, record["id"], {"score": 0, "assessed_at": "2025-04-02"}
    )
    evidence = _history(auth_id)[decision]
    assert evidence["score"] == 7
    assert evidence["source_changes"]["score"] == 0
    assert evidence["source_changes"]["assessed_at"] == "2025-04-02"
    assert evidence["assessed_at"] == "2025-04-01"
