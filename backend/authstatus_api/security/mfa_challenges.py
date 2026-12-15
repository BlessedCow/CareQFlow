from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import timedelta
from typing import Any

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from authstatus_api.persistence.connections import get_conn
from authstatus_api.persistence.schema import init_db
from authstatus_api.security.authentication_state import (
    AuthenticationStateChangedError,
    require_current_authentication_state,
)
from authstatus_api.security.mappings import format_datetime, parse_datetime
from authstatus_api.security.sessions import utc_now
from authstatus_api.settings import get_settings

MFA_CHALLENGE_TOKEN_BYTES = 32
DEFAULT_MFA_CHALLENGE_MINUTES = 5
MAX_MFA_CHALLENGE_FAILED_ATTEMPTS = 5
MAX_MFA_ACCOUNT_FAILED_ATTEMPTS = 5
MFA_ACCOUNT_FAILURE_WINDOW_MINUTES = 5

_MFA_CHALLENGE_HMAC_INFO = b"carequeue:mfa-challenge-token:v1"


def generate_mfa_challenge_token() -> str:
    return secrets.token_urlsafe(MFA_CHALLENGE_TOKEN_BYTES)


def _mfa_challenge_hmac_key() -> bytes:
    encryption_key = get_settings().encryption_key.strip()
    raw_key = base64.urlsafe_b64decode(encryption_key.encode("ascii"))

    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=_MFA_CHALLENGE_HMAC_INFO,
    ).derive(raw_key)


def hash_mfa_challenge_token(token: str) -> str:
    return hmac.new(
        _mfa_challenge_hmac_key(),
        token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _is_mfa_account_locked(conn: Any, user_id: int, now: str) -> bool:
    row = conn.execute(
        "SELECT failure_count FROM mfa_login_failure_windows "
        "WHERE user_id = ? AND expires_at > ?", (user_id, now),
    ).fetchone()
    return row is not None and row["failure_count"] >= MAX_MFA_ACCOUNT_FAILED_ATTEMPTS


def create_mfa_login_challenge(
    user_id: int,
    *,
    minutes: int = DEFAULT_MFA_CHALLENGE_MINUTES,
    ip_address: str = "",
    user_agent: str = "",
    expected_user: dict[str, Any] | None = None,
) -> dict[str, Any]:
    init_db()

    token = generate_mfa_challenge_token()
    token_hash = hash_mfa_challenge_token(token)
    now_datetime = utc_now()
    now = format_datetime(now_datetime)
    expires_at = format_datetime(now_datetime + timedelta(minutes=minutes))

    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        if expected_user is not None:
            require_current_authentication_state(conn, user_id, expected_user, now)
            if _is_mfa_account_locked(conn, user_id, now):
                raise AuthenticationStateChangedError("MFA verification temporarily unavailable.")
        cursor = conn.execute(
            """
            INSERT INTO mfa_login_challenges (
                user_id,
                token_hash,
                created_at,
                expires_at,
                ip_address,
                user_agent
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                token_hash,
                now,
                expires_at,
                ip_address,
                user_agent,
            ),
        )

        challenge_id = cursor.lastrowid

    challenge = get_mfa_login_challenge_by_id(int(challenge_id))

    if challenge is None:
        raise RuntimeError("Unable to create MFA login challenge.")

    return {
        "token": token,
        "challenge": challenge,
    }


def get_mfa_login_challenge_by_id(
    challenge_id: int,
) -> dict[str, Any] | None:
    init_db()

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM mfa_login_challenges
            WHERE id = ?
            """,
            (challenge_id,),
        ).fetchone()

    if row is None:
        return None

    return dict(row)


def get_active_mfa_login_challenge_by_token(
    token: str,
) -> dict[str, Any] | None:
    init_db()

    token_hash = hash_mfa_challenge_token(token)
    now = format_datetime(utc_now())

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT *
            FROM mfa_login_challenges
            WHERE token_hash = ?
              AND consumed_at IS NULL
              AND failed_attempts < ?
              AND expires_at > ?
            """,
            (
                token_hash,
                MAX_MFA_CHALLENGE_FAILED_ATTEMPTS,
                now,
            ),
        ).fetchone()

        if row is not None and _is_mfa_account_locked(conn, row["user_id"], now):
            return None

    if row is None:
        return None

    return dict(row)


def record_failed_mfa_login_attempt(token: str) -> bool:
    init_db()
    token_hash = hash_mfa_challenge_token(token)
    now_datetime = utc_now()
    now = format_datetime(now_datetime)
    window_expiration = format_datetime(
        now_datetime + timedelta(minutes=MFA_ACCOUNT_FAILURE_WINDOW_MINUTES),
    )
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """
            SELECT id, user_id FROM mfa_login_challenges
            WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?
              AND failed_attempts < ?
            """,
            (token_hash, now, MAX_MFA_CHALLENGE_FAILED_ATTEMPTS),
        ).fetchone()
        if row is None or _is_mfa_account_locked(conn, row["user_id"], now):
            return False
        conn.execute(
            """
            INSERT INTO mfa_login_failure_windows (user_id, failure_count, expires_at)
            VALUES (?, 1, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                failure_count = CASE WHEN expires_at <= ? THEN 1 ELSE failure_count + 1 END,
                expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
            """,
            (row["user_id"], window_expiration, now, now),
        )
        conn.execute(
            """
            UPDATE mfa_login_challenges SET failed_attempts = failed_attempts + 1,
                consumed_at = CASE WHEN failed_attempts + 1 >= ? THEN ? ELSE consumed_at END
            WHERE id = ?
            """,
            (MAX_MFA_CHALLENGE_FAILED_ATTEMPTS, now, row["id"]),
        )
        if _is_mfa_account_locked(conn, row["user_id"], now):
            conn.execute(
                "UPDATE mfa_login_challenges SET consumed_at = ? "
                "WHERE user_id = ? AND consumed_at IS NULL", (now, row["user_id"]),
            )
        return True


def consume_mfa_login_challenge(token: str) -> bool:
    init_db()

    token_hash = hash_mfa_challenge_token(token)
    now_datetime = utc_now()
    now = format_datetime(now_datetime)

    with get_conn() as conn:
        cursor = conn.execute(
            """
            UPDATE mfa_login_challenges
            SET consumed_at = ?
            WHERE token_hash = ?
              AND consumed_at IS NULL
              AND expires_at > ?
            """,
            (
                now,
                token_hash,
                now,
            ),
        )

    return cursor.rowcount > 0


def is_mfa_login_challenge_expired(challenge: dict[str, Any]) -> bool:
    return parse_datetime(challenge["expires_at"]) <= utc_now()


def consume_verified_mfa_login_challenge(
    token: str, user_id: int, time_step: int, *, expected_user: dict[str, Any],
) -> bool:
    """Consume a challenge and reserve its TOTP step in one write transaction."""
    init_db()
    token_hash = hash_mfa_challenge_token(token)
    now = format_datetime(utc_now())
    with get_conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        require_current_authentication_state(conn, user_id, expected_user, now)
        challenge = conn.execute(
            """
            SELECT id FROM mfa_login_challenges
            WHERE token_hash = ? AND user_id = ? AND consumed_at IS NULL
              AND expires_at > ? AND failed_attempts < ?
            """,
            (token_hash, user_id, now, MAX_MFA_CHALLENGE_FAILED_ATTEMPTS),
        ).fetchone()
        if challenge is None or _is_mfa_account_locked(conn, user_id, now):
            return False
        reserved = conn.execute(
            """
            INSERT INTO mfa_login_totp_steps (user_id, last_time_step)
            VALUES (?, ?)
            ON CONFLICT(user_id) DO UPDATE SET last_time_step = excluded.last_time_step
            WHERE excluded.last_time_step > mfa_login_totp_steps.last_time_step
            """,
            (user_id, time_step),
        )
        if reserved.rowcount != 1:
            return False
        conn.execute(
            "UPDATE mfa_login_challenges SET consumed_at = ? WHERE id = ?",
            (now, challenge["id"]),
        )
        conn.execute("DELETE FROM mfa_login_failure_windows WHERE user_id = ?", (user_id,))
        return True
