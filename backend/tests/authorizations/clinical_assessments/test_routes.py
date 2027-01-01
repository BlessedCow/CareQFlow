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


def _assessment_payload() -> dict:
    return {
        "instrument": "CIWA-Ar",
        "score": 23,
        "assessed_at": "2026-09-01T08:00:00+00:00",
        "loc": "RTC",
    }


def test_create_clinical_assessment_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assert response.status_code == 201

    data = response.json()

    assert data["auth_id"] == auth_id
    assert data["instrument"] == "CIWA-Ar"
    assert data["score"] == 23.0
    assert data["loc"] == "RTC"


def test_create_clinical_assessment_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    auth_id = _create_auth(client, auth_headers)

    with get_conn() as conn:
        before_assessment_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM clinical_assessments
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        before_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.create'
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
            f"/api/auths/{auth_id}/clinical-assessments",
            json=_assessment_payload(),
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_assessment_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM clinical_assessments
            WHERE auth_id = ?
            """,
            (auth_id,),
        ).fetchone()["count"]

        after_audit_count = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.create'
            """).fetchone()["count"]

    assert after_assessment_count == before_assessment_count
    assert after_audit_count == before_audit_count


def test_list_clinical_assessments_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    first = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={
            "instrument": "PHQ-9",
            "score": 19,
            "assessed_at": "2026-09-04T10:00:00+00:00",
        },
        headers=auth_headers,
    )

    second = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={
            "instrument": "GAD-7",
            "score": 15,
            "assessed_at": "2026-09-03T10:00:00+00:00",
        },
        headers=auth_headers,
    )

    assert first.status_code == 201
    assert second.status_code == 201

    response = client.get(
        f"/api/auths/{auth_id}/clinical-assessments",
    )

    assert response.status_code == 200
    assert [item["instrument"] for item in response.json()["assessments"]] == [
        "GAD-7",
        "PHQ-9",
    ]


def test_list_clinical_assessments_writes_phi_read_audit_event(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    create_response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assert create_response.status_code == 201

    response = client.get(
        f"/api/auths/{auth_id}/clinical-assessments",
    )

    assert response.status_code == 200

    with get_conn() as conn:
        row = conn.execute("""
            SELECT action, resource_type, resource_id, username, metadata
            FROM audit_events
            WHERE action = 'clinical_assessment.list'
            ORDER BY id DESC
            LIMIT 1
            """).fetchone()

    assert row is not None
    assert row["action"] == "clinical_assessment.list"
    assert row["resource_type"] == "clinical_assessment"
    assert row["resource_id"] is None
    assert row["username"] == "ur@example.com"

    metadata = json.loads(row["metadata"])

    assert metadata == {
        "auth_id": auth_id,
        "result_count": len(response.json()["assessments"]),
        "document_metadata_count": 0,
    }

    assert "CIWA-Ar" not in row["metadata"]
    assert "23" not in row["metadata"]
    assert "RTC" not in row["metadata"]
    assert "2026-09-01" not in row["metadata"]


def test_missing_auth_clinical_assessment_list_does_not_write_phi_read_event(
    client,
    auth_headers,
):
    with get_conn() as conn:
        before = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.list'
            """).fetchone()["count"]

    response = client.get(
        "/api/auths/999999/clinical-assessments",
    )

    assert response.status_code == 404

    with get_conn() as conn:
        after = conn.execute("""
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.list'
            """).fetchone()["count"]

    assert after == before


def test_update_clinical_assessment_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assert created.status_code == 201

    assessment_id = created.json()["id"]

    response = client.patch(
        f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
        json={"score": 18},
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json()["score"] == 18.0


def test_update_clinical_assessment_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assert created.status_code == 201

    assessment_id = created.json()["id"]

    with get_conn() as conn:
        before_assessment = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        before_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.update'
              AND resource_id = ?
            """,
            (assessment_id,),
        ).fetchone()["count"]

    assert before_assessment is not None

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
            f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
            json={
                "instrument": "COWS",
                "score": 18,
                "loc": "3.7-WM",
                "source": "clinical",
            },
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_assessment = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        after_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.update'
              AND resource_id = ?
            """,
            (assessment_id,),
        ).fetchone()["count"]

    assert after_assessment is not None
    assert dict(after_assessment) == dict(before_assessment)
    assert after_audit_count == before_audit_count


def test_delete_clinical_assessment_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assessment_id = created.json()["id"]

    response = client.delete(
        f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "deleted": True,
        "id": assessment_id,
    }


def test_delete_clinical_assessment_rolls_back_when_audit_write_fails(
    client,
    auth_headers,
    monkeypatch,
):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )

    assert created.status_code == 201

    assessment_id = created.json()["id"]

    with get_conn() as conn:
        before_assessment = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        before_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.delete'
              AND resource_id = ?
            """,
            (assessment_id,),
        ).fetchone()["count"]

    assert before_assessment is not None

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
            f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
            headers=auth_headers,
        )

    with get_conn() as conn:
        after_assessment = conn.execute(
            """
            SELECT *
            FROM clinical_assessments
            WHERE auth_id = ? AND id = ?
            """,
            (
                auth_id,
                assessment_id,
            ),
        ).fetchone()

        after_audit_count = conn.execute(
            """
            SELECT COUNT(*) AS count
            FROM audit_events
            WHERE action = 'clinical_assessment.delete'
              AND resource_id = ?
            """,
            (assessment_id,),
        ).fetchone()["count"]

    assert after_assessment is not None
    assert dict(after_assessment) == dict(before_assessment)
    assert after_audit_count == before_audit_count


def test_create_clinical_assessment_rejects_invalid_timestamp(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={
            "instrument": "CIWA-Ar",
            "score": 23,
            "assessed_at": "not-a-timestamp",
        },
        headers=auth_headers,
    )

    assert response.status_code == 400


def test_read_only_user_can_view_clinical_assessments(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    created = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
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
        f"/api/auths/{auth_id}/clinical-assessments",
    )

    assert response.status_code == 200
    assert len(response.json()["assessments"]) == 1


def test_read_only_user_cannot_create_clinical_assessment(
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
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers={"X-CSRF-Token": csrf_token},
    )

    assert response.status_code == 403


def test_assessment_delete_with_supporting_document_returns_conflict(
    client, auth_headers
):
    from authstatus_api.authorizations.documents import (
        ASSESSMENT_DOCUMENT_TYPE,
        create_auth_document,
    )

    auth_id = _create_auth(client, auth_headers)
    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )
    assert response.status_code == 201
    assessment_id = response.json()["id"]
    attachment = create_auth_document(
        auth_id,
        assessment_id=assessment_id,
        document_type=ASSESSMENT_DOCUMENT_TYPE,
        original_filename="evidence.pdf",
        pdf_bytes=b"%PDF-1.7\nsynthetic evidence",
    )
    assert attachment is not None

    response = client.delete(
        f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
        headers=auth_headers,
    )
    assert response.status_code == 409
    assert "Remove supporting documents" in response.json()["detail"]
    response = client.get(f"/api/auths/{auth_id}/documents", headers=auth_headers)
    assert response.status_code == 200
    assert response.json()["documents"] == []
    response = client.get(
        f"/api/auths/{auth_id}/documents/{attachment['id']}/pdf",
        headers=auth_headers,
    )
    assert response.status_code == 404
    response = client.delete(
        f"/api/auths/{auth_id}/documents/{attachment['id']}",
        headers=auth_headers,
    )
    assert response.status_code == 404


@pytest.fixture
def assessment_document_path(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)
    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )
    assert response.status_code == 201
    assessment_id = response.json()["id"]
    return (
        auth_id,
        assessment_id,
        (f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}/documents"),
    )


def _upload_assessment_document(client, headers, path, *, filename="evidence.pdf"):
    return client.post(
        path,
        params={"filename": filename},
        content=b"%PDF-1.7\nsynthetic evidence",
        headers={**headers, "Content-Type": "application/pdf"},
    )


def test_assessment_document_lifecycle_and_audit(
    client, auth_headers, assessment_document_path
):
    auth_id, assessment_id, path = assessment_document_path
    empty = client.get(path, headers=auth_headers)
    assert empty.status_code == 200
    assert empty.json() == {"documents": []}
    assert empty.headers["cache-control"] == "no-store, private"

    created = _upload_assessment_document(client, auth_headers, path)
    assert created.status_code == 201
    document = created.json()
    document_id = document["id"]
    assert document["auth_id"] == auth_id
    assert document["assessment_id"] == assessment_id
    assert document["document_type"] == "clinical_assessment"
    assert document["original_filename"] == "evidence.pdf"
    assert document["file_size_bytes"] == len(b"%PDF-1.7\nsynthetic evidence")
    assert created.headers["cache-control"] == "no-store, private"
    listed = client.get(path, headers=auth_headers)
    assert listed.json() == {"documents": [document]}
    downloaded = client.get(f"{path}/{document_id}/pdf", headers=auth_headers)
    assert downloaded.status_code == 200
    assert downloaded.content == b"%PDF-1.7\nsynthetic evidence"
    assert downloaded.headers["content-type"] == "application/pdf"
    assert downloaded.headers["content-disposition"].startswith("attachment;")
    assert downloaded.headers["cache-control"] == "no-store, private"
    deleted = client.delete(f"{path}/{document_id}", headers=auth_headers)
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True, "id": document_id}
    assert client.get(path, headers=auth_headers).json() == {"documents": []}
    assert (
        client.delete(
            f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
            headers=auth_headers,
        ).status_code
        == 200
    )

    with get_conn() as conn:
        rows = conn.execute("""
            SELECT action, resource_id, metadata FROM audit_events
            WHERE resource_type = 'clinical_assessment_document'
            ORDER BY id
            """).fetchall()
    assert [row["action"] for row in rows] == [
        "clinical_assessment_document.list",
        "clinical_assessment_document.create",
        "clinical_assessment_document.list",
        "clinical_assessment_document.download",
        "clinical_assessment_document.delete",
        "clinical_assessment_document.list",
    ]
    for row in rows:
        metadata = json.loads(row["metadata"])
        assert metadata["auth_id"] == auth_id
        assert metadata["assessment_id"] == assessment_id
        assert "evidence.pdf" not in row["metadata"]
        assert "synthetic evidence" not in row["metadata"]
        if row["action"] != "clinical_assessment_document.list":
            assert row["resource_id"] == document_id


def test_assessment_document_routes_isolate_owners_and_categories(
    client, auth_headers, assessment_document_path
):
    auth_id, assessment_id, path = assessment_document_path
    uploaded = _upload_assessment_document(client, auth_headers, path)
    assert uploaded.status_code == 201
    document_id = uploaded.json()["id"]
    second_auth_id = _create_auth(client, auth_headers)
    second = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=_assessment_payload(),
        headers=auth_headers,
    )
    assert second.status_code == 201
    second_id = second.json()["id"]
    wrong_owner = (
        f"/api/auths/{second_auth_id}/clinical-assessments/{assessment_id}/documents"
    )
    wrong_assessment = (
        f"/api/auths/{auth_id}/clinical-assessments/{second_id}/documents"
    )
    assert client.get(wrong_owner, headers=auth_headers).status_code == 404
    assert (
        _upload_assessment_document(client, auth_headers, wrong_owner).status_code
        == 404
    )
    assert client.get(wrong_assessment, headers=auth_headers).json() == {
        "documents": []
    }
    for base in (wrong_owner, wrong_assessment, f"/api/auths/{auth_id}/documents"):
        assert (
            client.get(f"{base}/{document_id}/pdf", headers=auth_headers).status_code
            == 404
        )
        assert (
            client.delete(f"{base}/{document_id}", headers=auth_headers).status_code
            == 404
        )
    ordinary = client.post(
        f"/api/auths/{auth_id}/documents",
        params={"document_type": "other", "filename": "ordinary.pdf"},
        content=b"%PDF-1.7\nordinary",
        headers={**auth_headers, "Content-Type": "application/pdf"},
    )
    assert ordinary.status_code == 201
    ordinary_id = ordinary.json()["id"]
    assert (
        client.get(f"{path}/{ordinary_id}/pdf", headers=auth_headers).status_code == 404
    )
    assert (
        client.delete(f"{path}/{ordinary_id}", headers=auth_headers).status_code == 404
    )
    assert client.get(path, headers=auth_headers).json()["documents"] == [
        uploaded.json()
    ]
    assert client.get(f"/api/auths/{auth_id}/documents", headers=auth_headers).json()[
        "documents"
    ] == [ordinary.json()]


@pytest.mark.parametrize(
    ("content_type", "body", "expected_status"),
    [
        ("text/plain", b"%PDF-1.7\nsynthetic", 415),
        ("application/pdf", b"not a pdf", 422),
        ("application/pdf", b"", 422),
        ("application/pdf", b"%PDF" + b"0" * (10 * 1024 * 1024), 413),
    ],
    ids=[
        "unsupported-content-type",
        "invalid-pdf",
        "empty-pdf",
        "oversized-pdf",
    ],
)
def test_assessment_document_upload_validation(
    client, auth_headers, assessment_document_path, content_type, body, expected_status
):
    _, _, path = assessment_document_path
    response = client.post(
        path,
        content=body,
        headers={**auth_headers, "Content-Type": content_type},
    )
    assert response.status_code == expected_status
    assert response.headers["cache-control"] == "no-store, private"
    assert client.get(path, headers=auth_headers).json() == {"documents": []}


def test_assessment_document_upload_shares_storage_limit(
    client, auth_headers, assessment_document_path, monkeypatch
):
    auth_id, _, path = assessment_document_path
    monkeypatch.setattr(
        "authstatus_api.authorizations.documents.MAX_AUTH_DOCUMENTS_PER_AUTH", 1
    )
    ordinary = client.post(
        f"/api/auths/{auth_id}/documents",
        params={"document_type": "other"},
        content=b"%PDF-1.7\nordinary",
        headers={**auth_headers, "Content-Type": "application/pdf"},
    )
    assert ordinary.status_code == 201
    assert _upload_assessment_document(client, auth_headers, path).status_code == 413
    assert client.get(path, headers=auth_headers).json() == {"documents": []}


def test_assessment_document_read_only_permissions(
    client, auth_headers, assessment_document_path
):
    _, _, path = assessment_document_path
    created = _upload_assessment_document(client, auth_headers, path)
    assert created.status_code == 201
    document_id = created.json()["id"]
    assert client.post("/api/security/logout", headers=auth_headers).status_code == 200
    create_user(
        "readonly@example.com", "correct horse battery staple", role="Read Only"
    )
    login = client.post(
        "/api/security/login",
        json={
            "username": "readonly@example.com",
            "password": "correct horse battery staple",
        },
    )
    assert login.status_code == 200
    csrf_token = client.cookies.get("carequeue_csrf")
    assert csrf_token
    headers = {"X-CSRF-Token": csrf_token}
    assert client.get(path).json() == {"documents": [created.json()]}
    assert client.get(f"{path}/{document_id}/pdf").status_code == 200
    assert _upload_assessment_document(client, headers, path).status_code == 403
    assert client.delete(f"{path}/{document_id}", headers=headers).status_code == 403


def test_assessment_document_requires_authentication_and_csrf(
    client, auth_headers, assessment_document_path
):
    _, _, path = assessment_document_path
    created = _upload_assessment_document(client, auth_headers, path)
    assert created.status_code == 201
    document_id = created.json()["id"]
    assert _upload_assessment_document(client, {}, path).status_code == 403
    assert client.delete(f"{path}/{document_id}").status_code == 403
    assert client.post("/api/security/logout", headers=auth_headers).status_code == 200
    assert client.get(path).status_code == 401
    assert client.get(f"{path}/{document_id}/pdf").status_code == 401
    assert _upload_assessment_document(client, {}, path).status_code == 401
    assert client.delete(f"{path}/{document_id}").status_code == 401


def test_voided_assessment_documents_remain_readable_but_not_writable(
    client, auth_headers, assessment_document_path
):
    auth_id, _, path = assessment_document_path
    created = _upload_assessment_document(client, auth_headers, path)
    assert created.status_code == 201
    document_id = created.json()["id"]
    assert (
        client.post(
            f"/api/auths/{auth_id}/void",
            json={"reason": "Duplicate authorization"},
            headers=auth_headers,
        ).status_code
        == 200
    )
    assert client.get(path, headers=auth_headers).json() == {
        "documents": [created.json()]
    }
    assert (
        client.get(f"{path}/{document_id}/pdf", headers=auth_headers).status_code == 200
    )
    assert _upload_assessment_document(client, auth_headers, path).status_code == 409
    assert (
        client.delete(f"{path}/{document_id}", headers=auth_headers).status_code == 409
    )


@pytest.mark.parametrize("operation", ["create", "delete"])
def test_assessment_document_mutations_roll_back_on_audit_failure(
    client, auth_headers, assessment_document_path, monkeypatch, operation
):
    auth_id, assessment_id, path = assessment_document_path
    initial = _upload_assessment_document(client, auth_headers, path)
    assert initial.status_code == 201
    document_id = initial.json()["id"]

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    with monkeypatch.context() as patch:
        patch.setattr(auths_router, "record_audit_event", fail_audit_write)
        with pytest.raises(RuntimeError, match="Synthetic audit write failure"):
            if operation == "create":
                _upload_assessment_document(client, auth_headers, path)
            else:
                client.delete(f"{path}/{document_id}", headers=auth_headers)

    assert client.get(path, headers=auth_headers).json() == {
        "documents": [initial.json()]
    }
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id FROM auth_documents WHERE auth_id = ? AND assessment_id = ?",
            (auth_id, assessment_id),
        ).fetchall()
    assert [row["id"] for row in rows] == [document_id]


def test_read_clinical_assessment_instrument_catalog(client, auth_headers):
    response = client.get(
        "/api/auths/clinical-assessments/instruments",
        headers=auth_headers,
    )

    assert response.status_code == 200

    instruments = {
        instrument["instrument"]: instrument
        for instrument in response.json()["instruments"]
    }

    assert instruments["AUDIT"]["max_score"] == 40
    assert instruments["AUDIT-C"]["max_score"] == 12
    assert instruments["BDI-II"]["max_score"] == 63
    assert instruments["MoCA Standard"]["max_score"] == 30
    assert instruments["MoCA Standard"]["whole_number"] is True


def test_clinical_assessment_instrument_catalog_requires_authentication(client):
    response = client.get(
        "/api/auths/clinical-assessments/instruments",
    )

    assert response.status_code == 401


def test_create_clinical_assessment_rejects_out_of_range_score(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={
            "instrument": "MoCA Standard",
            "score": 31,
            "assessed_at": "2026-12-01",
        },
        headers=auth_headers,
    )

    assert response.status_code == 400
    assert "score must be" in response.json()["detail"]


def test_update_clinical_assessment_rejects_out_of_range_score(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)
    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json={
            "instrument": "BDI-II",
            "score": 20,
            "assessed_at": "2026-12-01",
        },
        headers=auth_headers,
    )

    assert response.status_code == 201

    assessment_id = response.json()["id"]
    response = client.patch(
        f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
        json={"score": 64},
        headers=auth_headers,
    )

    assert response.status_code == 400


def test_structured_assessment_api_round_trip(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/clinical-assessments"

    response = client.post(
        path,
        headers=auth_headers,
        json={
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

    assert response.status_code == 201

    assessment = response.json()

    assert assessment["score"] is None
    assert assessment["instrument_version"] == "1"
    assert assessment["results"][0]["numeric_value"] == 12

    response = client.patch(
        f"{path}/{assessment['id']}",
        headers=auth_headers,
        json={"loc": "PHP"},
    )

    assert response.status_code == 200
    assert response.json()["results"] == assessment["results"]

    response = client.get(path, headers=auth_headers)

    assert response.status_code == 200
    assert response.json()["assessments"][0]["results"] == assessment["results"]


def test_structured_assessment_update_rolls_back_on_audit_failure(
    client,
    auth_headers,
    monkeypatch,
):
    auth_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/clinical-assessments"

    response = client.post(
        path,
        headers=auth_headers,
        json={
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

    assert response.status_code == 201
    assessment = response.json()

    def fail_audit_write(**kwargs):
        raise RuntimeError("Synthetic audit write failure.")

    with monkeypatch.context() as patch:
        patch.setattr(
            auths_router,
            "record_audit_event",
            fail_audit_write,
        )

        with pytest.raises(
            RuntimeError,
            match="Synthetic audit write failure.",
        ):
            client.patch(
                f"{path}/{assessment['id']}",
                headers=auth_headers,
                json={
                    "results": [
                        {
                            "component_key": "component_b",
                            "numeric_value": 20,
                        },
                    ],
                },
            )

    response = client.get(path, headers=auth_headers)

    assert response.status_code == 200
    assert response.json()["assessments"] == [
        {
            **assessment,
            "documents": [],
            "original_score": None,
            "quality_issues": [
                "Unregistered instrument. Score range cannot be verified",
            ],
        }
    ]


def test_instrument_catalog_exposes_structured_result_definitions(
    client,
    auth_headers,
):
    response = client.get(
        "/api/auths/clinical-assessments/instruments",
        headers=auth_headers,
    )

    assert response.status_code == 200

    instruments = {item["instrument"]: item for item in response.json()["instruments"]}

    dass = instruments["DASS-21"]

    assert dass["min_score"] is None
    assert dass["max_score"] is None

    formats = {item["scoring_method"]: item for item in dass["result_formats"]}

    assert set(formats) == {
        "raw_subscale",
        "doubled_subscale",
    }

    assert len(formats["raw_subscale"]["components"]) == 3
    assert len(formats["doubled_subscale"]["components"]) == 3

    assert all(
        component["max_score"] == 42
        for component in formats["doubled_subscale"]["components"]
    )

    assert instruments["MDQ"]["version_required"] is True
    assert instruments["MDQ"]["version_options"] == ["Standard"]

    assert instruments["C-SSRS"]["version_required"] is True
    assert "Screener" in instruments["C-SSRS"]["version_options"]
    assert "SSRS" in instruments["C-SSRS"]["aliases"]

    assert instruments["DLA-20 Average"]["whole_number"] is False

    assert instruments["PCL-5"]["max_score"] == 80
    assert instruments["PC-PTSD-5"]["max_score"] == 5

    assert instruments["PHQ-9"]["score_bands"][-1] == {
        "max_score": 27,
        "label": "Severe depressive symptoms",
    }

    assert instruments["COWS"]["score_bands"][-1] == {
        "max_score": 48,
        "label": "Severe opioid withdrawal score",
    }

    assert instruments["CIWA-Ar"]["score_bands"][-1] == {
        "max_score": 67,
        "label": "Severe-range alcohol withdrawal score",
    }

    assert instruments["PCL-5"]["score_guidance"]
    assert instruments["PCL-5"]["score_bands"] == []

    assert instruments["CIWA-B"]["score_guidance"]
    assert instruments["CIWA-B"]["score_bands"] == []

    assert instruments["PC-PTSD-5"]["score_guidance"]
    assert len(instruments["PC-PTSD-5"]["score_bands"]) == 3


def test_create_dass_assessment_endpoint(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        headers=auth_headers,
        json={
            "instrument": "DASS-21",
            "score": None,
            "assessed_at": "2026-12-01",
            "scoring_method": "raw_subscale",
            "results": [
                {
                    "component_key": "depression",
                    "numeric_value": 10,
                },
                {
                    "component_key": "anxiety",
                    "numeric_value": 5,
                },
                {
                    "component_key": "stress",
                    "numeric_value": 15,
                },
            ],
        },
    )

    assert response.status_code == 201

    assessment = response.json()

    assert assessment["instrument"] == "DASS-21"
    assert assessment["score"] is None
    assert assessment["scoring_method"] == "raw_subscale"
    assert len(assessment["results"]) == 3


@pytest.mark.parametrize(
    ("assessed_at", "expected_status"),
    [
        ("2026-01-01", 400),
        ("2026-01-02", 201),
        ("2026-01-03", 201),
        ("2026-01-03T08:30:00-08:00", 201),
        ("9999-12-31", 400),
    ],
)
def test_assessment_admission_date_boundaries(
    client,
    auth_headers,
    assessed_at,
    expected_status,
):
    auth_id = _create_auth(client, auth_headers)

    response = client.patch(
        f"/api/auths/{auth_id}",
        json={
            "admission_date": "2026-01-02",
            "auth_start_date": "2026-01-05",
        },
        headers=auth_headers,
    )

    assert response.status_code == 200

    payload = _assessment_payload()
    payload["assessed_at"] = assessed_at

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=payload,
        headers=auth_headers,
    )

    assert response.status_code == expected_status


def test_assessment_rejects_date_correction_before_admission(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    response = client.patch(
        f"/api/auths/{auth_id}",
        json={"admission_date": "2026-01-02"},
        headers=auth_headers,
    )
    assert response.status_code == 200

    payload = _assessment_payload()
    payload["assessed_at"] = "2026-01-03"

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=payload,
        headers=auth_headers,
    )
    assert response.status_code == 201

    assessment_id = response.json()["id"]

    response = client.patch(
        f"/api/auths/{auth_id}/clinical-assessments/{assessment_id}",
        json={"assessed_at": "2026-01-01"},
        headers=auth_headers,
    )

    assert response.status_code == 400

    response = client.get(
        f"/api/auths/{auth_id}/clinical-assessments",
        headers=auth_headers,
    )

    assert response.json()["assessments"][0]["assessed_at"] == "2026-01-03"


def test_existing_assessment_is_preserved_after_admission_date_is_recorded(
    client,
    auth_headers,
):
    auth_id = _create_auth(client, auth_headers)

    payload = _assessment_payload()
    payload["assessed_at"] = "2026-01-01"

    response = client.post(
        f"/api/auths/{auth_id}/clinical-assessments",
        json=payload,
        headers=auth_headers,
    )
    assert response.status_code == 201

    assessment = response.json()

    response = client.patch(
        f"/api/auths/{auth_id}",
        json={"admission_date": "2026-01-02"},
        headers=auth_headers,
    )
    assert response.status_code == 200

    response = client.get(
        f"/api/auths/{auth_id}/clinical-assessments",
        headers=auth_headers,
    )

    assert response.status_code == 200
    assert response.json()["assessments"] == [
        {
            **assessment,
            "documents": [],
            "original_score": None,
            "quality_issues": [
                "Pre-admission assessment has no linked PDF",
            ],
        }
    ]


def _pre_admission_upload(
    client, auth_headers, *, pdf_bytes=b"%PDF-1.7\nsynthetic evidence"
):
    from base64 import b64encode

    auth_id = _create_auth(client, auth_headers)
    response = client.patch(
        f"/api/auths/{auth_id}",
        json={"admission_date": "2026-01-02"},
        headers=auth_headers,
    )
    assert response.status_code == 200

    path = f"/api/auths/{auth_id}/clinical-assessments"
    payload = {**_assessment_payload(), "assessed_at": "2026-01-01T09:30:00"}
    upload = {
        "assessment": payload,
        "filename": "evidence.pdf",
        "pdf_base64": b64encode(pdf_bytes).decode("ascii"),
    }
    return auth_id, path, upload


def test_pre_admission_assessment_with_document(client, auth_headers):
    auth_id, path, upload = _pre_admission_upload(client, auth_headers)

    response = client.post(f"{path}/with-document", json=upload, headers=auth_headers)
    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store, private"

    assessment_id = response.json()["id"]
    document_path = f"{path}/{assessment_id}/documents"
    documents = client.get(document_path, headers=auth_headers).json()["documents"]
    assert len(documents) == 1
    document = documents[0]
    assert document["assessment_id"] == assessment_id
    assert document["auth_id"] == auth_id

    with get_conn() as conn:
        row = conn.execute(
            "SELECT encrypted_pdf FROM auth_documents WHERE id = ?",
            (document["id"],),
        ).fetchone()
        assert bytes(row["encrypted_pdf"]).startswith(b"enc:")
        assert b"synthetic evidence" not in bytes(row["encrypted_pdf"])

        audits = conn.execute("""
            SELECT action, metadata FROM audit_events
            WHERE action IN ('clinical_assessment.create', 'clinical_assessment_document.create')
            ORDER BY id
            """).fetchall()

    assert [row["action"] for row in audits] == [
        "clinical_assessment.create",
        "clinical_assessment_document.create",
    ]
    for row in audits:
        assert "evidence.pdf" not in row["metadata"]
        assert "pdf_base64" not in row["metadata"]


@pytest.mark.parametrize(
    "failure", ["invalid_pdf", "invalid_base64", "future", "before_birth", "quota"]
)
def test_assessment_upload_rejection_leaves_no_assessment_or_document(
    client, auth_headers, monkeypatch, failure
):
    auth_id, path, upload = _pre_admission_upload(
        client,
        auth_headers,
        pdf_bytes=(
            b"not a PDF"
            if failure == "invalid_pdf"
            else b"%PDF-1.7\nsynthetic evidence"
        ),
    )

    expected_status = 422
    if failure == "invalid_base64":
        upload["pdf_base64"] = "!!!"
    elif failure == "future":
        upload["assessment"]["assessed_at"] = "9999-12-31"
        expected_status = 400
    elif failure == "before_birth":
        response = client.patch(
            f"/api/auths/{auth_id}",
            json={"date_of_birth": "2000-01-01"},
            headers=auth_headers,
        )
        assert response.status_code == 200
        upload["assessment"]["assessed_at"] = "1999-12-31"
        expected_status = 400
    elif failure == "quota":
        monkeypatch.setattr(
            "authstatus_api.authorizations.documents.MAX_AUTH_DOCUMENTS_PER_AUTH", 0
        )
        expected_status = 413

    response = client.post(f"{path}/with-document", json=upload, headers=auth_headers)

    assert response.status_code == expected_status
    assert response.headers["cache-control"] == "no-store, private"
    with get_conn() as conn:
        for table in ("clinical_assessments", "auth_documents"):
            row = conn.execute(
                f"SELECT COUNT(*) AS count FROM {table} WHERE auth_id = ?",
                (auth_id,),
            ).fetchone()
            assert row["count"] == 0


def test_pre_admission_last_document_is_protected(client, auth_headers):
    _, path, upload = _pre_admission_upload(client, auth_headers)

    created = client.post(f"{path}/with-document", json=upload, headers=auth_headers)
    assert created.status_code == 201
    assessment_path = f"{path}/{created.json()['id']}"
    documents_path = f"{assessment_path}/documents"
    first = client.get(documents_path, headers=auth_headers).json()["documents"][0]
    second = _upload_assessment_document(client, auth_headers, documents_path)
    assert second.status_code == 201

    assert (
        client.delete(
            f"{documents_path}/{second.json()['id']}", headers=auth_headers
        ).status_code
        == 200
    )

    assert (
        client.delete(
            f"{documents_path}/{first['id']}", headers=auth_headers
        ).status_code
        == 409
    )

    assert client.get(documents_path, headers=auth_headers).json() == {
        "documents": [first]
    }

    assert client.delete(assessment_path, headers=auth_headers).status_code == 409
    assert (
        client.delete(
            assessment_path,
            params={"delete_documents": "true"},
            headers=auth_headers,
        ).status_code
        == 200
    )

    assert client.get(path, headers=auth_headers).json() == {"assessments": []}


def test_date_correction_before_admission_with_existing_pdf(client, auth_headers):
    _, path, upload = _pre_admission_upload(client, auth_headers)
    upload["assessment"]["assessed_at"] = "2026-01-03"

    created = client.post(f"{path}/with-document", json=upload, headers=auth_headers)
    assert created.status_code == 201
    assessment_path = f"{path}/{created.json()['id']}"

    updated = client.patch(
        assessment_path,
        json={"assessed_at": "2026-01-01"},
        headers=auth_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["assessed_at"] == "2026-01-01"


def test_assessment_upload_rolls_back_when_document_audit_fails(
    client, auth_headers, monkeypatch
):
    auth_id, path, upload = _pre_admission_upload(client, auth_headers)
    original_audit = auths_router.record_audit_event

    def fail_document_audit(**kwargs):
        if kwargs["action"] == "clinical_assessment_document.create":
            raise RuntimeError("Synthetic document audit failure.")
        return original_audit(**kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(auths_router, "record_audit_event", fail_document_audit)
        with pytest.raises(RuntimeError, match="Synthetic document audit failure"):
            client.post(f"{path}/with-document", json=upload, headers=auth_headers)

    with get_conn() as conn:
        for table in ("clinical_assessments", "auth_documents"):
            row = conn.execute(
                f"SELECT COUNT(*) AS count FROM {table} WHERE auth_id = ?",
                (auth_id,),
            ).fetchone()
            assert row["count"] == 0

        count = conn.execute(
            "SELECT COUNT(*) AS count FROM audit_events WHERE action = 'clinical_assessment.create'"
        ).fetchone()["count"]
        assert count == 0


def test_assessment_upload_requires_authentication_and_csrf(client, auth_headers):
    _, path, upload = _pre_admission_upload(client, auth_headers)
    assert client.post(f"{path}/with-document", json=upload).status_code == 403
    client.cookies.clear()
    assert (
        client.post(
            f"{path}/with-document", json=upload, headers=auth_headers
        ).status_code
        == 401
    )



def test_authorization_quality_alerts_are_live_and_record_scoped(client, auth_headers):
    auth_id = _create_auth(client, auth_headers)
    other_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/clinical-assessments"
    payload = {"instrument": "PHQ-9", "score": 15, "assessed_at": "2025-01-01"}
    first = client.post(path, json=payload, headers=auth_headers)
    second = client.post(path, json=payload, headers=auth_headers)
    assert first.status_code == second.status_code == 201

    listing = client.get("/api/auths", headers=auth_headers)
    assert listing.status_code == 200
    assert listing.headers["cache-control"] == "no-store, private"
    records = {row["id"]: row for row in listing.json()["auths"]}
    alerts = records[auth_id]["quality_alerts"]
    assert {alert["assessment_id"] for alert in alerts} == {first.json()["id"], second.json()["id"]}
    assert all(alert["instrument"] == "PHQ-9" for alert in alerts)
    assert all("Possible duplicate" in alert["issues"][0] for alert in alerts)
    assert records[other_id]["quality_alerts"] == []

    corrected = client.patch(
        f"{path}/{second.json()['id']}", json={"assessed_at": "2025-01-02"}, headers=auth_headers
    )
    assert corrected.status_code == 200
    assert client.get(f"/api/auths/{auth_id}", headers=auth_headers).json()["quality_alerts"] == []
    updated = client.patch(
        f"/api/auths/{auth_id}", json={"date_of_birth": "2025-01-03"}, headers=auth_headers
    )
    assert updated.status_code == 200
    assert len(updated.json()["quality_alerts"]) == 2

    client.post("/api/security/logout", headers=auth_headers)
    assert client.get("/api/auths").status_code == 401
    create_user("quality-reader@example.com", "correct horse battery staple", role="Read Only")
    login = client.post("/api/security/login", json={
        "username": "quality-reader@example.com", "password": "correct horse battery staple"
    })
    assert login.status_code == 200
    assert len(client.get(f"/api/auths/{auth_id}").json()["quality_alerts"]) == 2
    csrf = client.cookies.get("carequeue_csrf")
    denied = client.patch(
        f"{path}/{first.json()['id']}",
        json={"assessed_at": "2025-02-01"},
        headers={"X-CSRF-Token": csrf},
    )
    assert denied.status_code == 403


def test_original_score_proof_persists_and_is_bound_to_document(client, auth_headers):
    from base64 import b64decode
    from hashlib import sha256

    from authstatus_api.pdf_intake.score_provenance import issue_score_proof, verify_score_proof
    from authstatus_api.security.users import get_user_by_username

    auth_id, path, upload = _pre_admission_upload(client, auth_headers)
    user = get_user_by_username("ur@example.com")
    assert user is not None
    upload["assessment"].update(instrument="PHQ-9", score=23, source="imported")
    digest = sha256(b64decode(upload["pdf_base64"])).hexdigest()
    proof = issue_score_proof(user["id"], digest, "PHQ-9", "21")
    assert proof
    with pytest.raises(ValueError, match="Invalid or expired"):
        verify_score_proof(proof, user["id"] + 1, b64decode(upload["pdf_base64"]))
    with pytest.raises(ValueError, match="Invalid or expired"):
        verify_score_proof(proof, user["id"], b"different PDF")
    upload["score_proof"] = proof
    invalid = client.post(
        f"{path}/with-document", json={**upload, "score_proof": proof[:-4] + "aaaa"},
        headers=auth_headers,
    )
    assert invalid.status_code == 422
    created = client.post(f"{path}/with-document", json=upload, headers=auth_headers)
    assert created.status_code == 201
    assessment_id = created.json()["id"]
    row = client.get(path, headers=auth_headers).json()["assessments"][0]
    assert row["original_score"]["score"] == 21
    assert row["documents"][0]["id"] == row["original_score"]["document_id"]
    assert row["documents"][0]["auth_id"] == auth_id
    assert "Recorded result differs from original extracted score" in row["quality_issues"]
    assert client.patch(
        f"{path}/{assessment_id}", json={"score": 20}, headers=auth_headers
    ).status_code == 200
    assert client.get(path, headers=auth_headers).json()["assessments"][0]["original_score"]["score"] == 21
    assert client.patch(
        f"{path}/{assessment_id}", json={"score": 21}, headers=auth_headers
    ).status_code == 200
    row = client.get(path, headers=auth_headers).json()["assessments"][0]
    assert "Recorded result differs from original extracted score" not in row["quality_issues"]


def test_review_quality_alerts_admin_only_and_audited(client, auth_headers, monkeypatch):
    from authstatus_api.authorizations import quality_alert_management
    from authstatus_api.security.users import get_user_by_username

    auth_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/clinical-assessments"
    payload = {"instrument": "PHQ-9", "score": 12, "assessed_at": "2025-01-01"}
    for _ in range(2):
        assert client.post(path, json=payload, headers=auth_headers).status_code == 201
    endpoint = "/api/auths/quality-alerts/review"
    assert client.post(endpoint, headers=auth_headers).status_code == 403
    ur = get_user_by_username("ur@example.com")
    assert ur is not None
    with get_conn() as conn:
        conn.execute("UPDATE users SET role = 'Admin' WHERE id = ?", (ur["id"],))
    listed = client.post(endpoint, headers=auth_headers)
    assert listed.status_code == 200
    alert = next(row for row in listed.json()["alerts"] if row["assessment_id"])
    key = alert["key"]
    request = {"key": key, "action": "dismiss", "reason": "reviewed_no_action"}
    with monkeypatch.context() as patch:
        def fail(**_kwargs):
            raise RuntimeError("audit failure")
        patch.setattr(quality_alert_management, "record_audit_event", fail)
        with pytest.raises(RuntimeError, match="audit failure"):
            client.post(endpoint, json=request, headers=auth_headers)
    assert next(row for row in client.post(endpoint, headers=auth_headers).json()["alerts"]
                if row["key"] == key)["status"] == "active"
    dismissed = client.post(endpoint, json=request, headers=auth_headers)
    assert dismissed.status_code == 200
    assert next(row for row in dismissed.json()["alerts"] if row["key"] == key)["status"] == "dismissed"
    assert client.post(
        endpoint, json={"key": key, "action": "restore"}, headers=auth_headers
    ).status_code == 200
    assert client.post(
        endpoint, json={"key": key, "action": "acknowledge"}, headers=auth_headers
    ).status_code == 200
    assert client.patch(
        f"{path}/{alert['assessment_id']}", json={"assessed_at": "2025-01-02"}, headers=auth_headers
    ).status_code == 200
    archived = client.post(endpoint, headers=auth_headers).json()["alerts"]
    assert next(row for row in archived if row["key"] == key)["status"] == "resolved"
    with get_conn() as conn:
        actions = {row["action"] for row in conn.execute("SELECT action FROM audit_events")}
    assert {"quality_alert.dismiss", "quality_alert.restore", "quality_alert.acknowledge",
            "quality_alert.resolve"} <= actions


def test_bulk_quality_alert_review_and_pending_status(client, auth_headers):
    from authstatus_api.security.users import get_user_by_username

    auth_id = _create_auth(client, auth_headers)
    path = f"/api/auths/{auth_id}/clinical-assessments"
    for _ in range(2):
        assert client.post(
            path, json={"instrument": "PHQ-9", "score": 12, "assessed_at": "2025-01-01"},
            headers=auth_headers,
        ).status_code == 201

    endpoint = "/api/auths/quality-alerts/review"
    status_url = "/api/notes/registered-name-reviews/status"
    user = get_user_by_username("ur@example.com")
    assert user is not None
    with get_conn() as conn:
        conn.execute("UPDATE users SET role = 'Admin' WHERE id = ?", (user["id"],))
        conn.execute("DELETE FROM registered_name_reviews")

    assert client.get(status_url).json() == {"pending": True}
    active = client.post(endpoint, headers=auth_headers).json()["alerts"]
    keys = [row["key"] for row in active if row["status"] == "active"]
    assert len(keys) >= 2
    stale = client.post(
        endpoint, json={"keys": [keys[0], "f" * 64], "action": "acknowledge"}, headers=auth_headers
    )
    assert stale.status_code == 409
    assert client.get(status_url).json() == {"pending": True}
    after_stale = client.post(endpoint, headers=auth_headers).json()["alerts"]
    assert all(row["status"] == "active" for row in after_stale)
    result = client.post(endpoint, json={"keys": keys, "action": "acknowledge"}, headers=auth_headers)
    assert result.status_code == 200
    assert client.get(status_url).json() == {"pending": False}
    dismissed = client.post(
        endpoint, json={"keys": keys, "action": "dismiss", "reason": "reviewed_no_action"},
        headers=auth_headers,
    )
    assert dismissed.status_code == 200
    assert all(row["status"] == "dismissed" for row in dismissed.json()["alerts"])
    assert client.get(status_url).json() == {"pending": False}
    with get_conn() as conn:
        for action in ("quality_alert.acknowledge", "quality_alert.dismiss"):
            count = conn.execute("SELECT COUNT(*) FROM audit_events WHERE action = ?", (action,)).fetchone()
            assert count[0] == len(keys)
    assert client.post(
        endpoint, json={"key": keys[0], "action": "restore"}, headers=auth_headers
    ).status_code == 200
    assert client.get(status_url).json() == {"pending": True}
