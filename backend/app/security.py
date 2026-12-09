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
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def create_refresh_token(user_id: int, role: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "role": role,
        "type": "refresh",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)).timestamp()),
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


def set_refresh_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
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
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        path="/",
    )


def _extract_token(request: Request) -> str | None:
    settings = get_settings()
    cookie_token = request.cookies.get(settings.AUTH_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip() or None
    return None


def decode_refresh_token(token: str) -> int:
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        if payload.get("type") != "refresh":
            raise ValueError("Invalid token type")
        return int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise ApiException(
            status_code=401,
            code="unauthorized",
            message="Your refresh session has expired. Sign in again.",
        )


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    settings = get_settings()
    token = _extract_token(request)
    if not token:
        raise ApiException(status_code=401, code="unauthorized", message="Sign in to continue.")
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        if payload.get("type", "access") != "access":
            raise ValueError("Invalid token type")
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


def require_roles(*allowed_roles: str):
    allowed = set(allowed_roles)

    def _dependency(user: User = Depends(get_current_user)) -> User:
        if user.must_change_password:
            raise ApiException(
                status_code=403,
                code="password_change_required",
                message="Change your temporary password before continuing.",
            )
        if user.role not in allowed:
            raise ApiException(
                status_code=403,
                code="forbidden",
                message=f"Access denied for role '{user.role}'.",
            )
        return user

    return _dependency


require_admin = require_roles("admin")
require_approver = require_roles("approver")
require_technician = require_roles("technician")
require_any_role = require_roles("admin", "approver", "technician")


def enforce_plant_scope(user: User, plant_id: int | None) -> None:
    """Restrict non-admin plant-scoped users to their assigned plant_id."""
    if user.role == "admin":
        return
    if user.plant_id is not None and plant_id is not None and user.plant_id != plant_id:
        raise ApiException(
            status_code=403,
            code="forbidden_plant",
            message="You do not have permission to access another plant.",
        )
