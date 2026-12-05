from __future__ import annotations

from contextlib import closing
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any, Literal

from cryptography.fernet import InvalidToken
from fastapi import HTTPException, Request
from pydantic import BaseModel

from authstatus_api.audit.service import record_audit_event
from authstatus_api.crypto import (
    ENCRYPTED_TEXT_PREFIX,
    DecryptionError,
    decrypt_text,
    get_fernet,
    rotate_encrypted_text,
)
from authstatus_api.persistence.connections import get_conn

REVIEW_PAGE_SIZE = 25
REVIEW_CATEGORIES = ("facility", "insurance")


class RegisteredNameReview(BaseModel):
    id: int
    category: Literal["facility", "insurance"]
    name: str
    created_at: str


class RegisteredNameReviewList(BaseModel):
    notes: list[RegisteredNameReview]
    has_more: bool


def name_fingerprint(normalized_name: str) -> str:
    return sha256(normalized_name.encode("utf-8")).hexdigest()


def queue_registered_name_reviews(
    conn: Any, record: dict, submitted_fields: dict, user: dict, request: Request
) -> None:
    for category in REVIEW_CATEGORIES:
        if category not in submitted_fields:
            continue
        value = record.get(category)
        if not isinstance(value, str):
            continue
        name = " ".join(value.split())
        if not name:
            continue
        normalized = name.casefold()
        if conn.execute(
            "SELECT 1 FROM registered_options WHERE category = ? AND normalized_name = ?",
            (category, normalized),
        ).fetchone():
            continue
        fingerprint = name_fingerprint(normalized)
        if conn.execute(
            "SELECT 1 FROM registered_name_reviews WHERE category = ? AND fingerprint = ?",
            (category, fingerprint),
        ).fetchone():
            continue
        encrypted = ENCRYPTED_TEXT_PREFIX + get_fernet().encrypt(name.encode("utf-8")).decode("ascii")
        cursor = conn.execute(
            """
            INSERT INTO registered_name_reviews (category, fingerprint, encrypted_name, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (category, fingerprint, encrypted, datetime.now(UTC).isoformat()),
        )
        record_audit_event(
            conn=conn, action="registered_name_review.create", resource_type="registered_name_review",
            resource_id=int(cursor.lastrowid), user=user, request=request,
            metadata={"category": category},
        )


def clear_registered_name_review(conn: Any, category: str, normalized_name: str) -> int | None:
    if category not in REVIEW_CATEGORIES:
        return None
    row = conn.execute(
        "SELECT id FROM registered_name_reviews WHERE category = ? AND fingerprint = ?",
        (category, name_fingerprint(normalized_name)),
    ).fetchone()
    if row is None:
        return None
    conn.execute("DELETE FROM registered_name_reviews WHERE id = ?", (row["id"],))
    return int(row["id"])


def _require_admin(user: dict) -> None:
    if user["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Operation not permitted for this role.")


def has_pending_registered_name_reviews(user: dict) -> bool:
    _require_admin(user)
    with closing(get_conn()) as conn:
        return conn.execute("SELECT 1 FROM registered_name_reviews LIMIT 1").fetchone() is not None


def _encrypted_name(value: object) -> str:
    if not isinstance(value, str) or not value.startswith(ENCRYPTED_TEXT_PREFIX):
        raise DecryptionError("Invalid encrypted registered name review.")
    return value


def list_registered_name_reviews(user: dict, request: Request, after_id: int) -> RegisteredNameReviewList:
    _require_admin(user)
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT * FROM registered_name_reviews WHERE id > ? ORDER BY id LIMIT ?",
            (after_id, REVIEW_PAGE_SIZE + 1),
        ).fetchall()
        notes = [
            RegisteredNameReview(
                id=row["id"], category=row["category"],
                name=decrypt_text(_encrypted_name(row["encrypted_name"])),
                created_at=row["created_at"],
            )
            for row in rows[:REVIEW_PAGE_SIZE]
        ]
        record_audit_event(
            conn=conn, action="registered_name_review.list", resource_type="registered_name_review",
            user=user, request=request,
        )
        return RegisteredNameReviewList(notes=notes, has_more=len(rows) > REVIEW_PAGE_SIZE)


def dismiss_registered_name_review(user: dict, request: Request, review_id: int) -> None:
    _require_admin(user)
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        cursor = conn.execute("DELETE FROM registered_name_reviews WHERE id = ?", (review_id,))
        if cursor.rowcount != 1:
            raise HTTPException(status_code=404, detail="Review note not found.")
        record_audit_event(
            conn=conn, action="registered_name_review.dismiss", resource_type="registered_name_review",
            resource_id=review_id, user=user, request=request,
        )


def rotate_registered_name_reviews(conn: Any) -> int:
    count = 0
    for row in conn.execute("SELECT id, encrypted_name FROM registered_name_reviews"):
        value = _encrypted_name(row["encrypted_name"])
        rotated, changed = rotate_encrypted_text(value)
        try:
            encrypted_bytes = rotated.removeprefix(ENCRYPTED_TEXT_PREFIX).encode("ascii")
            get_fernet().decrypt(encrypted_bytes).decode("utf-8")
        except (InvalidToken, UnicodeError) as exc:
            raise DecryptionError("Registered name review failed current-key verification.") from exc
        if changed:
            conn.execute(
                "UPDATE registered_name_reviews SET encrypted_name = ? WHERE id = ?",
                (rotated, row["id"]),
            )
            count += 1
    return count
