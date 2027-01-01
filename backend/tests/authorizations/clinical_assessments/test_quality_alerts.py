from __future__ import annotations

import sqlite3

import pytest
from pydantic import ValidationError

from authstatus_api.authorizations.data_quality import validate_assessment_history
from authstatus_api.authorizations.quality_alerts import _authorization_issues, attach_quality_alerts
from authstatus_api.schemas import ClinicalAssessmentCreate, ClinicalAssessmentUpdate


def test_live_partial_approval_requires_no_denial_metadata():
    row = {"status": "Approved", "requested_days": 7, "approved_days": 3, "denied_days": 0}
    assert _authorization_issues(row) == []
    row["denied_days"] = 2
    assert _authorization_issues(row) == ["Missing denial category", "Missing denial source"]
    row.update(denial_reason_category="Other", denial_source="Payer")
    assert _authorization_issues(row) == []


def test_live_contradictory_authorization_dates_and_days_are_flagged():
    row = {
        "status": "Approved", "requested_days": 7, "approved_days": 5, "denied_days": 3,
        "date_of_birth": "2000-01-01", "admission_date": "1999-01-01",
        "auth_start_date": "2025-01-01", "auth_end_date": "2024-01-01",
    }
    issues = _authorization_issues(row)
    assert "Admission date precedes date of birth" in issues
    assert "Authorization end date precedes its start date" in issues
    assert "Approved and denied days do not add up to requested days" in issues


def test_corrupt_legacy_assessment_score_is_flagged_without_raising():
    row = {"id": 1, "instrument": "PHQ-9", "score": "invalid", "assessed_at": "2025-01-01", "results": []}
    result = validate_assessment_history([row], None, set())
    assert result[0]["quality_issues"] == ["Invalid numeric assessment score"]

@pytest.mark.parametrize("model", [ClinicalAssessmentCreate, ClinicalAssessmentUpdate])
@pytest.mark.parametrize("score", [True, False])
def test_boolean_scores_are_rejected_before_numeric_coercion(model, score):
    with pytest.raises(ValidationError, match="score must be numeric"):
        model.model_validate({"instrument": "PHQ-9", "score": score, "assessed_at": "2025-01-01"})

def test_alerts_respect_evidence_voids_and_authorized_record_scope():
    with sqlite3.connect(":memory:") as conn:
        conn.row_factory = sqlite3.Row
        conn.executescript("""
            CREATE TABLE auths (id INTEGER PRIMARY KEY, is_voided INTEGER);
            CREATE TABLE clinical_assessments (
                id INTEGER PRIMARY KEY, auth_id INTEGER, instrument TEXT, assessed_at TEXT,
                score REAL, instrument_version TEXT, scoring_method TEXT
            );
            CREATE TABLE clinical_assessment_results (
                assessment_id INTEGER, component_key TEXT, numeric_value REAL, coded_value TEXT
            );
            CREATE TABLE assessment_import_scores (assessment_id INTEGER, score REAL, instrument TEXT);
            CREATE TABLE auth_documents (
                assessment_id INTEGER, auth_id INTEGER, document_type TEXT
            );
            INSERT INTO auths VALUES (1, 0), (2, 1), (3, 0), (4, 0);
            INSERT INTO clinical_assessments VALUES
                (10, 1, 'PHQ-9', '2001-01-01', 2, NULL, NULL),
                (11, 2, 'PHQ-9', '2001-01-01', 90, NULL, NULL),
                (12, 3, 'PHQ-9', '2001-01-01', 99, NULL, NULL),
                (13, 4, 'Custom Assessment', '2025-01-02', 2, NULL, NULL);
        """)
        records = [
            {"id": 1, "admission_date": "2025-01-01", "date_of_birth": "2000-01-01"},
            {"id": 2, "is_voided": True},
            {"id": 4},
        ]
        result = attach_quality_alerts(records, conn)
        assert result[0]["quality_alerts"] == [{
            "assessment_id": 10,
            "instrument": "PHQ-9",
            "assessed_at": "2001-01-01",
            "days_before_admission": 8766,
            "issues": ["Pre-admission assessment has no linked PDF"],
        }]
        assert result[1]["quality_alerts"] == result[2]["quality_alerts"] == []
        assert "quality_alerts" not in records[0]
        conn.execute("INSERT INTO auth_documents VALUES (10, 1, 'clinical_assessment')")
        assert all(not record["quality_alerts"] for record in attach_quality_alerts(records, conn))
