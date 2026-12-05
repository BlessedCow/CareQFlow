from __future__ import annotations

from collections.abc import Callable
from typing import Any

from authstatus_api.authorizations.mappings import (
    auth_event_row_to_dict,
    prepare_auth_event_payload,
)
from authstatus_api.authorizations.sql import (
    insert_sql,
    sql_columns,
)
from authstatus_api.authorizations.state import (
    current_timestamp,
    sync_auth_timeline_fields,
)
from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db

AUTH_EVENT_TABLE_COLUMNS = {
    "id",
    "auth_id",
    "event_type",
    "event_date",
    "event_time",
    "outcome",
    "notes",
    "created_at",
    "updated_at",
    "requested_days",
    "approved_days",
    "auth_start_date",
    "auth_end_date",
    "review_due_date",
}


AUTH_EVENT_UPDATE_QUERIES = {
    "event_type": (
        "UPDATE auth_events SET event_type = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "event_date": (
        "UPDATE auth_events SET event_date = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "event_time": (
        "UPDATE auth_events SET event_time = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "outcome": ("UPDATE auth_events SET outcome = ? " "WHERE auth_id = ? AND id = ?"),
    "notes": ("UPDATE auth_events SET notes = ? " "WHERE auth_id = ? AND id = ?"),
    "updated_at": (
        "UPDATE auth_events SET updated_at = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "requested_days": (
        "UPDATE auth_events SET requested_days = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "approved_days": (
        "UPDATE auth_events SET approved_days = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "auth_start_date": (
        "UPDATE auth_events SET auth_start_date = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "auth_end_date": (
        "UPDATE auth_events SET auth_end_date = ? " "WHERE auth_id = ? AND id = ?"
    ),
    "review_due_date": (
        "UPDATE auth_events SET review_due_date = ? " "WHERE auth_id = ? AND id = ?"
    ),
}


def _auth_exists(auth_id: int) -> bool:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT 1 FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

    return row is not None


def _get_auth_event_row(conn: Any, auth_id: int, event_id: int) -> Any:
    return conn.execute(
        """
        SELECT e.*, (
            SELECT MIN(TRIM(s.loc))
            FROM auth_decision_snapshots AS s
            WHERE s.auth_id = e.auth_id AND s.auth_event_id = e.id
                AND s.snapshot_role = 'root'
            HAVING COUNT(DISTINCT TRIM(s.loc)) = 1 AND MIN(TRIM(s.loc)) <> ''
        ) AS recorded_decision_loc
        FROM auth_events AS e
        WHERE e.auth_id = ? AND e.id = ?
        """,
        (auth_id, event_id),
    ).fetchone()


def create_auth_event(
    auth_id: int,
    payload: dict[str, Any],
    *,
    before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
) -> dict[str, Any] | None:
    init_db()

    now = current_timestamp()
    prepared = prepare_auth_event_payload(payload)
    prepared["auth_id"] = auth_id
    prepared["created_at"] = now
    prepared["updated_at"] = now

    keys = sql_columns(
        prepared,
        set(AUTH_EVENT_TABLE_COLUMNS),
        {"id"},
    )
    values = [prepared[key] for key in keys]

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")

        parent = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

        if parent is None:
            return None

        if parent["is_voided"]:
            raise ValueError("Voided authorizations cannot be modified.")

        cursor = conn.execute(
            insert_sql("auth_events", keys),
            values,
        )
        event_id = int(cursor.lastrowid)

        sync_auth_timeline_fields(auth_id, conn=conn)

        row = _get_auth_event_row(conn, auth_id, event_id)

        if row is None:
            raise RuntimeError("Created authorization event could not be reloaded.")

        event = auth_event_row_to_dict(row)

        if before_commit is not None:
            before_commit(conn, event)

    return event


def list_auth_events(
    auth_id: int,
) -> list[dict[str, Any]] | None:
    init_db()

    if not _auth_exists(auth_id):
        return None

    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT e.*, recorded.recorded_decision_loc
            FROM auth_events AS e
            LEFT JOIN (
                SELECT auth_event_id, MIN(TRIM(loc)) AS recorded_decision_loc
                FROM auth_decision_snapshots
                WHERE auth_id = ? AND snapshot_role = 'root'
                    AND auth_event_id IS NOT NULL
                GROUP BY auth_event_id
                HAVING COUNT(DISTINCT TRIM(loc)) = 1 AND MIN(TRIM(loc)) <> ''
            ) AS recorded ON recorded.auth_event_id = e.id
            WHERE e.auth_id = ?
            ORDER BY e.event_date, e.event_time, e.id
            """,
            (auth_id, auth_id),
        ).fetchall()

    return [auth_event_row_to_dict(row) for row in rows]


def get_auth_event(
    auth_id: int,
    event_id: int,
) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        row = _get_auth_event_row(conn, auth_id, event_id)

    if row is None:
        return None

    return auth_event_row_to_dict(row)


def update_auth_event(
    auth_id: int,
    event_id: int,
    payload: dict[str, Any],
    *,
    before_commit: Callable[[Any, dict[str, Any]], None] | None = None,
) -> dict[str, Any] | None:
    init_db()

    prepared = prepare_auth_event_payload(payload)
    prepared["updated_at"] = current_timestamp()

    keys = sql_columns(
        prepared,
        set(AUTH_EVENT_TABLE_COLUMNS),
        {"id", "auth_id", "created_at"},
    )

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")

        parent = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

        if parent is None:
            return None

        if parent["is_voided"]:
            raise ValueError("Voided authorizations cannot be modified.")

        existing = conn.execute(
            """
            SELECT id
            FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        ).fetchone()

        if existing is None:
            return None

        for key in keys:
            conn.execute(
                AUTH_EVENT_UPDATE_QUERIES[key],
                (prepared[key], auth_id, event_id),
            )

        sync_auth_timeline_fields(auth_id, conn=conn)

        row = _get_auth_event_row(conn, auth_id, event_id)

        if row is None:
            raise RuntimeError("Updated authorization event could not be reloaded.")

        event = auth_event_row_to_dict(row)

        if before_commit is not None:
            before_commit(conn, event)

    return event


def delete_auth_event(
    auth_id: int,
    event_id: int,
    *,
    before_commit: Callable[[Any], None] | None = None,
) -> bool:
    init_db()

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")

        parent = conn.execute(
            "SELECT is_voided FROM auths WHERE id = ?",
            (auth_id,),
        ).fetchone()

        if parent is None:
            return False

        if parent["is_voided"]:
            raise ValueError("Voided authorizations cannot be modified.")

        cursor = conn.execute(
            """
            DELETE FROM auth_events
            WHERE auth_id = ? AND id = ?
            """,
            (auth_id, event_id),
        )

        deleted = cursor.rowcount > 0

        if deleted:
            sync_auth_timeline_fields(auth_id, conn=conn)

            if before_commit is not None:
                before_commit(conn)

    return deleted
