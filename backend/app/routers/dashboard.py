from datetime import date, datetime, time, timezone
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Asset,
    AssetType,
    AuditLog,
    Document,
    Plant,
    Rule,
    TypePart,
    User,
)
from app.routers.plants import _plant_to_out
from app.routers.rules import _rule_to_out
from app.schemas import AuditLogOut
from app.security import require_admin

router = APIRouter(tags=["dashboard"])


def _audit_to_out(entry: AuditLog, users_by_id: dict[int, User]) -> AuditLogOut:
    u = users_by_id.get(entry.user_id) if entry.user_id else None
    return AuditLogOut(
        id=entry.id,
        org_id=entry.org_id,
        plant_id=entry.plant_id,
        user_id=entry.user_id,
        user_name=u.full_name if u else "System",
        user_email=u.email if u else None,
        action=entry.action,
        entity=entry.entity,
        entity_id=entry.entity_id,
        summary=entry.summary,
        details_json=entry.details_json,
        created_at=entry.created_at,
    )


@router.get("/dashboard")
def get_dashboard(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    org_id = current_user.org_id
    users_count = int(
        db.scalar(
            select(func.count(User.id)).where(User.org_id == org_id, User.is_active.is_(True))
        )
        or 0
    )
    plants_count = int(
        db.scalar(
            select(func.count(Plant.id)).where(
                Plant.org_id == org_id, Plant.is_active.is_(True)
            )
        )
        or 0
    )
    types_count = int(
        db.scalar(
            select(func.count(AssetType.id)).where(
                AssetType.org_id == org_id, AssetType.is_active.is_(True)
            )
        )
        or 0
    )
    docs_count = int(
        db.scalar(select(func.count(Document.id)).where(Document.org_id == org_id)) or 0
    )
    assets_count = int(
        db.scalar(
            select(func.count(Asset.id)).where(
                Asset.org_id == org_id, Asset.status == "active"
            )
        )
        or 0
    )
    active_rules_count = int(
        db.scalar(
            select(func.count(Rule.id)).where(
                Rule.org_id == org_id, Rule.is_enabled.is_(True)
            )
        )
        or 0
    )
    total_rules_count = int(
        db.scalar(select(func.count(Rule.id)).where(Rule.org_id == org_id)) or 0
    )

    has_team = users_count >= 2
    has_asset_types_ready = types_count >= 1 and docs_count >= 1
    has_assets = assets_count >= 1
    has_rules = total_rules_count >= 1

    recent_entries = db.scalars(
        select(AuditLog)
        .where(AuditLog.org_id == org_id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(8)
    ).all()
    user_ids = {e.user_id for e in recent_entries if e.user_id is not None}
    users_by_id = (
        {
            u.id: u
            for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
        }
        if user_ids
        else {}
    )

    return {
        "setup": {
            "has_team": has_team,
            "has_asset_types_ready": has_asset_types_ready,
            "has_assets": has_assets,
            "has_rules": has_rules,
            "all_done": has_team and has_asset_types_ready and has_assets and has_rules,
        },
        "counts": {
            "users": users_count,
            "plants": plants_count,
            "asset_types": types_count,
            "assets": assets_count,
            "active_rules": active_rules_count,
        },
        "recent_activity": [_audit_to_out(e, users_by_id) for e in recent_entries],
    }


@router.get("/audit-log")
def list_audit_log(
    user_id: int | None = None,
    entity: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(AuditLog).where(AuditLog.org_id == current_user.org_id)
    if user_id is not None:
        stmt = stmt.where(AuditLog.user_id == user_id)
    if entity:
        stmt = stmt.where(AuditLog.entity == entity)
    if date_from is not None:
        start_dt = datetime.combine(date_from, time.min, tzinfo=timezone.utc)
        stmt = stmt.where(AuditLog.created_at >= start_dt)
    if date_to is not None:
        end_dt = datetime.combine(date_to, time.max, tzinfo=timezone.utc)
        stmt = stmt.where(AuditLog.created_at <= end_dt)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    user_ids = {e.user_id for e in rows if e.user_id is not None}
    users_by_id = (
        {
            u.id: u
            for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
        }
        if user_ids
        else {}
    )

    return {
        "items": [_audit_to_out(e, users_by_id) for e in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/command-center")
def get_command_center(
    plant_id: int | None = None,
    response: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    org_id = current_user.org_id

    active_users = db.scalars(
        select(User).where(User.org_id == org_id, User.is_active.is_(True))
    ).all()
    role_counts = {"admin": 0, "approver": 0, "technician": 0}
    for u in active_users:
        if u.role in role_counts:
            role_counts[u.role] += 1

    plants = db.scalars(
        select(Plant).where(Plant.org_id == org_id).order_by(Plant.name.asc())
    ).all()
    plants_out = [_plant_to_out(db, p) for p in plants]
    plants_by_id = {p.id: p for p in plants}

    asset_stmt = select(Asset).where(Asset.org_id == org_id).order_by(Asset.name.asc())
    if plant_id is not None:
        asset_stmt = asset_stmt.where(Asset.plant_id == plant_id)
    assets = db.scalars(asset_stmt).all()

    asset_types = {
        at.id: at
        for at in db.scalars(
            select(AssetType).where(AssetType.org_id == org_id)
        ).all()
    }
    parts_count_by_type: dict[int, int] = {}
    type_docs_count_by_type: dict[int, int] = {}
    for at_id in asset_types:
        parts_count_by_type[at_id] = int(
            db.scalar(select(func.count(TypePart.id)).where(TypePart.asset_type_id == at_id))
            or 0
        )
        type_docs_count_by_type[at_id] = int(
            db.scalar(select(func.count(Document.id)).where(Document.asset_type_id == at_id))
            or 0
        )

    asset_ids = [a.id for a in assets]
    all_rules = (
        db.scalars(
            select(Rule)
            .where(Rule.org_id == org_id, Rule.asset_id.in_(asset_ids))
            .order_by(Rule.updated_at.desc())
        ).all()
        if asset_ids
        else []
    )
    rules_by_asset: dict[int, list[Rule]] = {aid: [] for aid in asset_ids}
    for r in all_rules:
        rules_by_asset.setdefault(r.asset_id, []).append(r)

    machine_docs_by_asset: dict[int, int] = {}
    if asset_ids:
        for aid in asset_ids:
            machine_docs_by_asset[aid] = int(
                db.scalar(select(func.count(Document.id)).where(Document.asset_id == aid)) or 0
            )

    machines_out = []
    for a in assets:
        at = asset_types.get(a.asset_type_id)
        pl = plants_by_id.get(a.plant_id)
        r_list = rules_by_asset.get(a.id, [])
        em_rules = [r for r in r_list if r.response == "emergency"]
        wo_rules = [r for r in r_list if r.response == "workorder"]
        in_rules = [r for r in r_list if r.response == "inspection"]
        if response == "emergency" and not em_rules:
            continue
        if response == "workorder" and not wo_rules:
            continue
        if response == "inspection" and not in_rules:
            continue

        min_sla = min((r.sla_hours or 4 for r in em_rules), default=None)
        min_auto = min((r.auto_approve_hours or 24 for r in wo_rules), default=None)
        docs_count = type_docs_count_by_type.get(a.asset_type_id, 0) + machine_docs_by_asset.get(a.id, 0)

        machines_out.append(
            {
                "id": a.id,
                "name": a.name,
                "tag": a.tag,
                "status": a.status,
                "plant_id": a.plant_id,
                "plant_name": pl.name if pl else "",
                "plant_code": pl.code if pl else "",
                "asset_type_id": a.asset_type_id,
                "asset_type_name": at.name if at else "",
                "model_key": at.model_key if at else "fanel_mikser",
                "parts_count": parts_count_by_type.get(a.asset_type_id, 0),
                "docs_count": docs_count,
                "emergency_count": len(em_rules),
                "min_sla_hours": min_sla,
                "workorder_count": len(wo_rules),
                "min_auto_approve_hours": min_auto,
                "inspection_count": len(in_rules),
            }
        )

    filtered_rules = [
        r for r in all_rules if not response or r.response == response
    ]
    rules_out = []
    for r in filtered_rules:
        ro = _rule_to_out(db, r).model_dump()
        asset_obj = next((a for a in assets if a.id == r.asset_id), None)
        ro["plant_id"] = asset_obj.plant_id if asset_obj else None
        ro["plant_name"] = plants_by_id[asset_obj.plant_id].name if asset_obj and asset_obj.plant_id in plants_by_id else ""
        rules_out.append(ro)

    total_docs_in_scope = int(
        db.scalar(select(func.count(Document.id)).where(Document.org_id == org_id)) or 0
    )

    recent_entries = db.scalars(
        select(AuditLog)
        .where(AuditLog.org_id == org_id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(15)
    ).all()
    user_ids = {e.user_id for e in recent_entries if e.user_id is not None}
    users_by_id = (
        {
            u.id: u
            for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
        }
        if user_ids
        else {}
    )

    return {
        "role_counts": role_counts,
        "plants": plants_out,
        "machines": machines_out,
        "rules": rules_out,
        "total_documents": total_docs_in_scope,
        "recent_activity": [_audit_to_out(e, users_by_id) for e in recent_entries],
    }
