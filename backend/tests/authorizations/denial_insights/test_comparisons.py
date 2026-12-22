from __future__ import annotations

from authstatus_api.authorizations.data_quality import (
    decision_issues,
    quality_summary,
    review_decisions,
    validate_assessment_history,
)
from authstatus_api.authorizations.denial_insights.comparisons import build_comparisons


def _record(**fields):
    return {
        "id": 1,
        "auth_id": 99,
        "auth_type": "Concurrent",
        "review_type": "concurrent",
        "loc": "RTC",
        "facility": "Facility A",
        "insurance": "Payer A",
        "insurance_plan": "Gold",
        "decision_at": "2025-03-10",
        "outcome": "Approved",
        "requested_days": 4,
        "approved_days": 4,
        "denied_days": 0,
        "clinical_context_origin": "No eligible score at capture",
        **fields,
    }


def _compare(records, axis="payer", minimum=1):
    return build_comparisons(records, axis, {}, preliminary_minimum=minimum, standard_minimum=20)


def test_overlapping_flags_do_not_double_count_records_or_flag_absent_scores():
    valid = _record()
    bad = _record(insurance=" ", decision_at="2025-02-30", approved_days=6, matching_time_count=2)
    result = quality_summary([valid, bad])
    assert decision_issues(valid) == []
    assert result["flagged_count"] == 1
    assert len(result["issues"]) == 4
    assert result["evidence"] == {"No eligible score at capture": 2}
    assert "Missing payer" in result["issues"]
    assert "Invalid decision date" in result["issues"]
    assert "quality_issues" not in bad


def test_follow_up_checks_ignore_inherited_days_and_detect_broken_links():
    row = _record(
        snapshot_role="follow_up",
        outcome="Appeal Overturned",
        denied_days=4,
        approved_days=0,
        follow_up_decision_at="2025-03-08",
        clinical_evidence={"assessment_state": "deleted", "documents": [{"id": 2, "still_linked": False}]},
    )
    issues = decision_issues(row)
    assert len(issues) == 4
    assert "Follow-up precedes original decision" in issues
    assert "Missing follow-up lineage" in issues
    assert "A supporting document is no longer linked" in issues


def test_assessment_checks_respect_aliases_offsets_and_documented_preadmission():
    original = {
        "id": 1,
        "instrument": "PHQ-9",
        "assessed_at": "2025-02-01T10:30:00-08:00",
        "score": 0,
        "results": [],
    }
    rows = [
        original,
        dict(original, id=2, assessed_at="2025-02-01T18:30:00Z", instrument="PHQ9", score=45),
        dict(original, id=3, assessed_at="2025-02-01"),
        dict(original, id=4, assessed_at="invalid"),
        dict(original, id=5, instrument="GAD-7"),
    ]
    history = validate_assessment_history(rows, "2025-02-02", {1, 3, 5})
    assert len(history[0]["quality_issues"]) == 1
    assert history[0]["quality_issues"][0].startswith("Possible duplicate")
    assert len(history[1]["quality_issues"]) == 3
    assert history[2]["quality_issues"] == []
    assert history[3]["quality_issues"] == ["Invalid assessment date"]
    assert history[4]["quality_issues"] == []


def test_matched_peers_exclude_unknown_unclassified_other_review_types_and_self():
    rows = [
        _record(outcome="Denied", denied_days=4, approved_days=0),
        _record(insurance=" payer  a ", review_type="unknown"),
        _record(insurance="Payer B"),
        _record(insurance="Payer B", outcome="Pending", approved_days=0),
        _record(insurance="Payer C", loc="PHP"),
        _record(insurance="Payer C", review_type="initial"),
        _record(insurance=None),
    ]
    results = _compare(rows)
    payer = next(row for row in results if row["names"] == ["Payer A"])
    assert payer["classified_count"] == 2
    assert payer["peer_count"] == 1
    assert payer["peer_rate"] == 0
    assert payer["difference_points"] == 50
    assert payer["denial_categories"] == {"Unknown": 1}
    assert "auth_id" not in str(results)
    assert next(row for row in results if row["names"] == ["Unknown"])["peer_count"] == 0
    assert all(row["difference_points"] is None for row in _compare(rows, minimum=2))


def test_plan_and_facility_peers_respect_payer_boundaries_and_minimum():
    rows = [
        _record(),
        _record(insurance_plan="Silver", facility="Facility B", outcome="Denied", approved_days=0),
        _record(insurance="Payer B", facility="Facility C"),
    ]
    for axis in ("plan", "payer_facility"):
        result = _compare(rows, axis)
        assert result[0]["peer_count"] == 1
        assert result[0]["difference_points"] == -100
        assert result[2]["peer_rate"] is None
    facilities = _compare(rows, "facility")
    assert facilities[0]["peer_count"] == 2
    assert facilities[0]["difference_points"] == -50
    assert _compare([], "plan") == []


def test_invalid_days_stay_in_outcome_rates_but_are_excluded_from_duration():
    rows = [
        _record(),
        _record(outcome="Partial", approved_days=2, denied_days=2),
        _record(outcome="Denied", approved_days=0, denied_days=4),
        _record(outcome="Approved", approved_days=5),
        _record(outcome="Denied", approved_days=4),
        _record(outcome="Denied", approved_days=0, denied_days=-4),
    ]
    group = _compare(rows)[0]
    assert group["summary"]["observed_denial_rate"] == 0.5
    assert group["summary"]["partial_count"] == 1
    assert group["duration"] == {
        "valid_count": 3,
        "grant_count": 2,
        "requested_days": 12,
        "approved_days": 6,
        "denied_days": 6,
        "mean_granted_days": 3,
    }
    unknown = _compare([_record(outcome="Pending", approved_days=0)])[0]
    assert unknown["interval"] is None
    assert unknown["duration"]["mean_granted_days"] is None
    assert unknown["summary"]["observed_denial_rate"] is None


def test_duplicate_review_keys_respect_events_and_auths_without_removing_decisions():
    records = [
        _record(decision_at="2025-03-10T01:00:00Z"),
        _record(id=2, decision_at="2025-03-09T17:00:00-08:00"),
        _record(id=3, decision_at="2025-03-10T01:00:00Z", auth_event_id=4),
        _record(id=4, decision_at="2025-03-10T01:00:00Z", auth_id=100),
    ]
    reviewed = review_decisions(records)
    assert quality_summary(reviewed)["flagged_count"] == 2
    assert _compare(reviewed)[0]["classified_count"] == 4
    assert "quality_issues" not in records[0]
