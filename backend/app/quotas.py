from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import ApiException
from app.models import Asset, Document, Organization, Plan, User
from app.schemas import OrganizationUsageOut


def get_org_usage(db: Session, org_id: int) -> OrganizationUsageOut:
    active_users = (
        db.scalar(
            select(func.count(User.id)).where(User.org_id == org_id, User.is_active.is_(True))
        )
        or 0
    )
    active_assets = (
        db.scalar(
            select(func.count(Asset.id)).where(
                Asset.org_id == org_id, Asset.status == "active"
            )
        )
        or 0
    )
    docs_count = (
        db.scalar(select(func.count(Document.id)).where(Document.org_id == org_id)) or 0
    )
    storage_bytes = (
        db.scalar(
            select(func.coalesce(func.sum(Document.size_bytes), 0)).where(
                Document.org_id == org_id
            )
        )
        or 0
    )
    storage_mb = round(storage_bytes / (1024 * 1024), 2)
    return OrganizationUsageOut(
        users=int(active_users),
        assets=int(active_assets),
        documents=int(docs_count),
        storage_bytes=int(storage_bytes),
        storage_mb=storage_mb,
    )


def get_org_and_plan(db: Session, org_id: int) -> tuple[Organization, Plan]:
    org = db.scalar(select(Organization).where(Organization.id == org_id))
    assert org is not None
    plan = db.scalar(select(Plan).where(Plan.id == org.plan_id))
    assert plan is not None
    return org, plan


def check_user_quota(db: Session, org_id: int) -> None:
    _, plan = get_org_and_plan(db, org_id)
    if plan.max_users is None:
        return
    usage = get_org_usage(db, org_id)
    if usage.users >= plan.max_users:
        raise ApiException(
            status_code=403,
            code="quota_exceeded",
            message=(
                f"Your {plan.name} plan includes {plan.max_users} users. "
                "Deactivate a user or switch plan to add more."
            ),
        )


def check_asset_quota(db: Session, org_id: int) -> None:
    _, plan = get_org_and_plan(db, org_id)
    if plan.max_assets is None:
        return
    usage = get_org_usage(db, org_id)
    if usage.assets >= plan.max_assets:
        raise ApiException(
            status_code=403,
            code="quota_exceeded",
            message=(
                f"Your {plan.name} plan includes {plan.max_assets} assets. "
                "Deactivate an asset or switch plan to create more."
            ),
        )


def check_document_quota(db: Session, org_id: int, new_bytes: int) -> None:
    _, plan = get_org_and_plan(db, org_id)
    usage = get_org_usage(db, org_id)
    if plan.max_documents is not None and usage.documents >= plan.max_documents:
        raise ApiException(
            status_code=403,
            code="quota_exceeded",
            message=(
                f"Your {plan.name} plan includes {plan.max_documents} documents. "
                "Delete an old document or switch plan to upload more."
            ),
        )
    if plan.max_storage_mb is not None:
        max_bytes = plan.max_storage_mb * 1024 * 1024
        if usage.storage_bytes + new_bytes > max_bytes:
            raise ApiException(
                status_code=403,
                code="quota_exceeded",
                message=(
                    f"This upload exceeds your {plan.name} plan storage limit of "
                    f"{plan.max_storage_mb} MB. Delete unused files or switch plan."
                ),
            )
