from __future__ import annotations

from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from authstatus_api.audit.verification import verify_audit_chain
from authstatus_api.authorizations.encryption import rotate_field_encryption_data
from authstatus_api.backups.service import (
    create_encrypted_database_backup,
    restore_encrypted_database_backup,
    verify_encrypted_database_backup,
)
from authstatus_api.crypto import (
    EncryptionConfigError,
    decrypt_text,
    generate_encryption_key,
)
from authstatus_api.database_encryption.sqlcipher_probe import (
    apply_sqlcipher_key,
    import_sqlcipher,
)
from authstatus_api.main import create_app
from authstatus_api.notes.encryption import decrypt_note_content
from authstatus_api.persistence.connections import get_conn
from authstatus_api.security.users import create_user, update_user
from authstatus_api.settings import get_settings

PASSWORD = "correct horse battery staple"
CONTENT = {
    "title": "Synthetic reminder",
    "body": "Synthetic private note",
    "reminder_date": "2026-12-15",
    "pinned": True,
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_BACKUP_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()
    with TestClient(create_app()) as test_client:
        yield test_client


def login(client, username):
    client.cookies.clear()
    response = client.post(
        "/api/security/login", json={"username": username, "password": PASSWORD}
    )
    assert response.status_code == 200
    return {"X-CSRF-Token": client.cookies["carequeue_csrf"]}


def assert_no_store(response):
    assert response.headers["cache-control"] == "no-store, private"


def test_notes_require_authenticated_session(client):
    response = client.get("/api/notes")
    assert response.status_code == 401
    assert_no_store(response)

    response = client.get("/api/notes/users/1")
    assert response.status_code == 401
    assert_no_store(response)


@pytest.mark.parametrize("role", ["Admin", "UR", "Read Only"])
def test_owner_can_create_update_and_delete(client, role):
    create_user("writer@example.com", PASSWORD, role=role)
    headers = login(client, "writer@example.com")
    created = client.post("/api/notes", json=CONTENT, headers=headers)
    assert created.status_code == 201
    assert_no_store(created)
    note = created.json()
    assert note["revision"] == 1
    assert "owner_id" not in note
    response = client.get("/api/notes")
    assert response.json() == {"notes": [note], "limit": 100}
    assert_no_store(response)
    updated = client.patch(
        f"/api/notes/{note['id']}",
        json={**CONTENT, "body": "Updated", "revision": 1},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["revision"] == 2
    stale = client.patch(
        f"/api/notes/{note['id']}", json={**CONTENT, "revision": 1}, headers=headers
    )
    assert stale.status_code == 409
    assert_no_store(stale)
    deleted = client.delete(f"/api/notes/{note['id']}?revision=2", headers=headers)
    assert deleted.json() == {"deleted": True}
    assert client.get("/api/notes").json()["notes"] == []


@pytest.mark.parametrize(
    "owner_role",
    ["Admin", "UR", "Read Only"],
)
def test_admin_can_inspect_but_not_modify_another_owners_notes(
    client,
    owner_role,
):
    owner = create_user(
        "owner@example.com",
        PASSWORD,
        role=owner_role,
    )

    create_user(
        "admin@example.com",
        PASSWORD,
        role="Admin",
    )

    headers = login(client, "owner@example.com")

    created = client.post(
        "/api/notes",
        json=CONTENT,
        headers=headers,
    )

    assert created.status_code == 201

    note_id = created.json()["id"]

    headers = login(client, "admin@example.com")

    assert client.get("/api/notes").json()["notes"] == []

    inspected = client.get(f"/api/notes/users/{owner['id']}")

    assert inspected.status_code == 200
    assert inspected.json() == {
        "notes": [created.json()],
        "limit": 100,
    }
    assert_no_store(inspected)

    update = client.patch(
        f"/api/notes/{note_id}",
        json={**CONTENT, "revision": 1},
        headers=headers,
    )

    assert update.status_code == 404

    delete = client.delete(
        f"/api/notes/{note_id}?revision=1",
        headers=headers,
    )

    assert delete.status_code == 404

    login(client, "owner@example.com")

    assert client.get("/api/notes").json()["notes"] == [created.json()]


@pytest.mark.parametrize("role", ["UR", "Read Only"])
def test_non_admin_cannot_inspect_or_modify_another_owners_notes(
    client,
    role,
):
    owner = create_user(
        "owner@example.com",
        PASSWORD,
        role="Admin",
    )

    headers = login(client, "owner@example.com")

    created = client.post(
        "/api/notes",
        json=CONTENT,
        headers=headers,
    )

    assert created.status_code == 201

    note = created.json()

    create_user(
        "reader@example.com",
        PASSWORD,
        role=role,
    )

    headers = login(client, "reader@example.com")

    assert client.get("/api/notes").json()["notes"] == []

    inspected = client.get(f"/api/notes/users/{owner['id']}")

    assert inspected.status_code == 403
    assert_no_store(inspected)

    assert (
        client.patch(
            f"/api/notes/{note['id']}",
            json={**CONTENT, "revision": 1},
            headers=headers,
        ).status_code
        == 404
    )

    assert (
        client.delete(
            f"/api/notes/{note['id']}?revision=1",
            headers=headers,
        ).status_code
        == 404
    )


def test_admin_can_inspect_disabled_user_notes(client):
    owner = create_user(
        "owner@example.com",
        PASSWORD,
        role="UR",
    )

    create_user(
        "admin@example.com",
        PASSWORD,
        role="Admin",
    )

    headers = login(client, "owner@example.com")

    created = client.post(
        "/api/notes",
        json=CONTENT,
        headers=headers,
    )

    assert created.status_code == 201

    update_user(owner["id"], is_active=False)

    login(client, "admin@example.com")

    response = client.get(f"/api/notes/users/{owner['id']}")

    assert response.status_code == 200
    assert response.json()["notes"] == [created.json()]
    assert_no_store(response)

    response = client.get("/api/notes/users/9223372036854775807")

    assert response.status_code == 404
    assert_no_store(response)


def test_csrf_validation_and_safe_errors(client):
    create_user("writer@example.com", PASSWORD, role="UR")
    headers = login(client, "writer@example.com")
    assert client.post("/api/notes", json=CONTENT).status_code == 403
    invalid = client.post(
        "/api/notes", json={**CONTENT, "owner_id": 42}, headers=headers
    )
    assert invalid.status_code == 422
    assert invalid.json() == {"detail": "Invalid request."}
    assert_no_store(invalid)
    oversized = client.post(
        "/api/notes", content=b"x" * (256 * 1024 + 1), headers=headers
    )
    assert oversized.status_code == 413
    assert_no_store(oversized)
    assert client.get("/api/notes").json()["notes"] == []


def test_disabled_user_cannot_read_notes(client):
    user = create_user("writer@example.com", PASSWORD, role="UR")
    headers = login(client, "writer@example.com")
    assert client.post("/api/notes", json=CONTENT, headers=headers).status_code == 201
    update_user(user["id"], is_active=False)
    assert client.get("/api/notes").status_code == 401


def test_note_survives_database_backup_and_field_rotation(
    client, monkeypatch, tmp_path
):
    create_user("writer@example.com", PASSWORD, role="UR")
    headers = login(client, "writer@example.com")
    created = client.post("/api/notes", json=CONTENT, headers=headers)
    assert created.status_code == 201
    backup = create_encrypted_database_backup(backup_directory=tmp_path / "backups")
    verify_encrypted_database_backup(backup_path=backup)
    restored = restore_encrypted_database_backup(
        backup_path=backup, restore_directory=tmp_path / "restores"
    )
    driver = import_sqlcipher()
    with closing(driver.connect(str(restored))) as conn:
        apply_sqlcipher_key(conn, get_settings().sqlcipher_key)
        row = conn.execute("SELECT encrypted_content FROM personal_notes").fetchone()
        assert decrypt_note_content(row[0]).title == CONTENT["title"]
    previous_key = get_settings().encryption_key
    assert verify_audit_chain()["valid"] is True
    with closing(get_conn()) as conn:
        original = conn.execute(
            "SELECT encrypted_content FROM personal_notes"
        ).fetchone()[0]

    monkeypatch.setenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY", previous_key)
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()
    with pytest.raises(EncryptionConfigError, match="Audit chain verification failed"):
        rotate_field_encryption_data()
    with closing(get_conn()) as conn:
        assert (
            conn.execute("SELECT encrypted_content FROM personal_notes").fetchone()[0]
            == original
        )

    monkeypatch.setenv("AUTHSTATUS_AUDIT_CHAIN_KEY", previous_key)
    get_settings.cache_clear()
    assert rotate_field_encryption_data()["personal_notes"] == 1
    monkeypatch.delenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY")
    get_settings.cache_clear()
    assert verify_audit_chain()["valid"] is True
    with closing(get_conn()) as conn:
        row = conn.execute("SELECT encrypted_content FROM personal_notes").fetchone()
        assert decrypt_note_content(row[0]).body == CONTENT["body"]


def test_reminder_and_admin_delete_routes(client):
    owner = create_user("owner@example.com", PASSWORD, role="Read Only")
    create_user("admin@example.com", PASSWORD, role="Admin")
    headers = login(client, "owner@example.com")
    created = client.post("/api/notes", json=CONTENT, headers=headers)
    assert created.status_code == 201
    note = created.json()
    note_url = f"/api/notes/{note['id']}"
    delete_url = f"/api/notes/users/{owner['id']}/{note['id']}"
    response = client.get("/api/notes/reminders")
    assert response.json() == {
        "reminders": [
            {
                "id": note["id"],
                "title": note["title"],
                "reminder_date": note["reminder_date"],
            }
        ]
    }
    assert_no_store(response)
    response = client.get(note_url)
    assert response.json() == note
    assert_no_store(response)
    assert client.delete(delete_url + "?revision=1", headers=headers).status_code == 403
    headers = login(client, "admin@example.com")
    assert client.get("/api/notes/reminders").json() == {"reminders": []}
    assert client.get(note_url).status_code == 404
    assert client.delete(delete_url + "?revision=1").status_code == 403
    assert client.delete(delete_url + "?revision=2", headers=headers).status_code == 409
    response = client.delete(delete_url + "?revision=1", headers=headers)
    assert response.status_code == 200
    assert response.json() == {"deleted": True}
    assert_no_store(response)
    login(client, "owner@example.com")
    assert client.get(note_url).status_code == 404
    assert client.get("/api/notes/reminders").json() == {"reminders": []}


def _authorization_payload(**overrides):
    return {
        "facility": "Synthetic Clinic",
        "insurance": "Synthetic Payer",
        "client_name": "Synthetic Patient",
        "member_id": "TEST-IDENTIFIER",
        "loc": "RTC",
        "submission_methods": "Fax",
        "auth_type": "Concurrent",
        "status": "In Progress",
        **overrides,
    }


def test_registered_name_reviews_from_authorization_saves(client):
    create_user("writer@example.com", PASSWORD, role="UR")
    create_user("admin@example.com", PASSWORD, role="Admin")
    create_user("otheradmin@example.com", PASSWORD, role="Admin")
    create_user("reader@example.com", PASSWORD, role="Read Only")
    url = "/api/notes/registered-name-reviews"
    status_url = f"{url}/status"
    assert client.get(url).status_code == 401
    assert client.get(status_url).status_code == 401
    headers = login(client, "writer@example.com")
    created = client.post("/api/auths", json=_authorization_payload(), headers=headers)
    assert created.status_code == 201
    auth_id = created.json()["id"]
    assert (
        client.post(
            "/api/auths",
            json=_authorization_payload(
                facility=" synthetic   CLINIC ", insurance="SYNTHETIC PAYER"
            ),
            headers=headers,
        ).status_code
        == 201
    )
    assert (
        client.patch(
            f"/api/auths/{auth_id}", json={"insurance": "Other"}, headers=headers
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/auths/{auth_id}",
            json={"insurance": "Another Payer"},
            headers=headers,
        ).status_code
        == 200
    )
    assert client.get(url).status_code == 403
    assert client.get(status_url).status_code == 403
    assert client.delete(f"{url}/1", headers=headers).status_code == 403
    headers = login(client, "reader@example.com")
    assert client.get(url).status_code == 403
    assert client.get(status_url).status_code == 403
    assert client.delete(f"{url}/1", headers=headers).status_code == 403
    headers = login(client, "admin@example.com")
    with closing(get_conn()) as conn:
        before = [
            tuple(row)
            for row in conn.execute("SELECT id, last_seen_at, expires_at FROM sessions")
        ]
    pending = client.get(status_url)
    assert pending.json() == {"pending": True}
    assert_no_store(pending)
    assert "X-CareQueue-Session-Expires-At" not in pending.headers
    with closing(get_conn()) as conn:
        after = [
            tuple(row)
            for row in conn.execute("SELECT id, last_seen_at, expires_at FROM sessions")
        ]
    assert after == before
    response = client.get(url)
    assert_no_store(response)
    notes = response.json()["notes"]
    assert [(note["category"], note["name"]) for note in notes] == [
        ("facility", "Synthetic Clinic"),
        ("insurance", "Synthetic Payer"),
        ("insurance", "Another Payer"),
    ]
    assert "Synthetic Patient" not in response.text
    assert "TEST-IDENTIFIER" not in response.text
    assert client.get("/api/notes").json()["notes"] == []
    headers = login(client, "otheradmin@example.com")
    assert client.get(url).json()["notes"] == notes
    assert (
        client.post(
            "/api/registered-options",
            json={"category": "facility", "name": "synthetic clinic"},
            headers=headers,
        ).status_code
        == 201
    )
    assert client.get(url).json()["notes"] == notes[1:]
    assert client.delete(f"{url}/{notes[1]['id']}", headers=headers).json() == {
        "deleted": True
    }
    assert client.get(url).json()["notes"] == notes[2:]
    assert client.get(status_url).json() == {"pending": True}
    assert (
        client.post(
            "/api/registered-options",
            json={"category": "insurance", "name": "Another Payer"},
            headers=headers,
        ).status_code
        == 201
    )
    assert client.get(status_url).json() == {"pending": False}
    with closing(get_conn()) as conn:
        audit_rows = conn.execute(
            "SELECT action, metadata FROM audit_events WHERE action LIKE 'registered_name_review.%'"
        ).fetchall()
        assert any(
            row["action"] == "registered_name_review.dismiss" for row in audit_rows
        )
        assert any(
            row["action"] == "registered_name_review.resolve" for row in audit_rows
        )
        assert all(
            "Synthetic" not in row["metadata"]
            and "Another Payer" not in row["metadata"]
            for row in audit_rows
        )


def test_registered_name_reviews_roll_back_with_failed_save(client, monkeypatch):
    from authstatus_api.routers import auths

    create_user("writer@example.com", PASSWORD, role="UR")
    headers = login(client, "writer@example.com")

    def fail_audit(**kwargs):
        raise RuntimeError("Synthetic audit failure.")

    monkeypatch.setattr(auths, "record_audit_event", fail_audit)
    with pytest.raises(RuntimeError, match="Synthetic audit failure"):
        client.post("/api/auths", json=_authorization_payload(), headers=headers)
    with closing(get_conn()) as conn:
        assert conn.execute("SELECT COUNT(*) FROM auths").fetchone()[0] == 0
        assert (
            conn.execute("SELECT COUNT(*) FROM registered_name_reviews").fetchone()[0]
            == 0
        )


def test_registered_name_reviews_survive_key_rotation(client, monkeypatch):
    create_user("writer@example.com", PASSWORD, role="UR")
    create_user("admin@example.com", PASSWORD, role="Admin")
    headers = login(client, "writer@example.com")
    assert (
        client.post(
            "/api/auths", json=_authorization_payload(), headers=headers
        ).status_code
        == 201
    )
    with closing(get_conn()) as conn:
        encrypted = conn.execute(
            "SELECT encrypted_name FROM registered_name_reviews ORDER BY id"
        ).fetchall()
        assert all(
            row[0].startswith("enc:") and "Synthetic" not in row[0] for row in encrypted
        )
    previous_key = get_settings().encryption_key
    assert verify_audit_chain()["valid"] is True
    monkeypatch.setenv("AUTHSTATUS_AUDIT_CHAIN_KEY", previous_key)
    monkeypatch.setenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY", previous_key)
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()
    assert rotate_field_encryption_data()["registered_name_reviews"] == 2
    monkeypatch.delenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY")
    get_settings.cache_clear()
    assert verify_audit_chain()["valid"] is True
    with closing(get_conn()) as conn:
        rows = conn.execute(
            "SELECT encrypted_name FROM registered_name_reviews ORDER BY id"
        ).fetchall()
        assert [decrypt_text(row[0]) for row in rows] == [
            "Synthetic Clinic",
            "Synthetic Payer",
        ]
