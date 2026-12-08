from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.models import (
    Asset,
    AssetType,
    Document,
    Plant,
    Rule,
    TypeMetric,
    TypePart,
    User,
)
from app.quotas import check_asset_quota
from app.routers.asset_types import _doc_to_out
from app.routers.documents import doc_to_out
from app.routers.rules import _rule_to_out
from app.schemas import (
    AssetCreate,
    AssetDetailOut,
    AssetOut,
    AssetUpdate,
    TypeMetricOut,
    TypePartOut,
)
from app.security import require_admin

router = APIRouter(prefix="/assets", tags=["assets"])


def _asset_to_out(db: Session, asset: Asset) -> AssetOut:
    at = db.scalar(select(AssetType).where(AssetType.id == asset.asset_type_id))
    plant = db.scalar(select(Plant).where(Plant.id == asset.plant_id))
    rules_count = int(
        db.scalar(select(func.count(Rule.id)).where(Rule.asset_id == asset.id)) or 0
    )
    assert at is not None and plant is not None
    return AssetOut(
        id=asset.id,
        org_id=asset.org_id,
        asset_type_id=asset.asset_type_id,
        asset_type_name=at.name,
        asset_type_code=at.code,
        model_key=at.model_key,
        plant_id=asset.plant_id,
        plant_name=plant.name,
        plant_code=plant.code,
        name=asset.name,
        tag=asset.tag,
        serial_no=asset.serial_no,
        installed_on=asset.installed_on,
        status=asset.status,
        notes=asset.notes,
        created_at=asset.created_at,
        rules_count=rules_count,
    )


def _asset_to_detail(db: Session, asset: Asset) -> AssetDetailOut:
    summary = _asset_to_out(db, asset)
    parts = db.scalars(
        select(TypePart)
        .where(TypePart.asset_type_id == asset.asset_type_id)
        .order_by(TypePart.id)
    ).all()
    metrics = db.scalars(
        select(TypeMetric)
        .where(TypeMetric.asset_type_id == asset.asset_type_id)
        .order_by(TypeMetric.id)
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.asset_type_id == asset.asset_type_id)
        .order_by(Document.uploaded_at.desc())
    ).all()
    parts_by_id = {p.id: p for p in parts}
    uploader_ids = {d.uploaded_by for d in docs if d.uploaded_by is not None}
    users_by_id = (
        {
            u.id: u
            for u in db.scalars(select(User).where(User.id.in_(uploader_ids))).all()
        }
        if uploader_ids
        else {}
    )
    rules = db.scalars(
        select(Rule).where(Rule.asset_id == asset.id).order_by(Rule.updated_at.desc())
    ).all()
    machine_docs = db.scalars(
        select(Document)
        .where(Document.asset_id == asset.id)
        .order_by(Document.uploaded_at.desc())
    ).all()
    plant_docs = db.scalars(
        select(Document)
        .where(Document.plant_id == asset.plant_id)
        .order_by(Document.uploaded_at.desc())
    ).all()

    return AssetDetailOut(
        **summary.model_dump(),
        parts=[TypePartOut.model_validate(p) for p in parts],
        metrics=[TypeMetricOut.model_validate(m) for m in metrics],
        documents=[_doc_to_out(d, parts_by_id, users_by_id) for d in docs],
        machine_documents=[doc_to_out(db, d) for d in machine_docs],
        plant_documents=[doc_to_out(db, d) for d in plant_docs],
        rules=[_rule_to_out(db, r) for r in rules],
    )


@router.get("/check-tag")
def check_asset_tag(
    tag: str = Query(min_length=1),
    exclude_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    normalized = tag.strip().upper()
    stmt = select(Asset).where(Asset.org_id == current_user.org_id, Asset.tag == normalized)
    if exclude_id is not None:
        stmt = stmt.where(Asset.id != exclude_id)
    existing = db.scalar(stmt)
    return {"available": existing is None, "tag": normalized}


@router.get("")
def list_assets(
    q: str | None = None,
    plant_id: int | None = None,
    asset_type_id: int | None = None,
    status: str | None = None,
    sort: str = "created_at",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(Asset).where(Asset.org_id == current_user.org_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Asset.name.ilike(term),
                Asset.tag.ilike(term),
                Asset.serial_no.ilike(term),
            )
        )
    if plant_id is not None:
        stmt = stmt.where(Asset.plant_id == plant_id)
    if asset_type_id is not None:
        stmt = stmt.where(Asset.asset_type_id == asset_type_id)
    if status in ("active", "inactive"):
        stmt = stmt.where(Asset.status == status)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    order_col = Asset.name.asc() if sort == "name" else Asset.created_at.desc()
    rows = db.scalars(
        stmt.order_by(order_col).offset((page - 1) * page_size).limit(page_size)
    ).all()

    return {
        "items": [_asset_to_out(db, a) for a in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", response_model=AssetDetailOut, status_code=201)
def create_asset(
    body: AssetCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetDetailOut:
    check_asset_quota(db, current_user.org_id)

    at = db.scalar(
        select(AssetType).where(
            AssetType.id == body.asset_type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None or not at.is_active:
        raise ApiException(
            status_code=400,
            code="invalid_asset_type",
            message="Choose an active asset type.",
            fields={"asset_type_id": "Select an active asset type."},
        )

    plant = db.scalar(
        select(Plant).where(
            Plant.id == body.plant_id, Plant.org_id == current_user.org_id
        )
    )
    if plant is None or not plant.is_active:
        raise ApiException(
            status_code=400,
            code="invalid_plant",
            message="Choose an active plant.",
            fields={"plant_id": "Select an active plant."},
        )

    tag = body.tag.strip().upper()
    if (
        db.scalar(
            select(Asset).where(Asset.org_id == current_user.org_id, Asset.tag == tag)
        )
        is not None
    ):
        raise ApiException(
            status_code=409,
            code="duplicate_tag",
            message="An asset with this tag already exists.",
            fields={"tag": "Asset tag must be unique."},
        )

    asset = Asset(
        org_id=current_user.org_id,
        asset_type_id=at.id,
        plant_id=plant.id,
        name=body.name.strip(),
        tag=tag,
        serial_no=body.serial_no.strip() if body.serial_no else None,
        installed_on=body.installed_on,
        status="active",
        notes=body.notes.strip() if body.notes else None,
    )
    db.add(asset)
    db.flush()
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="asset",
        entity_id=asset.id,
        summary=f"Created asset {asset.name} ({asset.tag}) in {plant.name}.",
    )
    db.commit()
    db.refresh(asset)
    return _asset_to_detail(db, asset)


@router.get("/{asset_id}", response_model=AssetDetailOut)
def get_asset(
    asset_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetDetailOut:
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")
    return _asset_to_detail(db, asset)


@router.patch("/{asset_id}", response_model=AssetDetailOut)
def update_asset(
    asset_id: int,
    body: AssetUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetDetailOut:
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")

    if body.plant_id is not None:
        plant = db.scalar(
            select(Plant).where(
                Plant.id == body.plant_id, Plant.org_id == current_user.org_id
            )
        )
        if plant is None or not plant.is_active:
            raise ApiException(
                status_code=400,
                code="invalid_plant",
                message="Choose an active plant.",
                fields={"plant_id": "Select an active plant."},
            )
        asset.plant_id = plant.id

    if body.tag is not None:
        tag = body.tag.strip().upper()
        dup = db.scalar(
            select(Asset).where(
                Asset.org_id == current_user.org_id,
                Asset.tag == tag,
                Asset.id != asset_id,
            )
        )
        if dup is not None:
            raise ApiException(
                status_code=409,
                code="duplicate_tag",
                message="Another asset already uses this tag.",
                fields={"tag": "Asset tag must be unique."},
            )
        asset.tag = tag

    if body.name is not None:
        asset.name = body.name.strip()
    if body.serial_no is not None:
        asset.serial_no = body.serial_no.strip() or None
    if body.installed_on is not None:
        asset.installed_on = body.installed_on
    if body.notes is not None:
        asset.notes = body.notes.strip() or None

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="asset",
        entity_id=asset.id,
        summary=f"Updated asset {asset.name} ({asset.tag}).",
    )
    db.commit()
    db.refresh(asset)
    return _asset_to_detail(db, asset)


@router.post("/{asset_id}/deactivate", response_model=AssetDetailOut)
def deactivate_asset(
    asset_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetDetailOut:
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")

    asset.status = "inactive"
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="deactivate",
        entity="asset",
        entity_id=asset.id,
        summary=f"Deactivated asset {asset.name} ({asset.tag}).",
    )
    db.commit()
    db.refresh(asset)
    return _asset_to_detail(db, asset)


@router.post("/{asset_id}/reactivate", response_model=AssetDetailOut)
def reactivate_asset(
    asset_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetDetailOut:
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")

    if asset.status != "active":
        check_asset_quota(db, current_user.org_id)

    asset.status = "active"
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="reactivate",
        entity="asset",
        entity_id=asset.id,
        summary=f"Reactivated asset {asset.name} ({asset.tag}).",
    )
    db.commit()
    db.refresh(asset)
    return _asset_to_detail(db, asset)
