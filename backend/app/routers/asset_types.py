from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.manifests_loader import get_manifest_by_key, load_all_manifests
from app.models import Asset, AssetType, Document, TypeMetric, TypePart, User
from app.schemas import (
    AssetTypeCreate,
    AssetTypeDetailOut,
    AssetTypeOut,
    AssetTypeUpdate,
    DocumentOut,
    TypeMetricIn,
    TypeMetricOut,
    TypePartOut,
    TypePartUpdate,
)
from app.security import require_admin

router = APIRouter(tags=["asset_types"])


def _doc_to_out(doc: Document, parts_by_id: dict[int, TypePart], users_by_id: dict[int, User]) -> DocumentOut:
    part = parts_by_id.get(doc.type_part_id) if doc.type_part_id else None
    uploader = users_by_id.get(doc.uploaded_by) if doc.uploaded_by else None
    return DocumentOut(
        id=doc.id,
        org_id=doc.org_id,
        asset_type_id=doc.asset_type_id,
        type_part_id=doc.type_part_id,
        plant_id=doc.plant_id,
        asset_id=doc.asset_id,
        scope="part" if doc.type_part_id is not None else "asset_type",
        part_label=part.label if part else None,
        component_id=part.component_id if part else None,
        title=doc.title,
        kind=doc.kind,
        file_name=doc.file_name,
        size_bytes=doc.size_bytes,
        status=doc.status,
        revision=doc.revision,
        approval_status=doc.approval_status,
        provenance=doc.provenance,
        uploaded_by=doc.uploaded_by,
        uploaded_by_name=uploader.full_name if uploader else None,
        uploaded_at=doc.uploaded_at,
    )


def _asset_type_to_out(db: Session, at: AssetType) -> AssetTypeOut:
    parts_count = int(
        db.scalar(select(func.count(TypePart.id)).where(TypePart.asset_type_id == at.id)) or 0
    )
    assets_count = int(
        db.scalar(select(func.count(Asset.id)).where(Asset.asset_type_id == at.id)) or 0
    )
    active_assets_count = int(
        db.scalar(
            select(func.count(Asset.id)).where(
                Asset.asset_type_id == at.id, Asset.status == "active"
            )
        )
        or 0
    )
    docs_count = int(
        db.scalar(select(func.count(Document.id)).where(Document.asset_type_id == at.id)) or 0
    )
    return AssetTypeOut(
        id=at.id,
        org_id=at.org_id,
        name=at.name,
        code=at.code,
        category=at.category,
        description=at.description,
        model_key=at.model_key,
        source_type=at.source_type,
        model_url=at.model_url,
        is_active=at.is_active,
        parts_count=parts_count,
        assets_count=assets_count,
        active_assets_count=active_assets_count,
        documents_count=docs_count,
    )


def _asset_type_to_detail(db: Session, at: AssetType) -> AssetTypeDetailOut:
    summary = _asset_type_to_out(db, at)
    parts = db.scalars(
        select(TypePart).where(TypePart.asset_type_id == at.id).order_by(TypePart.id)
    ).all()
    metrics = db.scalars(
        select(TypeMetric).where(TypeMetric.asset_type_id == at.id).order_by(TypeMetric.id)
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.asset_type_id == at.id)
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
    return AssetTypeDetailOut(
        **summary.model_dump(),
        parts=[TypePartOut.model_validate(p) for p in parts],
        metrics=[TypeMetricOut.model_validate(m) for m in metrics],
        documents=[_doc_to_out(d, parts_by_id, users_by_id) for d in docs],
    )


@router.get("/asset-models")
def list_asset_models(_admin: User = Depends(require_admin)):
    return load_all_manifests()


@router.get("/asset-types")
def list_asset_types(
    q: str | None = None,
    status: str | None = None,
    sort: str = "name",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(AssetType).where(AssetType.org_id == current_user.org_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                AssetType.name.ilike(term),
                AssetType.code.ilike(term),
                AssetType.category.ilike(term),
            )
        )
    if status == "active":
        stmt = stmt.where(AssetType.is_active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(AssetType.is_active.is_(False))

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    order_col = AssetType.code.asc() if sort == "code" else AssetType.name.asc()
    rows = db.scalars(
        stmt.order_by(order_col).offset((page - 1) * page_size).limit(page_size)
    ).all()

    return {
        "items": [_asset_type_to_out(db, at) for at in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/asset-types", response_model=AssetTypeDetailOut, status_code=201)
def create_asset_type(
    body: AssetTypeCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetTypeDetailOut:
    manifest = get_manifest_by_key(body.model_key)
    if manifest is None:
        raise ApiException(
            status_code=400,
            code="invalid_model",
            message="Choose one of the available 3D machine models.",
            fields={"model_key": "Unknown 3D machine model."},
        )

    code = body.code.strip().upper()
    if (
        db.scalar(
            select(AssetType).where(
                AssetType.org_id == current_user.org_id, AssetType.code == code
            )
        )
        is not None
    ):
        raise ApiException(
            status_code=409,
            code="duplicate_code",
            message="An asset type with this code already exists.",
            fields={"code": "Asset type code must be unique."},
        )

    manifest_part_ids = {p["component_id"] for p in manifest.get("parts", [])}
    seen_parts: set[str] = set()
    for p in body.parts:
        if p.component_id not in manifest_part_ids:
            raise ApiException(
                status_code=400,
                code="invalid_part",
                message=f"Part ID '{p.component_id}' does not belong to model '{body.model_key}'.",
            )
        if p.component_id in seen_parts:
            raise ApiException(
                status_code=400,
                code="duplicate_part",
                message=f"Duplicate part ID '{p.component_id}'.",
            )
        seen_parts.add(p.component_id)

    seen_metrics: set[str] = set()
    for m in body.metrics:
        if m.min_value >= m.max_value:
            raise ApiException(
                status_code=422,
                code="invalid_metric_range",
                message=f"Metric '{m.label}' minimum must be less than its maximum.",
            )
        key = m.key.strip().lower()
        if key in seen_metrics:
            raise ApiException(
                status_code=422,
                code="duplicate_metric",
                message=f"Duplicate metric key '{key}'.",
            )
        seen_metrics.add(key)

    at = AssetType(
        org_id=current_user.org_id,
        name=body.name.strip(),
        code=code,
        category=body.category.strip(),
        description=body.description.strip() if body.description else None,
        model_key=body.model_key,
        source_type=manifest.get("source_type", "CAD_STEP"),
        model_url=manifest.get("model_url"),
        manifest_json=manifest,
        is_active=True,
    )
    db.add(at)
    db.flush()

    manifest_parts_map = {p["component_id"]: p for p in manifest.get("parts", [])}
    parts_input = body.parts or [
        type("PartObj", (), p) for p in manifest.get("parts", [])
    ]
    for p in parts_input:
        default_ev = manifest_parts_map.get(p.component_id, {}).get("explode_vector", [0.0, 0.0, 0.0])
        raw_ev = getattr(p, "explode_vector", None)
        ev = [float(x) for x in (raw_ev if raw_ev and raw_ev != [0.0, 0.0, 0.0] else default_ev)]
        db.add(
            TypePart(
                asset_type_id=at.id,
                component_id=p.component_id,
                label=p.label.strip(),
                parent_component_id=p.parent_component_id,
                explode_vector=ev,
            )
        )

    for m in body.metrics:
        db.add(
            TypeMetric(
                asset_type_id=at.id,
                key=m.key.strip().lower(),
                label=m.label.strip(),
                unit=m.unit.strip(),
                min_value=float(m.min_value),
                max_value=float(m.max_value),
            )
        )

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="asset_type",
        entity_id=at.id,
        summary=f"Created asset type {at.name} ({at.code}).",
    )
    db.commit()
    db.refresh(at)
    return _asset_type_to_detail(db, at)


@router.get("/asset-types/{type_id}", response_model=AssetTypeDetailOut)
def get_asset_type(
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetTypeDetailOut:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")
    return _asset_type_to_detail(db, at)


@router.patch("/asset-types/{type_id}", response_model=AssetTypeDetailOut)
def update_asset_type(
    type_id: int,
    body: AssetTypeUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetTypeDetailOut:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")

    if body.code is not None:
        code = body.code.strip().upper()
        dup = db.scalar(
            select(AssetType).where(
                AssetType.org_id == current_user.org_id,
                AssetType.code == code,
                AssetType.id != type_id,
            )
        )
        if dup is not None:
            raise ApiException(
                status_code=409,
                code="duplicate_code",
                message="Another asset type already uses this code.",
                fields={"code": "Asset type code must be unique."},
            )
        at.code = code
    if body.name is not None:
        at.name = body.name.strip()
    if body.category is not None:
        at.category = body.category.strip()
    if body.description is not None:
        at.description = body.description.strip() or None

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="asset_type",
        entity_id=at.id,
        summary=f"Updated asset type {at.name} ({at.code}).",
    )
    db.commit()
    db.refresh(at)
    return _asset_type_to_detail(db, at)


@router.post("/asset-types/{type_id}/deactivate", response_model=AssetTypeDetailOut)
def deactivate_asset_type(
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetTypeDetailOut:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")

    active_count = int(
        db.scalar(
            select(func.count(Asset.id)).where(
                Asset.asset_type_id == at.id, Asset.status == "active"
            )
        )
        or 0
    )
    if active_count > 0:
        raise ApiException(
            status_code=409,
            code="in_use",
            message=f"Cannot deactivate while {active_count} active asset{' uses' if active_count == 1 else 's use'} this type.",
        )

    at.is_active = False
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="deactivate",
        entity="asset_type",
        entity_id=at.id,
        summary=f"Deactivated asset type {at.name} ({at.code}).",
    )
    db.commit()
    db.refresh(at)
    return _asset_type_to_detail(db, at)


@router.post("/asset-types/{type_id}/reactivate", response_model=AssetTypeDetailOut)
def reactivate_asset_type(
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> AssetTypeDetailOut:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")

    at.is_active = True
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="reactivate",
        entity="asset_type",
        entity_id=at.id,
        summary=f"Reactivated asset type {at.name} ({at.code}).",
    )
    db.commit()
    db.refresh(at)
    return _asset_type_to_detail(db, at)


@router.patch("/asset-types/{type_id}/parts/{part_id}", response_model=TypePartOut)
def update_part_label(
    type_id: int,
    part_id: int,
    body: TypePartUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> TypePartOut:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")
    part = db.scalar(
        select(TypePart).where(TypePart.id == part_id, TypePart.asset_type_id == at.id)
    )
    if part is None:
        raise ApiException(status_code=404, code="not_found", message="Part not found.")

    if body.label is not None:
        part.label = body.label.strip()
    if body.explode_vector is not None:
        part.explode_vector = [float(x) for x in body.explode_vector]
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="type_part",
        entity_id=part.id,
        summary=f"Updated part {part.component_id} on {at.name} ('{part.label}').",
    )
    db.commit()
    db.refresh(part)
    return TypePartOut.model_validate(part)


@router.get("/asset-types/{type_id}/metrics", response_model=list[TypeMetricOut])
def get_type_metrics(
    type_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> list[TypeMetricOut]:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")
    rows = db.scalars(
        select(TypeMetric).where(TypeMetric.asset_type_id == at.id).order_by(TypeMetric.id)
    ).all()
    return [TypeMetricOut.model_validate(m) for m in rows]


@router.put("/asset-types/{type_id}/metrics", response_model=list[TypeMetricOut])
def replace_type_metrics(
    type_id: int,
    body: list[TypeMetricIn],
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> list[TypeMetricOut]:
    at = db.scalar(
        select(AssetType).where(
            AssetType.id == type_id, AssetType.org_id == current_user.org_id
        )
    )
    if at is None:
        raise ApiException(status_code=404, code="not_found", message="Asset type not found.")

    seen: set[str] = set()
    for m in body:
        key = m.key.strip().lower()
        if m.min_value >= m.max_value:
            raise ApiException(
                status_code=422,
                code="invalid_metric_range",
                message=f"Metric '{m.label}' minimum must be less than maximum.",
            )
        if key in seen:
            raise ApiException(
                status_code=422,
                code="duplicate_metric",
                message=f"Metric key '{key}' is duplicated.",
            )
        seen.add(key)

    existing = {
        m.key: m
        for m in db.scalars(
            select(TypeMetric).where(TypeMetric.asset_type_id == at.id)
        ).all()
    }

    # Update existing, add new, remove dropped
    for k, old in list(existing.items()):
        if k not in seen:
            db.delete(old)

    for m in body:
        key = m.key.strip().lower()
        if key in existing:
            obj = existing[key]
            obj.label = m.label.strip()
            obj.unit = m.unit.strip()
            obj.min_value = float(m.min_value)
            obj.max_value = float(m.max_value)
        else:
            db.add(
                TypeMetric(
                    asset_type_id=at.id,
                    key=key,
                    label=m.label.strip(),
                    unit=m.unit.strip(),
                    min_value=float(m.min_value),
                    max_value=float(m.max_value),
                )
            )

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="asset_type",
        entity_id=at.id,
        summary=f"Updated metric catalog for {at.name} ({len(body)} metrics).",
    )
    db.commit()
    rows = db.scalars(
        select(TypeMetric).where(TypeMetric.asset_type_id == at.id).order_by(TypeMetric.id)
    ).all()
    return [TypeMetricOut.model_validate(m) for m in rows]
