from __future__ import annotations

import pytest

from authstatus_api.authorizations.clinical_assessments import (
    create_clinical_assessment,
    delete_clinical_assessment,
    update_clinical_assessment,
)
from authstatus_api.authorizations.decision_snapshots import (
    _create_automatic_follow_up_snapshot,
    create_auth_decision_snapshot,
)
from authstatus_api.authorizations.denial_insights.clinical_context import (
    enrich_snapshots_with_clinical_context,
)
from authstatus_api.authorizations.denial_insights.repository import (
    build_denial_insights,
)
from authstatus_api.authorizations.events import create_auth_event
from authstatus_api.authorizations.records import create_auth
from authstatus_api.crypto import generate_encryption_key
from authstatus_api.persistence.connections import get_conn
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        generate_encryption_key(),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def _create_auth() -> dict:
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
    return auth


def _create_snapshot(
    auth_id: int,
    *,
    decision_at: str,
    auth_event_id: int | None = None,
) -> dict:
    snapshot = create_auth_decision_snapshot(
        auth_id,
        {
            "outcome": "Denied",
            "decision_at": decision_at,
            "auth_event_id": auth_event_id,
        },
    )

    assert snapshot is not None
    return snapshot


def test_uses_latest_assessment_before_decision():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 18,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 23,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_instrument"] == "CIWA-Ar"
    assert result[0]["clinical_latest_score"] == 23.0
    assert result[0]["clinical_score_age_days"] == 1


def test_future_assessment_does_not_affect_earlier_decision():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 12,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 24,
            "assessed_at": "2026-09-11T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_latest_score"] == 12.0
    assert result[0]["clinical_score_age_days"] == 1


def test_future_only_assessment_returns_unknown_context():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "GAD-7",
            "score": 18,
            "assessed_at": "2026-09-12T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_instrument"] is None
    assert result[0]["clinical_latest_score"] is None
    assert result[0]["clinical_score_age_days"] is None


def test_prefers_assessment_linked_to_same_auth_event():
    auth = _create_auth()

    event = create_auth_event(
        auth["id"],
        {
            "event_type": "Concurrent Review",
            "event_date": "2026-09-10",
        },
    )

    assert event is not None

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 24,
            "assessed_at": "2026-09-09T08:00:00+00:00",
            "auth_event_id": event["id"],
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 30,
            "assessed_at": "2026-09-10T07:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
        auth_event_id=event["id"],
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_latest_score"] == 24.0


def test_uses_latest_available_assessment_when_event_has_none():
    auth = _create_auth()

    event = create_auth_event(
        auth["id"],
        {
            "event_type": "Concurrent Review",
            "event_date": "2026-09-10",
        },
    )

    assert event is not None

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "COWS",
            "score": 14,
            "assessed_at": "2026-09-10T06:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
        auth_event_id=event["id"],
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_instrument"] == "COWS"
    assert result[0]["clinical_latest_score"] == 14.0


def test_score_age_uses_elapsed_complete_days():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 17,
            "assessed_at": "2026-09-08T20:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_score_age_days"] == 1


def test_clinical_history_calculates_change_and_increasing_trend():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 18,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 23,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_score_change"] == 5.0
    assert result["clinical_score_trend"] == "increasing"
    assert result["clinical_assessment_count"] == 2
    assert result["clinical_min_score"] == 18.0
    assert result["clinical_max_score"] == 23.0


def test_clinical_history_calculates_decreasing_trend():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "COWS",
            "score": 16,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "COWS",
            "score": 10,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_score_change"] == -6.0
    assert result["clinical_score_trend"] == "decreasing"


def test_clinical_history_calculates_stable_trend():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 17,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 17,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_score_change"] == 0.0
    assert result["clinical_score_trend"] == "stable"


def test_clinical_history_with_single_assessment_has_unknown_trend():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "GAD-7",
            "score": 14,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_score_change"] is None
    assert result["clinical_score_trend"] is None
    assert result["clinical_assessment_count"] == 1
    assert result["clinical_min_score"] == 14.0
    assert result["clinical_max_score"] == 14.0


def test_clinical_history_does_not_mix_instruments():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 20,
            "assessed_at": "2026-09-07T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 18,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 24,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_instrument"] == "CIWA-Ar"
    assert result["clinical_assessment_count"] == 2
    assert result["clinical_score_change"] == 6.0
    assert result["clinical_min_score"] == 18.0
    assert result["clinical_max_score"] == 24.0


def test_clinical_history_ignores_future_scores():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-B",
            "score": 25,
            "assessed_at": "2026-09-08T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-B",
            "score": 30,
            "assessed_at": "2026-09-09T08:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-B",
            "score": 40,
            "assessed_at": "2026-09-11T08:00:00+00:00",
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-09-10T08:00:00+00:00",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])[0]

    assert result["clinical_latest_score"] == 30.0
    assert result["clinical_score_change"] == 5.0
    assert result["clinical_assessment_count"] == 2
    assert result["clinical_max_score"] == 30.0


def test_clinical_context_excludes_component_only_assessments():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 15,
            "assessed_at": "2026-12-01",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Composite",
            "score": None,
            "assessed_at": "2026-12-02",
            "results": [
                {
                    "component_key": "component_a",
                    "numeric_value": 5,
                },
            ],
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-12-03",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_instrument"] == "PHQ-9"
    assert result[0]["clinical_latest_score"] == 15
    assert result[0]["clinical_assessment_count"] == 1


@pytest.mark.parametrize(
    ("first_identity", "second_identity"),
    [
        (
            {"instrument_version": "1"},
            {"instrument_version": "2"},
        ),
        (
            {"scoring_method": "method_a"},
            {"scoring_method": "method_b"},
        ),
        (
            {},
            {"scoring_method": "method_a"},
        ),
    ],
)
def test_clinical_context_does_not_compare_incompatible_scores(
    first_identity,
    second_identity,
):
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Assessment",
            "score": 12,
            "assessed_at": "2026-12-01",
            **first_identity,
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Assessment",
            "score": 20,
            "assessed_at": "2026-12-02",
            **second_identity,
        },
    )

    snapshot = _create_snapshot(
        auth["id"],
        decision_at="2026-12-03",
    )

    result = enrich_snapshots_with_clinical_context([snapshot])

    assert result[0]["clinical_latest_score"] == 20
    assert result[0]["clinical_assessment_count"] == 1
    assert result[0]["clinical_score_change"] is None
    assert result[0]["clinical_score_trend"] is None


def test_captured_score_history_survives_edits_deletion_and_late_entry():
    auth_id = _create_auth()["id"]
    first = create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": 8, "assessed_at": "2025-04-01"},
    )
    latest = create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": 12, "assessed_at": "2025-04-02", "source": "imported"},
    )
    original = _create_snapshot(auth_id, decision_at="2025-04-04")

    assert update_clinical_assessment(auth_id, first["id"], {"score": 6})
    assert delete_clinical_assessment(auth_id, latest["id"])
    create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": 4, "assessed_at": "2025-04-03"},
    )
    subsequent = _create_snapshot(auth_id, decision_at="2025-04-05")

    earlier, later = enrich_snapshots_with_clinical_context([original, subsequent])
    assert earlier["clinical_context_origin"] == "Captured with decision"
    assert earlier["clinical_latest_score"] == 12
    assert earlier["clinical_min_score"] == 8
    assert earlier["clinical_max_score"] == 12
    assert earlier["clinical_score_change"] == 4
    assert earlier["clinical_score_trend"] == "increasing"
    assert earlier["clinical_score_age_days"] == 2
    assert earlier["clinical_assessment_count"] == 2
    assert later["clinical_latest_score"] == 4
    assert later["clinical_score_change"] == -2
    assert later["clinical_score_trend"] == "decreasing"

    with get_conn() as conn:
        saved = conn.execute(
            "SELECT * FROM decision_clinical_context WHERE snapshot_id = ?",
            (original["id"],),
        ).fetchone()
    assert saved["assessment_id"] == latest["id"]
    assert saved["assessment_source"] == "imported"
    assert saved["assessment_updated_at"] == latest["updated_at"]
    assert "assessment_id" not in earlier
    assert "assessment_source" not in earlier


def test_missing_score_stays_empty_and_legacy_context_is_labeled():
    auth_id = _create_auth()["id"]
    _create_snapshot(auth_id, decision_at="2025-04-04")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO auth_decision_snapshots (
                auth_id, facility, loc, auth_type, outcome, decision_at, created_at, updated_at
            ) VALUES (?, 'Facility A', 'RTC', 'Concurrent', 'Denied', '2025-04-04', '2025', '2025')
            """,
            (auth_id,),
        )
    create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": 7, "assessed_at": "2025-04-03"},
    )
    _create_snapshot(auth_id, decision_at="2025-04-05")

    result = build_denial_insights(dimensions=["clinical_context_origin", "clinical_latest_score"])
    assert result["summary"]["decision_count"] == 3
    assert result["baseline"]["decision_count"] == 3
    assert {
        (group["dimensions"]["clinical_context_origin"], group["dimensions"]["clinical_latest_score"])
        for group in result["groups"]
    } == {
        ("No eligible score at capture", "Unknown"),
        ("Reconstructed from current records", "7.0"),
        ("Captured with decision", "7.0"),
    }


def test_follow_up_context_uses_follow_up_time_and_preserves_first_capture():
    auth_id = _create_auth()["id"]
    root = _create_snapshot(auth_id, decision_at="2025-04-01")
    assessment = create_clinical_assessment(
        auth_id,
        {"instrument": "GAD-7", "score": 9, "assessed_at": "2025-04-02T08:00:00-07:00"},
    )
    create_clinical_assessment(
        auth_id,
        {"instrument": "GAD-7", "score": 13, "assessed_at": "2025-04-02T15:00:01+00:00"},
    )
    values = {
        "review_type": "p2p",
        "outcome": "P2P Upheld",
        "follow_up_decision_at": "2025-04-02T15:00:00+00:00",
        "auth_event_id": None,
    }
    follow_up = _create_automatic_follow_up_snapshot(auth_id, **values)
    assert update_clinical_assessment(auth_id, assessment["id"], {"score": 11})
    repeated = _create_automatic_follow_up_snapshot(auth_id, **values)
    assert repeated["id"] == follow_up["id"]

    earlier, later = enrich_snapshots_with_clinical_context([root, repeated])
    assert earlier["clinical_latest_score"] is None
    assert later["clinical_latest_score"] == 9
    assert later["clinical_score_age_days"] == 0
    assert later["clinical_assessment_count"] == 1


def test_snapshot_and_context_roll_back_together():
    auth_id = _create_auth()["id"]

    def reject_snapshot(conn, snapshot):
        assert conn.execute(
            "SELECT 1 FROM decision_clinical_context WHERE snapshot_id = ?",
            (snapshot["id"],),
        ).fetchone()
        raise RuntimeError("Snapshot rejected")

    with pytest.raises(RuntimeError, match="Snapshot rejected"):
        create_auth_decision_snapshot(
            auth_id,
            {"outcome": "Denied", "decision_at": "2025-04-04"},
            before_commit=reject_snapshot,
        )
    with get_conn() as conn:
        assert not conn.execute("SELECT 1 FROM auth_decision_snapshots").fetchone()
        assert not conn.execute("SELECT 1 FROM decision_clinical_context").fetchone()


def test_invalid_legacy_date_is_reported_without_hiding_other_groups():
    auth_id = _create_auth()["id"]
    _create_snapshot(auth_id, decision_at="2025-04-04")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO auth_decision_snapshots (
                auth_id, facility, loc, auth_type, outcome, decision_at, created_at, updated_at
            ) VALUES (?, 'Facility B', 'RTC', 'Concurrent', 'Denied', 'unknown', '2025', '2025')
            """,
            (auth_id,),
        )
    result = build_denial_insights(dimensions=["facility"], compare_by="facility")
    assert result["quality"]["issues"]["Invalid decision date"] == 1
    assert result["quality"]["evidence"]["Evidence unavailable"] == 1
    assert len(result["comparisons"]) == 2
    assert result["summary"]["decision_count"] == 2
