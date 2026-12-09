from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import get_settings
from app.database import get_db
from app.errors import ApiException
from app.models import Organization, User, utcnow
from app.schemas import (
    ChangePasswordRequest,
    DevSwitchRequest,
    LoginRequest,
    SignupRequest,
    SignupResponse,
    SignupStatusOut,
    UserOut,
)
from app.security import (
    check_login_rate_limit,
    clear_auth_cookie,
    clear_failed_logins,
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    get_current_user,
    hash_password,
    record_failed_login,
    set_auth_cookie,
    set_refresh_cookie,
    verify_password,
)
from app.seed import seed_database

router = APIRouter(prefix="/auth", tags=["auth"])


def _client_key(request: Request, email: str) -> str:
    host = request.client.host if request.client else "unknown"
    return f"{host}:{email.strip().lower()}"


@router.get("/signup-status", response_model=SignupStatusOut)
def get_signup_status(db: Session = Depends(get_db)) -> SignupStatusOut:
    settings = get_settings()
    user_count = db.scalar(select(func.count(User.id))) or 0
    if user_count == 0:
        return SignupStatusOut(open=True, mode="first_admin", has_users=False)
    if settings.ALLOW_PUBLIC_SIGNUP:
        return SignupStatusOut(open=True, mode="public_technician", has_users=True)
    return SignupStatusOut(open=False, mode="closed", has_users=True)


@router.post("/signup", response_model=SignupResponse, status_code=201)
def signup(
    body: SignupRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> SignupResponse:
    settings = get_settings()
    email = body.email.strip().lower()
    user_count = db.scalar(select(func.count(User.id))) or 0

    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise ApiException(
            status_code=409,
            code="email_in_use",
            message="An account with this email already exists.",
            fields={"email": "This email is already registered."},
        )

    org = db.scalar(select(Organization).order_by(Organization.id))
    if org is None:
        seed_database(db)
        org = db.scalar(select(Organization).order_by(Organization.id))
        assert org is not None

    if user_count == 0:
        if body.organization_name and body.organization_name.strip():
            org.name = body.organization_name.strip()
        user = User(
            org_id=org.id,
            email=email,
            full_name=body.full_name.strip(),
            password_hash=hash_password(body.password),
            role="admin",
            is_active=True,
            must_change_password=False,
            last_login_at=utcnow(),
        )
        db.add(user)
        db.flush()
        write_audit(
            db,
            org_id=org.id,
            user_id=user.id,
            action="create",
            entity="user",
            entity_id=user.id,
            summary=f"Created admin account for {user.full_name} ({user.email}).",
        )
        db.commit()
        db.refresh(user)
        token = create_access_token(user.id, user.role)
        refresh = create_refresh_token(user.id, user.role)
        set_auth_cookie(response, token)
        set_refresh_cookie(response, refresh)
        return SignupResponse(user=UserOut.model_validate(user), pending_approval=False)

    if not settings.ALLOW_PUBLIC_SIGNUP:
        raise ApiException(
            status_code=403,
            code="signup_closed",
            message="Sign-up is closed. Ask an admin to add your account.",
        )

    user = User(
        org_id=org.id,
        email=email,
        full_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role="technician",
        is_active=False,
        must_change_password=False,
    )
    db.add(user)
    db.flush()
    write_audit(
        db,
        org_id=org.id,
        user_id=user.id,
        action="create",
        entity="user",
        entity_id=user.id,
        summary=f"Public sign-up created technician {user.full_name} ({user.email}) awaiting approval.",
    )
    db.commit()
    db.refresh(user)
    return SignupResponse(user=UserOut.model_validate(user), pending_approval=True)


@router.post("/login", response_model=UserOut)
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> UserOut:
    email = body.email.strip().lower()
    rl_key = _client_key(request, email)
    check_login_rate_limit(rl_key)

    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(body.password, user.password_hash):
        record_failed_login(rl_key)
        raise ApiException(
            status_code=401,
            code="invalid_credentials",
            message="Email or password is incorrect.",
        )

    if not user.is_active:
        raise ApiException(
            status_code=403,
            code="account_inactive",
            message="Your account is inactive. Contact an admin to reactivate it.",
        )

    clear_failed_logins(rl_key)
    user.last_login_at = utcnow()
    db.commit()
    db.refresh(user)

    token = create_access_token(user.id, user.role)
    refresh = create_refresh_token(user.id, user.role)
    set_auth_cookie(response, token)
    set_refresh_cookie(response, refresh)
    return UserOut.model_validate(user)


@router.post("/refresh", response_model=UserOut)
def refresh_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> UserOut:
    settings = get_settings()
    token = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if not token:
        raise ApiException(
            status_code=401,
            code="unauthorized",
            message="No refresh token provided.",
        )
    user_id = decode_refresh_token(token)
    user = db.scalar(select(User).where(User.id == user_id))
    if user is None or not user.is_active:
        raise ApiException(
            status_code=401,
            code="unauthorized",
            message="Your session is no longer valid.",
        )
    set_auth_cookie(response, create_access_token(user.id, user.role))
    set_refresh_cookie(response, create_refresh_token(user.id, user.role))
    return UserOut.model_validate(user)


@router.post("/dev-switch", response_model=UserOut)
def dev_switch_user(
    body: DevSwitchRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> UserOut:
    settings = get_settings()
    if not settings.DEV_MODE:
        raise ApiException(status_code=403, code="forbidden", message="Dev switcher is disabled.")
    user = db.scalar(select(User).where(User.id == body.user_id, User.is_active.is_(True)))
    if user is None:
        raise ApiException(status_code=404, code="not_found", message="Active user not found.")
    set_auth_cookie(response, create_access_token(user.id, user.role))
    set_refresh_cookie(response, create_refresh_token(user.id, user.role))
    return UserOut.model_validate(user)


@router.post("/logout")
def logout(response: Response) -> dict[str, bool]:
    clear_auth_cookie(response)
    return {"ok": True}


@router.post("/change-password", response_model=UserOut)
def change_password(
    body: ChangePasswordRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UserOut:
    if not verify_password(body.current_password, current_user.password_hash):
        raise ApiException(
            status_code=400,
            code="invalid_current_password",
            message="Current password is incorrect.",
            fields={"current_password": "Current password is incorrect."},
        )
    if body.current_password == body.new_password:
        raise ApiException(
            status_code=400,
            code="password_unchanged",
            message="Choose a new password that differs from your temporary password.",
            fields={"new_password": "New password must be different from the current password."},
        )

    current_user.password_hash = hash_password(body.new_password)
    current_user.must_change_password = False
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="user",
        entity_id=current_user.id,
        summary=f"{current_user.full_name} updated their password.",
    )
    db.commit()
    db.refresh(current_user)
    return UserOut.model_validate(current_user)


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)
