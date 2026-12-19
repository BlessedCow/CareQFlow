from __future__ import annotations

import json

import pyotp
import pytest
from fastapi.testclient import TestClient

from authstatus_api.crypto import ENCRYPTED_TEXT_PREFIX, generate_encryption_key
from authstatus_api.governance.repository import (
    create_governance_attestation,
    is_governance_attestation_current,
)
from authstatus_api.main import create_app
from authstatus_api.persistence.connections import get_conn
from authstatus_api.routers import auths as auths_router
from authstatus_api.security.mfa import (
    enable_user_mfa,
    generate_totp_secret,
    store_user_mfa_secret,
)
from authstatus_api.security.users import create_user, get_user_by_username
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    monkeypatch.setenv("AUTHSTATUS_APP_ENVIRONMENT", "test")
    monkeypatch.setenv("AUTHSTATUS_SESSION_COOKIE_SECURE", "false")
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


@pytest.fixture
def auth_headers(client):
    create_user(
        "ur@example.com",
        "correct horse battery staple",
        role="UR",
    )

    response = client.post(
        "/api/security/login",
        json={
            "username": "ur@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert response.status_code == 200

    assert client.cookies.get("carequeue_session")

    csrf_token = client.cookies.get("carequeue_csrf")

    assert csrf_token

    if not is_governance_attestation_current():
        user = get_user_by_username("ur@example.com")

        assert user is not None

        create_governance_attestation(
            organization_name="Test Facility",
            deployment_mode="self_hosted",
            accepted_by_user_id=user["id"],
            app_version=get_settings().app_version,
        )

    return {
        "X-CSRF-Token": csrf_token,
    }


@pytest.fixture
def client():
    with TestClient(
        create_app(),
        client=("127.0.0.1", 50000),
    ) as test_client:
        yield test_client


def make_payload() -> dict:
    return {
        "facility": "Facility A",
        "client_name": "John Smith",
        "member_id": "ABC123",
        "auth_number": "AUTH-789",
        "group_number": "GRP456",
        "date_of_birth": "1990-01-15",
        "loc": "RTC",
        "insurance": "Test Plan",
        "insurance_plan": "Gold PPO 250",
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


def test_create_auth_endpoint_returns_decrypted_record(client, auth_headers):
    response = client.post("/api/auths", json=make_payload(), headers=auth_headers)

    assert response.status_code == 201

    data = response.json()

    assert data["id"] == 1
    assert data["client_name"] == "John Smith"
    assert data["member_id"] == "ABC123"
    assert data["auth_number"] == "AUTH-789"
    assert data["group_number"] == "GRP456"
    assert data["date_of_birth"] == "1990-01-15"
    assert data["facility"] == "Facility A"
    assert data["insurance_plan"] == "Gold PPO 250"
    assert data["care_manager_enabled"] is True
    assert data["progress_made"] is True
    assert data["waiting_on_clinicals"] is True


def test_create_auth_endpoint_stores_selected_fields_encrypted(client, auth_headers):
    response = client.post("/api/auths", json=make_payload(), headers=auth_headers)

    assert response.status_code == 201

    with get_conn() as conn:
        row = conn.execute("SELECT * FROM auths WHERE id = 1").fetchone()

    assert row is not None
    assert row["client_name"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["member_id"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["auth_number"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["group_number"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["date_of_birth"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["insurance_phone"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["insurance_fax"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["fax_numbers"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["facility"] == "Facility A"
    assert row["loc"] == "RTC"
    assert row["insurance_plan"] == "Gold PPO 250"


def test_create_auth_endpoint_accepts_literal_enc_prefixed_sensitive_value(
    client,
    auth_headers,
):
    payload = make_payload()
    payload["client_name"] = "enc:not-valid-ciphertext"

    create_response = client.post(
        "/api/auths",
        json=payload,
        headers=auth_headers,
    )

    assert create_response.status_code == 201
    assert create_response.json()["client_name"] == "enc:not-valid-ciphertext"

    with get_conn() as conn:
        row = conn.execute("SELECT client_name FROM auths WHERE id = 1").fetchone()

    assert row is not None
    assert row["client_name"] != "enc:not-valid-ciphertext"
    assert row["client_name"].startswith(ENCRYPTED_TEXT_PREFIX)

    get_response = client.get(
        "/api/auths/1",
        headers=auth_headers,
    )

    assert get_response.status_code == 200
    assert get_response.json()["client_name"] == "enc:not-valid-ciphertext"

    list_response = client.get(
        "/api/auths",
        headers=auth_headers,
    )

    assert list_response.status_code == 200

    records = list_response.json()["auths"]

    assert len(records) == 1
    assert records[0]["client_name"] == "enc:not-valid-ciphertext"


def test_list_auths_endpoint_returns_decrypted_records(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.get("/api/auths", headers=auth_headers)

    assert response.status_code == 200

    data = response.json()

    assert len(data["auths"]) == 1
    assert data["auths"][0]["client_name"] == "John Smith"
    assert data["auths"][0]["member_id"] == "ABC123"
    assert data["auths"][0]["auth_number"] == "AUTH-789"
    assert data["auths"][0]["group_number"] == "GRP456"
    assert data["auths"][0]["date_of_birth"] == "1990-01-15"


def test_get_auth_endpoint_returns_decrypted_record(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.get("/api/auths/1", headers=auth_headers)

    assert response.status_code == 200

    data = response.json()

    assert data["id"] == 1
    assert data["client_name"] == "John Smith"
    assert data["member_id"] == "ABC123"


def test_get_auth_endpoint_returns_404_for_missing_record(client, auth_headers):
    response = client.get("/api/auths/999", headers=auth_headers)

    assert response.status_code == 404
    assert response.json() == {"detail": "Auth record not found."}


def test_ur_cannot_delete_auth(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    response = client.delete(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Operation not permitted for this role.",
    }

    get_response = client.get(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )

    assert get_response.status_code == 200


def test_ur_cannot_delete_missing_auth(client, auth_headers):
    response = client.delete(
        "/api/auths/999",
        headers=auth_headers,
    )

    assert response.status_code == 403


def test_create_auth_endpoint_rejects_unknown_fields(client, auth_headers):
    payload = make_payload()
    payload["unexpected_field"] = "not allowed"

    response = client.post("/api/auths", json=payload, headers=auth_headers)

    assert response.status_code == 422


def test_list_auths_endpoint_returns_existing_records_with_null_pipeline_fields(
    client,
    auth_headers,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    with get_conn() as conn:
        conn.execute("""
            UPDATE auths
            SET
                denial_reason_category = NULL,
                denial_reason_notes = NULL,
                denial_prevention_notes = NULL,
                denial_date = NULL,
                denial_level_of_care = NULL,
                denial_source = NULL,
                p2p_scheduled_at = NULL,
                p2p_deadline = NULL,
                p2p_outcome = NULL,
                p2p_reviewer = NULL,
                p2p_notes = NULL,
                appeal_deadline = NULL,
                appeal_outcome = NULL,
                appeal_notes = NULL,
                retro_deadline = NULL,
                retro_outcome = NULL,
                retro_notes = NULL
            WHERE id = 1
            """)

    response = client.get("/api/auths", headers=auth_headers)

    assert response.status_code == 200

    auth = response.json()["auths"][0]

    assert auth["denial_reason_category"] == ""
    assert auth["denial_reason_notes"] == ""
    assert auth["denial_prevention_notes"] == ""
    assert auth["denial_date"] == ""
    assert auth["denial_through_date"] == ""
    assert auth["denial_level_of_care"] == ""
    assert auth["denial_source"] == ""
    assert auth["p2p_scheduled_at"] == ""
    assert auth["p2p_deadline"] == ""
    assert auth["p2p_outcome"] == ""
    assert auth["p2p_reviewer"] == ""
    assert auth["p2p_notes"] == ""
    assert auth["appeal_deadline"] == ""
    assert auth["appeal_outcome"] == ""
    assert auth["appeal_notes"] == ""
    assert auth["retro_deadline"] == ""
    assert auth["retro_outcome"] == ""
    assert auth["retro_notes"] == ""


def test_validation_error_response_does_not_echo_request_payload(
    client,
    auth_headers,
):
    payload = make_payload()
    payload["unexpected_field"] = "John Smith ABC123 should not be echoed"

    response = client.post("/api/auths", json=payload, headers=auth_headers)

    assert response.status_code == 422
    assert response.json() == {"detail": "Invalid request."}
    assert "John Smith" not in response.text
    assert "ABC123" not in response.text


def test_internal_error_response_does_not_expose_exception_message(
    monkeypatch,
):
    def fail_list_auths() -> list[dict]:
        raise RuntimeError("John Smith ABC123 internal failure")

    monkeypatch.setattr(auths_router, "list_auths", fail_list_auths)

    with TestClient(create_app(), raise_server_exceptions=False) as safe_client:
        create_user(
            "ur@example.com",
            "correct horse battery staple",
            role="UR",
        )

        login_response = safe_client.post(
            "/api/security/login",
            json={
                "username": "ur@example.com",
                "password": "correct horse battery staple",
            },
        )

        assert login_response.status_code == 200

        response = safe_client.get("/api/auths")

    assert response.status_code == 500
    assert response.json() == {"detail": "An unexpected error occurred."}
    assert "John Smith" not in response.text
    assert "ABC123" not in response.text
    assert "internal failure" not in response.text


def test_patch_auth_endpoint_updates_selected_fields(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.patch(
        "/api/auths/1",
        json={
            "status": "Submitted",
            "days_approved": "4",
            "facility_informed": True,
            "insurance_plan": "Platinum PPO 500",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    data = response.json()

    assert data["id"] == 1
    assert data["status"] == "Submitted"
    assert data["days_approved"] == "4"
    assert data["facility_informed"] is True
    assert data["insurance_plan"] == "Platinum PPO 500"
    assert data["client_name"] == "John Smith"


def test_patch_auth_endpoint_encrypts_updated_sensitive_fields(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.patch(
        "/api/auths/1",
        json={
            "client_name": "Jane Smith",
            "member_id": "XYZ789",
            "auth_number": "AUTH-999",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    data = response.json()

    assert data["client_name"] == "Jane Smith"
    assert data["member_id"] == "XYZ789"
    assert data["auth_number"] == "AUTH-999"

    with get_conn() as conn:
        row = conn.execute("SELECT * FROM auths WHERE id = 1").fetchone()

    assert row is not None
    assert row["client_name"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["member_id"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert "Jane Smith" not in row["client_name"]
    assert "XYZ789" not in row["member_id"]
    assert row["auth_number"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert "AUTH-999" not in row["auth_number"]


def test_patch_auth_endpoint_returns_404_for_missing_record(client, auth_headers):
    response = client.patch(
        "/api/auths/999",
        json={"status": "Submitted"},
        headers=auth_headers,
    )

    assert response.status_code == 404
    assert response.json() == {"detail": "Auth record not found."}


def test_patch_auth_endpoint_rejects_unknown_fields(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.patch(
        "/api/auths/1",
        json={"unexpected_field": "not allowed"},
        headers=auth_headers,
    )

    assert response.status_code == 422


def audit_rows() -> list[dict]:
    with get_conn() as conn:
        rows = conn.execute("""
            SELECT action, resource_type, resource_id, username, metadata
            FROM audit_events
            ORDER BY id
            """).fetchall()

    return [dict(row) for row in rows]


def test_list_auths_writes_phi_read_audit_event(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    response = client.get(
        "/api/auths",
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth.list"
    assert rows[-1]["resource_type"] == "auth"
    assert rows[-1]["resource_id"] is None
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata == {"result_count": 1}
    assert "John Smith" not in rows[-1]["metadata"]
    assert "ABC123" not in rows[-1]["metadata"]
    assert "AUTH-789" not in rows[-1]["metadata"]


def test_read_auth_writes_phi_read_audit_event(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    response = client.get(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth.read"
    assert rows[-1]["resource_type"] == "auth"
    assert rows[-1]["resource_id"] == auth_id
    assert rows[-1]["username"] == "ur@example.com"

    assert "John Smith" not in rows[-1]["metadata"]
    assert "ABC123" not in rows[-1]["metadata"]
    assert "AUTH-789" not in rows[-1]["metadata"]


def test_missing_auth_does_not_write_successful_phi_read_audit_event(
    client,
    auth_headers,
):
    before = len(audit_rows())

    response = client.get(
        "/api/auths/999999",
        headers=auth_headers,
    )

    assert response.status_code == 404
    assert len(audit_rows()) == before


def test_create_auth_writes_audit_event(client, auth_headers):
    response = client.post("/api/auths", json=make_payload(), headers=auth_headers)

    assert response.status_code == 201

    created = response.json()
    rows = audit_rows()

    assert rows[-1]["action"] == "auth.create"
    assert rows[-1]["resource_type"] == "auth"
    assert rows[-1]["resource_id"] == created["id"]
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert "fields" in metadata
    assert "client_name" in metadata["fields"]
    assert "member_id" in metadata["fields"]
    assert "John Smith" not in rows[-1]["metadata"]
    assert "ABC123" not in rows[-1]["metadata"]


def test_create_auth_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic audit write failure.",
    ):
        client.post(
            "/api/auths",
            json=make_payload(),
            headers=auth_headers,
        )

    with get_conn() as conn:
        auth_count = conn.execute("SELECT COUNT(*) AS count FROM auths").fetchone()[
            "count"
        ]

        event_count = conn.execute(
            "SELECT COUNT(*) AS count FROM auth_events"
        ).fetchone()["count"]

        snapshot_count = conn.execute(
            "SELECT COUNT(*) AS count FROM auth_decision_snapshots"
        ).fetchone()["count"]

        create_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth.create'
            """).fetchone()["count"]

    assert auth_count == 0
    assert event_count == 0
    assert snapshot_count == 0
    assert create_audit_count == 0


def test_update_auth_writes_audit_event_without_phi_values(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.patch(
        "/api/auths/1",
        json={
            "client_name": "Jane Smith",
            "member_id": "XYZ789",
            "auth_number": "AUTH-999",
            "status": "Submitted",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth.update"
    assert rows[-1]["resource_type"] == "auth"
    assert rows[-1]["resource_id"] == 1
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata == {"fields": ["auth_number", "client_name", "member_id", "status"]}
    assert "Jane Smith" not in rows[-1]["metadata"]
    assert "XYZ789" not in rows[-1]["metadata"]
    assert "AUTH-999" not in rows[-1]["metadata"]


def test_update_auth_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    with get_conn() as conn:
        before = conn.execute(
            """
            SELECT client_name, member_id, auth_number, status
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        before_event_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        before_snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        before_update_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth.update'
              AND resource_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

    assert before is not None

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic audit write failure.",
    ):
        client.patch(
            f"/api/auths/{auth_id}",
            json={
                "client_name": "Changed Patient",
                "member_id": "CHANGED123",
                "auth_number": "CHANGED-AUTH",
                "status": "Approved",
                "approved_days": 5,
            },
            headers=auth_headers,
        )

    with get_conn() as conn:
        after = conn.execute(
            """
            SELECT client_name, member_id, auth_number, status
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        after_event_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        after_snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        after_update_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth.update'
              AND resource_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

    assert after is not None

    assert dict(after) == dict(before)
    assert after_event_count == before_event_count
    assert after_snapshot_count == before_snapshot_count
    assert after_update_audit_count == before_update_audit_count


def test_ur_delete_rejection_preserves_auth_and_audit(
    client,
    auth_headers,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    with get_conn() as conn:
        before_snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

    response = client.delete(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )

    assert response.status_code == 403

    with get_conn() as conn:
        auth_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        deletion_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth.delete'
              AND resource_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

    assert auth_count == 1
    assert snapshot_count == before_snapshot_count
    assert deletion_audit_count == 0


def test_auth_routes_require_authentication(client):
    response = client.get("/api/auths")

    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}


def test_read_only_user_can_view_auths(client):
    create_user(
        "readonly@example.com", "correct horse battery staple", role="Read Only"
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "readonly@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert login_response.status_code == 200

    token = client.cookies.get("carequeue_session")

    assert token

    response = client.get(
        "/api/auths",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200


def test_read_only_user_cannot_create_auth(client):
    create_user(
        "readonly@example.com", "correct horse battery staple", role="Read Only"
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "readonly@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert login_response.status_code == 200

    assert client.cookies.get("carequeue_session")

    csrf_token = client.cookies.get("carequeue_csrf")

    assert csrf_token

    response = client.post(
        "/api/auths",
        json=make_payload(),
        headers={
            "X-CSRF-Token": csrf_token,
        },
    )

    assert response.status_code == 403
    assert response.json() == {"detail": "Operation not permitted for this role."}


def test_read_only_user_cannot_update_auth(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    client.post("/api/security/logout", headers=auth_headers)

    create_user(
        "readonly@example.com",
        "correct horse battery staple",
        role="Read Only",
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "readonly@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert login_response.status_code == 200

    csrf_token = client.cookies.get("carequeue_csrf")

    assert csrf_token

    response = client.patch(
        "/api/auths/1",
        json={
            "denial_reason_category": "Medical Necessity",
            "p2p_requested": True,
            "retro_requested": True,
        },
        headers={
            "X-CSRF-Token": csrf_token,
        },
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Operation not permitted for this role.",
    }

    read_response = client.get("/api/auths/1")

    assert read_response.status_code == 200

    auth = read_response.json()

    assert auth["denial_reason_category"] != "Medical Necessity"
    assert auth["p2p_requested"] is False
    assert auth["retro_requested"] is False


def test_read_only_user_cannot_delete_auth(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    client.post("/api/security/logout", headers=auth_headers)

    create_user(
        "readonly@example.com",
        "correct horse battery staple",
        role="Read Only",
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "readonly@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert login_response.status_code == 200

    csrf_token = client.cookies.get("carequeue_csrf")

    assert csrf_token

    response = client.delete(
        "/api/auths/1",
        headers={
            "X-CSRF-Token": csrf_token,
        },
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Operation not permitted for this role.",
    }

    read_response = client.get("/api/auths/1")

    assert read_response.status_code == 200


def make_event_payload() -> dict:
    return {
        "event_type": "Initial Review",
        "event_date": "2026-01-02",
        "event_time": "",
        "outcome": "Approved",
        "auth_start_date": "2026-01-02",
        "auth_end_date": "2026-01-05",
        "review_due_date": "2026-01-06",
        "requested_days": 4,
        "approved_days": 4,
        "notes": "Do not store this note in audit metadata.",
    }


def test_list_auth_events_writes_phi_read_audit_event(
    client,
    auth_headers,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    event_response = client.post(
        "/api/auths/1/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert event_response.status_code == 201

    response = client.get(
        "/api/auths/1/events",
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth_event.list"
    assert rows[-1]["resource_type"] == "auth_event"
    assert rows[-1]["resource_id"] is None
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata == {
        "auth_id": 1,
        "result_count": len(response.json()["events"]),
    }

    assert "Do not store this note" not in rows[-1]["metadata"]
    assert "Approved" not in rows[-1]["metadata"]


def test_missing_auth_event_list_does_not_write_successful_phi_read_event(
    client,
    auth_headers,
):
    before = len(audit_rows())

    response = client.get(
        "/api/auths/999999/events",
        headers=auth_headers,
    )

    assert response.status_code == 404
    assert len(audit_rows()) == before


def test_create_auth_event_writes_audit_event_without_note_value(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.post(
        "/api/auths/1/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert response.status_code == 201

    event = response.json()
    rows = audit_rows()

    assert rows[-1]["action"] == "auth_event.create"
    assert rows[-1]["resource_type"] == "auth_event"
    assert rows[-1]["resource_id"] == event["id"]
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata["auth_id"] == 1
    assert "fields" in metadata
    assert "notes" in metadata["fields"]
    assert "Do not store this note" not in rows[-1]["metadata"]


def test_create_auth_event_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    with get_conn() as conn:
        before_event_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        before_create_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.create'
            """).fetchone()["count"]

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic audit write failure.",
    ):
        client.post(
            f"/api/auths/{auth_id}/events",
            json=make_event_payload(),
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_event_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_events
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        after_create_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.create'
            """).fetchone()["count"]

    assert after_event_count == before_event_count
    assert after_create_audit_count == before_create_audit_count


def test_update_auth_event_writes_audit_event_without_note_value(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    event_response = client.post(
        "/api/auths/1/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert event_response.status_code == 201

    response = client.patch(
        "/api/auths/1/events/1",
        json={
            "outcome": "Denied",
            "notes": "Sensitive update note should not be in audit metadata.",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth_event.update"
    assert rows[-1]["resource_type"] == "auth_event"
    assert rows[-1]["resource_id"] == 1
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata == {"auth_id": 1, "fields": ["notes", "outcome"]}
    assert "Sensitive update note" not in rows[-1]["metadata"]


def test_update_auth_event_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    event_response = client.post(
        f"/api/auths/{auth_id}/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert event_response.status_code == 201

    event_id = event_response.json()["id"]

    with get_conn() as conn:
        before_event = conn.execute(
            """
            SELECT *
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

        before_auth = conn.execute(
            """
            SELECT
                submitted_at,
                decision_at,
                status,
                requested_days,
                approved_days,
                auth_start_date,
                auth_end_date,
                review_due_date
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        before_update_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.update'
              AND resource_id = ?
            """,
            (event_id,),
        ).fetchone()["count"]

    assert before_event is not None
    assert before_auth is not None

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic audit write failure.",
    ):
        client.patch(
            f"/api/auths/{auth_id}/events/{event_id}",
            json={
                "outcome": "Denied",
                "approved_days": 0,
                "review_due_date": "2026-10-15",
                "notes": "This update must roll back.",
            },
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_event = conn.execute(
            """
            SELECT *
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

        after_auth = conn.execute(
            """
            SELECT
                submitted_at,
                decision_at,
                status,
                requested_days,
                approved_days,
                auth_start_date,
                auth_end_date,
                review_due_date
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        after_update_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.update'
              AND resource_id = ?
            """,
            (event_id,),
        ).fetchone()["count"]

    assert after_event is not None
    assert after_auth is not None

    assert dict(after_event) == dict(before_event)
    assert dict(after_auth) == dict(before_auth)
    assert after_update_audit_count == before_update_audit_count


def test_patch_auth_endpoint_tracks_denial_p2p_appeal_and_retro_pipeline_fields(
    client,
    auth_headers,
):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    response = client.patch(
        "/api/auths/1",
        json={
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
            "retro_outcome": "Pending",
            "retro_notes": "Retro auth needed for gap days.",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    data = response.json()

    assert data["status"] == "Appealed"
    assert data["denial_reason_category"] == "Medical Necessity"
    assert data["denial_reason_notes"] == "Payer says RTC criteria not met."
    assert data["denial_prevention_notes"] == "Document Dimension 3 risks earlier."
    assert data["denied_days"] == 3
    assert data["denial_date"] == "2026-06-27"
    assert data["denial_through_date"] == "2026-06-30"
    assert data["denial_level_of_care"] == "RTC"
    assert data["denial_source"] == "Concurrent"
    assert data["p2p_requested"] is True
    assert data["p2p_scheduled_at"] == "2026-06-28T10:30"
    assert data["p2p_deadline"] == "2026-06-28"
    assert data["p2p_outcome"] == "Pending"
    assert data["p2p_reviewer"] == "Medical Director"
    assert data["p2p_notes"] == "P2P requested by facility UR."
    assert data["appeal_submitted"] is True
    assert data["appeal_deadline"] == "2026-07-02"
    assert data["appeal_outcome"] == "Pending"
    assert data["appeal_notes"] == "Expedited appeal planned."
    assert data["retro_requested"] is True
    assert data["retro_deadline"] == "2026-07-05"
    assert data["retro_outcome"] == "Pending"
    assert data["retro_notes"] == "Retro auth needed for gap days."

    with get_conn() as conn:
        row = conn.execute("SELECT * FROM auths WHERE id = 1").fetchone()

    assert row is not None
    assert row["denial_reason_notes"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["denial_prevention_notes"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["p2p_reviewer"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["p2p_notes"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["appeal_notes"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert row["retro_notes"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert "Payer says RTC criteria not met." not in row["denial_reason_notes"]
    assert "P2P requested by facility UR." not in row["p2p_notes"]


def test_delete_auth_event_writes_audit_event(client, auth_headers):
    create_response = client.post(
        "/api/auths", json=make_payload(), headers=auth_headers
    )

    assert create_response.status_code == 201

    event_response = client.post(
        "/api/auths/1/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert event_response.status_code == 201

    response = client.delete("/api/auths/1/events/1", headers=auth_headers)

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "auth_event.delete"
    assert rows[-1]["resource_type"] == "auth_event"
    assert rows[-1]["resource_id"] == 1
    assert rows[-1]["username"] == "ur@example.com"
    assert json.loads(rows[-1]["metadata"]) == {"auth_id": 1}


def test_delete_auth_event_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    event_response = client.post(
        f"/api/auths/{auth_id}/events",
        json=make_event_payload(),
        headers=auth_headers,
    )

    assert event_response.status_code == 201

    event_id = event_response.json()["id"]

    with get_conn() as conn:
        before_event = conn.execute(
            """
            SELECT *
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

        before_auth = conn.execute(
            """
            SELECT
                submitted_at,
                decision_at,
                status,
                requested_days,
                approved_days,
                auth_start_date,
                auth_end_date,
                review_due_date
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        before_delete_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.delete'
              AND resource_id = ?
            """,
            (event_id,),
        ).fetchone()["count"]

    assert before_event is not None
    assert before_auth is not None

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic audit write failure.",
    ):
        client.delete(
            f"/api/auths/{auth_id}/events/{event_id}",
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_event = conn.execute(
            """
            SELECT *
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

        after_auth = conn.execute(
            """
            SELECT
                submitted_at,
                decision_at,
                status,
                requested_days,
                approved_days,
                auth_start_date,
                auth_end_date,
                review_due_date
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        after_delete_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_event.delete'
              AND resource_id = ?
            """,
            (event_id,),
        ).fetchone()["count"]

    assert after_event is not None
    assert after_auth is not None

    assert dict(after_event) == dict(before_event)
    assert dict(after_auth) == dict(before_auth)
    assert after_delete_audit_count == before_delete_audit_count


def test_analytics_summary_endpoint_counts_records(client, auth_headers):
    first_payload = make_payload()
    second_payload = make_payload()
    second_payload["client_name"] = "Jane Smith"
    second_payload["member_id"] = "XYZ789"
    second_payload["loc"] = "PHP"
    second_payload["auth_type"] = "Initial"
    second_payload["status"] = "Submitted"
    second_payload["no_pa_required"] = True
    second_payload["waiting_on_clinicals"] = False

    assert (
        client.post("/api/auths", json=first_payload, headers=auth_headers).status_code
        == 201
    )
    assert (
        client.post("/api/auths", json=second_payload, headers=auth_headers).status_code
        == 201
    )

    response = client.get("/api/analytics/summary", headers=auth_headers)

    assert response.status_code == 200
    assert response.json() == {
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


def test_analytics_summary_writes_read_audit_event_without_phi(
    client,
    auth_headers,
):
    payload = make_payload()

    create_response = client.post(
        "/api/auths",
        json=payload,
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    response = client.get(
        "/api/analytics/summary",
        headers=auth_headers,
    )

    assert response.status_code == 200

    rows = audit_rows()

    assert rows[-1]["action"] == "analytics.summary.read"
    assert rows[-1]["resource_type"] == "analytics"
    assert rows[-1]["resource_id"] is None
    assert rows[-1]["username"] == "ur@example.com"

    metadata = json.loads(rows[-1]["metadata"])

    assert metadata == {
        "result_count": response.json()["total_auths"],
    }

    assert "John Smith" not in rows[-1]["metadata"]
    assert "ABC123" not in rows[-1]["metadata"]
    assert "RTC" not in rows[-1]["metadata"]
    assert "In Progress" not in rows[-1]["metadata"]


def test_sparse_seeded_auths_serialize_with_nullable_database_text(
    client, auth_headers
):
    from authstatus_api.authorizations.records import create_auth

    created = create_auth(
        {
            "facility": "Synthetic Facility",
            "client_name": "Synthetic Client",
            "loc": "RTC",
            "submission_methods": "Fax",
            "auth_type": "Initial",
            "status": "Denied",
            "requested_days": 5,
            "denied_days": 5,
            "auth_start_date": "2026-09-01",
        }
    )
    optional_fields = (
        "insurance",
        "portal_name",
        "live_call_type",
        "scheduled_call_at",
        "los_requested",
        "days_approved",
    )
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM auths WHERE id = ?", (created["id"],)
        ).fetchone()
    assert all(row[field] is None for field in optional_fields)

    for url in ("/api/auths", f"/api/auths/{created['id']}"):
        response = client.get(url, headers=auth_headers)
        assert response.status_code == 200
        data = response.json()
        auth = data["auths"][0] if url == "/api/auths" else data
        assert all(auth[field] == "" for field in optional_fields)
        assert auth["requested_days"] == 5


def test_ur_cannot_create_auth_delete_challenge(client, auth_headers):
    create_response = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    auth_id = create_response.json()["id"]

    response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=auth_headers,
    )

    assert response.status_code == 403


def test_unauthenticated_user_cannot_create_delete_challenge(client):
    response = client.post(
        "/api/auths/42/delete-challenge",
    )

    assert response.status_code == 401


@pytest.fixture
def admin_delete_session(client):
    user = create_user(
        "delete-admin@example.com",
        "correct horse battery staple",
        role="Admin",
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "delete-admin@example.com",
            "password": "correct horse battery staple",
        },
    )

    assert login_response.status_code == 200

    csrf_token = client.cookies.get("carequeue_csrf")
    assert csrf_token

    if not is_governance_attestation_current():
        create_governance_attestation(
            organization_name="Test Facility",
            deployment_mode="self_hosted",
            accepted_by_user_id=user["id"],
            app_version=get_settings().app_version,
        )

    secret = generate_totp_secret()

    assert store_user_mfa_secret(user["id"], secret)
    assert enable_user_mfa(user["id"])

    return {
        "user": user,
        "secret": secret,
        "headers": {"X-CSRF-Token": csrf_token},
    }


def test_admin_can_create_auth_delete_challenge(
    client,
    admin_delete_session,
):
    headers = admin_delete_session["headers"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=headers,
    )

    assert response.status_code == 200

    data = response.json()
    assert data["challenge_token"]
    assert data["expires_at"]
    assert "no-store" in response.headers["cache-control"].lower()


def test_admin_delete_requires_enrolled_mfa(client):
    user = create_user(
        "no-mfa-delete-admin@example.com",
        "correct horse battery staple",
        role="Admin",
    )

    login_response = client.post(
        "/api/security/login",
        json={
            "username": "no-mfa-delete-admin@example.com",
            "password": "correct horse battery staple",
        },
    )
    assert login_response.status_code == 200

    if not is_governance_attestation_current():
        create_governance_attestation(
            organization_name="Test Facility",
            deployment_mode="self_hosted",
            accepted_by_user_id=user["id"],
            app_version=get_settings().app_version,
        )

    headers = {
        "X-CSRF-Token": client.cookies.get("carequeue_csrf"),
    }

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    challenge_response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=headers,
    )

    assert challenge_response.status_code == 403

    delete_response = client.request(
        "DELETE",
        f"/api/auths/{auth_id}",
        json={
            "challenge_token": "invalid",
            "code": "123456",
            "reason": "Created in error",
        },
        headers=headers,
    )

    assert delete_response.status_code == 403


def test_admin_delete_requires_valid_single_use_mfa(
    client,
    admin_delete_session,
):
    headers = admin_delete_session["headers"]
    secret = admin_delete_session["secret"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    challenge_response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=headers,
    )
    assert challenge_response.status_code == 200

    token = challenge_response.json()["challenge_token"]

    payload = {
        "challenge_token": token,
        "code": pyotp.TOTP(secret).now(),
        "reason": "Duplicate authorization",
    }

    response = client.request(
        "DELETE",
        f"/api/auths/{auth_id}",
        json=payload,
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "deleted": True,
        "id": auth_id,
    }

    with get_conn() as conn:
        remaining = conn.execute(
            "SELECT id FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

        audit = conn.execute(
            """
            SELECT metadata
            FROM audit_events
            WHERE action = 'auth.delete'
              AND resource_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (auth_id,),
        ).fetchone()

        verified_mfa_events = conn.execute(
            """
            SELECT COUNT(*)
            FROM audit_events
            WHERE action = 'security.auth_delete_mfa_verified'
              AND resource_id = ?
            """,
            (auth_id,),
        ).fetchone()[0]

    assert remaining is None
    assert audit is not None
    assert verified_mfa_events == 1

    metadata = json.loads(audit["metadata"])
    assert metadata["reason"] == "Duplicate authorization"
    assert metadata["mfa_verified"] is True
    assert payload["code"] not in audit["metadata"]
    assert token not in audit["metadata"]

    replay_response = client.request(
        "DELETE",
        f"/api/auths/{auth_id}",
        json=payload,
        headers=headers,
    )

    assert replay_response.status_code == 401


def test_admin_delete_failed_mfa_is_audited(
    client,
    admin_delete_session,
    monkeypatch,
):
    headers = admin_delete_session["headers"]
    user = admin_delete_session["user"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    challenge_response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=headers,
    )
    assert challenge_response.status_code == 200

    token = challenge_response.json()["challenge_token"]

    monkeypatch.setattr(
        "authstatus_api.routers.auths.find_auth_delete_totp_step",
        lambda secret, code: None,
    )

    payload = {
        "challenge_token": token,
        "code": "123456",
        "reason": "Duplicate authorization",
    }

    for _ in range(5):
        response = client.request(
            "DELETE",
            f"/api/auths/{auth_id}",
            json=payload,
            headers=headers,
        )

        assert response.status_code == 401

    with get_conn() as conn:
        events = conn.execute(
            """
            SELECT action, metadata
            FROM audit_events
            WHERE user_id = ?
              AND resource_id = ?
              AND action IN (
                  'security.auth_delete_mfa_failed',
                  'security.auth_delete_mfa_locked'
              )
            ORDER BY id
            """,
            (user["id"], auth_id),
        ).fetchall()

        auth = conn.execute(
            "SELECT id FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert auth is not None

    actions = [event["action"] for event in events]

    assert actions.count("security.auth_delete_mfa_failed") == 5
    assert actions.count("security.auth_delete_mfa_locked") == 1

    for event in events:
        assert token not in event["metadata"]
        assert payload["code"] not in event["metadata"]


def test_admin_delete_mfa_failure_rolls_back_when_audit_fails(
    client,
    admin_delete_session,
    monkeypatch,
):
    headers = admin_delete_session["headers"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    challenge_response = client.post(
        f"/api/auths/{auth_id}/delete-challenge",
        headers=headers,
    )
    assert challenge_response.status_code == 200

    token = challenge_response.json()["challenge_token"]

    monkeypatch.setattr(
        auths_router,
        "find_auth_delete_totp_step",
        lambda secret, code: None,
    )

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic deletion MFA audit failure.")

    monkeypatch.setattr(
        auths_router,
        "record_audit_event",
        fail_audit_write,
    )

    with pytest.raises(
        RuntimeError,
        match="Synthetic deletion MFA audit failure.",
    ):
        client.request(
            "DELETE",
            f"/api/auths/{auth_id}",
            json={
                "challenge_token": token,
                "code": "123456",
                "reason": "Duplicate authorization",
            },
            headers=headers,
        )

    with get_conn() as conn:
        failure_count = conn.execute(
            """
            SELECT COUNT(*) AS total
            FROM auth_delete_failed_attempts
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["total"]

        challenge = conn.execute(
            """
            SELECT failed_attempts, consumed_at
            FROM auth_delete_challenges
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()

        auth = conn.execute(
            "SELECT id FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert failure_count == 0
    assert challenge is not None
    assert challenge["failed_attempts"] == 0
    assert challenge["consumed_at"] is None
    assert auth is not None


def test_ur_can_void_auth_and_preserve_history(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    response = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Duplicate authorization"},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "voided": True,
        "id": auth_id,
    }

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT status, is_voided, void_reason,
                   voided_by_user_id, voided_at
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        audit = conn.execute(
            """
            SELECT metadata
            FROM audit_events
            WHERE action = 'auth.void'
              AND resource_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (auth_id,),
        ).fetchone()

    assert row is not None
    assert row["status"] == created.json()["status"]
    assert row["is_voided"] == 1
    assert row["void_reason"] == "Duplicate authorization"
    assert row["voided_by_user_id"] is not None
    assert row["voided_at"] is not None

    assert audit is not None
    assert json.loads(audit["metadata"])["reason"] == "Duplicate authorization"

    assert (
        client.get(
            f"/api/auths/{auth_id}",
            headers=auth_headers,
        ).status_code
        == 200
    )


def test_void_auth_rejects_duplicate_action(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]
    path = f"/api/auths/{auth_id}/void"

    first = client.post(
        path,
        json={"reason": "Entered in error"},
        headers=auth_headers,
    )
    assert first.status_code == 200

    second = client.post(
        path,
        json={"reason": "Second attempt"},
        headers=auth_headers,
    )
    assert second.status_code == 409

    with get_conn() as conn:
        audit_count = conn.execute(
            """
            SELECT COUNT(*) AS total
            FROM audit_events
            WHERE action = 'auth.void'
              AND resource_id = ?
            """,
            (auth_id,),
        ).fetchone()["total"]

    assert audit_count == 1


def test_void_auth_rejects_invalid_reason(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    response = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": " "},
        headers=auth_headers,
    )

    assert response.status_code == 422

    with get_conn() as conn:
        row = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert row["is_voided"] == 0


def test_voided_auth_is_exposed_in_api_responses(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    voided = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Duplicate authorization"},
        headers=auth_headers,
    )
    assert voided.status_code == 200

    response = client.get(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )
    assert response.status_code == 200

    record = response.json()

    assert record["is_voided"] is True
    assert record["voided_at"] is not None
    assert record["voided_by_user_id"] is not None
    assert record["void_reason"] == "Duplicate authorization"
    assert record["status"] == created.json()["status"]

    list_response = client.get(
        "/api/auths",
        headers=auth_headers,
    )
    assert list_response.status_code == 200

    listed = next(
        auth for auth in list_response.json()["auths"] if auth["id"] == auth_id
    )

    assert listed["is_voided"] is True
    assert listed["void_reason"] == "Duplicate authorization"


def test_voided_auth_cannot_be_updated(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]
    original_status = created.json()["status"]

    voided = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Entered in error"},
        headers=auth_headers,
    )
    assert voided.status_code == 200

    response = client.patch(
        f"/api/auths/{auth_id}",
        json={"status": "Approved"},
        headers=auth_headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == ("Voided authorizations cannot be modified.")

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT status, is_voided, void_reason
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

    assert row is not None
    assert row["status"] == original_status
    assert row["is_voided"] == 1
    assert row["void_reason"] == "Entered in error"


def test_ur_cannot_restore_voided_auth(client, auth_headers):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    voided = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Entered in error"},
        headers=auth_headers,
    )
    assert voided.status_code == 200

    response = client.post(
        f"/api/auths/{auth_id}/restore",
        headers=auth_headers,
    )

    assert response.status_code == 403

    with get_conn() as conn:
        row = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert row["is_voided"] == 1


def test_admin_can_restore_voided_auth(
    client,
    admin_delete_session,
):
    headers = admin_delete_session["headers"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]
    original_status = created.json()["status"]

    voided = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Duplicate authorization"},
        headers=headers,
    )
    assert voided.status_code == 200

    response = client.post(
        f"/api/auths/{auth_id}/restore",
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "restored": True,
        "id": auth_id,
    }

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

        actions = [
            event["action"]
            for event in conn.execute(
                """
                SELECT action
                FROM audit_events
                WHERE resource_id = ?
                  AND action IN ('auth.void', 'auth.restore')
                ORDER BY id
                """,
                (auth_id,),
            ).fetchall()
        ]

    assert row["status"] == original_status
    assert row["is_voided"] == 0
    assert row["voided_at"] is None
    assert row["voided_by_user_id"] is None
    assert row["void_reason"] is None
    assert actions == ["auth.void", "auth.restore"]


def test_restore_requires_voided_authorization(
    client,
    admin_delete_session,
):
    headers = admin_delete_session["headers"]

    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=headers,
    )
    assert created.status_code == 201

    response = client.post(
        f"/api/auths/{created.json()['id']}/restore",
        headers=headers,
    )

    assert response.status_code == 409


@pytest.mark.parametrize("operation", ["create", "update", "delete"])
def test_voided_auth_event_mutations_return_conflict(
    client,
    auth_headers,
    operation,
):
    created = client.post(
        "/api/auths",
        json=make_payload(),
        headers=auth_headers,
    )
    assert created.status_code == 201

    auth_id = created.json()["id"]

    event_response = client.post(
        f"/api/auths/{auth_id}/events",
        json=make_event_payload(),
        headers=auth_headers,
    )
    assert event_response.status_code == 201

    event_id = event_response.json()["id"]

    voided = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Duplicate authorization"},
        headers=auth_headers,
    )
    assert voided.status_code == 200

    event_url = f"/api/auths/{auth_id}/events/{event_id}"

    if operation == "create":
        response = client.post(
            f"/api/auths/{auth_id}/events",
            json=make_event_payload(),
            headers=auth_headers,
        )
    elif operation == "update":
        response = client.patch(
            event_url,
            json={"notes": "Unauthorized modification"},
            headers=auth_headers,
        )
    else:
        response = client.delete(
            event_url,
            headers=auth_headers,
        )

    assert response.status_code == 409
    assert response.json()["detail"] == ("Voided authorizations cannot be modified.")

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT is_voided
            FROM auths
            WHERE id = ?
            """,
            (auth_id,),
        ).fetchone()

        stored_event = conn.execute(
            """
            SELECT id
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

    assert row is not None
    assert row["is_voided"] == 1
    assert stored_event is not None


def test_admission_date_is_persisted_and_encrypted(client, auth_headers):
    payload = make_payload()
    payload["admission_date"] = "2026-01-01"

    response = client.post(
        "/api/auths",
        json=payload,
        headers=auth_headers,
    )

    assert response.status_code == 201
    assert response.json()["admission_date"] == "2026-01-01"

    auth_id = response.json()["id"]

    with get_conn() as conn:
        row = conn.execute(
            "SELECT admission_date FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    assert row["admission_date"].startswith(ENCRYPTED_TEXT_PREFIX)
    assert "2026-01-01" not in row["admission_date"]

    response = client.patch(
        f"/api/auths/{auth_id}",
        json={"admission_date": "2026-01-02"},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json()["admission_date"] == "2026-01-02"

    response = client.get(
        f"/api/auths/{auth_id}",
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json()["admission_date"] == "2026-01-02"
