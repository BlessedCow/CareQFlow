from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from authstatus_api.crypto import generate_encryption_key
from authstatus_api.main import create_app
from authstatus_api.persistence.connections import get_conn
from authstatus_api.routers import auths as auths_router
from authstatus_api.security.users import create_user
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    monkeypatch.setenv("AUTHSTATUS_APP_ENVIRONMENT", "test")
    monkeypatch.setenv("AUTHSTATUS_SESSION_COOKIE_SECURE", "false")
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


@pytest.fixture
def client():
    with TestClient(create_app()) as test_client:
        yield test_client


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

    csrf_token = client.cookies.get("carequeue_csrf")
    assert csrf_token

    return {"X-CSRF-Token": csrf_token}


def _create_auth(client, auth_headers) -> int:
    response = client.post(
        "/api/auths",
        json={
            "facility": "Facility A",
            "client_name": "Test Client",
            "loc": "RTC",
            "submission_methods": "Fax",
            "auth_type": "Concurrent",
            "status": "Pending",
        },
        headers=auth_headers,
    )

    assert response.status_code == 201
    return int(response.json()["id"])


def test_create_decision_snapshot_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Approved",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert response.status_code == 201
    assert response.json()["outcome"] == "Approved"


def test_create_decision_snapshot_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    auth_id = _create_auth(client, auth_headers)

    with get_conn() as conn:
        before_snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        before_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_decision_snapshot.create'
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
            f"/api/auths/{auth_id}/decision-snapshots",
            json={
                "facility": "Facility A",
                "loc": "RTC",
                "auth_type": "Concurrent",
                "outcome": "Denied",
                "decision_at": "2026-09-10T12:00:00+00:00",
            },
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_snapshot_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        after_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_decision_snapshot.create'
            """).fetchone()["count"]

    assert after_snapshot_count == before_snapshot_count
    assert after_audit_count == before_audit_count


def test_list_decision_snapshots_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert created.status_code == 201

    response = client.get(
        f"/api/auths/{auth_id}/decision-snapshots",
    )

    assert response.status_code == 200
    assert len(response.json()["snapshots"]) == 1
    assert (
        "Requested days missing or zero"
        in response.json()["snapshots"][0]["quality_issues"]
    )


def test_snapshot_evidence_is_read_only_and_excluded_from_audit_metadata(
    client, auth_headers
):
    auth_id = _create_auth(client, auth_headers)
    url = f"/api/auths/{auth_id}/decision-snapshots"
    payload = {
        "facility": "Facility A",
        "loc": "RTC",
        "auth_type": "Concurrent",
        "outcome": "Denied",
        "decision_at": "2025-04-04",
    }
    forged = client.post(
        url,
        json={**payload, "clinical_evidence": {"score": 19}},
        headers=auth_headers,
    )
    assert forged.status_code == 422
    assessment = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={"instrument": "PHQ-9", "score": 7, "assessed_at": "2025-04-02"},
        headers=auth_headers,
    )
    assert assessment.status_code == 201
    created = client.post(url, json=payload, headers=auth_headers)
    assert created.status_code == 201
    assert "clinical_evidence" not in created.json()
    response = client.get(url)
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    evidence = response.json()["snapshots"][0]["clinical_evidence"]
    assert evidence["score"] == 7
    assert evidence["assessment_id"] == assessment.json()["id"]
    assert evidence["documents"] == []
    with get_conn() as conn:
        row = conn.execute("""
            SELECT metadata FROM audit_events WHERE action = 'auth_decision_snapshot.list'
            ORDER BY id DESC LIMIT 1
            """).fetchone()
    assert json.loads(row["metadata"]) == {"auth_id": auth_id, "result_count": 1}


def test_list_decision_snapshots_writes_phi_read_audit_event(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert created.status_code == 201

    response = client.get(
        f"/api/auths/{auth_id}/decision-snapshots",
    )

    assert response.status_code == 200

    with get_conn() as conn:
        row = conn.execute("""
            SELECT action, resource_type, resource_id, username, metadata
            FROM audit_events
            WHERE action = 'auth_decision_snapshot.list'
            ORDER BY id DESC
            LIMIT 1
            """).fetchone()

    assert row is not None
    assert row["action"] == "auth_decision_snapshot.list"
    assert row["resource_type"] == "auth_decision_snapshot"
    assert row["resource_id"] is None
    assert row["username"] == "ur@example.com"

    metadata = json.loads(row["metadata"])

    assert metadata == {
        "auth_id": auth_id,
        "result_count": len(response.json()["snapshots"]),
    }

    assert "Facility A" not in row["metadata"]
    assert "RTC" not in row["metadata"]
    assert "Concurrent" not in row["metadata"]
    assert "Denied" not in row["metadata"]
    assert "2026-09-10" not in row["metadata"]


def test_missing_auth_decision_snapshot_list_does_not_write_phi_read_event(
    client,
    auth_headers,
):
    with get_conn() as conn:
        before = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_decision_snapshot.list'
            """).fetchone()["count"]

    response = client.get(
        "/api/auths/999999/decision-snapshots",
        headers=auth_headers,
    )

    assert response.status_code == 404

    with get_conn() as conn:
        after = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'auth_decision_snapshot.list'
            """).fetchone()["count"]

    assert after == before


def test_create_snapshot_returns_404_for_missing_auth(
    client,
    auth_headers,
):
    response = client.post(
        "/api/auths/999/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert response.status_code == 404


def test_create_snapshot_rejects_invalid_timestamp(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "not-a-timestamp",
        },
        headers=auth_headers,
    )

    assert response.status_code == 400


def test_read_only_user_can_view_snapshots(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Approved",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert created.status_code == 201

    client.post(
        "/api/security/logout",
        headers=auth_headers,
    )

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

    response = client.get(
        f"/api/auths/{auth_id}/decision-snapshots",
    )

    assert response.status_code == 200
    assert response.json()["snapshots"][0]["clinical_evidence"]["origin"] == "no_score"


def test_read_only_user_cannot_create_snapshot(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    client.post(
        "/api/security/logout",
        headers=auth_headers,
    )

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

    response = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2026-09-10T12:00:00+00:00",
        },
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 403


def test_voided_auth_snapshot_creation_returns_conflict(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    void_response = client.post(
        f"/api/auths/{auth_id}/void",
        json={"reason": "Duplicate authorization"},
        headers=auth_headers,
    )
    assert void_response.status_code == 200

    response = client.post(
        f"/api/auths/{auth_id}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Approved",
            "decision_at": "2026-10-20T12:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert response.status_code == 409
    assert response.json()["detail"] == ("Voided authorizations cannot be modified.")

    with get_conn() as conn:
        count = conn.execute(
            """
            SELECT COUNT(*)
            FROM auth_decision_snapshots
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()[0]

    assert count == 0


def test_negative_snapshot_days_are_rejected_before_persistence(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/decision-snapshots"
    response = client.post(
        path,
        headers=auth_headers,
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2025-02-01",
            "denied_days": -1,
        },
    )
    assert response.status_code == 422
    assert client.get(path, headers=auth_headers).json()["snapshots"] == []


def test_p2p_reviewer_history_is_read_only_and_excluded_from_audit_metadata(
    client, auth_headers
):
    auth_id = _create_auth(client, auth_headers)
    url = f"/api/auths/{auth_id}"
    denial = {
        "status": "Denied",
        "decision_at": "2025-04-04",
        "insurance": "Sample Health",
        "requested_days": 3,
        "denied_days": 3,
    }
    assert client.patch(url, json=denial, headers=auth_headers).status_code == 200
    review = {
        "p2p_requested": True,
        "p2p_outcome": "Upheld",
        "p2p_decided_at": "2025-04-05",
        "p2p_reviewer": "Example Reviewer",
    }
    assert client.patch(url, json=review, headers=auth_headers).status_code == 200
    history = client.get(f"{url}/decision-snapshots")
    assert history.status_code == 200
    snapshots = history.json()["snapshots"]
    peer = next(row for row in snapshots if row["review_type"] == "p2p")
    assert peer["p2p_reviewer"] == "Example Reviewer"
    assert peer["insurance"] == "Sample Health"
    with get_conn() as conn:
        rows = conn.execute("SELECT metadata FROM audit_events").fetchall()
    assert all("Example Reviewer" not in str(row["metadata"]) for row in rows)
    forged = client.post(
        f"{url}/decision-snapshots",
        json={
            "facility": "Facility A",
            "loc": "RTC",
            "auth_type": "Concurrent",
            "outcome": "Denied",
            "decision_at": "2025-04-04",
            "p2p_reviewer": "Other",
        },
        headers=auth_headers,
    )
    assert forged.status_code == 422
