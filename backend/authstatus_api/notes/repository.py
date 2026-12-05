from __future__ import annotations

from contextlib import closing
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, Request

from authstatus_api.audit.service import record_audit_event
from authstatus_api.notes.encryption import decrypt_note_content, encrypt_note_content
from authstatus_api.notes.schemas import (
    MAX_NOTES_PER_USER,
    NoteContent,
    NoteRecord,
    NoteReminder,
    NoteUpdate,
)
from authstatus_api.persistence.connections import get_conn


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


def _record(row: Any) -> NoteRecord:
    return NoteRecord(
        **decrypt_note_content(row["encrypted_content"]).model_dump(),
        id=row["id"],
        revision=row["revision"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _owned_row(conn: Any, owner_id: int, note_id: int) -> Any:
    row = conn.execute(
        "SELECT * FROM personal_notes WHERE owner_id = ? AND id = ?",
        (owner_id, note_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    return row


def _check_revision(row: Any, revision: int) -> None:
    if row["revision"] != revision:
        raise HTTPException(
            status_code=409,
            detail="The note has changed. Reload it before making further changes.",
        )


def _audit(
    conn: Any, action: str, user: dict, request: Request, note_id: int | None = None
) -> None:
    record_audit_event(
        conn=conn,
        action=action,
        resource_type="personal_note",
        resource_id=note_id,
        user=user,
        request=request,
    )


def _list_owned_notes(conn: Any, owner_id: int) -> list[NoteRecord]:
    rows = conn.execute(
        "SELECT * FROM personal_notes WHERE owner_id = ?",
        (owner_id,),
    ).fetchall()

    records = [_record(row) for row in rows]

    return sorted(
        records,
        key=lambda note: (note.pinned, note.updated_at, note.id),
        reverse=True,
    )


def list_notes(user: dict, request: Request) -> list[NoteRecord]:
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")

        records = _list_owned_notes(conn, user["id"])

        _audit(conn, "personal_note.list", user, request)

        return records


def list_user_notes(
    user: dict,
    request: Request,
    owner_id: int,
) -> list[NoteRecord]:
    records: list[NoteRecord] = []

    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")

        if user["role"] != "Admin":
            outcome = "forbidden"

        elif (
            conn.execute(
                "SELECT id FROM users WHERE id = ?",
                (owner_id,),
            ).fetchone()
            is None
        ):
            outcome = "not_found"

        else:
            records = _list_owned_notes(conn, owner_id)
            outcome = "success"

        record_audit_event(
            conn=conn,
            action="personal_note.admin_list",
            resource_type="user",
            resource_id=owner_id,
            user=user,
            request=request,
            metadata={"outcome": outcome},
        )

    if outcome == "forbidden":
        raise HTTPException(
            status_code=403,
            detail="Operation not permitted for this role.",
        )

    if outcome == "not_found":
        raise HTTPException(
            status_code=404,
            detail="User not found.",
        )

    return records


def create_note(user: dict, request: Request, content: NoteContent) -> NoteRecord:
    encrypted = encrypt_note_content(content)
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        count = conn.execute(
            "SELECT COUNT(*) FROM personal_notes WHERE owner_id = ?", (user["id"],)
        ).fetchone()[0]
        if count >= MAX_NOTES_PER_USER:
            raise HTTPException(status_code=409, detail="Personal note limit reached.")
        now = _now()
        cursor = conn.execute(
            """
            INSERT INTO personal_notes (owner_id, encrypted_content, created_at, updated_at)
            VALUES (?, ?, ?, ?)
            """,
            (user["id"], encrypted, now, now),
        )
        note_id = int(cursor.lastrowid)
        record = _record(_owned_row(conn, user["id"], note_id))
        _audit(conn, "personal_note.create", user, request, note_id)
        return record


def update_note(
    user: dict, request: Request, note_id: int, content: NoteUpdate
) -> NoteRecord:
    encrypted = encrypt_note_content(
        NoteContent(**content.model_dump(exclude={"revision"}))
    )
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _owned_row(conn, user["id"], note_id)
        _check_revision(row, content.revision)
        conn.execute(
            """
            UPDATE personal_notes
            SET encrypted_content = ?, updated_at = ?, revision = revision + 1
            WHERE owner_id = ? AND id = ? AND revision = ?
            """,
            (encrypted, _now(), user["id"], note_id, content.revision),
        )
        record = _record(_owned_row(conn, user["id"], note_id))
        _audit(conn, "personal_note.update", user, request, note_id)
        return record


def delete_note(user: dict, request: Request, note_id: int, revision: int) -> None:
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _owned_row(conn, user["id"], note_id)
        _check_revision(row, revision)
        conn.execute(
            "DELETE FROM personal_notes WHERE owner_id = ? AND id = ? AND revision = ?",
            (user["id"], note_id, revision),
        )
        _audit(conn, "personal_note.delete", user, request, note_id)

def list_note_reminders(user: dict, request: Request) -> list[NoteReminder]:
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        rows = conn.execute(
            "SELECT id, encrypted_content FROM personal_notes WHERE owner_id = ?",
            (user["id"],),
        ).fetchall()
        reminders: list[NoteReminder] = []
        for row in rows:
            content = decrypt_note_content(row["encrypted_content"])
            if not content.completed and content.reminder_date is not None:
                reminders.append(NoteReminder(
                    id=row["id"], title=content.title, reminder_date=content.reminder_date
                ))
        _audit(conn, "personal_note.reminders", user, request)
        return reminders


def get_note(user: dict, request: Request, note_id: int) -> NoteRecord:
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        record = _record(_owned_row(conn, user["id"], note_id))
        _audit(conn, "personal_note.read", user, request, note_id)
        return record


def admin_delete_note(
    user: dict, request: Request, owner_id: int, note_id: int, revision: int
) -> None:
    if user["role"] != "Admin":
        raise HTTPException(status_code=403, detail="Operation not permitted for this role.")
    with closing(get_conn()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        row = _owned_row(conn, owner_id, note_id)
        _check_revision(row, revision)
        conn.execute(
            "DELETE FROM personal_notes WHERE owner_id = ? AND id = ? AND revision = ?",
            (owner_id, note_id, revision),
        )
        record_audit_event(
            conn=conn,
            action="personal_note.admin_delete",
            resource_type="personal_note",
            resource_id=note_id,
            user=user,
            request=request,
            metadata={"owner_id": owner_id},
        )
