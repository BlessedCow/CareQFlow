from __future__ import annotations

from typing import Any

from cryptography.fernet import InvalidToken
from pydantic import ValidationError

from authstatus_api.crypto import (
    ENCRYPTED_TEXT_PREFIX,
    DecryptionError,
    decrypt_text,
    get_fernet,
    rotate_encrypted_text,
)
from authstatus_api.notes.schemas import NoteContent


def encrypt_note_content(content: NoteContent) -> str:
    # Encrypt the serialized content directly, never interpreting user text as a token.
    token = get_fernet().encrypt(content.model_dump_json().encode("utf-8"))
    return ENCRYPTED_TEXT_PREFIX + token.decode("ascii")


def _encrypted_value(value: object) -> str:
    if not isinstance(value, str) or not value.startswith(ENCRYPTED_TEXT_PREFIX):
        raise DecryptionError("Invalid encrypted personal note.")
    return value


def decrypt_note_content(value: object) -> NoteContent:
    try:
        return NoteContent.model_validate_json(decrypt_text(_encrypted_value(value)))
    except (ValidationError, UnicodeError) as exc:
        raise DecryptionError("Invalid encrypted personal note.") from exc


def rotate_note_content(conn: Any) -> int:
    count = 0
    for row in conn.execute("SELECT id, encrypted_content FROM personal_notes"):
        value = _encrypted_value(row["encrypted_content"])
        rotated, changed = rotate_encrypted_text(value)
        if changed:
            conn.execute(
                "UPDATE personal_notes SET encrypted_content = ? WHERE id = ?",
                (rotated, row["id"]),
            )
            count += 1
    return count


def verify_note_content_current_key(conn: Any) -> None:
    fernet = get_fernet()
    for row in conn.execute("SELECT encrypted_content FROM personal_notes"):
        token = _encrypted_value(row["encrypted_content"]).removeprefix(
            ENCRYPTED_TEXT_PREFIX
        )
        try:
            NoteContent.model_validate_json(fernet.decrypt(token.encode("ascii")))
        except (InvalidToken, ValidationError, UnicodeError) as exc:
            raise DecryptionError("Personal note failed current-key verification.") from exc
