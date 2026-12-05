from __future__ import annotations

import pytest

import authstatus_api.authorizations.records as records_module
from authstatus_api import crypto
from authstatus_api.authorizations.analytics import get_analytics_summary
from authstatus_api.authorizations.clinical_assessments import (
    create_clinical_assessment,
)
from authstatus_api.authorizations.events import (
    create_auth_event,
    delete_auth_event,
    get_auth_event,
    list_auth_events,
    sync_auth_timeline_fields,
    update_auth_event,
)
from authstatus_api.authorizations.loc_episodes import (
    create_auth_loc_episode,
)
from authstatus_api.authorizations.records import (
    create_auth,
    delete_auth,
    get_auth,
    list_auths,
    update_auth,
    void_auth,
)
from authstatus_api.authorizations.state import require_writable_auth
from authstatus_api.persistence.connections import get_conn
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", crypto.generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def make_payload() -> dict:
    return {
        "facility": "Facility A",
        "client_name": "John Smith",
        "member_id": "ABC123",
        "auth_number": "UM12345678",
        "group_number": "GRP456",
        "date_of_birth": "1990-01-15",
        "loc": "RTC",
        "insurance": "Test Plan",
        "insurance_phone": "555-123-4567",
        "insurance_fax": "555-987-6543",
        "submission_methods": "Fax",
        "portal_name": "",
        "fax_numbers": "555-111-2222",
        "live_call_type": "",
        "scheduled_call_at": "",
        "care_manager_enabled": True,
        "care_manager_details": "Jane CM 555-000-0000",
        "notes_links": "Internal note",
        "auth_type": "Concurrent",
        "status": "In Progress",
        "discharge_clinical_needed": False,
        "no_pa_required": False,
        "progress_made": True,
        "facility_informed": False,
        "waiting_on_clinicals": True,
        "los_requested": "7",
        "days_approved": "",
        "auth_start_date": "2026-06-25",
        "auth_end_date": "",
    }


def test_create_auth_returns_decrypted_record():
    created = create_auth(make_payload())

    assert created["id"] == 1
    assert created["client_name"] == "John Smith"
    assert created["member_id"] == "ABC123"
    assert created["auth_number"] == "UM12345678"
    assert created["group_number"] == "GRP456"
    assert created["date_of_birth"] == "1990-01-15"
    assert created["facility"] == "Facility A"
    assert created["care_manager_enabled"] is True
    assert created["progress_made"] is True
    assert created["waiting_on_clinicals"] is True


def test_create_auth_stores_selected_fields_encrypted():
    created = create_auth(make_payload())

    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM auths WHERE id = ?", (created["id"],)
        ).fetchone()

    assert row is not None
    assert row["client_name"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["member_id"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["auth_number"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["group_number"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["date_of_birth"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["insurance_phone"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["facility"] == "Facility A"
    assert row["loc"] == "RTC"


def test_create_auth_encrypts_literal_enc_prefixed_sensitive_value():
    payload = make_payload()
    payload["client_name"] = "enc:not-valid-ciphertext"

    created = create_auth(payload)

    assert created["client_name"] == "enc:not-valid-ciphertext"

    with get_conn() as conn:
        row = conn.execute(
            "SELECT client_name FROM auths WHERE id = ?",
            (created["id"],),
        ).fetchone()

    assert row is not None
    assert row["client_name"] != "enc:not-valid-ciphertext"
    assert row["client_name"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)

    fetched = get_auth(created["id"])

    assert fetched is not None
    assert fetched["client_name"] == "enc:not-valid-ciphertext"

    records = list_auths()

    assert len(records) == 1
    assert records[0]["client_name"] == "enc:not-valid-ciphertext"


def test_list_auths_returns_decrypted_records():
    create_auth(make_payload())

    records = list_auths()

    assert len(records) == 1
    assert records[0]["client_name"] == "John Smith"
    assert records[0]["member_id"] == "ABC123"
    assert records[0]["auth_number"] == "UM12345678"
    assert records[0]["group_number"] == "GRP456"
    assert records[0]["date_of_birth"] == "1990-01-15"


def test_get_auth_returns_none_for_missing_record():
    assert get_auth(999) is None


def test_delete_auth_removes_record():
    created = create_auth(make_payload())

    assert delete_auth(created["id"]) is True
    assert get_auth(created["id"]) is None


def test_delete_auth_returns_false_for_missing_record():
    assert delete_auth(999) is False


def test_update_auth_updates_selected_fields():
    created = create_auth(make_payload())

    updated = update_auth(
        created["id"],
        {
            "status": "Submitted",
            "days_approved": "4",
            "facility_informed": True,
        },
    )

    assert updated is not None
    assert updated["id"] == created["id"]
    assert updated["status"] == "Submitted"
    assert updated["days_approved"] == "4"
    assert updated["facility_informed"] is True
    assert updated["client_name"] == "John Smith"


def test_update_auth_to_approved_preserves_approved_days():
    payload = make_payload()
    payload["status"] = "Pending"
    payload["los_requested"] = "7"
    payload["days_approved"] = ""

    created = create_auth(payload)

    updated = update_auth(
        created["id"],
        {
            "status": "Approved",
            "days_approved": "5",
            "approved_days": 5,
            "requested_days": 7,
            "auth_start_date": "2026-06-25",
            "auth_end_date": "2026-06-29",
            "review_due_date": "2026-06-29",
        },
    )

    assert updated is not None
    assert updated["status"] == "Approved"
    assert updated["days_approved"] == "5"
    assert updated["approved_days"] == 5
    assert updated["requested_days"] == 7
    assert updated["auth_end_date"] == "2026-06-29"
    assert updated["review_due_date"] == "2026-06-29"

    events = list_auth_events(created["id"])

    assert events is not None

    approved_event = next(
        (
            event
            for event in events
            if event["event_type"] == "Payer Response"
            and event["outcome"] == "Approved"
        ),
        None,
    )

    assert approved_event is not None
    assert approved_event["event_date"] == "2026-06-25"
    assert approved_event["approved_days"] == 5
    assert approved_event["requested_days"] == 7
    assert approved_event["auth_end_date"] == "2026-06-29"
    assert approved_event["review_due_date"] == "2026-06-29"


def test_update_auth_encrypts_updated_sensitive_fields():
    created = create_auth(make_payload())

    updated = update_auth(
        created["id"],
        {
            "client_name": "Jane Smith",
            "auth_number": "12345-678910",
            "member_id": "XYZ789",
        },
    )

    assert updated is not None
    assert updated["client_name"] == "Jane Smith"
    assert updated["member_id"] == "XYZ789"
    assert updated["auth_number"] == "12345-678910"

    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM auths WHERE id = ?", (created["id"],)
        ).fetchone()

    assert row is not None
    assert row["client_name"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["member_id"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert "Jane Smith" not in row["client_name"]
    assert "XYZ789" not in row["member_id"]
    assert row["auth_number"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert "12345-678910" not in row["auth_number"]


def test_update_auth_tracks_denial_p2p_appeal_and_retro_pipeline_fields():
    created = create_auth(make_payload())

    updated = update_auth(
        created["id"],
        {
            "status": "Denied",
            "denial_reason_category": "Medical Necessity",
            "denial_reason_notes": "Payer says RTC criteria not met.",
            "denial_prevention_notes": "Document Dimension 3 risks earlier.",
            "denied_days": 3,
            "denial_date": "2026-06-27",
            "denial_through_date": "2026-06-30",
            "denial_level_of_care": "RTC",
            "denial_source": "Concurrent",
            "p2p_requested": True,
            "p2p_scheduled_at": "2026-06-28T10:30",
            "p2p_deadline": "2026-06-28",
            "p2p_outcome": "Pending",
            "p2p_reviewer": "Medical Director",
            "p2p_notes": "P2P requested by facility UR.",
            "appeal_submitted": True,
            "appeal_deadline": "2026-07-02",
            "appeal_outcome": "Pending",
            "appeal_notes": "Expedited appeal planned.",
            "retro_requested": True,
            "retro_deadline": "2026-07-05",
            "retro_decided_at": "2026-07-04T15:30:00+00:00",
            "retro_outcome": "Approved",
            "retro_notes": "Retro auth needed for gap days.",
            "retro_reviewed_from": "2026-06-20",
            "retro_reviewed_to": "2026-06-23",
            "retro_reviewed_loc": "RTC",
            "retro_reason": "Authorization was not obtained before service.",
        },
    )

    assert updated is not None
    assert updated["status"] == "Approved"
    assert updated["denial_reason_category"] == "Medical Necessity"
    assert updated["denial_reason_notes"] == "Payer says RTC criteria not met."
    assert updated["denial_prevention_notes"] == "Document Dimension 3 risks earlier."
    assert updated["denied_days"] == 3
    assert updated["denial_date"] == "2026-06-27"
    assert updated["denial_through_date"] == "2026-06-30"
    assert updated["denial_level_of_care"] == "RTC"
    assert updated["denial_source"] == "Concurrent"
    assert updated["p2p_requested"] is True
    assert updated["p2p_scheduled_at"] == "2026-06-28T10:30"
    assert updated["p2p_deadline"] == "2026-06-28"
    assert updated["p2p_outcome"] == "Pending"
    assert updated["p2p_reviewer"] == "Medical Director"
    assert updated["p2p_notes"] == "P2P requested by facility UR."
    assert updated["appeal_submitted"] is True
    assert updated["appeal_deadline"] == "2026-07-02"
    assert updated["appeal_outcome"] == "Pending"
    assert updated["appeal_notes"] == "Expedited appeal planned."
    assert updated["retro_requested"] is True
    assert updated["retro_deadline"] == "2026-07-05"
    assert updated["retro_decided_at"] == "2026-07-04T15:30:00+00:00"
    assert updated["retro_outcome"] == "Approved"
    assert updated["retro_notes"] == "Retro auth needed for gap days."
    assert updated["retro_reviewed_from"] == "2026-06-20"
    assert updated["retro_reviewed_to"] == "2026-06-23"
    assert updated["retro_reviewed_loc"] == "RTC"
    assert updated["retro_reason"] == "Authorization was not obtained before service."

    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM auths WHERE id = ?", (created["id"],)
        ).fetchone()

    assert row is not None
    assert row["denial_reason_notes"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["denial_prevention_notes"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["p2p_reviewer"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["p2p_notes"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["appeal_notes"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert row["retro_notes"].startswith(crypto.ENCRYPTED_TEXT_PREFIX)
    assert "Payer says RTC criteria not met." not in row["denial_reason_notes"]
    assert "P2P requested by facility UR." not in row["p2p_notes"]
    events = list_auth_events(created["id"])

    assert events is not None

    denial_event = next(
        (
            event
            for event in events
            if event["event_type"] == "Payer Response" and event["outcome"] == "Denied"
        ),
        None,
    )

    assert denial_event is not None
    assert denial_event["event_date"] == "2026-06-27"
    assert "Denial details recorded." in denial_event["notes"]
    assert "Reason category: Medical Necessity." in denial_event["notes"]
    assert "Source: Concurrent." in denial_event["notes"]
    assert "Denied LOC: RTC." in denial_event["notes"]
    assert "Denied through: 2026-06-30." in denial_event["notes"]
    assert "Reason notes: Payer says RTC criteria not met." in denial_event["notes"]

    p2p_event = next(
        (event for event in events if event["event_type"] == "Peer Review"),
        None,
    )

    assert p2p_event is not None
    assert p2p_event["event_date"] == "2026-06-28"
    assert p2p_event["outcome"] == "Pending"
    assert p2p_event["review_due_date"] == "2026-06-28"
    assert "P2P details recorded." in p2p_event["notes"]
    assert "Scheduled at: 2026-06-28T10:30." in p2p_event["notes"]
    assert "Deadline: 2026-06-28." in p2p_event["notes"]
    assert "Reviewer: Medical Director." in p2p_event["notes"]
    assert "Notes: P2P requested by facility UR." in p2p_event["notes"]

    appeal_event = next(
        (event for event in events if event["event_type"] == "Appeal"),
        None,
    )

    assert appeal_event is not None
    assert appeal_event["event_date"] == "2026-07-02"
    assert appeal_event["outcome"] == "Pending"
    assert appeal_event["review_due_date"] == "2026-07-02"
    assert "Appeal details recorded." in appeal_event["notes"]
    assert "Deadline: 2026-07-02." in appeal_event["notes"]
    assert "Notes: Expedited appeal planned." in appeal_event["notes"]

    retro_event = next(
        (event for event in events if event["event_type"] == "Retro Auth"),
        None,
    )

    assert retro_event is not None
    assert retro_event["event_date"] == "2026-07-04"
    assert retro_event["outcome"] == "Approved"
    assert retro_event["review_due_date"] == "2026-07-05"
    assert "Retro auth details recorded." in retro_event["notes"]
    assert "Deadline: 2026-07-05." in retro_event["notes"]
    assert "Notes: Retro auth needed for gap days." in retro_event["notes"]


def test_update_auth_clears_follow_up_timeline_events_when_details_are_removed():
    created = create_auth(make_payload())

    update_auth(
        created["id"],
        {
            "status": "Denied",
            "denial_reason_category": "Medical Necessity",
            "denial_reason_notes": "Payer says RTC criteria not met.",
            "denial_date": "2026-06-27",
            "denial_through_date": "2026-06-30",
            "denial_level_of_care": "RTC",
            "denial_source": "Concurrent",
            "p2p_requested": True,
            "p2p_scheduled_at": "2026-06-28T10:30",
            "p2p_deadline": "2026-06-28",
            "p2p_outcome": "Pending",
            "p2p_reviewer": "Medical Director",
            "p2p_notes": "P2P requested by facility UR.",
            "appeal_submitted": True,
            "appeal_deadline": "2026-07-02",
            "appeal_outcome": "Pending",
            "appeal_notes": "Expedited appeal planned.",
            "retro_requested": True,
            "retro_deadline": "2026-07-05",
            "retro_outcome": "Pending",
            "retro_notes": "Retro auth needed for gap days.",
        },
    )

    update_auth(
        created["id"],
        {
            "status": "In Progress",
            "denial_reason_category": "",
            "denial_reason_notes": "",
            "denial_prevention_notes": "",
            "denied_days": 0,
            "denial_date": "",
            "denial_through_date": "",
            "denial_level_of_care": "",
            "denial_source": "",
            "p2p_requested": False,
            "p2p_scheduled_at": "",
            "p2p_deadline": "",
            "p2p_outcome": "",
            "p2p_reviewer": "",
            "p2p_notes": "",
            "appeal_submitted": False,
            "appeal_deadline": "",
            "appeal_outcome": "",
            "appeal_notes": "",
            "retro_requested": False,
            "retro_deadline": "",
            "retro_outcome": "",
            "retro_notes": "",
        },
    )

    events = list_auth_events(created["id"])

    assert events is not None
    assert not any(
        event["event_type"] == "Payer Response" and event["outcome"] == "Denied"
        for event in events
    )
    assert not any(event["event_type"] == "Peer Review" for event in events)
    assert not any(event["event_type"] == "Appeal" for event in events)
    assert not any(event["event_type"] == "Retro Auth" for event in events)


def test_update_auth_returns_none_for_missing_record():
    assert update_auth(999, {"status": "Submitted"}) is None


def test_update_auth_with_empty_payload_returns_existing_record():
    created = create_auth(make_payload())

    updated = update_auth(created["id"], {})

    assert updated is not None
    assert updated["id"] == created["id"]
    assert updated["client_name"] == "John Smith"


def test_create_auth_event_returns_decrypted_record():
    created = create_auth(make_payload())

    event = create_auth_event(
        created["id"],
        {
            "event_type": "Request Submitted",
            "event_date": "2026-06-26",
            "event_time": "",
            "outcome": "",
            "notes": "Submitted concurrent review through portal.",
        },
    )

    assert event is not None
    assert event["auth_id"] == created["id"]
    assert event["event_type"] == "Request Submitted"
    assert event["event_date"] == "2026-06-26"
    assert event["event_time"] == ""
    assert event["outcome"] == ""
    assert event["notes"] == "Submitted concurrent review through portal."


def test_terminal_timeline_event_clears_review_due_date():
    created = create_auth(make_payload())

    create_auth_event(
        created["id"],
        {
            "event_type": "Continued Stay",
            "event_date": "2026-06-25",
            "event_time": "",
            "outcome": "Approved",
            "notes": "",
            "requested_days": 7,
            "approved_days": 4,
            "auth_start_date": "2026-06-25",
            "auth_end_date": "2026-06-28",
            "review_due_date": "2026-06-28",
        },
    )

    reviewed = get_auth(created["id"])
    assert reviewed is not None
    assert reviewed["status"] == "Approved"
    assert reviewed["review_due_date"] == "2026-06-28"

    create_auth_event(
        created["id"],
        {
            "event_type": "Discharge",
            "event_date": "2026-06-29",
            "event_time": "",
            "outcome": "Discharged",
            "notes": "",
            "requested_days": 0,
            "approved_days": 0,
            "auth_start_date": "",
            "auth_end_date": "",
            "review_due_date": "",
        },
    )

    discharged = get_auth(created["id"])
    assert discharged is not None
    assert discharged["status"] == "Discharged"
    assert discharged["review_due_date"] == ""


def test_create_auth_event_returns_none_for_missing_auth():
    event = create_auth_event(
        999,
        {
            "event_type": "Request Submitted",
            "event_date": "2026-06-26",
            "event_time": "",
            "outcome": "",
            "notes": "",
        },
    )

    assert event is None


def test_list_auth_events_returns_events_for_auth_only():
    first_auth = create_auth(make_payload())

    second_payload = make_payload()
    second_payload["client_name"] = "Jane Smith"
    second_auth = create_auth(second_payload)

    first_event = create_auth_event(
        first_auth["id"],
        {
            "event_type": "Request Submitted",
            "event_date": "2026-06-26",
            "event_time": "",
            "outcome": "",
            "notes": "First auth event.",
        },
    )
    create_auth_event(
        second_auth["id"],
        {
            "event_type": "Approved",
            "event_date": "2026-06-27",
            "event_time": "",
            "outcome": "Approved",
            "notes": "Second auth event.",
        },
    )

    assert first_event is not None

    events = list_auth_events(first_auth["id"])

    assert events is not None
    assert len(events) == 2
    assert {event["id"] for event in events} == {1, first_event["id"]}
    assert all(event["auth_id"] == first_auth["id"] for event in events)
    assert any(event["notes"] == "First auth event." for event in events)
    assert any(
        event["notes"] == "Initial authorization created from auth entry."
        for event in events
    )


def test_update_auth_event_updates_selected_fields():
    created = create_auth(make_payload())
    event = create_auth_event(
        created["id"],
        {
            "event_type": "Denied",
            "event_date": "2026-06-27",
            "event_time": "12:30",
            "outcome": "Denied",
            "notes": "Denied as not medically necessary.",
        },
    )

    assert event is not None

    updated = update_auth_event(
        created["id"],
        event["id"],
        {
            "event_type": "Peer Review Scheduled",
            "event_date": "2026-06-28",
            "notes": "Peer review scheduled with medical director.",
        },
    )

    assert updated is not None
    assert updated["id"] == event["id"]
    assert updated["event_type"] == "Peer Review Scheduled"
    assert updated["event_date"] == "2026-06-28"
    assert updated["event_time"] == "12:30"
    assert updated["outcome"] == "Denied"
    assert updated["notes"] == "Peer review scheduled with medical director."


def test_update_auth_event_returns_none_for_missing_event():
    created = create_auth(make_payload())

    updated = update_auth_event(
        created["id"],
        999,
        {
            "event_type": "Approved",
        },
    )

    assert updated is None


def test_delete_auth_event_removes_event():
    created = create_auth(make_payload())
    event = create_auth_event(
        created["id"],
        {
            "event_type": "Request Submitted",
            "event_date": "2026-06-26",
            "event_time": "",
            "outcome": "",
            "notes": "",
        },
    )

    assert event is not None
    assert delete_auth_event(created["id"], event["id"]) is True
    assert get_auth_event(created["id"], event["id"]) is None


def test_delete_auth_event_returns_false_for_missing_event():
    created = create_auth(make_payload())

    assert delete_auth_event(created["id"], 999) is False


def test_get_analytics_summary_counts_records():
    first_payload = make_payload()
    second_payload = make_payload()
    second_payload["client_name"] = "Jane Smith"
    second_payload["member_id"] = "XYZ789"
    second_payload["loc"] = "PHP"
    second_payload["auth_type"] = "Initial"
    second_payload["status"] = "Submitted"
    second_payload["no_pa_required"] = True
    second_payload["waiting_on_clinicals"] = False

    create_auth(first_payload)
    create_auth(second_payload)

    summary = get_analytics_summary()

    assert summary == {
        "total_auths": 2,
        "by_status": {
            "Pending": 2,
        },
        "by_loc": {
            "RTC": 1,
            "PHP": 1,
        },
        "by_auth_type": {
            "Concurrent": 1,
            "Initial": 1,
        },
        "no_pa_required": 1,
        "waiting_on_clinicals": 1,
    }


def test_analytics_summary_does_not_decrypt_unused_identity_fields(monkeypatch):
    create_auth(make_payload())

    def unexpected_decryption(_value):
        pytest.fail("Analytics summary must not decrypt identity fields.")

    monkeypatch.setattr(crypto, "decrypt_text", unexpected_decryption)

    summary = get_analytics_summary()

    assert summary["total_auths"] == 1
    assert summary["by_loc"] == {"RTC": 1}
    assert summary["waiting_on_clinicals"] == 1


@pytest.mark.parametrize(
    ("prefix", "flag", "event_type", "outcome"),
    [
        ("p2p", "p2p_requested", "Peer Review", "Overturned"),
        ("appeal", "appeal_submitted", "Appeal", "Overturned"),
        ("retro", "retro_requested", "Retro Auth", "Approved"),
    ],
)
def test_follow_up_lifecycle_preserves_authorization_values(
    prefix, flag, event_type, outcome
):
    core = {
        "requested_days": 5,
        "approved_days": 0,
        "denied_days": 5,
        "auth_start_date": "2026-09-01",
        "auth_end_date": "2026-09-05",
        "review_due_date": "2026-09-06",
    }

    created = create_auth(make_payload() | core | {"status": "Denied"})

    assert created is not None

    auth_id = created["id"]

    for follow_up_outcome in ("Pending", outcome):
        updated = update_auth(
            auth_id,
            {
                flag: True,
                f"{prefix}_deadline": "2026-09-10",
                f"{prefix}_outcome": follow_up_outcome,
            },
        )

        assert updated is not None
        assert {key: updated[key] for key in core} == core

    assert updated["status"] == "Approved"

    note = create_auth_event(
        auth_id,
        {
            "event_type": "Note",
            "event_date": "2026-09-11",
            "notes": "Follow-up recorded.",
        },
    )

    assert note is not None

    stored = get_auth(auth_id)

    assert stored is not None
    assert {key: stored[key] for key in core} == core

    delete_auth_event(auth_id, note["id"])

    stored = get_auth(auth_id)

    assert stored is not None
    assert {key: stored[key] for key in core} == core

    events = list_auth_events(auth_id)

    assert events is not None

    follow_up = next(event for event in events if event["event_type"] == event_type)

    assert follow_up["review_due_date"] == "2026-09-10"

    cleared = update_auth(
        auth_id,
        {
            flag: False,
            f"{prefix}_deadline": "",
            f"{prefix}_outcome": "",
        },
    )

    assert cleared is not None
    assert {key: cleared[key] for key in core} == core
    assert cleared["status"] == "Denied"

    events = list_auth_events(auth_id)

    assert events is not None
    assert all(event["event_type"] != event_type for event in events)


def test_authorization_void_columns_preserve_original_status():
    created = create_auth(make_payload())
    auth_id = created["id"]

    with get_conn() as conn:
        columns = {
            row["name"] for row in conn.execute("PRAGMA table_info(auths)").fetchall()
        }

        row = conn.execute(
            """
            SELECT status, is_voided, voided_at,
                   voided_by_user_id, void_reason
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    assert {
        "is_voided",
        "voided_at",
        "voided_by_user_id",
        "void_reason",
    }.issubset(columns)

    assert row is not None
    assert row["status"] == "Pending"
    assert row["is_voided"] == 0
    assert row["voided_at"] is None
    assert row["voided_by_user_id"] is None
    assert row["void_reason"] is None


def test_void_auth_preserves_original_status_and_history():
    created = create_auth(make_payload())
    auth_id = created["id"]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT status, is_voided, voided_at,
                   voided_by_user_id, void_reason
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    assert row is not None
    assert row["status"] == created["status"]
    assert row["is_voided"] == 1
    assert row["voided_at"] is not None
    assert row["voided_by_user_id"] == 1
    assert row["void_reason"] == "Duplicate authorization"
    assert get_auth(auth_id) is not None


def test_void_auth_rejects_second_void():
    created = create_auth(make_payload())

    assert void_auth(
        created["id"],
        user_id=1,
        reason="Entered in error",
    )

    assert not void_auth(
        created["id"],
        user_id=1,
        reason="Second attempt",
    )


def test_void_auth_requires_valid_reason():
    created = create_auth(make_payload())

    with pytest.raises(ValueError, match="void reason"):
        void_auth(
            created["id"],
            user_id=1,
            reason="  ",
        )

    with get_conn() as conn:
        row = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (created["id"],),
        ).fetchone()

    assert row is not None
    assert row["is_voided"] == 0


def test_void_auth_rolls_back_when_audit_fails():
    created = create_auth(make_payload())

    def fail_audit(conn):
        raise RuntimeError("Synthetic audit failure")

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        void_auth(
            created["id"],
            user_id=1,
            reason="Duplicate authorization",
            before_commit=fail_audit,
        )

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT is_voided, voided_at,
                   voided_by_user_id, void_reason
            FROM auths
            WHERE id = ?
            """,
            (created["id"],),
        ).fetchone()

    assert row is not None
    assert row["is_voided"] == 0
    assert row["voided_at"] is None
    assert row["voided_by_user_id"] is None
    assert row["void_reason"] is None


def test_update_auth_rejects_voided_record_after_stale_read(monkeypatch):
    created = create_auth(make_payload())
    auth_id = created["id"]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    original_get_auth = records_module.get_auth

    def stale_get_auth(requested_id):
        record = original_get_auth(requested_id)

        if record is not None:
            record = dict(record)
            record["is_voided"] = False

        return record

    monkeypatch.setattr(
        records_module,
        "get_auth",
        stale_get_auth,
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        update_auth(
            auth_id,
            {"status": "Approved"},
        )

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT status, is_voided
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    assert row is not None
    assert row["status"] == created["status"]
    assert row["is_voided"] == 1


def test_timeline_sync_does_not_modify_voided_authorization():
    created = create_auth(make_payload())
    auth_id = created["id"]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    with get_conn() as conn:
        before = conn.execute(
            """
            SELECT status, updated_at, is_voided
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    sync_auth_timeline_fields(auth_id)

    with get_conn() as conn:
        after = conn.execute(
            """
            SELECT status, updated_at, is_voided
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    assert before is not None
    assert after is not None
    assert dict(after) == dict(before)


def test_voided_auth_rejects_event_creation():
    created = create_auth(make_payload())
    auth_id = created["id"]

    with get_conn() as conn:
        initial_event_count = conn.execute(
            "SELECT COUNT(*) FROM auth_events WHERE auth_id = ?",
            (auth_id,),
        ).fetchone()[0]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        create_auth_event(
            auth_id,
            {
                "event_type": "Status Update",
                "event_date": "2026-10-19",
                "outcome": "Approved",
            },
        )

    with get_conn() as conn:
        events = conn.execute(
            """
            SELECT COUNT(*) AS total
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["total"]

        row = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert row["is_voided"] == 1
    assert events == initial_event_count


def test_auth_event_and_timeline_roll_back_when_audit_fails():
    created = create_auth(make_payload())
    auth_id = created["id"]

    with get_conn() as conn:
        before = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

        initial_event_count = conn.execute(
            "SELECT COUNT(*) FROM auth_events WHERE auth_id = ?",
            (auth_id,),
        ).fetchone()[0]

    def fail_audit(conn, event):
        raise RuntimeError("Synthetic audit failure")

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        create_auth_event(
            auth_id,
            {
                "event_type": "Status Update",
                "event_date": "2026-10-19",
                "outcome": "Approved",
            },
            before_commit=fail_audit,
        )

    with get_conn() as conn:
        after = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

        count = conn.execute(
            """
            SELECT COUNT(*) AS total
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["total"]

    assert after == before
    assert count == initial_event_count


def test_voided_auth_rejects_event_update():
    created = create_auth(make_payload())
    auth_id = created["id"]

    event = create_auth_event(
        auth_id,
        {
            "event_type": "Note",
            "event_date": "2026-10-19",
            "notes": "Original note",
        },
    )
    assert event is not None

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        update_auth_event(
            auth_id,
            event["id"],
            {"notes": "Modified note"},
        )

    stored = get_auth_event(auth_id, event["id"])
    assert stored is not None
    assert stored["notes"] == "Original note"


def test_voided_auth_rejects_event_deletion():
    created = create_auth(make_payload())
    auth_id = created["id"]

    event = create_auth_event(
        auth_id,
        {
            "event_type": "Note",
            "event_date": "2026-10-19",
            "notes": "Preserve this note",
        },
    )
    assert event is not None

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Entered in error",
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        delete_auth_event(auth_id, event["id"])

    assert get_auth_event(auth_id, event["id"]) is not None


def test_event_update_rolls_back_when_audit_fails():
    created = create_auth(make_payload())
    auth_id = created["id"]

    event = create_auth_event(
        auth_id,
        {
            "event_type": "Note",
            "event_date": "2026-10-19",
            "notes": "Original note",
        },
    )
    assert event is not None

    with get_conn() as conn:
        before = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

    def fail_audit(conn, updated_event):
        raise RuntimeError("Synthetic audit failure")

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        update_auth_event(
            auth_id,
            event["id"],
            {"notes": "Modified note"},
            before_commit=fail_audit,
        )

    stored = get_auth_event(auth_id, event["id"])

    with get_conn() as conn:
        after = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

    assert stored is not None
    assert stored["notes"] == "Original note"
    assert after == before


def test_event_deletion_rolls_back_when_audit_fails():
    created = create_auth(make_payload())
    auth_id = created["id"]

    event = create_auth_event(
        auth_id,
        {
            "event_type": "Note",
            "event_date": "2026-10-19",
            "notes": "Preserve this note",
        },
    )
    assert event is not None

    with get_conn() as conn:
        before = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

    def fail_audit(conn):
        raise RuntimeError("Synthetic audit failure")

    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        delete_auth_event(
            auth_id,
            event["id"],
            before_commit=fail_audit,
        )

    stored = get_auth_event(auth_id, event["id"])

    with get_conn() as conn:
        after = dict(
            conn.execute(
                """
                SELECT status, updated_at
                FROM auths
                WHERE id = ?
                """,
                (auth_id,),
            ).fetchone()
        )

    assert stored is not None
    assert stored["notes"] == "Preserve this note"
    assert after == before


def test_writable_auth_guard_rejects_voided_authorization():
    created = create_auth(make_payload())
    auth_id = created["id"]

    with get_conn() as conn:
        assert require_writable_auth(conn, auth_id)

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Duplicate authorization",
    )

    with get_conn() as conn:
        with pytest.raises(
            ValueError,
            match="Voided authorizations cannot be modified",
        ):
            require_writable_auth(conn, auth_id)


def test_writable_auth_guard_returns_false_for_missing_authorization():
    created = create_auth(make_payload())

    with get_conn() as conn:
        assert require_writable_auth(conn, created["id"] + 1) is False


def test_voided_authorization_rejects_new_loc_episode():
    created = create_auth(make_payload())
    auth_id = created["id"]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Entered in error",
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        create_auth_loc_episode(
            auth_id,
            {
                "loc": "RTC",
                "started_at": "2026-10-19T08:00:00+00:00",
            },
        )

    with get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM auth_loc_episodes WHERE auth_id = ?",
            (auth_id,),
        ).fetchone()[0]

    assert count == 0


def test_voided_authorization_rejects_new_clinical_assessment():
    created = create_auth(make_payload())
    auth_id = created["id"]

    assert void_auth(
        auth_id,
        user_id=1,
        reason="Entered in error",
    )

    with pytest.raises(
        ValueError,
        match="Voided authorizations cannot be modified",
    ):
        create_clinical_assessment(
            auth_id,
            {
                "instrument": "CIWA-Ar",
                "score": 12,
                "assessed_at": "2026-10-19T08:00:00+00:00",
                "loc": "RTC",
            },
        )

    with get_conn() as conn:
        count = conn.execute(
            "SELECT COUNT(*) FROM clinical_assessments WHERE auth_id = ?",
            (auth_id,),
        ).fetchone()[0]

    assert count == 0


def test_analytics_excludes_voided_authorizations_and_restores_counts():
    first = create_auth(make_payload())

    second_payload = make_payload()
    second_payload["client_name"] = "Jane Smith"
    second = create_auth(second_payload)

    assert get_analytics_summary()["total_auths"] == 2

    assert void_auth(
        first["id"],
        user_id=1,
        reason="Duplicate authorization",
    )

    summary = get_analytics_summary()
    assert summary["total_auths"] == 1
    assert summary["by_loc"] == {"RTC": 1}

    voided_record = get_auth(first["id"])
    assert voided_record is not None
    assert voided_record["is_voided"] is True

    with get_conn() as conn:
        history_count = conn.execute(
            "SELECT COUNT(*) FROM auth_events WHERE auth_id = ?",
            (first["id"],),
        ).fetchone()[0]

    assert history_count >= 1

    active_record = get_auth(second["id"])
    assert active_record is not None
    assert active_record["is_voided"] is False
