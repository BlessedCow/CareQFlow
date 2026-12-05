from __future__ import annotations

import sqlite3
from contextlib import closing

import pytest
from fastapi import HTTPException, Request

from authstatus_api.crypto import decrypt_text, generate_encryption_key
from authstatus_api.notes import registered_name_reviews as reviews
from authstatus_api.persistence.schema import initialize_schema
from authstatus_api.settings import get_settings

ADMIN = {"id": 1, "username": "admin@example.test", "role": "Admin"}
WRITER = {"id": 2, "username": "writer@example.test", "role": "UR"}
REQUEST = Request({"type": "http", "method": "POST", "path": "/api/auths", "headers": []})


@pytest.fixture
def database(monkeypatch, tmp_path):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    get_settings.cache_clear()

    def connect():
        conn = sqlite3.connect(tmp_path / "reviews.sqlite")
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    with closing(connect()) as conn, conn:
        initialize_schema(conn)
        for user in (ADMIN, WRITER):
            conn.execute(
                """
                INSERT INTO users (id, username, password_hash, role,
                    password_changed_at, created_at, updated_at)
                VALUES (?, ?, 'unused', ?, 'now', 'now', 'now')
                """,
                (user["id"], user["username"], user["role"]),
            )
    monkeypatch.setattr(reviews, "get_conn", connect)
    return connect


def queue(conn, **names):
    reviews.queue_registered_name_reviews(conn, names, names, WRITER, REQUEST)


def test_reviews_are_deduplicated_encrypted_and_category_specific(database):
    with closing(database()) as conn, conn:
        queue(conn, facility="New Clinic", insurance="New Clinic")
        queue(conn, facility=" NEW  clinic ", insurance="Other")
        queue(conn, facility="", insurance="  ")
        rows = conn.execute("SELECT * FROM registered_name_reviews ORDER BY id").fetchall()
        assert len(rows) == 2
        assert all(row["encrypted_name"].startswith("enc:") for row in rows)
        assert all("New Clinic" not in row["encrypted_name"] for row in rows)
        assert [decrypt_text(row["encrypted_name"]) for row in rows] == ["New Clinic", "New Clinic"]
        assert reviews.clear_registered_name_review(conn, "facility", "new clinic") == rows[0]["id"]
        assert reviews.clear_registered_name_review(conn, "facility", "new clinic") is None
    assert [note.category for note in reviews.list_registered_name_reviews(ADMIN, REQUEST, 0).notes] == [
        "insurance"
    ]


def test_reviews_page_and_require_admin(database):
    with closing(database()) as conn, conn:
        for index in range(reviews.REVIEW_PAGE_SIZE + 1):
            queue(conn, facility=f"Clinic {index}")
    first = reviews.list_registered_name_reviews(ADMIN, REQUEST, 0)
    assert first.has_more and len(first.notes) == reviews.REVIEW_PAGE_SIZE
    second = reviews.list_registered_name_reviews(ADMIN, REQUEST, first.notes[-1].id)
    assert not second.has_more and len(second.notes) == 1
    with pytest.raises(HTTPException) as denied:
        reviews.list_registered_name_reviews(WRITER, REQUEST, 0)
    assert denied.value.status_code == 403
    with pytest.raises(HTTPException) as denied:
        reviews.dismiss_registered_name_review(WRITER, REQUEST, first.notes[0].id)
    assert denied.value.status_code == 403
    reviews.dismiss_registered_name_review(ADMIN, REQUEST, first.notes[0].id)
    with pytest.raises(HTTPException) as missing:
        reviews.dismiss_registered_name_review(ADMIN, REQUEST, first.notes[0].id)
    assert missing.value.status_code == 404


def test_rollback_removes_review_and_its_audit_event(database):
    with closing(database()) as conn:
        with pytest.raises(RuntimeError), conn:
            queue(conn, facility="Clinic for rollback")
            raise RuntimeError("Synthetic transaction failure.")
        assert conn.execute("SELECT COUNT(*) FROM registered_name_reviews").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0] == 0
