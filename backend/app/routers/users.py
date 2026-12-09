import secrets
import string
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.models import Plant, User
from app.quotas import check_user_quota
from app.schemas import (
    ResetPasswordResponse,
    UserCreateRequest,
    UserCreateResponse,
    UserOut,
    UserUpdateRequest,
)
from app.security import hash_password, require_admin

router = APIRouter(prefix="/users", tags=["users"])


def _generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _active_admin_count(db: Session, org_id: int) -> int:
    return int(
        db.scalar(
            select(func.count(User.id)).where(
                User.org_id == org_id,
                User.role == "admin",
                User.is_active.is_(True),
            )
        )
        or 0
    )


@router.get("")
def list_users(
    q: str | None = None,
    role: str | None = None,
    status: str | None = None,
    sort: str = "created_at",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(User).where(User.org_id == current_user.org_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.full_name.ilike(term), User.email.ilike(term)))
    if role:
        stmt = stmt.where(User.role == role)
    if status == "active":
        stmt = stmt.where(User.is_active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(User.is_active.is_(False))

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)

    order_col = User.full_name.asc() if sort == "name" else User.created_at.desc()
    rows = db.scalars(
        stmt.order_by(order_col).offset((page - 1) * page_size).limit(page_size)
    ).all()
    return {
        "items": [UserOut.model_validate(u) for u in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", response_model=UserCreateResponse, status_code=201)
def create_user(
    body: UserCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> UserCreateResponse:
    check_user_quota(db, current_user.org_id)

    email = body.email.strip().lower()
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise ApiException(
            status_code=409,
            code="email_in_use",
            message="A user with this email already exists.",
            fields={"email": "This email is already registered."},
        )

    if body.plant_id is not None:
        plant = db.scalar(
            select(Plant).where(Plant.id == body.plant_id, Plant.org_id == current_user.org_id)
        )
        if plant is None:
            raise ApiException(
                status_code=400,
                code="invalid_plant",
                message="Selected plant does not exist in your organization.",
                fields={"plant_id": "Choose a valid plant."},
            )

    temp_pw = body.temporary_password or _generate_temp_password()
    user = User(
        org_id=current_user.org_id,
        plant_id=body.plant_id,
        email=email,
        full_name=body.full_name.strip(),
        password_hash=hash_password(temp_pw),
        role=body.role,
        is_active=True,
        must_change_password=True,
    )
    db.add(user)
    db.flush()
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="user",
        entity_id=user.id,
        summary=f"Added {user.full_name} ({user.role}).",
    )
    db.commit()
    db.refresh(user)
    return UserCreateResponse(user=UserOut.model_validate(user), temporary_password=temp_pw)


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    body: UserUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> UserOut:
    user = db.scalar(
        select(User).where(User.id == user_id, User.org_id == current_user.org_id)
    )
    if user is None:
        raise ApiException(status_code=404, code="not_found", message="User not found.")

    if body.role is not None and user.role == "admin" and body.role != "admin" and user.is_active:
        if _active_admin_count(db, current_user.org_id) <= 1:
            raise ApiException(
                status_code=400,
                code="last_admin",
                message="You cannot change the role of the last active admin.",
            )

    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if body.role is not None:
        user.role = body.role
    if "plant_id" in body.model_fields_set:
        if body.plant_id is not None:
            plant = db.scalar(
                select(Plant).where(Plant.id == body.plant_id, Plant.org_id == current_user.org_id)
            )
            if plant is None:
                raise ApiException(
                    status_code=400,
                    code="invalid_plant",
                    message="Selected plant does not exist in your organization.",
                    fields={"plant_id": "Choose a valid plant."},
                )
        user.plant_id = body.plant_id

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="user",
        entity_id=user.id,
        summary=f"Updated {user.full_name} ({user.role}).",
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.post("/{user_id}/reset-password", response_model=ResetPasswordResponse)
def reset_user_password(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> ResetPasswordResponse:
    user = db.scalar(
        select(User).where(User.id == user_id, User.org_id == current_user.org_id)
    )
    if user is None:
        raise ApiException(status_code=404, code="not_found", message="User not found.")

    temp_pw = _generate_temp_password()
    user.password_hash = hash_password(temp_pw)
    user.must_change_password = True
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="user",
        entity_id=user.id,
        summary=f"Reset password for {user.full_name}.",
    )
    db.commit()
    db.refresh(user)
    return ResetPasswordResponse(user=UserOut.model_validate(user), temporary_password=temp_pw)


@router.post("/{user_id}/deactivate", response_model=UserOut)
def deactivate_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> UserOut:
    user = db.scalar(
        select(User).where(User.id == user_id, User.org_id == current_user.org_id)
    )
    if user is None:
        raise ApiException(status_code=404, code="not_found", message="User not found.")
    if user.id == current_user.id:
        raise ApiException(
            status_code=400,
            code="cannot_deactivate_self",
            message="You cannot deactivate your own account.",
        )
    if user.role == "admin" and user.is_active and _active_admin_count(db, current_user.org_id) <= 1:
        raise ApiException(
            status_code=400,
            code="last_admin",
            message="You cannot deactivate the last active admin.",
        )

    user.is_active = False
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="deactivate",
        entity="user",
        entity_id=user.id,
        summary=f"Deactivated user {user.full_name}.",
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.post("/{user_id}/reactivate", response_model=UserOut)
def reactivate_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> UserOut:
    user = db.scalar(
        select(User).where(User.id == user_id, User.org_id == current_user.org_id)
    )
    if user is None:
        raise ApiException(status_code=404, code="not_found", message="User not found.")
    if not user.is_active:
        check_user_quota(db, current_user.org_id)

    user.is_active = True
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="reactivate",
        entity="user",
        entity_id=user.id,
        summary=f"Reactivated user {user.full_name}.",
    )
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)
