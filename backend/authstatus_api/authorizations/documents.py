from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal
from zlib import compress, decompressobj
from zlib import error as ZlibError

from cryptography.fernet import InvalidToken

from authstatus_api.authorizations.assessment_evidence import (
    ASSESSMENT_DOCUMENT_TYPE as ASSESSMENT_DOCUMENT_TYPE,
)
from authstatus_api.authorizations.assessment_evidence import (
    MAX_ASSESSMENT_PDF_BYTES,
    assessment_has_documents,
    is_pre_admission_assessment,
)
from authstatus_api.authorizations.records import get_auth
from authstatus_api.authorizations.state import (
    current_timestamp,
    require_writable_auth,
)
from authstatus_api.crypto import (
    DecryptionError,
    get_fernet,
    get_previous_fernet,
)
from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db

ALLOWED_DOCUMENT_TYPES = {
    "auth_request",
    "approval_letter",
    "denial_letter",
    "other",
}

AuthDocumentType = Literal[
    "auth_request",
    "approval_letter",
    "denial_letter",
    "other",
]


PDF_CONTENT_TYPE = "application/pdf"
ENCRYPTED_BYTES_PREFIX = b"enc:"
COMPRESSED_PDF_PREFIX = b"CQF-PDF-ZLIB-1:"
DEFAULT_AUTH_DOCUMENT_FILENAME = "authorization-document.pdf"
MAX_AUTH_DOCUMENT_FILENAME_LENGTH = 160
MAX_AUTH_DOCUMENTS_PER_AUTH = 20
MAX_AUTH_DOCUMENT_BYTES_PER_AUTH = 50 * 1024 * 1024
MAX_AUTH_DOCUMENT_BYTES_TOTAL = 1024 * 1024 * 1024


class AuthDocumentError(ValueError):
    pass


class InvalidAuthDocumentTypeError(AuthDocumentError):
    pass


class InvalidAuthDocumentError(AuthDocumentError):
    pass


class AuthDocumentLimitError(AuthDocumentError):
    pass


class RequiredAssessmentDocumentError(AuthDocumentError):
    pass


def normalize_document_type(document_type: str) -> AuthDocumentType:
    normalized = document_type.strip().lower()

    if normalized not in ALLOWED_DOCUMENT_TYPES:
        raise InvalidAuthDocumentTypeError("Invalid authorization document type.")

    return normalized  # type: ignore[return-value]


def normalize_filename(filename: str | None) -> str:
    normalized = (filename or "").replace("\r", "").replace("\n", "").strip()

    if not normalized:
        return DEFAULT_AUTH_DOCUMENT_FILENAME

    return normalized[:MAX_AUTH_DOCUMENT_FILENAME_LENGTH]


def validate_pdf_document(pdf_bytes: bytes) -> None:
    if not pdf_bytes.startswith(b"%PDF"):
        raise InvalidAuthDocumentError("The uploaded document must be a PDF.")


def encrypt_pdf_bytes(pdf_bytes: bytes) -> bytes:
    if not pdf_bytes:
        raise InvalidAuthDocumentError("The uploaded PDF is empty.")

    if pdf_bytes.startswith(ENCRYPTED_BYTES_PREFIX):
        return pdf_bytes

    compressed = COMPRESSED_PDF_PREFIX + compress(pdf_bytes, level=6)
    payload = compressed if len(compressed) < len(pdf_bytes) else pdf_bytes
    token = get_fernet().encrypt(payload)
    return ENCRYPTED_BYTES_PREFIX + token


def _decode_pdf_payload(payload: bytes) -> bytes:
    if not payload.startswith(COMPRESSED_PDF_PREFIX):
        return payload

    try:
        decoder = decompressobj()
        decoded = decoder.decompress(
            payload.removeprefix(COMPRESSED_PDF_PREFIX), MAX_AUTH_DOCUMENT_BYTES_PER_AUTH + 1
        )
        if (
            not decoder.eof
            or decoder.unused_data
            or decoder.unconsumed_tail
            or len(decoded) > MAX_AUTH_DOCUMENT_BYTES_PER_AUTH
            or not decoded.startswith(b"%PDF")
        ):
            raise DecryptionError("Invalid compressed PDF payload.")
        return decoded
    except ZlibError as exc:
        raise DecryptionError("Invalid compressed PDF payload.") from exc


def decrypt_pdf_bytes(encrypted_pdf: bytes) -> bytes:
    if not encrypted_pdf:
        return b""

    if not encrypted_pdf.startswith(ENCRYPTED_BYTES_PREFIX):
        return encrypted_pdf

    token = encrypted_pdf.removeprefix(ENCRYPTED_BYTES_PREFIX)

    try:
        return _decode_pdf_payload(get_fernet().decrypt(token))
    except InvalidToken as current_key_error:
        previous_fernet = get_previous_fernet()

        if previous_fernet is None:
            raise DecryptionError(
                "Unable to decrypt stored PDF."
            ) from current_key_error

        try:
            return _decode_pdf_payload(previous_fernet.decrypt(token))
        except InvalidToken as previous_key_error:
            raise DecryptionError(
                "Unable to decrypt stored PDF."
            ) from previous_key_error


def rotate_encrypted_pdf_bytes(
    encrypted_pdf: bytes,
) -> tuple[bytes, bool]:
    if not encrypted_pdf:
        return b"", False

    if not encrypted_pdf.startswith(ENCRYPTED_BYTES_PREFIX):
        return encrypted_pdf, False

    token = encrypted_pdf.removeprefix(ENCRYPTED_BYTES_PREFIX)
    current_fernet = get_fernet()

    try:
        _decode_pdf_payload(current_fernet.decrypt(token))
        return encrypted_pdf, False
    except InvalidToken:
        pass

    previous_fernet = get_previous_fernet()

    if previous_fernet is None:
        raise DecryptionError(
            "Unable to rotate stored PDF without a previous encryption key."
        )

    try:
        plaintext = previous_fernet.decrypt(token)
        _decode_pdf_payload(plaintext)
    except InvalidToken as exc:
        raise DecryptionError(
            "Unable to decrypt stored PDF during encryption key rotation."
        ) from exc

    rotated_token = current_fernet.encrypt(plaintext)

    return ENCRYPTED_BYTES_PREFIX + rotated_token, True


def _document_row_to_dict(row: Any) -> dict[str, Any]:
    document = {
        "id": row["id"],
        "auth_id": row["auth_id"],
        "document_type": row["document_type"],
        "original_filename": row["original_filename"],
        "content_type": row["content_type"],
        "file_size_bytes": row["file_size_bytes"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if row["assessment_id"] is not None:
        document["assessment_id"] = row["assessment_id"]
    return document


def _get_auth_document_usage(conn: Any, auth_id: int) -> tuple[int, int]:
    row = conn.execute(
        """
        SELECT COUNT(*) AS document_count,
               COALESCE(SUM(file_size_bytes), 0) AS stored_bytes
        FROM auth_documents
        WHERE auth_id = ?
        """,
        (auth_id,),
    ).fetchone()

    return int(row["document_count"]), int(row["stored_bytes"])


def _get_total_auth_document_bytes(conn: Any) -> int:
    row = conn.execute("""
        SELECT COALESCE(SUM(file_size_bytes), 0) AS stored_bytes
        FROM auth_documents
        """).fetchone()

    return int(row["stored_bytes"])


def validate_auth_document_storage_limits(
    conn: Any,
    auth_id: int,
    *,
    file_size_bytes: int,
) -> None:
    document_count, auth_stored_bytes = _get_auth_document_usage(conn, auth_id)

    if document_count >= MAX_AUTH_DOCUMENTS_PER_AUTH:
        raise AuthDocumentLimitError(
            "The authorization already has the maximum number of documents."
        )

    if auth_stored_bytes + file_size_bytes > MAX_AUTH_DOCUMENT_BYTES_PER_AUTH:
        raise AuthDocumentLimitError(
            "The authorization document storage limit would be exceeded."
        )

    total_stored_bytes = _get_total_auth_document_bytes(conn)

    if total_stored_bytes + file_size_bytes > MAX_AUTH_DOCUMENT_BYTES_TOTAL:
        raise AuthDocumentLimitError(
            "The total authorization document storage limit would be exceeded."
        )


def _assessment_belongs_to_auth(conn: Any, auth_id: int, assessment_id: int) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM clinical_assessments WHERE auth_id = ? AND id = ?",
            (auth_id, assessment_id),
        ).fetchone()
        is not None
    )


def list_auth_documents(
    auth_id: int, *, assessment_id: int | None = None
) -> list[dict[str, Any]] | None:
    init_db()

    if get_auth(auth_id) is None:
        return None

    with get_conn() as conn:
        if assessment_id is not None and not _assessment_belongs_to_auth(
            conn, auth_id, assessment_id
        ):
            return None

        rows = conn.execute(
            """
            SELECT id, auth_id, assessment_id, document_type, original_filename,
                   content_type, file_size_bytes, created_at, updated_at
            FROM auth_documents
            WHERE auth_id = ? AND assessment_id IS ?
            ORDER BY id DESC
            """,
            (auth_id, assessment_id),
        ).fetchall()

    return [_document_row_to_dict(row) for row in rows]


def create_auth_document(
    auth_id: int,
    *,
    document_type: str,
    original_filename: str | None,
    pdf_bytes: bytes,
    assessment_id: int | None = None,
    before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
) -> dict[str, Any] | None:
    init_db()

    if get_auth(auth_id) is None:
        return None

    with get_conn() as conn:
        if not require_writable_auth(conn, auth_id):
            return None

        if assessment_id is not None and not _assessment_belongs_to_auth(
            conn, auth_id, assessment_id
        ):
            return None

        document = insert_auth_document(
            conn,
            auth_id,
            document_type=document_type,
            original_filename=original_filename,
            pdf_bytes=pdf_bytes,
            assessment_id=assessment_id,
        )

        if before_commit is not None:
            before_commit(conn, document)

    return document


def insert_auth_document(
    conn: Any,
    auth_id: int,
    *,
    document_type: str,
    original_filename: str | None,
    pdf_bytes: bytes,
    assessment_id: int | None = None,
) -> dict[str, Any]:
    """Insert a document within the caller's writable authorization transaction."""
    normalized_document_type: str
    if assessment_id is None:
        normalized_document_type = normalize_document_type(document_type)
    else:
        if document_type != ASSESSMENT_DOCUMENT_TYPE:
            raise InvalidAuthDocumentTypeError("Invalid assessment document type.")
        normalized_document_type = ASSESSMENT_DOCUMENT_TYPE
    normalized_filename = normalize_filename(original_filename)
    validate_pdf_document(pdf_bytes)
    file_size_bytes = len(pdf_bytes)

    if assessment_id is not None and file_size_bytes > MAX_ASSESSMENT_PDF_BYTES:
        raise AuthDocumentLimitError("The uploaded PDF exceeds the allowed file size.")

    validate_auth_document_storage_limits(
        conn,
        auth_id,
        file_size_bytes=file_size_bytes,
    )

    encrypted_pdf = encrypt_pdf_bytes(pdf_bytes)
    now = current_timestamp()

    cursor = conn.execute(
        """
        INSERT INTO auth_documents (
            auth_id,
            assessment_id,
            document_type,
            original_filename,
            content_type,
            encrypted_pdf,
            file_size_bytes,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            auth_id,
            assessment_id,
            normalized_document_type,
            normalized_filename,
            PDF_CONTENT_TYPE,
            encrypted_pdf,
            file_size_bytes,
            now,
            now,
        ),
    )

    document_id = int(cursor.lastrowid)
    row = conn.execute(
        """
        SELECT id, auth_id, assessment_id, document_type, original_filename,
               content_type, file_size_bytes, created_at, updated_at
        FROM auth_documents
        WHERE id = ?
        """,
        (document_id,),
    ).fetchone()

    if row is None:
        raise RuntimeError("Created authorization document could not be reloaded.")

    document = _document_row_to_dict(row)

    return document


def get_auth_document(
    auth_id: int,
    document_id: int,
    *,
    assessment_id: int | None = None,
) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT id, auth_id, assessment_id, document_type, original_filename,
                   content_type, file_size_bytes, created_at, updated_at
            FROM auth_documents
            WHERE id = ?
            AND auth_id = ?
            AND assessment_id IS ?
            """,
            (document_id, auth_id, assessment_id),
        ).fetchone()

    if row is None:
        return None

    return _document_row_to_dict(row)


def get_auth_document_pdf(
    auth_id: int,
    document_id: int,
    *,
    assessment_id: int | None = None,
) -> tuple[dict[str, Any], bytes] | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM auth_documents
            WHERE id = ?
            AND auth_id = ?
            AND assessment_id IS ?
            """,
            (document_id, auth_id, assessment_id),
        ).fetchone()

    if row is None:
        return None

    document = _document_row_to_dict(row)
    return document, decrypt_pdf_bytes(row["encrypted_pdf"])


def delete_auth_document(
    auth_id: int,
    document_id: int,
    *,
    assessment_id: int | None = None,
    before_commit: Callable[[Any], None] | None = None,
) -> bool:
    init_db()

    with get_conn() as conn:
        if not require_writable_auth(conn, auth_id):
            return False

        cursor = conn.execute(
            """
            DELETE FROM auth_documents
            WHERE id = ?
            AND auth_id = ?
            AND assessment_id IS ?
            """,
            (document_id, auth_id, assessment_id),
        )

        deleted = cursor.rowcount > 0

        if deleted and assessment_id is not None:
            assessment = conn.execute(
                """
                SELECT assessed_at FROM clinical_assessments
                WHERE auth_id = ? AND id = ?
                """,
                (auth_id, assessment_id),
            ).fetchone()

            if (
                assessment is not None
                and is_pre_admission_assessment(conn, auth_id, assessment["assessed_at"])
                and not assessment_has_documents(conn, auth_id, assessment_id)
            ):
                raise RequiredAssessmentDocumentError(
                    "A pre-admission assessment requires at least one supporting PDF."
                )

        if deleted and before_commit is not None:
            before_commit(conn)

    return deleted
