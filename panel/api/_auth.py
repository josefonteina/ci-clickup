import hashlib
import hmac
import time

RATE_LIMIT_MAX_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SECONDS = 15 * 60
SESSION_TTL_SECONDS = 30 * 24 * 3600


def check_password(candidate: str, expected: str) -> bool:
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


def _sign(payload: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()


def make_session_cookie(secret: str, ttl_seconds: int = SESSION_TTL_SECONDS, now: float = None) -> str:
    if now is None:
        now = time.time()
    expiry = int(now) + ttl_seconds
    return f"{expiry}.{_sign(str(expiry), secret)}"


def is_valid_session_cookie(cookie_value, secret: str, now: float = None) -> bool:
    if now is None:
        now = time.time()
    if not cookie_value or "." not in cookie_value:
        return False
    expiry_str, signature = cookie_value.split(".", 1)
    if not expiry_str.isdigit():
        return False
    if not hmac.compare_digest(signature, _sign(expiry_str, secret)):
        return False
    return int(expiry_str) > now


def register_failed_attempt(upstash, ip: str) -> int:
    key = f"panel:login_attempts:{ip}"
    count = upstash.incr(key)
    if count == 1:
        upstash.expire(key, RATE_LIMIT_WINDOW_SECONDS)
    return count


def is_rate_limited(upstash, ip: str) -> bool:
    count = upstash.get(f"panel:login_attempts:{ip}")
    return bool(count) and int(count) >= RATE_LIMIT_MAX_ATTEMPTS


def clear_failed_attempts(upstash, ip: str) -> None:
    upstash.set(f"panel:login_attempts:{ip}", "0")
