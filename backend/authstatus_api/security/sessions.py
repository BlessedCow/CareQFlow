from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any

from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db
from authstatus_api.security.authentication_state import (
    AuthenticationStateChangedError,
    require_current_authentication_state,
)
from authstatus_api.security.mappings import (
    format_datetime,
    parse_datetime,
    session_row_to_dict,
)
from authstatus_api.settings import get_settings

SESSION_TOKEN_BYTES = 32


def get_session_minutes() -> int:
    return get_settings().session_inactivity_minutes


def generate_session_token() -> str:
    return secrets.token_urlsafe(SESSION_TOKEN_BYTES)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def utc_now() -> datetime:
    return datetime.now(UTC)


def session_expiration(minutes: int | None = None) -> datetime:
    session_minutes = minutes if minutes is not None else get_session_minutes()
    now = utc_now()
    return min(
        now + timedelta(minutes=session_minutes),
        absolute_session_expiration(now),
    )


def absolute_session_expiration(created_at: datetime) -> datetime:
    return created_at + timedelta(minutes=get_settings().session_absolute_minutes)


def _effective_expiration(session: dict[str, Any]) -> datetime:
    return min(
        parse_datetime(session["expires_at"]),
        absolute_session_expiration(parse_datetime(session["created_at"])),
    )


def _new_session_times(minutes: int | None) -> tuple[str, str]:
    created_at = parse_datetime(format_datetime(utc_now()))
    session_minutes = minutes if minutes is not None else get_session_minutes()
    expires_at = min(
        created_at + timedelta(minutes=session_minutes),
        absolute_session_expiration(created_at),
    )
    return format_datetime(created_at), format_datetime(expires_at)


def is_session_expired(expires_at: datetime, now: datetime | None = None) -> bool:
    current_time = now or utc_now()
    return expires_at <= current_time


def create_user_session(
    user_id: int,
    *,
    minutes: int | None = None,
    ip_address: str = "",
    user_agent: str = "",
) -> dict[str, Any]:
    init_db()

    token = generate_session_token()
    token_hash = hash_session_token(token)
    now, expires_at = _new_session_times(minutes)

    with get_conn() as conn:
        cursor = conn.execute(
            """
            INSERT INTO sessions (
                user_id,
                token_hash,
                created_at,
                last_seen_at,
                expires_at,
                ip_address,
                user_agent
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                token_hash,
                now,
                now,
                expires_at,
                ip_address,
                user_agent,
            ),
        )

        session_id = cursor.lastrowid

    session = get_session_by_id(int(session_id))
    if session is None:
        raise RuntimeError("Unable to create session.")

    return {
        "token": token,
        "session": session,
    }


def replace_user_session(
    user_id: int,
    *,
    minutes: int | None = None,
    ip_address: str = "",
    user_agent: str = "",
    expected_user: dict[str, Any] | None = None,
    trusted_device_id: int | None = None,
) -> dict[str, Any]:
    init_db()

    token = generate_session_token()
    token_hash = hash_session_token(token)
    now, expires_at = _new_session_times(minutes)

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if expected_user is not None:
            require_current_authentication_state(conn, user_id, expected_user, now)
            if trusted_device_id is not None:
                device = conn.execute(
                    """
                    SELECT id FROM trusted_devices WHERE id = ? AND user_id = ?
                      AND revoked_at IS NULL AND expires_at > ?
                    """,
                    (trusted_device_id, user_id, now),
                ).fetchone()
                if device is None:
                    raise AuthenticationStateChangedError("Trusted device is no longer valid.")
            conn.execute(
                """
                UPDATE users SET failed_login_count = 0, locked_until = NULL,
                    last_login_at = ?, updated_at = ? WHERE id = ?
                """,
                (now, now, user_id),
            )
        revoked_cursor = conn.execute(
            """
            UPDATE sessions
            SET revoked_at = ?
            WHERE user_id = ?
              AND revoked_at IS NULL
            """,
            (
                now,
                user_id,
            ),
        )

        cursor = conn.execute(
            """
            INSERT INTO sessions (
                user_id,
                token_hash,
                created_at,
                last_seen_at,
                expires_at,
                ip_address,
                user_agent
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                token_hash,
                now,
                now,
                expires_at,
                ip_address,
                user_agent,
            ),
        )

        session_id = cursor.lastrowid
        sessions_revoked = revoked_cursor.rowcount

    session = get_session_by_id(int(session_id))
    if session is None:
        raise RuntimeError("Unable to create session.")

    return {
        "token": token,
        "session": session,
        "sessions_revoked": sessions_revoked,
    }


def get_session_by_id(session_id: int) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM sessions
            WHERE id = ?
            """,
            (session_id,),
        ).fetchone()

    return session_row_to_dict(row)


def get_active_session_by_token(token: str) -> dict[str, Any] | None:
    init_db()

    token_hash = hash_session_token(token)

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM sessions
            WHERE token_hash = ?
              AND revoked_at IS NULL
            """,
            (token_hash,),
        ).fetchone()

    session = session_row_to_dict(row)

    if session is None:
        return None

    expires_at = _effective_expiration(session)
    if is_session_expired(expires_at):
        return None

    session["expires_at"] = format_datetime(expires_at)
    return session


def _refresh_session(
    token_hash: str,
    renewed_token_hash: str,
    minutes: int,
) -> str | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT created_at, expires_at
            FROM sessions
            WHERE token_hash = ?
              AND revoked_at IS NULL
            """,
            (token_hash,),
        ).fetchone()

        if row is None:
            return None

        now_datetime = utc_now()
        now = format_datetime(now_datetime)
        deadline = absolute_session_expiration(parse_datetime(row["created_at"]))
        if min(parse_datetime(row["expires_at"]), deadline) <= now_datetime:
            return None

        expires_at = format_datetime(
            min(now_datetime + timedelta(minutes=minutes), deadline)
        )

        cursor = conn.execute(
            """
            UPDATE sessions
            SET
                token_hash = ?,
                last_seen_at = ?,
                expires_at = ?
            WHERE token_hash = ?
              AND revoked_at IS NULL
              AND expires_at > ?
              AND created_at = ?
            """,
            (
                renewed_token_hash,
                now,
                expires_at,
                token_hash,
                now,
                row["created_at"],
            ),
        )

    if cursor.rowcount == 0:
        return None

    return expires_at


def touch_session(token: str) -> str | None:
    token_hash = hash_session_token(token)
    return _refresh_session(token_hash, token_hash, get_session_minutes())


def renew_session(
    token: str,
    *,
    minutes: int | None = None,
) -> dict[str, Any] | None:
    renewed_token = generate_session_token()
    session_minutes = minutes if minutes is not None else get_session_minutes()

    expires_at = _refresh_session(
        hash_session_token(token),
        hash_session_token(renewed_token),
        session_minutes,
    )
    if expires_at is None:
        return None

    session = get_active_session_by_token(renewed_token)
    if session is None:
        return None

    return {
        "token": renewed_token,
        "session": session,
    }


def revoke_session(token: str) -> bool:
    init_db()

    token_hash = hash_session_token(token)
    now = format_datetime(utc_now())

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE sessions
            SET revoked_at = ?
            WHERE token_hash = ?
              AND revoked_at IS NULL
            """,
            (now, token_hash),
        )

    return cursor.rowcount > 0


def revoke_user_sessions(user_id: int) -> int:
    init_db()

    now = format_datetime(utc_now())

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE sessions
            SET revoked_at = ?
            WHERE user_id = ?
              AND revoked_at IS NULL
            """,
            (
                now,
                user_id,
            ),
        )

    return cursor.rowcount
