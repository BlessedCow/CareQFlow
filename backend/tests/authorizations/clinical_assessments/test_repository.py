from __future__ import annotations

import pytest

from authstatus_api.authorizations.clinical_assessments import (
    InvalidClinicalAssessmentError,
    create_clinical_assessment,
    delete_clinical_assessment,
    get_clinical_assessment,
    list_clinical_assessments,
    update_clinical_assessment,
)
from authstatus_api.authorizations.events import create_auth_event
from authstatus_api.authorizations.records import create_auth, update_auth
from authstatus_api.crypto import generate_encryption_key
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def _create_auth() -> dict:
    record = create_auth(
        {
            "facility": "Facility A",
            "client_name": "Test Client",
            "loc": "RTC",
            "submission_methods": "Fax",
            "auth_type": "Concurrent",
            "status": "Pending",
        }
    )

    assert record is not None
    return record


def test_create_clinical_assessment():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 23,
            "assessed_at": "2026-09-01T08:00:00+00:00",
            "loc": "RTC",
        },
    )

    assert assessment is not None
    assert assessment["auth_id"] == auth["id"]
    assert assessment["auth_event_id"] is None
    assert assessment["instrument"] == "CIWA-Ar"
    assert assessment["score"] == 23.0
    assert assessment["assessed_at"] == "2026-09-01T08:00:00+00:00"
    assert assessment["loc"] == "RTC"
    assert assessment["source"] == "manual"


def test_create_clinical_assessment_can_link_auth_event():
    auth = _create_auth()

    event = create_auth_event(
        auth["id"],
        {
            "event_type": "Concurrent Review",
            "event_date": "2026-09-02",
        },
    )

    assert event is not None

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "COWS",
            "score": 12,
            "assessed_at": "2026-09-02T09:00:00+00:00",
            "auth_event_id": event["id"],
        },
    )

    assert assessment is not None
    assert assessment["auth_event_id"] == event["id"]


def test_create_clinical_assessment_rejects_event_from_another_auth():
    first_auth = _create_auth()
    second_auth = _create_auth()

    event = create_auth_event(
        second_auth["id"],
        {
            "event_type": "Concurrent Review",
            "event_date": "2026-09-02",
        },
    )

    assert event is not None

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="auth_event_id must reference an event for this authorization",
    ):
        create_clinical_assessment(
            first_auth["id"],
            {
                "instrument": "CIWA-Ar",
                "score": 23,
                "assessed_at": "2026-09-02T09:00:00+00:00",
                "auth_event_id": event["id"],
            },
        )


def test_list_clinical_assessments_returns_chronological_history():
    auth = _create_auth()

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "PHQ-9",
            "score": 19,
            "assessed_at": "2026-09-04T10:00:00+00:00",
        },
    )

    create_clinical_assessment(
        auth["id"],
        {
            "instrument": "GAD-7",
            "score": 15,
            "assessed_at": "2026-09-03T10:00:00+00:00",
        },
    )

    assessments = list_clinical_assessments(auth["id"])

    assert assessments is not None
    assert [item["instrument"] for item in assessments] == [
        "GAD-7",
        "PHQ-9",
    ]


def test_update_clinical_assessment():
    auth = _create_auth()

    created = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-Ar",
            "score": 23,
            "assessed_at": "2026-09-01T08:00:00+00:00",
        },
    )

    assert created is not None

    updated = update_clinical_assessment(
        auth["id"],
        created["id"],
        {
            "score": 18,
            "source": "timeline",
        },
    )

    assert updated is not None
    assert updated["score"] == 18.0
    assert updated["source"] == "timeline"
    assert updated["instrument"] == "CIWA-Ar"


def test_delete_clinical_assessment():
    auth = _create_auth()

    created = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "CIWA-B",
            "score": 31,
            "assessed_at": "2026-09-01T08:00:00+00:00",
        },
    )

    assert created is not None

    assert delete_clinical_assessment(
        auth["id"],
        created["id"],
    )

    assert (
        get_clinical_assessment(
            auth["id"],
            created["id"],
        )
        is None
    )


def test_rejects_invalid_assessed_at():
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="assessed_at must be a valid ISO 8601 timestamp",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "CIWA-Ar",
                "score": 23,
                "assessed_at": "not-a-timestamp",
            },
        )


@pytest.mark.parametrize(
    ("instrument", "score", "canonical_name"),
    [
        ("audit", 40, "AUDIT"),
        (" AUDIT-C ", 12, "AUDIT-C"),
        ("bdi-ii", 63, "BDI-II"),
        ("moca standard", 30, "MoCA Standard"),
    ],
)
def test_create_registered_clinical_assessment(
    instrument,
    score,
    canonical_name,
):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": instrument,
            "score": score,
            "assessed_at": "2026-12-01",
        },
    )

    assert assessment is not None
    assert assessment["instrument"] == canonical_name
    assert assessment["score"] == score


@pytest.mark.parametrize(
    ("instrument", "score"),
    [
        ("AUDIT", 41),
        ("AUDIT-C", -1),
        ("BDI-II", 64),
        ("MoCA Standard", 31),
        ("MoCA Standard", 10.5),
    ],
)
def test_create_registered_clinical_assessment_rejects_invalid_score(
    instrument,
    score,
):
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="score must be",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": instrument,
                "score": score,
                "assessed_at": "2026-12-01",
            },
        )

    assert list_clinical_assessments(auth["id"]) == []


@pytest.mark.parametrize(
    "score",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
    ],
)
def test_create_clinical_assessment_rejects_nonfinite_score(score):
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="score must be finite",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "Custom Assessment",
                "score": score,
                "assessed_at": "2026-12-01",
            },
        )


def test_update_registered_assessment_rejects_invalid_score():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "BDI-II",
            "score": 25,
            "assessed_at": "2026-12-01",
        },
    )

    assert assessment is not None

    with pytest.raises(InvalidClinicalAssessmentError):
        update_clinical_assessment(
            auth["id"],
            assessment["id"],
            {"score": 64},
        )

    stored = get_clinical_assessment(auth["id"], assessment["id"])

    assert stored is not None
    assert stored["score"] == 25


def test_custom_clinical_assessment_remains_supported():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Custom Functional Assessment",
            "score": 3.5,
            "assessed_at": "2026-12-01",
        },
    )

    assert assessment is not None
    assert assessment["instrument"] == "Custom Functional Assessment"
    assert assessment["score"] == 3.5


def test_create_and_retrieve_structured_clinical_assessment():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Composite",
            "score": None,
            "assessed_at": "2026-12-01",
            "instrument_version": "1",
            "scoring_method": "manual",
            "results": [
                {
                    "component_key": "component_a",
                    "numeric_value": 12,
                },
                {
                    "component_key": "component_b",
                    "coded_value": "present",
                },
            ],
        },
    )

    assert assessment is not None
    assert assessment["score"] is None
    assert assessment["instrument_version"] == "1"
    assert assessment["scoring_method"] == "manual"

    assert assessment["results"] == [
        {
            "component_key": "component_a",
            "numeric_value": 12.0,
            "coded_value": None,
        },
        {
            "component_key": "component_b",
            "numeric_value": None,
            "coded_value": "present",
        },
    ]

    assert (
        get_clinical_assessment(
            auth["id"],
            assessment["id"],
        )
        == assessment
    )

    assert list_clinical_assessments(auth["id"]) == [assessment]


def test_structured_assessment_update_preserves_omitted_results():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Composite",
            "score": None,
            "assessed_at": "2026-12-01",
            "results": [
                {
                    "component_key": "component_a",
                    "numeric_value": 12,
                },
            ],
        },
    )

    assert assessment is not None

    updated = update_clinical_assessment(
        auth["id"],
        assessment["id"],
        {"loc": "PHP"},
    )

    assert updated is not None
    assert updated["loc"] == "PHP"
    assert updated["results"] == assessment["results"]


def test_structured_assessment_update_replaces_results():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Composite",
            "score": None,
            "assessed_at": "2026-12-01",
            "results": [
                {
                    "component_key": "component_a",
                    "numeric_value": 12,
                },
            ],
        },
    )

    assert assessment is not None

    updated = update_clinical_assessment(
        auth["id"],
        assessment["id"],
        {
            "results": [
                {
                    "component_key": "component_b",
                    "coded_value": "present",
                },
            ],
        },
    )

    assert updated is not None
    assert updated["results"] == [
        {
            "component_key": "component_b",
            "numeric_value": None,
            "coded_value": "present",
        },
    ]


@pytest.mark.parametrize(
    "results",
    [
        [],
        [{"component_key": "component_a"}],
        [{"component_key": "component_a", "numeric_value": float("inf")}],
        [{"component_key": "component_a", "numeric_value": True}],
        [{"component_key": "Invalid Key", "numeric_value": 1}],
        [
            {
                "component_key": "component_a",
                "numeric_value": 5,
                "coded_value": "present",
            },
        ],
        [
            {"component_key": "component_a", "numeric_value": 1},
            {"component_key": "component_a", "numeric_value": 2},
        ],
    ],
)
def test_structured_assessment_rejects_invalid_results(results):
    auth = _create_auth()

    with pytest.raises(InvalidClinicalAssessmentError):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "Synthetic Composite",
                "score": None,
                "assessed_at": "2026-12-01",
                "results": results,
            },
        )

    assert list_clinical_assessments(auth["id"]) == []


@pytest.mark.parametrize(
    "changes",
    [
        {"instrument": "Different Composite"},
        {"instrument_version": "2"},
        {"scoring_method": "different"},
        {"results": []},
    ],
)
def test_structured_assessment_rejects_inconsistent_updates(changes):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "Synthetic Composite",
            "score": None,
            "assessed_at": "2026-12-01",
            "instrument_version": "1",
            "scoring_method": "manual",
            "results": [
                {
                    "component_key": "component_a",
                    "numeric_value": 12,
                },
            ],
        },
    )

    assert assessment is not None

    with pytest.raises(InvalidClinicalAssessmentError):
        update_clinical_assessment(
            auth["id"],
            assessment["id"],
            changes,
        )

    assert (
        get_clinical_assessment(
            auth["id"],
            assessment["id"],
        )
        == assessment
    )


def test_registered_scalar_instrument_rejects_component_only_result():
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="requires an overall numeric score",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "BDI-II",
                "score": None,
                "assessed_at": "2026-12-01",
                "results": [
                    {
                        "component_key": "component_a",
                        "numeric_value": 12,
                    },
                ],
            },
        )


@pytest.mark.parametrize(
    ("scoring_method", "scores"),
    [
        ("raw_subscale", (10, 5, 15)),
        ("doubled_subscale", (20, 10, 30)),
    ],
)
def test_create_dass_assessment(scoring_method, scores):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "DASS-21",
            "score": None,
            "assessed_at": "2026-12-01",
            "scoring_method": scoring_method,
            "results": [
                {
                    "component_key": component,
                    "numeric_value": score,
                }
                for component, score in zip(
                    ("depression", "anxiety", "stress"),
                    scores,
                    strict=True,
                )
            ],
        },
    )

    assert assessment is not None
    assert assessment["score"] is None
    assert assessment["scoring_method"] == scoring_method
    assert len(assessment["results"]) == 3

    assert {
        result["component_key"]: result["numeric_value"]
        for result in assessment["results"]
    } == dict(
        zip(
            ("depression", "anxiety", "stress"),
            scores,
            strict=True,
        )
    )


@pytest.mark.parametrize(
    ("scoring_method", "scores"),
    [
        (None, (10, 5, 15)),
        ("unknown", (10, 5, 15)),
        ("raw_subscale", (22, 5, 15)),
        ("raw_subscale", (-1, 5, 15)),
        ("raw_subscale", (10.5, 5, 15)),
        ("doubled_subscale", (21, 10, 30)),
        ("doubled_subscale", (44, 10, 30)),
    ],
)
def test_create_dass_assessment_rejects_invalid_scoring(
    scoring_method,
    scores,
):
    auth = _create_auth()

    with pytest.raises(InvalidClinicalAssessmentError):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "DASS-21",
                "score": None,
                "assessed_at": "2026-12-01",
                "scoring_method": scoring_method,
                "results": [
                    {
                        "component_key": component,
                        "numeric_value": score,
                    }
                    for component, score in zip(
                        ("depression", "anxiety", "stress"),
                        scores,
                        strict=True,
                    )
                ],
            },
        )

    assert list_clinical_assessments(auth["id"]) == []


def test_dass_requires_all_three_subscales():
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="requires results for",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "DASS-21",
                "score": None,
                "assessed_at": "2026-12-01",
                "scoring_method": "raw_subscale",
                "results": [
                    {
                        "component_key": "depression",
                        "numeric_value": 10,
                    },
                ],
            },
        )


@pytest.mark.parametrize(
    ("instrument", "scoring_method", "component_key", "coded_value"),
    [
        (
            "MDQ",
            "documented_screening",
            "screening_result",
            "positive",
        ),
        (
            "MDQ",
            "documented_screening",
            "screening_result",
            "negative",
        ),
        (
            "C-SSRS",
            "documented_risk",
            "documented_risk_level",
            "high",
        ),
        (
            "C-SSRS",
            "documented_risk",
            "documented_risk_level",
            "not_documented",
        ),
    ],
)
def test_create_documented_categorical_assessment(
    instrument,
    scoring_method,
    component_key,
    coded_value,
):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": instrument,
            "instrument_version": "Standard" if instrument == "MDQ" else "Screener",
            "score": None,
            "assessed_at": "2026-12-01",
            "scoring_method": scoring_method,
            "results": [
                {
                    "component_key": component_key,
                    "coded_value": coded_value,
                },
            ],
        },
    )

    assert assessment is not None
    assert assessment["score"] is None
    assert assessment["results"][0]["coded_value"] == coded_value


@pytest.mark.parametrize(
    ("instrument", "scoring_method", "component_key", "coded_value"),
    [
        (
            "MDQ",
            "documented_screening",
            "screening_result",
            "unknown_result",
        ),
        (
            "C-SSRS",
            "documented_risk",
            "documented_risk_level",
            "no_risk",
        ),
    ],
)
def test_documented_categorical_assessment_rejects_unknown_values(
    instrument,
    scoring_method,
    component_key,
    coded_value,
):
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="Invalid result",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": instrument,
                "instrument_version": "Standard" if instrument == "MDQ" else "Screener",
                "score": None,
                "assessed_at": "2026-12-01",
                "scoring_method": scoring_method,
                "results": [
                    {
                        "component_key": component_key,
                        "coded_value": coded_value,
                    },
                ],
            },
        )


def test_cssrs_requires_instrument_version():
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="requires an instrument version",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "C-SSRS",
                "score": None,
                "assessed_at": "2026-12-01",
                "scoring_method": "documented_risk",
                "results": [
                    {
                        "component_key": "documented_risk_level",
                        "coded_value": "moderate",
                    },
                ],
            },
        )


@pytest.mark.parametrize(
    "name",
    ["PHQ9", "phq 9", "phq-9", "PHQ-9"],
)
def test_create_assessment_canonicalizes_registered_aliases(name):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": name,
            "score": 15,
            "assessed_at": "2026-12-01",
        },
    )

    assert assessment is not None
    assert assessment["instrument"] == "PHQ-9"
    assert assessment["score"] == 15


def test_registered_alias_cannot_bypass_score_validation():
    auth = _create_auth()

    with pytest.raises(InvalidClinicalAssessmentError):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": "PHQ9",
                "score": 28,
                "assessed_at": "2026-12-01",
            },
        )

    assert list_clinical_assessments(auth["id"]) == []


def test_create_cssrs_using_ssrs_alias():
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": "SSRS",
            "instrument_version": "Screener",
            "score": None,
            "assessed_at": "2026-12-01",
            "scoring_method": "documented_risk",
            "results": [
                {
                    "component_key": "documented_risk_level",
                    "coded_value": "moderate",
                },
            ],
        },
    )

    assert assessment is not None
    assert assessment["instrument"] == "C-SSRS"
    assert assessment["instrument_version"] == "Screener"


@pytest.mark.parametrize(
    ("instrument", "scoring_method", "component_key", "coded_value"),
    [
        (
            "MDQ",
            "documented_screening",
            "screening_result",
            "negative",
        ),
        (
            "C-SSRS",
            "documented_risk",
            "documented_risk_level",
            "moderate",
        ),
    ],
)
def test_registered_assessment_rejects_unsupported_version(
    instrument,
    scoring_method,
    component_key,
    coded_value,
):
    auth = _create_auth()

    with pytest.raises(
        InvalidClinicalAssessmentError,
        match="Unsupported instrument version",
    ):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": instrument,
                "instrument_version": "arbitrary version",
                "score": None,
                "assessed_at": "2026-12-01",
                "scoring_method": scoring_method,
                "results": [
                    {
                        "component_key": component_key,
                        "coded_value": coded_value,
                    },
                ],
            },
        )

    assert list_clinical_assessments(auth["id"]) == []


@pytest.mark.parametrize(
    ("instrument", "score"),
    [
        ("PCL-5", 40),
        ("PC-PTSD-5", 3),
    ],
)
def test_create_ptsd_assessment(instrument, score):
    auth = _create_auth()

    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": instrument,
            "score": score,
            "assessed_at": "2026-12-01",
        },
    )

    assert assessment is not None
    assert assessment["instrument"] == instrument
    assert assessment["score"] == score


@pytest.mark.parametrize(("instrument", "key", "value"), [
    ("COWS", "pulse", 4),
    ("CIWA-Ar", "orientation", 2),
    ("CIWA-B", "item_01", 3),
])
def test_withdrawal_optional_details_persist_with_total(instrument, key, value):
    auth = _create_auth()
    assessment = create_clinical_assessment(
        auth["id"],
        {
            "instrument": instrument,
            "score": 10,
            "assessed_at": "2026-12-01",
            "results": [{"component_key": key, "numeric_value": value}],
        },
    )
    assert assessment is not None
    assert assessment["score"] == 10
    assert assessment["results"] == [
        {"component_key": key, "numeric_value": value, "coded_value": None}
    ]

    corrected = update_clinical_assessment(
        auth["id"], assessment["id"], {"loc": "PHP"}
    )
    assert corrected["results"] == assessment["results"]
    assert corrected["score"] == 10


@pytest.mark.parametrize(("instrument", "score", "key", "value"), [
    ("COWS", 10, "pulse", 3),
    ("COWS", 2, "pulse", 4),
    ("CIWA-Ar", 10, "orientation", 5),
    ("CIWA-B", 10, "item_21", 1),
    ("CIWA-B", 10, "item_01", 5),
    ("PHQ-9", 10, "tremor", 1),
])
def test_withdrawal_detail_validation_rejects_invalid_results(instrument, score, key, value):
    auth = _create_auth()
    with pytest.raises(InvalidClinicalAssessmentError):
        create_clinical_assessment(
            auth["id"],
            {
                "instrument": instrument,
                "score": score,
                "assessed_at": "2026-12-01",
                "results": [{"component_key": key, "numeric_value": value}],
            },
        )


def test_complete_withdrawal_components_must_agree_with_total():
    from authstatus_api.authorizations.assessment_instruments import get_assessment_instrument

    auth = _create_auth()
    definition = get_assessment_instrument("CIWA-Ar")
    payload = {
        "instrument": "CIWA-Ar",
        "score": 10,
        "assessed_at": "2026-12-01",
        "results": [
            {"component_key": component.component_key, "numeric_value": 1}
            for component in definition.optional_components
        ],
    }
    result = create_clinical_assessment(auth["id"], payload)
    assert result["score"] == 10
    assert len(result["results"]) == 10

    with pytest.raises(InvalidClinicalAssessmentError, match="do not agree"):
        update_clinical_assessment(auth["id"], result["id"], {"score": 11})


def test_history_quality_is_recomputed_without_changing_assessment_records():
    auth_id = _create_auth()["id"]
    payload = {"instrument": "PHQ-9", "score": 0, "assessed_at": "2025-02-01"}
    first = create_clinical_assessment(auth_id, payload)
    second = create_clinical_assessment(auth_id, {**payload, "score": 2})
    assert first and second
    history = list_clinical_assessments(auth_id, include_quality=True)
    assert history and all(row["quality_issues"] for row in history)
    assert list_clinical_assessments(auth_id) == [first, second]
    update_clinical_assessment(auth_id, second["id"], {"assessed_at": "2025-02-02"})
    corrected = list_clinical_assessments(auth_id, include_quality=True)
    assert corrected and all(not row["quality_issues"] for row in corrected)



def test_assessment_before_birth_is_rejected_for_manual_and_documented_entries():
    auth = _create_auth()
    assert update_auth(auth["id"], {"date_of_birth": "2000-01-01"}) is not None
    payload = {"instrument": "PHQ-9", "score": 2, "assessed_at": "1999-12-31"}
    for document in (None, b"%PDF-1.7\nsynthetic assessment evidence"):
        with pytest.raises(InvalidClinicalAssessmentError, match="precede date of birth"):
            create_clinical_assessment(
                auth["id"], payload, pdf_bytes=document, original_filename="evidence.pdf"
            )
    assert list_clinical_assessments(auth["id"]) == []


def test_date_of_birth_correction_flags_existing_assessments_until_corrected():
    auth = _create_auth()
    assessment = create_clinical_assessment(
        auth["id"], {"instrument": "PHQ-9", "score": 2, "assessed_at": "1999-12-31"}
    )
    assert assessment is not None
    assert update_auth(auth["id"], {"date_of_birth": "2000-01-01"}) is not None
    history = list_clinical_assessments(auth["id"], include_quality=True)
    assert history[0]["quality_issues"] == ["Assessment date precedes date of birth"]
    assert list_clinical_assessments(auth["id"]) == [assessment]
    with pytest.raises(InvalidClinicalAssessmentError, match="precede date of birth"):
        update_clinical_assessment(auth["id"], assessment["id"], {"assessed_at": "1999-12-30"})
    update_clinical_assessment(auth["id"], assessment["id"], {"assessed_at": "2025-01-01"})
    assert list_clinical_assessments(auth["id"], include_quality=True)[0]["quality_issues"] == []
