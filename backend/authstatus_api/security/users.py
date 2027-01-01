from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlcipher3 import IntegrityError

from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db
from authstatus_api.security.mappings import (
    format_datetime,
    parse_datetime,
    user_row_to_dict,
)
from authstatus_api.security.password_hashing import (
    hash_password,
    perform_dummy_password_verification,
    verify_password,
)
from authstatus_api.security.password_policy import validate_password_policy
from authstatus_api.security.sessions import (
    absolute_session_expiration,
    hash_session_token,
    touch_session,
    utc_now,
)
from authstatus_api.security.username_policy import normalize_username

FAILED_LOGIN_LOCK_THRESHOLD = 5
FAILED_LOGIN_LOCK_MINUTES = 15

WALKTHROUGH_STATUSES = frozenset(
    {
        "pending",
        "completed",
        "skipped",
    }
)


class UserLockedError(Exception):
    """Raised when a user is temporarily locked after repeated failed logins."""


def create_user(
    username: str,
    password: str,
    role: str = "UR",
    *,
    must_change_password: bool = False,
) -> dict[str, Any]:
    init_db()

    validate_password_policy(password)

    normalized_username = normalize_username(username)
    now = format_datetime(utc_now())
    password_hash = hash_password(password)

    with get_conn() as conn:
        cursor = conn.execute(
            """
            INSERT INTO users (
                username,
                password_hash,
                role,
                password_changed_at,
                must_change_password,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                normalized_username,
                password_hash,
                role,
                now,
                1 if must_change_password else 0,
                now,
                now,
            ),
        )

        user_id = cursor.lastrowid

    user = get_user_by_id(int(user_id))
    if user is None:
        raise RuntimeError("Unable to create user.")

    return user


def get_user_by_id(user_id: int) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM users
            WHERE id = ?
            """,
            (user_id,),
        ).fetchone()

    return user_row_to_dict(row)


def get_user_by_username(username: str) -> dict[str, Any] | None:
    init_db()

    normalized_username = username.strip().lower()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM users
            WHERE username = ?
            """,
            (normalized_username,),
        ).fetchone()

    return user_row_to_dict(row)


def user_exists() -> bool:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT 1
            FROM users
            LIMIT 1
            """,
        ).fetchone()

    return row is not None


def list_users() -> list[dict[str, Any]]:
    init_db()

    with get_conn() as conn:
        rows = conn.execute("""
            SELECT *
            FROM users
            ORDER BY username
            """).fetchall()

    return [user for row in rows if (user := user_row_to_dict(row)) is not None]


def update_user(
    user_id: int,
    *,
    role: str | None = None,
    is_active: bool | None = None,
) -> dict[str, Any] | None:
    init_db()

    if role is None and is_active is None:
        return get_user_by_id(user_id)

    now = format_datetime(utc_now())

    try:
        with get_conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            previous = conn.execute(
                "SELECT role, is_active FROM users WHERE id = ?", (user_id,),
            ).fetchone()
            if role is not None and is_active is not None:
                cursor = conn.execute(
                    """
                    UPDATE users
                    SET
                        role = ?,
                        is_active = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        role,
                        1 if is_active else 0,
                        now,
                        user_id,
                    ),
                )
            elif role is not None:
                cursor = conn.execute(
                    """
                    UPDATE users
                    SET
                        role = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        role,
                        now,
                        user_id,
                    ),
                )
            elif is_active is not None:
                cursor = conn.execute(
                    """
                    UPDATE users
                    SET
                        is_active = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        1 if is_active else 0,
                        now,
                        user_id,
                    ),
                )
            else:
                return get_user_by_id(user_id)
            if previous is not None and (
                (role is not None and role != previous["role"])
                or (is_active is not None and is_active != bool(previous["is_active"]))
            ):
                conn.execute(
                    "UPDATE mfa_login_challenges SET consumed_at = ? "
                    "WHERE user_id = ? AND consumed_at IS NULL", (now, user_id),
                )
                conn.execute(
                    "UPDATE auth_delete_challenges SET consumed_at = ? "
                    "WHERE user_id = ? AND consumed_at IS NULL", (now, user_id),
                )
    except IntegrityError:
        raise

    if cursor.rowcount == 0:
        return None

    return get_user_by_id(user_id)


def update_user_walkthrough_status(
    user_id: int,
    status: str,
) -> dict[str, Any] | None:
    if status not in WALKTHROUGH_STATUSES:
        raise ValueError("Invalid walkthrough status.")

    init_db()

    now = format_datetime(utc_now())

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE users
            SET
                walkthrough_status = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                status,
                now,
                user_id,
            ),
        )

    if cursor.rowcount == 0:
        return None

    return get_user_by_id(user_id)


def update_user_walkthrough_step(
    user_id: int,
    step: str | None,
) -> dict[str, Any] | None:
    normalized_step = step.strip() if step is not None else None

    if normalized_step == "":
        normalized_step = None

    init_db()

    now = format_datetime(utc_now())

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE users
            SET
                walkthrough_step = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                normalized_step,
                now,
                user_id,
            ),
        )

    if cursor.rowcount == 0:
        return None

    return get_user_by_id(user_id)


def update_user_password(
    user_id: int,
    *,
    new_password: str,
    must_change_password: bool,
) -> dict[str, Any] | None:
    init_db()

    validate_password_policy(new_password)

    now = format_datetime(utc_now())
    password_hash = hash_password(new_password)

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE users
            SET
                password_hash = ?,
                password_changed_at = ?,
                must_change_password = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                password_hash,
                now,
                1 if must_change_password else 0,
                now,
                user_id,
            ),
        )

        if cursor.rowcount == 0:
            return None

        conn.execute(
            """
            UPDATE mfa_login_challenges
            SET consumed_at = ?
            WHERE user_id = ? AND consumed_at IS NULL
            """,
            (now, user_id),
        )

        conn.execute(
            "UPDATE auth_delete_challenges SET consumed_at = ? "
            "WHERE user_id = ? AND consumed_at IS NULL",
            (now, user_id),
        )

    return get_user_by_id(user_id)


def _is_user_locked(user: dict[str, Any]) -> bool:
    locked_until = user.get("locked_until")

    if not locked_until:
        return False

    return parse_datetime(locked_until) > utc_now()


def clear_failed_login_state(user_id: int) -> None:
    init_db()

    now = format_datetime(utc_now())

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE users
            SET
                failed_login_count = 0,
                locked_until = NULL,
                updated_at = ?
            WHERE id = ?
            """,
            (now, user_id),
        )


def record_failed_login(user_id: int) -> dict[str, Any] | None:
    init_db()

    now_datetime = utc_now()
    now = format_datetime(now_datetime)

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """
            SELECT failed_login_count
            FROM users
            WHERE id = ?
            """,
            (user_id,),
        ).fetchone()

        if row is None:
            return None

        failed_login_count = int(row["failed_login_count"]) + 1

        locked_until = None
        if failed_login_count >= FAILED_LOGIN_LOCK_THRESHOLD:
            locked_until = format_datetime(
                now_datetime + timedelta(minutes=FAILED_LOGIN_LOCK_MINUTES)
            )

        conn.execute(
            """
            UPDATE users
            SET
                failed_login_count = ?,
                locked_until = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                failed_login_count,
                locked_until,
                now,
                user_id,
            ),
        )

    return get_user_by_id(user_id)


def record_successful_login(user_id: int) -> None:
    init_db()

    now = format_datetime(utc_now())

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE users
            SET
                failed_login_count = 0,
                locked_until = NULL,
                last_login_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (now, now, user_id),
        )


def authenticate_user(username: str, password: str) -> dict[str, Any] | None:
    user = get_user_by_username(username)

    if user is None:
        perform_dummy_password_verification(password)
        return None

    if not user["is_active"]:
        verify_password(user["password_hash"], password)
        return None

    if _is_user_locked(user):
        verify_password(user["password_hash"], password)
        raise UserLockedError

    if user.get("locked_until"):
        clear_failed_login_state(user["id"])
        user = get_user_by_id(user["id"])

        if user is None:
            return None

    if not verify_password(user["password_hash"], password):
        record_failed_login(user["id"])
        return None

    return user


def get_user_for_session_token(
    token: str,
    *,
    touch: bool = True,
) -> dict[str, Any] | None:
    init_db()
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT u.*, s.created_at AS session_created_at, s.expires_at AS session_expires_at
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_active = 1
            """,
            (hash_session_token(token),),
        ).fetchone()

    if row is None or min(
        parse_datetime(row["session_expires_at"]),
        absolute_session_expiration(parse_datetime(row["session_created_at"])),
    ) <= utc_now():
        return None
    user = user_row_to_dict(row)
    if user is None or not user["is_active"]:
        return None
    user.pop("session_created_at", None)
    user.pop("session_expires_at", None)

    if touch and touch_session(token) is None:
        return None

    return user
