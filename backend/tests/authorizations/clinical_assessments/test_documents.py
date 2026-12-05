from __future__ import annotations

import sqlite3

import pytest

from authstatus_api.authorizations import documents
from authstatus_api.authorizations.clinical_assessments import (
    ClinicalAssessmentHasDocumentsError,
    create_clinical_assessment,
    delete_clinical_assessment,
    get_clinical_assessment,
)
from authstatus_api.authorizations.records import create_auth, delete_auth, void_auth
from authstatus_api.authorizations.state import VoidedAuthorizationError
from authstatus_api.crypto import generate_encryption_key
from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.migration_runner import Migration, run_migrations
from authstatus_api.persistence.migration_steps.assessment_documents import (
    add_assessment_document_link,
)
from authstatus_api.settings import get_settings

PDF = b"%PDF-1.7\nsynthetic assessment evidence"


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _create_auth() -> int:
    auth = create_auth(
        {
            "facility": "Test Facility",
            "client_name": "Test Client",
            "loc": "RTC",
            "submission_methods": "Fax",
            "auth_type": "Concurrent",
            "status": "Pending",
        }
    )
    assert auth is not None
    return int(auth["id"])


def _assessment(auth_id: int) -> int:
    result = create_clinical_assessment(
        auth_id,
        {"instrument": "PHQ-9", "score": 0, "assessed_at": "2026-12-01"},
    )
    assert result is not None
    return int(result["id"])


def _attach(auth_id: int, assessment_id: int, **kwargs):
    return documents.create_auth_document(
        auth_id,
        assessment_id=assessment_id,
        document_type=documents.ASSESSMENT_DOCUMENT_TYPE,
        original_filename="evidence.pdf",
        pdf_bytes=PDF,
        **kwargs,
    )


def test_migration_preserves_existing_document_and_runs_once():
    # Exercise the additive migration against the pre-link schema.
    with sqlite3.connect(":memory:") as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("CREATE TABLE auths (id INTEGER PRIMARY KEY)")
        conn.execute("""
            CREATE TABLE clinical_assessments (
                id INTEGER PRIMARY KEY,
                auth_id INTEGER NOT NULL REFERENCES auths (id) ON DELETE CASCADE
            )
            """)
        conn.execute("""
            CREATE TABLE auth_documents (
                id INTEGER PRIMARY KEY,
                auth_id INTEGER NOT NULL REFERENCES auths (id) ON DELETE CASCADE,
                document_type TEXT NOT NULL,
                encrypted_pdf BLOB NOT NULL
            )
            """)
        conn.execute("INSERT INTO auths VALUES (1)")
        conn.execute(
            "INSERT INTO auth_documents VALUES (1, 1, 'other', ?)",
            (b"enc:existing",),
        )
        migrations = [
            Migration("0016_assessment_document_link", add_assessment_document_link)
        ]
        assert run_migrations(conn, migrations) == ["0016_assessment_document_link"]
        assert run_migrations(conn, migrations) == []
        row = conn.execute("SELECT * FROM auth_documents WHERE id = 1").fetchone()
        assert row["assessment_id"] is None
        assert row["document_type"] == "other"
        assert row["encrypted_pdf"] == b"enc:existing"
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_attachment_is_encrypted_and_isolated_from_authorization_documents():
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)
    other_assessment_id = _assessment(auth_id)
    regular = documents.create_auth_document(
        auth_id, document_type="other", original_filename="other.pdf", pdf_bytes=PDF
    )
    attachment = _attach(auth_id, assessment_id)
    assert regular is not None and attachment is not None
    assert "assessment_id" not in regular
    assert attachment["assessment_id"] == assessment_id
    assert "encrypted_pdf" not in attachment
    assert documents.list_auth_documents(auth_id) == [regular]
    assert documents.list_auth_documents(auth_id, assessment_id=assessment_id) == [
        attachment
    ]
    assert (
        documents.list_auth_documents(auth_id, assessment_id=other_assessment_id) == []
    )
    assert documents.get_auth_document(auth_id, attachment["id"]) is None
    assert documents.get_auth_document_pdf(auth_id, attachment["id"]) is None
    assert not documents.delete_auth_document(auth_id, attachment["id"])
    assert (
        documents.get_auth_document_pdf(
            auth_id, attachment["id"], assessment_id=other_assessment_id
        )
        is None
    )
    assert not documents.delete_auth_document(
        auth_id, attachment["id"], assessment_id=other_assessment_id
    )
    assert documents.get_auth_document_pdf(
        auth_id, attachment["id"], assessment_id=assessment_id
    ) == (attachment, PDF)
    with get_conn() as conn:
        row = conn.execute(
            "SELECT encrypted_pdf FROM auth_documents WHERE id = ?", (attachment["id"],)
        ).fetchone()
    assert row["encrypted_pdf"].startswith(b"enc:")
    assert PDF not in row["encrypted_pdf"]


def test_wrong_authorization_and_unscoped_type_are_rejected():
    auth_id, other_auth_id = _create_auth(), _create_auth()
    assessment_id = _assessment(auth_id)
    assert _attach(other_auth_id, assessment_id) is None
    assert (
        documents.list_auth_documents(other_auth_id, assessment_id=assessment_id)
        is None
    )
    with pytest.raises(documents.InvalidAuthDocumentTypeError):
        documents.create_auth_document(
            auth_id,
            document_type=documents.ASSESSMENT_DOCUMENT_TYPE,
            original_filename="evidence.pdf",
            pdf_bytes=PDF,
        )


def test_assessment_cannot_be_deleted_until_documents_are_removed():
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)
    attachment = _attach(auth_id, assessment_id)
    assert attachment is not None
    with pytest.raises(ClinicalAssessmentHasDocumentsError):
        delete_clinical_assessment(auth_id, assessment_id)
    assert get_clinical_assessment(auth_id, assessment_id) is not None
    assert documents.delete_auth_document(
        auth_id, attachment["id"], assessment_id=assessment_id
    )
    assert delete_clinical_assessment(auth_id, assessment_id)


def test_attachment_counts_towards_existing_authorization_quota(monkeypatch):
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)
    monkeypatch.setattr(documents, "MAX_AUTH_DOCUMENTS_PER_AUTH", 1)
    assert _attach(auth_id, assessment_id) is not None
    with pytest.raises(documents.AuthDocumentLimitError):
        documents.create_auth_document(
            auth_id, document_type="other", original_filename="other.pdf", pdf_bytes=PDF
        )


def test_voided_authorization_preserves_read_access_but_blocks_writes():
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)
    attachment = _attach(auth_id, assessment_id)
    assert attachment is not None
    assert void_auth(auth_id, user_id=1, reason="Synthetic record archived")
    assert documents.list_auth_documents(auth_id, assessment_id=assessment_id) == [
        attachment
    ]
    with pytest.raises(VoidedAuthorizationError):
        _attach(auth_id, assessment_id)
    with pytest.raises(VoidedAuthorizationError):
        documents.delete_auth_document(
            auth_id, attachment["id"], assessment_id=assessment_id
        )


def test_attachment_write_rolls_back_if_audit_callback_fails():
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)

    def fail_audit(_conn, _document):
        raise RuntimeError("Audit write failed")

    with pytest.raises(RuntimeError, match="Audit write failed"):
        _attach(auth_id, assessment_id, before_commit=fail_audit)
    assert documents.list_auth_documents(auth_id, assessment_id=assessment_id) == []


def test_database_rejects_cross_authorization_links_and_assessment_deletion():
    from authstatus_api.database_encryption.sqlcipher_probe import import_sqlcipher

    integrity_error = import_sqlcipher().IntegrityError
    auth_id, other_auth_id = _create_auth(), _create_auth()
    assessment_id = _assessment(auth_id)
    attachment = _attach(auth_id, assessment_id)
    assert attachment is not None
    with get_conn() as conn:
        with pytest.raises(integrity_error):
            conn.execute(
                "UPDATE auth_documents SET auth_id = ? WHERE id = ?",
                (other_auth_id, attachment["id"]),
            )
        with pytest.raises(integrity_error):
            conn.execute(
                "UPDATE clinical_assessments SET auth_id = ? WHERE id = ?",
                (other_auth_id, assessment_id),
            )
        with pytest.raises(integrity_error):
            conn.execute(
                "DELETE FROM clinical_assessments WHERE id = ?", (assessment_id,)
            )
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []


def test_existing_permanent_authorization_deletion_cascades_attachments():
    auth_id = _create_auth()
    assessment_id = _assessment(auth_id)
    attachment = _attach(auth_id, assessment_id)
    assert attachment is not None
    assert delete_auth(auth_id)
    with get_conn() as conn:
        assert (
            conn.execute(
                "SELECT 1 FROM auth_documents WHERE id = ?", (attachment["id"],)
            ).fetchone()
            is None
        )
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
