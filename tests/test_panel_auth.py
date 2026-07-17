from unittest.mock import MagicMock

from _auth import (
    check_password, make_session_cookie, is_valid_session_cookie,
    register_failed_attempt, is_rate_limited, clear_failed_attempts,
)


def test_check_password_matches():
    assert check_password("clave123", "clave123") is True


def test_check_password_no_match():
    assert check_password("otra", "clave123") is False


def test_make_and_validate_session_cookie_roundtrip():
    cookie = make_session_cookie("secreto", now=1000.0)
    assert is_valid_session_cookie(cookie, "secreto", now=1000.0) is True


def test_session_cookie_invalid_with_wrong_secret():
    cookie = make_session_cookie("secreto", now=1000.0)
    assert is_valid_session_cookie(cookie, "otro-secreto", now=1000.0) is False


def test_session_cookie_expired_is_invalid():
    cookie = make_session_cookie("secreto", ttl_seconds=100, now=1000.0)
    assert is_valid_session_cookie(cookie, "secreto", now=1000.0 + 200) is False


def test_session_cookie_malformed_is_invalid():
    assert is_valid_session_cookie("no-tiene-punto", "secreto") is False
    assert is_valid_session_cookie("", "secreto") is False
    assert is_valid_session_cookie(None, "secreto") is False


def test_register_failed_attempt_increments_and_sets_expiry_on_first():
    upstash = MagicMock()
    upstash.incr.return_value = 1
    count = register_failed_attempt(upstash, "1.2.3.4")
    assert count == 1
    upstash.expire.assert_called_once_with("panel:login_attempts:1.2.3.4", 900)


def test_register_failed_attempt_does_not_reset_expiry_after_first():
    upstash = MagicMock()
    upstash.incr.return_value = 3
    register_failed_attempt(upstash, "1.2.3.4")
    upstash.expire.assert_not_called()


def test_is_rate_limited_true_at_or_above_threshold():
    upstash = MagicMock()
    upstash.get.return_value = "5"
    assert is_rate_limited(upstash, "1.2.3.4") is True


def test_is_rate_limited_false_below_threshold_or_missing():
    upstash = MagicMock()
    upstash.get.return_value = "3"
    assert is_rate_limited(upstash, "1.2.3.4") is False
    upstash.get.return_value = None
    assert is_rate_limited(upstash, "1.2.3.4") is False


def test_clear_failed_attempts_resets_counter_to_zero():
    upstash = MagicMock()
    clear_failed_attempts(upstash, "1.2.3.4")
    upstash.set.assert_called_once_with("panel:login_attempts:1.2.3.4", "0")
