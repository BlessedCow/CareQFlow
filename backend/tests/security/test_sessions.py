from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from authstatus_api.persistence.connections import get_conn
from authstatus_api.security.sessions import (
    create_user_session,
    get_active_session_by_token,
    hash_session_token,
    renew_session,
    replace_user_session,
    revoke_session,
    revoke_user_sessions,
    touch_session,
)
from authstatus_api.security.users import create_user, get_user_for_session_token
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_test_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_DATABASE_PATH", str(tmp_path / "auth_tracker.db"))
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def test_revoke_user_sessions_revokes_all_active_sessions():
    user = create_user(
        "revoke-all@example.com",
        "password value",
        role="UR",
    )
    first_session = create_user_session(user["id"])
    second_session = create_user_session(user["id"])

    revoked_count = revoke_user_sessions(user["id"])

    assert revoked_count == 2
    assert get_active_session_by_token(first_session["token"]) is None
    assert get_active_session_by_token(second_session["token"]) is None


def test_replace_user_session_revokes_existing_sessions_and_creates_one_active():
    user = create_user(
        "replace-session@example.com",
        "password value",
        role="UR",
    )
    first_session = create_user_session(user["id"])
    second_session = create_user_session(user["id"])

    replacement = replace_user_session(
        user["id"],
        ip_address="127.0.0.1",
        user_agent="pytest",
    )

    assert replacement["sessions_revoked"] == 2
    assert get_active_session_by_token(first_session["token"]) is None
    assert get_active_session_by_token(second_session["token"]) is None

    active_session = get_active_session_by_token(replacement["token"])

    assert active_session is not None
    assert active_session["id"] == replacement["session"]["id"]
    assert active_session["ip_address"] == "127.0.0.1"
    assert active_session["user_agent"] == "pytest"


def test_create_user_session_returns_raw_token_once_and_stores_hash():
    user = create_user("session@example.com", "password value", role="UR")

    created_session = create_user_session(
        user["id"],
        ip_address="127.0.0.1",
        user_agent="pytest",
    )

    token = created_session["token"]
    session = created_session["session"]

    assert token
    assert session["user_id"] == user["id"]
    assert session["token_hash"] == hash_session_token(token)
    assert session["token_hash"] != token
    assert session["ip_address"] == "127.0.0.1"
    assert session["user_agent"] == "pytest"


def test_create_user_session_uses_configured_session_duration(
    monkeypatch,
):
    monkeypatch.setenv(
        "AUTHSTATUS_SESSION_INACTIVITY_MINUTES",
        "45",
    )
    get_settings.cache_clear()

    user = create_user(
        "configured-session@example.com",
        "password value",
        role="UR",
    )

    before = datetime.now(UTC)
    created_session = create_user_session(user["id"])
    after = datetime.now(UTC)

    expires_at = datetime.fromisoformat(created_session["session"]["expires_at"])

    assert before + timedelta(minutes=45, seconds=-1) <= expires_at
    assert expires_at <= after + timedelta(minutes=45)


def test_get_active_session_by_token_returns_active_session():
    user = create_user("active@example.com", "password value", role="UR")
    created_session = create_user_session(user["id"])

    session = get_active_session_by_token(created_session["token"])

    assert session is not None
    assert session["id"] == created_session["session"]["id"]


def test_get_active_session_by_token_rejects_unknown_token():
    assert get_active_session_by_token("unknown-token") is None


def test_get_active_session_by_token_rejects_expired_session():
    user = create_user("expired@example.com", "password value", role="UR")
    created_session = create_user_session(user["id"])
    expired_at = (datetime.now(UTC) - timedelta(minutes=1)).isoformat(
        timespec="seconds"
    )

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE sessions
            SET expires_at = ?
            WHERE id = ?
            """,
            (expired_at, created_session["session"]["id"]),
        )

    assert get_active_session_by_token(created_session["token"]) is None


def test_touch_session_updates_activity_and_expiration():
    user = create_user("touch@example.com", "password value", role="UR")
    created_session = create_user_session(
        user["id"],
        minutes=5,
    )

    before_last_seen = created_session["session"]["last_seen_at"]
    before_expiration = created_session["session"]["expires_at"]

    updated_expiration = touch_session(created_session["token"])

    refreshed = get_active_session_by_token(created_session["token"])

    assert refreshed is not None
    assert updated_expiration == refreshed["expires_at"]
    assert refreshed["last_seen_at"] >= before_last_seen
    assert refreshed["expires_at"] > before_expiration


def test_touch_session_does_not_revive_expired_session():
    user = create_user(
        "expired-touch@example.com",
        "password value",
        role="UR",
    )
    created_session = create_user_session(user["id"])

    expired_at = (datetime.now(UTC) - timedelta(minutes=1)).isoformat(
        timespec="seconds"
    )

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE sessions
            SET expires_at = ?
            WHERE id = ?
            """,
            (
                expired_at,
                created_session["session"]["id"],
            ),
        )

    updated_expiration = touch_session(created_session["token"])

    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT expires_at
            FROM sessions
            WHERE id = ?
            """,
            (created_session["session"]["id"],),
        ).fetchone()

    assert updated_expiration is None
    assert row is not None
    assert row["expires_at"] == expired_at
    assert get_active_session_by_token(created_session["token"]) is None


def test_renew_session_rotates_token_and_extends_expiration():
    user = create_user(
        "renew@example.com",
        "password value",
        role="UR",
    )
    created_session = create_user_session(
        user["id"],
        minutes=5,
    )
    original_token = created_session["token"]
    original_expiration = created_session["session"]["expires_at"]

    renewed = renew_session(
        original_token,
        minutes=30,
    )

    assert renewed is not None
    assert renewed["token"] != original_token
    assert renewed["session"]["expires_at"] > original_expiration
    assert (
        renewed["session"]["last_seen_at"] >= created_session["session"]["last_seen_at"]
    )

    assert get_active_session_by_token(original_token) is None
    assert get_active_session_by_token(renewed["token"]) == renewed["session"]


def test_renew_session_rejects_expired_session():
    user = create_user(
        "renew-expired@example.com",
        "password value",
        role="UR",
    )
    created_session = create_user_session(user["id"])
    expired_at = (datetime.now(UTC) - timedelta(minutes=1)).isoformat(
        timespec="seconds"
    )

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE sessions
            SET expires_at = ?
            WHERE id = ?
            """,
            (
                expired_at,
                created_session["session"]["id"],
            ),
        )

    assert renew_session(created_session["token"]) is None


def test_renew_session_rejects_revoked_session():
    user = create_user(
        "renew-revoked@example.com",
        "password value",
        role="UR",
    )
    created_session = create_user_session(user["id"])

    assert revoke_session(created_session["token"]) is True
    assert renew_session(created_session["token"]) is None


def test_renew_session_rejects_unknown_token():
    assert renew_session("unknown-token") is None


def test_revoke_session_revokes_active_session():
    user = create_user("revoke@example.com", "password value", role="UR")
    created_session = create_user_session(user["id"])

    assert revoke_session(created_session["token"]) is True
    assert get_active_session_by_token(created_session["token"]) is None


def test_revoke_session_returns_false_for_unknown_token():
    assert revoke_session("unknown-token") is False


@pytest.fixture
def absolute_session_clock(monkeypatch):
    monkeypatch.setenv("AUTHSTATUS_SESSION_ABSOLUTE_MINUTES", "15")
    get_settings.cache_clear()
    current = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    monkeypatch.setattr("authstatus_api.security.sessions.utc_now", lambda: current)

    def advance(minutes: int):
        nonlocal current
        current += timedelta(minutes=minutes)
        return current

    return advance


@pytest.mark.parametrize("create_session", [create_user_session, replace_user_session])
def test_new_session_expiration_is_capped(create_session, absolute_session_clock):
    user = create_user("absolute-create@example.com", "password value", role="UR")
    created = create_session(user["id"], minutes=60)["session"]
    assert datetime.fromisoformat(created["expires_at"]) == (
        datetime.fromisoformat(created["created_at"]) + timedelta(minutes=15)
    )


def test_activity_and_renewal_cannot_extend_absolute_lifetime(absolute_session_clock):
    user = create_user("absolute-renew@example.com", "password value", role="UR")
    created = create_user_session(user["id"])
    deadline = datetime.fromisoformat(created["session"]["created_at"]) + timedelta(
        minutes=15
    )
    token = created["token"]

    absolute_session_clock(8)
    assert touch_session(token) == deadline.isoformat()
    absolute_session_clock(5)
    renewed = renew_session(token, minutes=60)
    assert renewed is not None
    assert renewed["session"]["expires_at"] == deadline.isoformat()
    assert renewed["session"]["created_at"] == created["session"]["created_at"]
    assert get_active_session_by_token(token) is None
    assert get_active_session_by_token(renewed["token"]) is not None

    absolute_session_clock(2)
    assert get_active_session_by_token(renewed["token"]) is None
    assert touch_session(renewed["token"]) is None
    assert renew_session(renewed["token"]) is None


def test_legacy_session_with_later_expiration_cannot_bypass_absolute_limit(
    absolute_session_clock,
):
    user = create_user("absolute-legacy@example.com", "password value", role="UR")
    created = create_user_session(user["id"])
    created_at = datetime.fromisoformat(created["session"]["created_at"])
    legacy_expiration = (created_at + timedelta(hours=2)).isoformat()
    with get_conn() as conn:
        conn.execute(
            "UPDATE sessions SET expires_at = ? WHERE id = ?",
            (legacy_expiration, created["session"]["id"]),
        )

    active = get_active_session_by_token(created["token"])
    assert active is not None
    assert active["expires_at"] == (created_at + timedelta(minutes=15)).isoformat()

    absolute_session_clock(15)
    assert get_active_session_by_token(created["token"]) is None
    assert touch_session(created["token"]) is None
    assert renew_session(created["token"]) is None


def test_session_user_lookup_preserves_revocation_and_activity_checks():
    user = create_user("session-user@example.com", "password value", role="UR")
    session = create_user_session(user["id"])
    token = session["token"]
    current = get_user_for_session_token(token, touch=False)
    assert current is not None
    assert current["id"] == user["id"]
    assert "session_expires_at" not in current
    assert revoke_session(token)
    assert get_user_for_session_token(token, touch=False) is None

    fresh = create_user_session(user["id"])
    with get_conn() as conn:
        conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user["id"],))
    assert get_user_for_session_token(fresh["token"], touch=False) is None
