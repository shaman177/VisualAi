from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.models import Organization, Plan, User
from app.quotas import get_org_and_plan, get_org_usage
from app.schemas import (
    OrganizationOut,
    PlanCreateUpdate,
    PlanOut,
    SwitchPlanRequest,
)
from app.security import require_admin

router = APIRouter(tags=["plans"])


def _check_plan_fits_usage(plan: Plan, usage_users: int, usage_assets: int, usage_docs: int, usage_mb: float) -> None:
    exceeded: list[str] = []
    if plan.max_users is not None and usage_users > plan.max_users:
        exceeded.append(f"active users ({usage_users} used, limit {plan.max_users})")
    if plan.max_assets is not None and usage_assets > plan.max_assets:
        exceeded.append(f"active assets ({usage_assets} used, limit {plan.max_assets})")
    if plan.max_documents is not None and usage_docs > plan.max_documents:
        exceeded.append(f"documents ({usage_docs} used, limit {plan.max_documents})")
    if plan.max_storage_mb is not None and usage_mb > plan.max_storage_mb:
        exceeded.append(f"storage ({usage_mb:.1f} MB used, limit {plan.max_storage_mb} MB)")

    if exceeded:
        raise ApiException(
            status_code=409,
            code="quota_exceeded",
            message=f"Cannot switch to {plan.name} because current usage exceeds: {', '.join(exceeded)}.",
        )


@router.get("/plans", response_model=list[PlanOut])
def list_plans(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
) -> list[PlanOut]:
    plans = db.scalars(select(Plan).order_by(Plan.id)).all()
    return [PlanOut.model_validate(p) for p in plans]


@router.post("/plans", response_model=PlanOut, status_code=201)
def create_plan(
    body: PlanCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlanOut:
    name = body.name.strip()
    if db.scalar(select(Plan).where(Plan.name == name)) is not None:
        raise ApiException(
            status_code=409,
            code="duplicate_name",
            message="A plan with this name already exists.",
            fields={"name": "Plan name must be unique."},
        )
    plan = Plan(
        name=name,
        max_users=body.max_users,
        max_assets=body.max_assets,
        max_documents=body.max_documents,
        max_storage_mb=body.max_storage_mb,
        is_active=body.is_active,
    )
    db.add(plan)
    db.flush()
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="plan",
        entity_id=plan.id,
        summary=f"Created plan {plan.name}.",
    )
    db.commit()
    db.refresh(plan)
    return PlanOut.model_validate(plan)


@router.patch("/plans/{plan_id}", response_model=PlanOut)
def update_plan(
    plan_id: int,
    body: PlanCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlanOut:
    plan = db.scalar(select(Plan).where(Plan.id == plan_id))
    if plan is None:
        raise ApiException(status_code=404, code="not_found", message="Plan not found.")

    name = body.name.strip()
    existing = db.scalar(select(Plan).where(Plan.name == name, Plan.id != plan_id))
    if existing is not None:
        raise ApiException(
            status_code=409,
            code="duplicate_name",
            message="A plan with this name already exists.",
            fields={"name": "Plan name must be unique."},
        )

    plan.name = name
    plan.max_users = body.max_users
    plan.max_assets = body.max_assets
    plan.max_documents = body.max_documents
    plan.max_storage_mb = body.max_storage_mb
    plan.is_active = body.is_active

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="plan",
        entity_id=plan.id,
        summary=f"Updated plan {plan.name}.",
    )
    db.commit()
    db.refresh(plan)
    return PlanOut.model_validate(plan)


@router.get("/organization", response_model=OrganizationOut)
def get_organization(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> OrganizationOut:
    org, plan = get_org_and_plan(db, current_user.org_id)
    usage = get_org_usage(db, org.id)
    return OrganizationOut(
        id=org.id,
        name=org.name,
        plan_id=org.plan_id,
        plan=PlanOut.model_validate(plan),
        usage=usage,
    )


@router.post("/organization/plan", response_model=OrganizationOut)
def switch_organization_plan(
    body: SwitchPlanRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> OrganizationOut:
    org = db.scalar(select(Organization).where(Organization.id == current_user.org_id))
    assert org is not None
    target = db.scalar(select(Plan).where(Plan.id == body.plan_id))
    if target is None:
        raise ApiException(status_code=404, code="not_found", message="Plan not found.")
    if not target.is_active:
        raise ApiException(status_code=400, code="plan_inactive", message="Cannot switch to an inactive plan.")

    usage = get_org_usage(db, org.id)
    _check_plan_fits_usage(target, usage.users, usage.assets, usage.documents, usage.storage_mb)

    old_plan = db.scalar(select(Plan).where(Plan.id == org.plan_id))
    org.plan_id = target.id
    write_audit(
        db,
        org_id=org.id,
        user_id=current_user.id,
        action="plan_change",
        entity="organization",
        entity_id=org.id,
        summary=f"Switched organization plan from {old_plan.name if old_plan else 'previous'} to {target.name}.",
    )
    db.commit()
    db.refresh(org)
    return OrganizationOut(
        id=org.id,
        name=org.name,
        plan_id=org.plan_id,
        plan=PlanOut.model_validate(target),
        usage=usage,
    )
