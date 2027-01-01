from __future__ import annotations

from contextlib import contextmanager

import pytest
from cryptography.fernet import Fernet, InvalidToken

from authstatus_api import crypto
from authstatus_api.authorizations import documents as documents_module
from authstatus_api.authorizations.documents import (
    MAX_AUTH_DOCUMENT_BYTES_TOTAL,
    MAX_AUTH_DOCUMENTS_PER_AUTH,
    AuthDocumentLimitError,
    InvalidAuthDocumentError,
    InvalidAuthDocumentTypeError,
    create_auth_document,
    delete_auth_document,
    get_auth_document,
    get_auth_document_pdf,
    list_auth_documents,
    rotate_encrypted_pdf_bytes,
)
from authstatus_api.authorizations.records import create_auth, get_auth
from authstatus_api.persistence.connections import get_conn
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", crypto.generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def make_auth_payload() -> dict:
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


def test_create_auth_document_stores_encrypted_pdf_metadata_only():
    auth = create_auth(make_auth_payload())
    pdf_bytes = b"%PDF-1.7\nletter content"

    document = create_auth_document(
        auth["id"],
        document_type="approval_letter",
        original_filename="approval.pdf",
        pdf_bytes=pdf_bytes,
    )

    assert document is not None
    assert document["auth_id"] == auth["id"]
    assert document["document_type"] == "approval_letter"
    assert document["original_filename"] == "approval.pdf"
    assert document["content_type"] == "application/pdf"
    assert document["file_size_bytes"] == len(pdf_bytes)
    assert "encrypted_pdf" not in document

    with get_conn() as conn:
        row = conn.execute(
            "SELECT encrypted_pdf FROM auth_documents WHERE id = ?",
            (document["id"],),
        ).fetchone()

    assert row is not None
    assert row["encrypted_pdf"].startswith(b"enc:")
    assert pdf_bytes not in row["encrypted_pdf"]


def test_get_auth_document_pdf_returns_decrypted_bytes():
    auth = create_auth(make_auth_payload())
    pdf_bytes = b"%PDF-1.7\napproval letter"
    document = create_auth_document(
        auth["id"],
        document_type="approval_letter",
        original_filename="approval.pdf",
        pdf_bytes=pdf_bytes,
    )

    assert document is not None
    result = get_auth_document_pdf(auth["id"], document["id"])

    assert result is not None
    metadata, returned_pdf = result
    assert metadata["id"] == document["id"]
    assert returned_pdf == pdf_bytes


def test_decrypt_pdf_bytes_accepts_previous_encryption_key(monkeypatch):
    current_key = crypto.generate_encryption_key()
    previous_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\nlegacy approval"

    encrypted_pdf = b"enc:" + Fernet(previous_key.encode("utf-8")).encrypt(pdf_bytes)

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.setenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        previous_key,
    )
    get_settings.cache_clear()

    from authstatus_api.authorizations.documents import decrypt_pdf_bytes

    assert decrypt_pdf_bytes(encrypted_pdf) == pdf_bytes


def test_new_pdf_encryption_uses_current_key_during_rotation(monkeypatch):
    current_key = crypto.generate_encryption_key()
    previous_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\nnew approval"

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.setenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        previous_key,
    )
    get_settings.cache_clear()

    from authstatus_api.authorizations.documents import encrypt_pdf_bytes

    encrypted_pdf = encrypt_pdf_bytes(pdf_bytes)
    token = encrypted_pdf.removeprefix(b"enc:")

    current_fernet = Fernet(current_key.encode("utf-8"))
    previous_fernet = Fernet(previous_key.encode("utf-8"))

    assert current_fernet.decrypt(token) == pdf_bytes

    with pytest.raises(InvalidToken):
        previous_fernet.decrypt(token)


def test_rotate_encrypted_pdf_bytes_reencrypts_previous_key_value(
    monkeypatch,
):
    current_key = crypto.generate_encryption_key()
    previous_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\nlegacy approval"

    previous_fernet = Fernet(previous_key.encode("utf-8"))
    encrypted_pdf = b"enc:" + previous_fernet.encrypt(pdf_bytes)

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.setenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        previous_key,
    )
    get_settings.cache_clear()

    rotated, changed = rotate_encrypted_pdf_bytes(encrypted_pdf)

    assert changed is True
    assert rotated != encrypted_pdf

    token = rotated.removeprefix(b"enc:")
    current_fernet = Fernet(current_key.encode("utf-8"))

    assert current_fernet.decrypt(token) == pdf_bytes

    with pytest.raises(InvalidToken):
        previous_fernet.decrypt(token)


def test_rotate_encrypted_pdf_bytes_leaves_current_key_value_unchanged(
    monkeypatch,
):
    current_key = crypto.generate_encryption_key()
    previous_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\ncurrent approval"

    current_fernet = Fernet(current_key.encode("utf-8"))
    encrypted_pdf = b"enc:" + current_fernet.encrypt(pdf_bytes)

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.setenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        previous_key,
    )
    get_settings.cache_clear()

    rotated, changed = rotate_encrypted_pdf_bytes(encrypted_pdf)

    assert changed is False
    assert rotated == encrypted_pdf


def test_rotate_encrypted_pdf_bytes_rejects_unknown_key(
    monkeypatch,
):
    current_key = crypto.generate_encryption_key()
    previous_key = crypto.generate_encryption_key()
    unknown_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\nunknown"

    encrypted_pdf = b"enc:" + Fernet(unknown_key.encode("utf-8")).encrypt(pdf_bytes)

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.setenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        previous_key,
    )
    get_settings.cache_clear()

    with pytest.raises(
        crypto.DecryptionError,
        match="during encryption key rotation",
    ):
        rotate_encrypted_pdf_bytes(encrypted_pdf)


def test_rotate_encrypted_pdf_bytes_requires_previous_key_for_legacy_value(
    monkeypatch,
):
    current_key = crypto.generate_encryption_key()
    legacy_key = crypto.generate_encryption_key()
    pdf_bytes = b"%PDF-1.7\nlegacy"

    encrypted_pdf = b"enc:" + Fernet(legacy_key.encode("utf-8")).encrypt(pdf_bytes)

    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        current_key,
    )
    monkeypatch.delenv(
        "AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY",
        raising=False,
    )
    get_settings.cache_clear()

    with pytest.raises(
        crypto.DecryptionError,
        match="without a previous encryption key",
    ):
        rotate_encrypted_pdf_bytes(encrypted_pdf)


def test_list_auth_documents_returns_auth_documents_only():
    first_auth = create_auth(make_auth_payload())

    second_payload = make_auth_payload()
    second_payload["client_name"] = "Jane Smith"
    second_auth = create_auth(second_payload)

    first_document = create_auth_document(
        first_auth["id"],
        document_type="denial_letter",
        original_filename="denial.pdf",
        pdf_bytes=b"%PDF-1.7\ndenial",
    )
    create_auth_document(
        second_auth["id"],
        document_type="approval_letter",
        original_filename="approval.pdf",
        pdf_bytes=b"%PDF-1.7\napproval",
    )

    documents = list_auth_documents(first_auth["id"])

    assert documents == [first_document]


def test_metadata_reads_do_not_select_encrypted_pdf(monkeypatch):
    auth = create_auth(make_auth_payload())
    pdf_bytes = b"%PDF-1.7\nletter content"
    document = create_auth_document(
        auth["id"],
        document_type="approval_letter",
        original_filename="approval.pdf",
        pdf_bytes=pdf_bytes,
    )
    assert document is not None
    queries = []

    class MetadataConnection:
        def __init__(self, conn):
            self.conn = conn

        def execute(self, query, parameters=()):
            cursor = self.conn.execute(query, parameters)
            columns = {column[0] for column in cursor.description}
            queries.append(columns)
            return cursor

    @contextmanager
    def metadata_connection():
        conn = get_conn()
        try:
            with conn:
                yield MetadataConnection(conn)
        finally:
            conn.close()

    with monkeypatch.context() as patch:
        patch.setattr(documents_module, "get_conn", metadata_connection)
        assert list_auth_documents(auth["id"]) == [document]
        assert get_auth_document(auth["id"], document["id"]) == document

    assert len(queries) == 2
    assert all("encrypted_pdf" not in columns for columns in queries)
    assert get_auth_document_pdf(auth["id"], document["id"]) == (document, pdf_bytes)


def test_create_auth_document_returns_none_for_missing_auth():
    assert (
        create_auth_document(
            999,
            document_type="approval_letter",
            original_filename="approval.pdf",
            pdf_bytes=b"%PDF-1.7\napproval",
        )
        is None
    )


def test_create_auth_document_rejects_invalid_type():
    auth = create_auth(make_auth_payload())

    with pytest.raises(InvalidAuthDocumentTypeError):
        create_auth_document(
            auth["id"],
            document_type="clinical_notes",
            original_filename="notes.pdf",
            pdf_bytes=b"%PDF-1.7\nnotes",
        )


def test_create_auth_document_rejects_non_pdf_bytes():
    auth = create_auth(make_auth_payload())

    with pytest.raises(InvalidAuthDocumentError):
        create_auth_document(
            auth["id"],
            document_type="approval_letter",
            original_filename="approval.txt",
            pdf_bytes=b"not a pdf",
        )


def test_create_auth_document_rejects_too_many_documents():
    auth = create_auth(make_auth_payload())

    for index in range(MAX_AUTH_DOCUMENTS_PER_AUTH):
        document = create_auth_document(
            auth["id"],
            document_type="other",
            original_filename=f"document-{index}.pdf",
            pdf_bytes=f"%PDF-1.7\ndocument {index}".encode(),
        )

        assert document is not None

    with pytest.raises(AuthDocumentLimitError):
        create_auth_document(
            auth["id"],
            document_type="other",
            original_filename="one-too-many.pdf",
            pdf_bytes=b"%PDF-1.7\nextra document",
        )


def test_create_auth_document_rejects_per_auth_storage_limit(monkeypatch):
    monkeypatch.setattr(
        "authstatus_api.authorizations.documents." "MAX_AUTH_DOCUMENT_BYTES_PER_AUTH",
        32,
    )

    auth = create_auth(make_auth_payload())

    create_auth_document(
        auth["id"],
        document_type="other",
        original_filename="first.pdf",
        pdf_bytes=b"%PDF-1.7\nfirst",
    )

    with pytest.raises(AuthDocumentLimitError):
        create_auth_document(
            auth["id"],
            document_type="other",
            original_filename="second.pdf",
            pdf_bytes=b"%PDF-1.7\nsecond file exceeds limit",
        )


def test_create_auth_document_rejects_global_storage_limit(monkeypatch):
    monkeypatch.setattr(
        "authstatus_api.authorizations.documents." "MAX_AUTH_DOCUMENT_BYTES_PER_AUTH",
        MAX_AUTH_DOCUMENT_BYTES_TOTAL,
    )
    monkeypatch.setattr(
        "authstatus_api.authorizations.documents." "MAX_AUTH_DOCUMENT_BYTES_TOTAL",
        32,
    )

    first_auth = create_auth(make_auth_payload())

    second_payload = make_auth_payload()
    second_payload["client_name"] = "Jane Smith"
    second_auth = create_auth(second_payload)

    create_auth_document(
        first_auth["id"],
        document_type="other",
        original_filename="first.pdf",
        pdf_bytes=b"%PDF-1.7\nfirst",
    )

    with pytest.raises(AuthDocumentLimitError):
        create_auth_document(
            second_auth["id"],
            document_type="other",
            original_filename="second.pdf",
            pdf_bytes=b"%PDF-1.7\nsecond file exceeds global limit",
        )


def test_create_auth_document_truncates_long_filename():
    auth = create_auth(make_auth_payload())
    long_filename = f"{'a' * 220}.pdf"

    document = create_auth_document(
        auth["id"],
        document_type="other",
        original_filename=long_filename,
        pdf_bytes=b"%PDF-1.7\nletter",
    )

    assert document is not None
    assert len(document["original_filename"]) == 160


def test_delete_auth_document_removes_document_without_deleting_auth():
    auth = create_auth(make_auth_payload())
    document = create_auth_document(
        auth["id"],
        document_type="other",
        original_filename="letter.pdf",
        pdf_bytes=b"%PDF-1.7\nother",
    )

    assert document is not None
    assert delete_auth_document(auth["id"], document["id"]) is True
    assert get_auth_document(auth["id"], document["id"]) is None
    assert get_auth(auth["id"]) is not None


def test_delete_auth_document_returns_false_for_missing_document():
    auth = create_auth(make_auth_payload())

    assert delete_auth_document(auth["id"], 999) is False


def test_compressed_pdf_preserves_bytes_and_rejects_oversized_or_invalid_payload(monkeypatch):
    from authstatus_api.authorizations.documents import (
        COMPRESSED_PDF_PREFIX,
        decrypt_pdf_bytes,
        encrypt_pdf_bytes,
    )

    pdf = b"%PDF-1.7\n" + b"synthetic repetitive content " * 5000
    encrypted = encrypt_pdf_bytes(pdf)
    assert len(encrypted) < len(pdf) // 10
    assert decrypt_pdf_bytes(encrypted) == pdf
    malformed = b"enc:" + crypto.get_fernet().encrypt(COMPRESSED_PDF_PREFIX + b"invalid")
    with pytest.raises(crypto.DecryptionError, match="Invalid compressed"):
        decrypt_pdf_bytes(malformed)
    monkeypatch.setattr(documents_module, "MAX_AUTH_DOCUMENT_BYTES_PER_AUTH", 128)
    with pytest.raises(crypto.DecryptionError, match="Invalid compressed"):
        decrypt_pdf_bytes(encrypted)


def test_compressed_pdf_survives_field_encryption_rotation(monkeypatch):
    from authstatus_api.authorizations.documents import decrypt_pdf_bytes, encrypt_pdf_bytes

    pdf = b"%PDF-1.7\n" + b"synthetic content " * 5000
    previous = get_settings().encryption_key
    encrypted = encrypt_pdf_bytes(pdf)
    monkeypatch.setenv("AUTHSTATUS_ENCRYPTION_KEY", crypto.generate_encryption_key())
    monkeypatch.setenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY", previous)
    get_settings.cache_clear()
    assert decrypt_pdf_bytes(encrypted) == pdf
    rotated, changed = rotate_encrypted_pdf_bytes(encrypted)
    assert changed
    monkeypatch.delenv("AUTHSTATUS_PREVIOUS_ENCRYPTION_KEY")
    get_settings.cache_clear()
    assert decrypt_pdf_bytes(rotated) == pdf
