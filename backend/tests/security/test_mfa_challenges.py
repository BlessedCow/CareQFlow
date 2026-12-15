from __future__ import annotations

import string

import pytest

from authstatus_api.crypto import generate_encryption_key
from authstatus_api.security.authentication_state import AuthenticationStateChangedError
from authstatus_api.security.mfa_challenges import (
    MAX_MFA_CHALLENGE_FAILED_ATTEMPTS,
    consume_mfa_login_challenge,
    consume_verified_mfa_login_challenge,
    create_mfa_login_challenge,
    get_active_mfa_login_challenge_by_token,
    hash_mfa_challenge_token,
    record_failed_mfa_login_attempt,
)
from authstatus_api.security.users import create_user, update_user, update_user_password
from authstatus_api.settings import get_settings


@pytest.fixture(autouse=True)
def configure_mfa_challenge_test_settings(monkeypatch, tmp_path):
    monkeypatch.setenv(
        "AUTHSTATUS_DATABASE_PATH",
        str(tmp_path / "auth_tracker.db"),
    )
    monkeypatch.setenv(
        "AUTHSTATUS_ENCRYPTION_KEY",
        generate_encryption_key(),
    )
    get_settings.cache_clear()

    yield

    get_settings.cache_clear()


def test_hash_mfa_challenge_token_is_deterministic_hmac_sha256_hex():
    token = "challenge-token-value"

    first_hash = hash_mfa_challenge_token(token)
    second_hash = hash_mfa_challenge_token(token)

    assert first_hash == second_hash
    assert len(first_hash) == 64
    assert all(character in string.hexdigits for character in first_hash)
    assert first_hash != token


def test_hash_mfa_challenge_token_changes_when_token_changes():
    first_hash = hash_mfa_challenge_token("first-challenge-token")
    second_hash = hash_mfa_challenge_token("second-challenge-token")

    assert first_hash != second_hash


def test_mfa_challenge_can_be_retrieved_by_raw_token():
    user = create_user(
        "mfa-challenge@example.com",
        "correct horse battery staple",
        role="UR",
    )

    created = create_mfa_login_challenge(user["id"])

    challenge = get_active_mfa_login_challenge_by_token(created["token"])

    assert challenge is not None
    assert challenge["id"] == created["challenge"]["id"]
    assert challenge["token_hash"] == hash_mfa_challenge_token(created["token"])
    assert challenge["token_hash"] != created["token"]


def test_failed_mfa_attempts_invalidate_challenge_at_limit():
    user = create_user(
        "mfa-challenge@example.com",
        "correct horse battery staple",
        role="UR",
    )

    created = create_mfa_login_challenge(user["id"])
    token = created["token"]

    for _ in range(MAX_MFA_CHALLENGE_FAILED_ATTEMPTS - 1):
        assert record_failed_mfa_login_attempt(token) is True
        assert get_active_mfa_login_challenge_by_token(token) is not None

    assert record_failed_mfa_login_attempt(token) is True
    assert get_active_mfa_login_challenge_by_token(token) is None


def test_failed_mfa_attempt_cannot_modify_consumed_challenge():
    user = create_user(
        "mfa-challenge@example.com",
        "correct horse battery staple",
        role="UR",
    )

    created = create_mfa_login_challenge(user["id"])
    token = created["token"]

    for _ in range(MAX_MFA_CHALLENGE_FAILED_ATTEMPTS):
        assert record_failed_mfa_login_attempt(token) is True

    assert record_failed_mfa_login_attempt(token) is False


@pytest.mark.parametrize("must_change_password", [False, True])
def test_password_update_invalidates_pending_mfa_challenges(must_change_password):
    user = create_user(
        "mfa-reset@example.com", "correct horse battery staple", role="UR"
    )
    other = create_user(
        "other-mfa@example.com", "correct horse battery staple", role="UR"
    )
    pending = [create_mfa_login_challenge(user["id"])["token"] for _ in range(2)]
    other_token = create_mfa_login_challenge(other["id"])["token"]

    updated = update_user_password(
        user["id"],
        new_password="new correct horse battery staple",
        must_change_password=must_change_password,
    )

    assert updated is not None
    for token in pending:
        assert get_active_mfa_login_challenge_by_token(token) is None
        assert consume_mfa_login_challenge(token) is False

    assert get_active_mfa_login_challenge_by_token(other_token) is not None
    fresh = create_mfa_login_challenge(user["id"])["token"]
    assert get_active_mfa_login_challenge_by_token(fresh) is not None
    assert consume_mfa_login_challenge(fresh) is True


def test_totp_step_cannot_be_reused_across_challenges():
    user = create_user("replay@example.com", "correct horse battery staple")
    first = create_mfa_login_challenge(user["id"])["token"]
    second = create_mfa_login_challenge(user["id"])["token"]
    assert consume_verified_mfa_login_challenge(
        first, user["id"], 100, expected_user=user
    )
    assert not consume_verified_mfa_login_challenge(
        second, user["id"], 100, expected_user=user
    )
    assert not consume_verified_mfa_login_challenge(
        second, user["id"], 99, expected_user=user
    )
    assert consume_verified_mfa_login_challenge(
        second, user["id"], 101, expected_user=user
    )


def test_stale_password_cannot_issue_challenge():
    user = create_user("stale@example.com", "correct horse battery staple")
    update_user_password(
        user["id"],
        new_password="new correct horse battery staple",
        must_change_password=False,
    )
    with pytest.raises(AuthenticationStateChangedError):
        create_mfa_login_challenge(user["id"], expected_user=user)


def test_role_change_invalidates_pending_challenge():
    user = create_user("role@example.com", "correct horse battery staple")
    token = create_mfa_login_challenge(user["id"])["token"]
    update_user(user["id"], role="Read Only")
    assert get_active_mfa_login_challenge_by_token(token) is None


def test_mfa_failure_limit_applies_across_challenges():
    user = create_user("limit@example.com", "correct horse battery staple")
    other = create_user("other-limit@example.com", "correct horse battery staple")
    tokens = [create_mfa_login_challenge(user["id"])["token"] for _ in range(6)]
    for token in tokens[:5]:
        assert record_failed_mfa_login_attempt(token)
    assert get_active_mfa_login_challenge_by_token(tokens[5]) is None
    assert not consume_verified_mfa_login_challenge(
        tokens[5], user["id"], 100, expected_user=user
    )
    with pytest.raises(AuthenticationStateChangedError):
        create_mfa_login_challenge(user["id"], expected_user=user)
    assert create_mfa_login_challenge(other["id"], expected_user=other)["token"]
