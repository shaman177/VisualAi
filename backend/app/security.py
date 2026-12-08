from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import time
import bcrypt
import jwt
from fastapi import Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.errors import ApiException
from app.models import User

_LOGIN_ATTEMPTS: dict[str, deque[float]] = defaultdict(deque)
RATE_LIMIT_MAX_ATTEMPTS = 10
RATE_LIMIT_WINDOW_SECONDS = 300


def reset_rate_limiter() -> None:
    _LOGIN_ATTEMPTS.clear()


def check_login_rate_limit(key: str) -> None:
    now = time.monotonic()
    q = _LOGIN_ATTEMPTS[key]
    while q and now - q[0] > RATE_LIMIT_WINDOW_SECONDS:
        q.popleft()
    if len(q) >= RATE_LIMIT_MAX_ATTEMPTS:
        raise ApiException(
            status_code=429,
            code="rate_limited",
            message="Too many sign-in attempts. Wait a few minutes and try again.",
        )


def record_failed_login(key: str) -> None:
    _LOGIN_ATTEMPTS[key].append(time.monotonic())


def clear_failed_logins(key: str) -> None:
    _LOGIN_ATTEMPTS.pop(key, None)


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(user_id: int, role: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def set_auth_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.AUTH_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )


def clear_auth_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        key=settings.AUTH_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        path="/",
    )


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    settings = get_settings()
    token = request.cookies.get(settings.AUTH_COOKIE_NAME)
    if not token:
        raise ApiException(status_code=401, code="unauthorized", message="Sign in to continue.")
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise ApiException(status_code=401, code="unauthorized", message="Your session has expired. Sign in again.")

    user = db.scalar(select(User).where(User.id == user_id))
    if user is None:
        raise ApiException(status_code=401, code="unauthorized", message="Your session is no longer valid.")
    if not user.is_active:
        raise ApiException(
            status_code=403,
            code="account_inactive",
            message="Your account is inactive. Contact an admin to reactivate it.",
        )
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.must_change_password:
        raise ApiException(
            status_code=403,
            code="password_change_required",
            message="Change your temporary password before using the admin console.",
        )
    if user.role != "admin":
        raise ApiException(
            status_code=403,
            code="forbidden",
            message="Admin access is required for this section.",
        )
    return user
