from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from datetime import date

import pytest
from fastapi import HTTPException, Request
from pydantic import ValidationError

from authstatus_api.audit.tables import initialize_audit_tables
from authstatus_api.crypto import DecryptionError, generate_encryption_key
from authstatus_api.notes import repository
from authstatus_api.notes.encryption import (
    decrypt_note_content,
    rotate_note_content,
    verify_note_content_current_key,
)
from authstatus_api.notes.schemas import NoteContent, NoteUpdate
from authstatus_api.notes.tables import create_personal_notes_table
from authstatus_api.persistence.migration_runner import Migration, run_migrations
from authstatus_api.security.tables import initialize_security_tables
from authstatus_api.settings import get_settings

OWNER = {"id": 1, "username": "owner@example.com", "role": "UR"}
ADMIN = {"id": 2, "username": "admin@example.com", "role": "Admin"}


def request() -> Request:
    return Request(
        {"type": "http", "method": "POST", "path": "/api/notes", "headers": []}
    )


@pytest.fixture
def database(monkeypatch, tmp_path):
    # Exercise the actual SQL and encryption independently of the database driver.
    path = tmp_path / "notes.sqlite"
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()

    def connect():
        conn = sqlite3.connect(path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    with closing(connect()) as conn, conn:
        initialize_security_tables(conn)
        initialize_audit_tables(conn)
        migrations = [Migration("0017_personal_notes", create_personal_notes_table)]
        assert run_migrations(conn, migrations) == ["0017_personal_notes"]
        assert run_migrations(conn, migrations) == []
        for user in (OWNER, ADMIN):
            conn.execute(
                """
                INSERT INTO users (id, username, password_hash, role,
                    password_changed_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user["id"],
                    user["username"],
                    "unused",
                    user["role"],
                    "now",
                    "now",
                    "now",
                ),
            )
    monkeypatch.setattr(repository, "get_conn", connect)
    return connect


def test_encrypted_round_trip_and_private_listing(database):
    content = NoteContent(
        title="Private reminder",
        body="  multiline\nenc:literal\n  ",
        reminder_date=date(2026, 12, 15),
        pinned=True,
    )
    record = repository.create_note(OWNER, request(), content)
    assert record.revision == 1
    assert repository.list_notes(OWNER, request()) == [record]
    assert repository.list_notes(ADMIN, request()) == []
    with closing(database()) as conn:
        row = conn.execute("SELECT * FROM personal_notes").fetchone()
        assert row["encrypted_content"].startswith("enc:")
        assert content.title not in row["encrypted_content"]
        assert content.body not in row["encrypted_content"]
        assert "2026-12-15" not in row["encrypted_content"]
        assert decrypt_note_content(row["encrypted_content"]) == content
        assert all(
            row["metadata"] == "{}"
            for row in conn.execute("SELECT metadata FROM audit_events")
        )


def test_admin_inspection_is_owner_scoped_and_audited(database):
    note = repository.create_note(
        OWNER,
        request(),
        NoteContent(title="Private", body="Secret"),
    )

    repository.create_note(
        ADMIN,
        request(),
        NoteContent(title="Admin note", body=""),
    )

    assert repository.list_user_notes(
        ADMIN,
        request(),
        OWNER["id"],
    ) == [note]

    with pytest.raises(HTTPException) as exc:
        repository.list_user_notes(
            OWNER,
            request(),
            ADMIN["id"],
        )

    assert exc.value.status_code == 403

    with pytest.raises(HTTPException) as exc:
        repository.list_user_notes(
            ADMIN,
            request(),
            999,
        )

    assert exc.value.status_code == 404

    with closing(database()) as conn:
        rows = conn.execute(
            """
            SELECT *
            FROM audit_events
            WHERE action = ?
            ORDER BY id
            """,
            ("personal_note.admin_list",),
        ).fetchall()

        assert [
            (
                row["user_id"],
                row["resource_type"],
                row["resource_id"],
                json.loads(row["metadata"]),
            )
            for row in rows
        ] == [
            (
                ADMIN["id"],
                "user",
                OWNER["id"],
                {"outcome": "success"},
            ),
            (
                OWNER["id"],
                "user",
                ADMIN["id"],
                {"outcome": "forbidden"},
            ),
            (
                ADMIN["id"],
                "user",
                999,
                {"outcome": "not_found"},
            ),
        ]


def test_admin_inspection_fails_closed_if_audit_is_unavailable(
    database,
    monkeypatch,
):
    repository.create_note(
        OWNER,
        request(),
        NoteContent(title="Private", body=""),
    )

    def fail(**kwargs):
        raise RuntimeError("Audit unavailable")

    monkeypatch.setattr(
        repository,
        "record_audit_event",
        fail,
    )

    with pytest.raises(
        RuntimeError,
        match="Audit unavailable",
    ):
        repository.list_user_notes(
            ADMIN,
            request(),
            OWNER["id"],
        )


def test_update_delete_require_ownership_and_current_revision(database):
    note = repository.create_note(
        OWNER, request(), NoteContent(title="Original", body="Body")
    )
    change = NoteUpdate(title="Updated", body="New", revision=1, completed=True)
    with pytest.raises(HTTPException) as exc:
        repository.update_note(ADMIN, request(), note.id, change)
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        repository.delete_note(ADMIN, request(), note.id, 1)
    assert exc.value.status_code == 404
    updated = repository.update_note(OWNER, request(), note.id, change)
    assert updated.revision == 2 and updated.completed
    with pytest.raises(HTTPException) as exc:
        repository.update_note(OWNER, request(), note.id, change)
    assert exc.value.status_code == 409
    with pytest.raises(HTTPException) as exc:
        repository.delete_note(OWNER, request(), note.id, 1)
    assert exc.value.status_code == 409
    repository.delete_note(OWNER, request(), note.id, 2)
    assert repository.list_notes(OWNER, request()) == []


def test_quota_is_owner_scoped_and_deletion_releases_capacity(database, monkeypatch):
    monkeypatch.setattr(repository, "MAX_NOTES_PER_USER", 2)
    content = NoteContent(title="Reminder", body="")
    first = repository.create_note(OWNER, request(), content)
    repository.create_note(OWNER, request(), content)
    with pytest.raises(HTTPException) as exc:
        repository.create_note(OWNER, request(), content)
    assert exc.value.status_code == 409
    repository.create_note(ADMIN, request(), content)
    repository.delete_note(OWNER, request(), first.id, 1)
    repository.create_note(OWNER, request(), content)
    assert len(repository.list_notes(OWNER, request())) == 2


def test_pinned_notes_sort_first(database):
    first = repository.create_note(
        OWNER, request(), NoteContent(title="Pinned", body="", pinned=True)
    )
    second = repository.create_note(
        OWNER, request(), NoteContent(title="Recent", body="")
    )
    assert repository.list_notes(OWNER, request()) == [first, second]


def test_audit_failure_rolls_back_create_update_and_delete(database, monkeypatch):
    original = repository.create_note(
        OWNER, request(), NoteContent(title="Original", body="")
    )

    def fail(**kwargs):
        raise RuntimeError("Audit unavailable")

    monkeypatch.setattr(repository, "record_audit_event", fail)
    with pytest.raises(RuntimeError):
        repository.create_note(OWNER, request(), NoteContent(title="New", body=""))
    with pytest.raises(RuntimeError):
        repository.update_note(
            OWNER,
            request(),
            original.id,
            NoteUpdate(title="Change", body="", revision=1),
        )
    with pytest.raises(RuntimeError):
        repository.delete_note(OWNER, request(), original.id, 1)
    with closing(database()) as conn:
        rows = conn.execute("SELECT * FROM personal_notes").fetchall()
        assert len(rows) == 1
        assert rows[0]["revision"] == 1
        assert decrypt_note_content(rows[0]["encrypted_content"]).title == "Original"


def test_note_rotation_reencrypts_all_content_and_verifies_current_key(
    database, monkeypatch
):
    original = repository.create_note(
        OWNER,
        request(),
        NoteContent(
            title="Secret",
            body="Body",
            reminder_date=date(2026, 12, 15),
        ),
    )
    previous_key = get_settings().encryption_key
    monkeypatch.setenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY", previous_key)
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()
    with closing(database()) as conn, conn:
        assert rotate_note_content(conn) == 1
        assert rotate_note_content(conn) == 0
        verify_note_content_current_key(conn)
    monkeypatch.delenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY")
    get_settings.cache_clear()
    with closing(database()) as conn:
        row = conn.execute("SELECT * FROM personal_notes").fetchone()
        assert repository._record(row) == original


def test_unencrypted_or_corrupted_content_fails_closed(database):
    for value in ("plaintext", "enc:invalid-token"):
        with pytest.raises(DecryptionError):
            decrypt_note_content(value)


def test_owner_deletion_is_restricted(database):
    repository.create_note(OWNER, request(), NoteContent(title="Retained", body=""))
    with closing(database()) as conn, conn, pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM users WHERE id = ?", (OWNER["id"],))


@pytest.mark.parametrize(
    "overrides",
    [
        {"title": "   "},
        {"title": "x" * 161},
        {"body": "x" * 16001},
        {"reminder_date": "2026-02-29"},
        {"reminder_date": "20261215"},
        {"reminder_date": 0},
        {"pinned": "true"},
        {"completed": 1},
        {"owner_id": 2},
    ],
)
def test_invalid_content_is_rejected(overrides):
    with pytest.raises(ValidationError):
        NoteContent.model_validate({"title": "Valid", "body": "", **overrides})


def test_reminders_and_single_note_reads_are_owner_scoped(database):
    note = repository.create_note(
        OWNER,
        request(),
        NoteContent(title="Reminder", body="Private", reminder_date=date(2026, 12, 15)),
    )
    repository.create_note(
        OWNER,
        request(),
        NoteContent(
            title="Completed",
            body="",
            reminder_date=date(2026, 12, 15),
            completed=True,
        ),
    )
    assert [
        item.model_dump(mode="json")
        for item in repository.list_note_reminders(OWNER, request())
    ] == [{"id": note.id, "title": "Reminder", "reminder_date": "2026-12-15"}]
    assert repository.list_note_reminders(ADMIN, request()) == []
    assert repository.get_note(OWNER, request(), note.id) == note
    with pytest.raises(HTTPException) as exc:
        repository.get_note(ADMIN, request(), note.id)
    assert exc.value.status_code == 404


def test_admin_delete_requires_role_owner_and_revision_and_audits(database):
    note = repository.create_note(
        OWNER, request(), NoteContent(title="Private", body="Secret")
    )
    for actor, owner, revision, status in [
        (OWNER, OWNER["id"], 1, 403),
        (ADMIN, ADMIN["id"], 1, 404),
        (ADMIN, OWNER["id"], 2, 409),
    ]:
        with pytest.raises(HTTPException) as exc:
            repository.admin_delete_note(actor, request(), owner, note.id, revision)
        assert exc.value.status_code == status
    assert repository.get_note(OWNER, request(), note.id) == note
    repository.admin_delete_note(ADMIN, request(), OWNER["id"], note.id, 1)
    assert repository.list_notes(OWNER, request()) == []
    with closing(database()) as conn:
        row = conn.execute(
            "SELECT * FROM audit_events WHERE action = ?",
            ("personal_note.admin_delete",),
        ).fetchone()
        assert row["user_id"] == ADMIN["id"]
        assert row["resource_id"] == note.id
        assert json.loads(row["metadata"]) == {"owner_id": OWNER["id"]}


def test_admin_delete_rolls_back_if_audit_fails(database, monkeypatch):
    note = repository.create_note(
        OWNER, request(), NoteContent(title="Private", body="Secret")
    )

    def fail(**kwargs):
        raise RuntimeError("Audit unavailable")

    monkeypatch.setattr(repository, "record_audit_event", fail)
    with pytest.raises(RuntimeError, match="Audit unavailable"):
        repository.admin_delete_note(ADMIN, request(), OWNER["id"], note.id, 1)
    with closing(database()) as conn:
        row = conn.execute(
            "SELECT COUNT(*) FROM personal_notes WHERE id = ?",
            (note.id,),
        ).fetchone()

        assert row[0] == 1
