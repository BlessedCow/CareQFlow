from __future__ import annotations

from typing import Any


class AuthenticationStateChangedError(RuntimeError):
    """Credentials or account state changed during authentication."""


def require_current_authentication_state(
    conn: Any, user_id: int, expected: dict[str, Any], now: str,
) -> None:
    """Check the verified credential snapshot under the caller's write lock."""
    row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    fields = ("password_hash", "role", "is_active", "mfa_enabled", "mfa_secret",
              "must_change_password")
    if (
        row is None
        or not row["is_active"]
        or (row["locked_until"] is not None and row["locked_until"] > now)
        or any(row[field] != expected[field] for field in fields)
    ):
        raise AuthenticationStateChangedError("Authentication state changed. Sign in again.")
