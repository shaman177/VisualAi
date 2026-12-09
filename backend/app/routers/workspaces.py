from datetime import timedelta, timezone
from pathlib import Path
import uuid
from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.ai_status import get_ai_status_summary
from app.audit import write_audit
from app.config import get_settings
from app.database import get_db
from app.errors import ApiException
from app.models import (
    Alert,
    Asset,
    AssetType,
    Document,
    Plant,
    Rule,
    TelemetryPoint,
    TypePart,
    User,
    WorkOrder,
    utcnow,
)
from app.rag_hook import (
    auto_embed_closed_work_order,
    summarize_part_history,
    summarize_repair_compliance,
)
from app.routers.assets import _asset_to_detail
from app.routers.documents import doc_to_out
from app.security import (
    enforce_plant_scope,
    require_admin,
    require_any_role,
    require_approver,
    require_technician,
)
from app.ws_manager import ws_manager

router = APIRouter(tags=["workspaces"])

EVIDENCE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".pdf"}
MAX_EVIDENCE_BYTES = 10 * 1024 * 1024


class HoldWorkOrderRequest(BaseModel):
    hold_reason: str = Field(min_length=3, max_length=1000)


class QaCloseRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=1000)


def _evidence_dir() -> Path:
    d = Path(get_settings().STORAGE_DIR) / "evidence"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _wo_to_dict(db: Session, wo: WorkOrder) -> dict:
    asset = db.scalar(select(Asset).where(Asset.id == wo.asset_id))
    plant = db.scalar(select(Plant).where(Plant.id == wo.plant_id))
    at = db.scalar(select(AssetType).where(AssetType.id == asset.asset_type_id)) if asset else None
    part = db.scalar(select(TypePart).where(TypePart.id == wo.type_part_id)) if wo.type_part_id else None
    tech = db.scalar(select(User).where(User.id == wo.assigned_tech_id)) if wo.assigned_tech_id else None
    approver = db.scalar(select(User).where(User.id == wo.approved_by)) if wo.approved_by else None
    return {
        "id": wo.id,
        "org_id": wo.org_id,
        "plant_id": wo.plant_id,
        "plant_name": plant.name if plant else "",
        "asset_id": wo.asset_id,
        "asset_name": asset.name if asset else "",
        "asset_tag": asset.tag if asset else "",
        "model_key": at.model_key if at else "chlf_12_20",
        "asset_type_name": at.name if at else "",
        "type_part_id": wo.type_part_id,
        "part_label": part.label if part else None,
        "component_id": part.component_id if part else None,
        "rule_id": wo.rule_id,
        "alert_id": wo.alert_id,
        "tier": wo.tier,
        "status": wo.status,
        "title": wo.title,
        "description": wo.description,
        "sla_deadline": wo.sla_deadline,
        "auto_approve_at": wo.auto_approve_at,
        "assigned_tech_id": wo.assigned_tech_id,
        "assigned_tech_name": tech.full_name if tech else None,
        "approved_by": wo.approved_by,
        "approved_by_name": approver.full_name if approver else None,
        "approved_at": wo.approved_at,
        "closed_at": wo.closed_at,
        "hold_reason": wo.hold_reason,
        "evidence_urls": wo.evidence_urls or [],
        "repair_notes": wo.repair_notes,
        "ai_summary": wo.ai_summary,
        "ai_compliance_summary": wo.ai_compliance_summary,
        "created_at": wo.created_at,
        "updated_at": wo.updated_at,
    }


def _get_wo_scoped(db: Session, current_user: User, wo_id: int) -> WorkOrder:
    wo = db.scalar(
        select(WorkOrder).where(WorkOrder.id == wo_id, WorkOrder.org_id == current_user.org_id)
    )
    if wo is None:
        raise ApiException(status_code=404, code="not_found", message="Work order not found.")
    enforce_plant_scope(current_user, wo.plant_id)
    return wo


def _plant_scope_filter(current_user: User, requested_plant_id: int | None) -> int | None:
    if requested_plant_id is not None:
        enforce_plant_scope(current_user, requested_plant_id)
    return current_user.plant_id if current_user.plant_id is not None else requested_plant_id


def _asset_workings_payload(db: Session, asset: Asset) -> dict:
    detail = _asset_to_detail(db, asset)
    points = db.scalars(
        select(TelemetryPoint)
        .where(TelemetryPoint.asset_id == asset.id)
        .order_by(TelemetryPoint.ts.desc(), TelemetryPoint.id.desc())
        .limit(30)
    ).all()
    open_alerts = db.scalars(
        select(Alert).where(Alert.asset_id == asset.id, Alert.status == "OPEN")
    ).all()
    open_wos = db.scalars(
        select(WorkOrder).where(
            WorkOrder.asset_id == asset.id,
            WorkOrder.status.notin_(["CLOSED", "DISMISSED"]),
        )
    ).all()
    part_ids = {a.type_part_id for a in open_alerts if a.type_part_id} | {
        w.type_part_id for w in open_wos if w.type_part_id
    }
    fault_component_ids = (
        [
            p.component_id
            for p in db.scalars(select(TypePart).where(TypePart.id.in_(part_ids))).all()
        ]
        if part_ids
        else []
    )
    closed_history = db.scalars(
        select(WorkOrder)
        .where(WorkOrder.asset_id == asset.id, WorkOrder.status == "CLOSED")
        .order_by(WorkOrder.closed_at.desc(), WorkOrder.id.desc())
        .limit(10)
    ).all()
    return {
        "asset": detail.model_dump(),
        "fault_component_ids": fault_component_ids,
        "telemetry_points": [
            {
                "id": pt.id,
                "ts": pt.ts,
                "metrics": pt.metrics_json,
                "is_injected": pt.is_injected,
            }
            for pt in reversed(points)
        ],
        "repair_history": [_wo_to_dict(db, h) for h in closed_history],
    }


@router.get("/ai/status")
def ai_provider_status(_admin: User = Depends(require_admin)):
    return get_ai_status_summary()


@router.get("/evidence/{filename}")
def download_evidence_file(
    filename: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_role),
):
    safe_name = Path(filename).name
    if safe_name != filename or ".." in filename:
        raise ApiException(status_code=400, code="invalid_filename", message="Invalid evidence filename.")
    expected_url = f"/api/v1/evidence/{safe_name}"
    wos = db.scalars(
        select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    ).all()
    matched = next((w for w in wos if expected_url in (w.evidence_urls or [])), None)
    if matched is None:
        raise ApiException(status_code=404, code="not_found", message="Evidence file not found.")
    enforce_plant_scope(current_user, matched.plant_id)
    file_path = _evidence_dir() / safe_name
    if not file_path.exists():
        raise ApiException(status_code=404, code="not_found", message="Evidence file missing from disk.")
    return FileResponse(path=str(file_path), filename=safe_name)


# ---------------------------------------------------------------------------
# Approver Endpoints
# ---------------------------------------------------------------------------

@router.get("/approver/queues")
def approver_queues(
    plant_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(WorkOrder.plant_id == eff_plant)

    all_wos = db.scalars(stmt.order_by(WorkOrder.created_at.desc(), WorkOrder.id.desc())).all()

    pending_cards = []
    qa_cards = []
    open_count = 0
    closed_count = 0

    for w in all_wos:
        if w.status == "PENDING_APPROVAL":
            pts = db.scalars(
                select(TelemetryPoint)
                .where(TelemetryPoint.asset_id == w.asset_id)
                .order_by(TelemetryPoint.ts.desc(), TelemetryPoint.id.desc())
                .limit(20)
            ).all()
            payload = _wo_to_dict(db, w)
            payload["ai_breakdown_summary"] = w.ai_summary or summarize_part_history(db, w)
            payload["telemetry_points"] = [
                {"id": p.id, "ts": p.ts, "metrics": p.metrics_json, "is_injected": p.is_injected}
                for p in reversed(pts)
            ]
            pending_cards.append(payload)
        elif w.status == "SUBMITTED_QA":
            payload = _wo_to_dict(db, w)
            if not payload["ai_compliance_summary"]:
                payload["ai_compliance_summary"] = summarize_repair_compliance(db, w)
            qa_cards.append(payload)
        elif w.status in ("OPEN", "AUTO_APPROVED", "IN_PROGRESS", "ON_HOLD"):
            open_count += 1
        elif w.status == "CLOSED":
            closed_count += 1

    return {
        "pending_approval": pending_cards,
        "qa_queue": qa_cards,
        "counts": {
            "pending_approval": len(pending_cards),
            "qa_queue": len(qa_cards),
            "active_repairs": open_count,
            "closed_total": closed_count,
        },
    }


@router.get("/approver/work-orders")
def approver_work_orders(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(WorkOrder.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(WorkOrder.created_at.desc(), WorkOrder.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [_wo_to_dict(db, w) for w in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/approver/work-orders/{wo_id}/approve")
def approver_approve_work_order(
    wo_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status not in ("PENDING_APPROVAL", "ON_HOLD"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Cannot approve work order in status '{wo.status}'.",
        )
    now = utcnow()
    wo.status = "OPEN"
    wo.approved_by = current_user.id
    wo.approved_at = now
    if wo.sla_deadline is None:
        wo.sla_deadline = now + timedelta(hours=24)
    wo.hold_reason = None
    wo.updated_at = now

    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="approve",
        entity="work_order",
        entity_id=wo.id,
        summary=f"{current_user.full_name} approved Tier 2 work order #{wo.id} and dispatched to Technician.",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.post("/approver/work-orders/{wo_id}/dismiss")
def approver_dismiss_work_order(
    wo_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status in ("CLOSED", "DISMISSED"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Work order is already '{wo.status}'.",
        )
    now = utcnow()
    wo.status = "DISMISSED"
    wo.approved_by = current_user.id
    wo.approved_at = now
    wo.updated_at = now
    if wo.alert_id:
        alert = db.scalar(select(Alert).where(Alert.id == wo.alert_id))
        if alert and alert.status == "OPEN":
            alert.status = "DISMISSED"
            alert.acknowledged_by = current_user.id
            alert.acknowledged_at = now

    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="dismiss",
        entity="work_order",
        entity_id=wo.id,
        summary=f"{current_user.full_name} dismissed work order #{wo.id}.",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.post("/approver/work-orders/{wo_id}/qa-close")
def approver_qa_close_work_order(
    wo_id: int,
    body: QaCloseRequest | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status not in ("SUBMITTED_QA", "IN_PROGRESS", "OPEN", "AUTO_APPROVED"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Cannot close work order in status '{wo.status}'.",
        )
    now = utcnow()
    wo.status = "CLOSED"
    wo.closed_by = current_user.id
    wo.closed_at = now
    wo.updated_at = now
    if body and body.notes:
        wo.ai_compliance_summary = (
            f"{wo.ai_compliance_summary or summarize_repair_compliance(db, wo)} | QA note: {body.notes.strip()}"
        )
    elif not wo.ai_compliance_summary:
        wo.ai_compliance_summary = summarize_repair_compliance(db, wo)

    if wo.alert_id:
        alert = db.scalar(select(Alert).where(Alert.id == wo.alert_id))
        if alert and alert.status in ("OPEN", "RAISED_WO"):
            alert.status = "ACKNOWLEDGED"
            alert.acknowledged_by = current_user.id
            alert.acknowledged_at = now

    auto_embed_closed_work_order(db, wo)
    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="qa_close",
        entity="work_order",
        entity_id=wo.id,
        summary=f"{current_user.full_name} verified QA & closed work order #{wo.id}.",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.post("/approver/work-orders/{wo_id}/hold")
def approver_hold_work_order(
    wo_id: int,
    body: HoldWorkOrderRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status in ("CLOSED", "DISMISSED"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Cannot place work order in '{wo.status}' on hold.",
        )
    now = utcnow()
    wo.status = "ON_HOLD"
    wo.hold_reason = body.hold_reason.strip()
    wo.updated_at = now

    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="hold",
        entity="work_order",
        entity_id=wo.id,
        summary=f"{current_user.full_name} placed work order #{wo.id} ON HOLD: {wo.hold_reason}",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.get("/approver/history")
def approver_history(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(WorkOrder.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(WorkOrder.updated_at.desc(), WorkOrder.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [_wo_to_dict(db, w) for w in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/approver/assets")
def approver_assets(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(Asset).where(Asset.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(Asset.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(Asset.name.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    items = []
    for a in rows:
        at = db.scalar(select(AssetType).where(AssetType.id == a.asset_type_id))
        pl = db.scalar(select(Plant).where(Plant.id == a.plant_id))
        items.append(
            {
                "id": a.id,
                "name": a.name,
                "tag": a.tag,
                "status": a.status,
                "plant_id": a.plant_id,
                "plant_name": pl.name if pl else "",
                "asset_type_id": a.asset_type_id,
                "asset_type_name": at.name if at else "",
                "model_key": at.model_key if at else "chlf_12_20",
            }
        )
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/approver/assets/{asset_id}")
def approver_asset_detail(
    asset_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_approver),
):
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")
    enforce_plant_scope(current_user, asset.plant_id)
    return _asset_workings_payload(db, asset)


# ---------------------------------------------------------------------------
# Technician Endpoints
# ---------------------------------------------------------------------------

def _wo_sort_key(wo: WorkOrder) -> tuple:
    tier_rank = 0 if wo.tier == "EMERGENCY_4H" else (1 if wo.tier == "WARNING_24H_AUTO" else 2)
    deadline = wo.sla_deadline or wo.created_at
    if deadline.tzinfo is None:
        deadline = deadline.replace(tzinfo=timezone.utc)
    return (tier_rank, deadline.timestamp(), -wo.id)


@router.get("/technician/workspace")
def technician_workspace(
    plant_id: int | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    wo_stmt = select(WorkOrder).where(
        WorkOrder.org_id == current_user.org_id,
        WorkOrder.status.in_(["OPEN", "AUTO_APPROVED", "IN_PROGRESS", "ON_HOLD", "SUBMITTED_QA"]),
    )
    alert_stmt = select(Alert).where(
        Alert.org_id == current_user.org_id,
        Alert.tier == "INSPECTION_ALERT",
        Alert.status == "OPEN",
    )
    if eff_plant is not None:
        wo_stmt = wo_stmt.where(WorkOrder.plant_id == eff_plant)
        alert_stmt = alert_stmt.where(Alert.plant_id == eff_plant)

    active_wos = sorted(db.scalars(wo_stmt).all(), key=_wo_sort_key)
    alerts = db.scalars(alert_stmt.order_by(Alert.created_at.desc(), Alert.id.desc())).all()

    alert_items = []
    for a in alerts:
        asset = db.scalar(select(Asset).where(Asset.id == a.asset_id))
        part = db.scalar(select(TypePart).where(TypePart.id == a.type_part_id)) if a.type_part_id else None
        alert_items.append(
            {
                "id": a.id,
                "plant_id": a.plant_id,
                "asset_id": a.asset_id,
                "asset_name": asset.name if asset else "",
                "asset_tag": asset.tag if asset else "",
                "type_part_id": a.type_part_id,
                "part_label": part.label if part else None,
                "component_id": part.component_id if part else None,
                "tier": a.tier,
                "status": a.status,
                "title": a.title,
                "summary": a.summary,
                "metrics_snapshot": a.metrics_snapshot or {},
                "created_at": a.created_at,
            }
        )

    return {
        "work_orders": [_wo_to_dict(db, w) for w in active_wos],
        "inspection_alerts": alert_items,
        "counts": {
            "emergency": sum(1 for w in active_wos if w.tier == "EMERGENCY_4H"),
            "active_wos": len(active_wos),
            "inspection_alerts": len(alert_items),
        },
    }


@router.get("/technician/work-orders")
def technician_work_orders(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(WorkOrder.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(WorkOrder.created_at.desc(), WorkOrder.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [_wo_to_dict(db, w) for w in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/technician/work-orders/{wo_id}")
def technician_work_order_detail(
    wo_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    asset = db.scalar(select(Asset).where(Asset.id == wo.asset_id))
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")
    payload = _wo_to_dict(db, wo)
    workings = _asset_workings_payload(db, asset)
    # 4-scope inherited docs (plant + asset type + part + machine)
    docs = db.scalars(
        select(Document)
        .where(
            Document.org_id == wo.org_id,
            (
                (Document.asset_id == asset.id)
                | (Document.plant_id == asset.plant_id)
                | (Document.asset_type_id == asset.asset_type_id)
            ),
        )
        .order_by(Document.uploaded_at.desc())
    ).all()
    return {
        "work_order": payload,
        "asset": workings["asset"],
        "fault_component_ids": workings["fault_component_ids"],
        "telemetry_points": workings["telemetry_points"],
        "repair_history": workings["repair_history"],
        "inherited_documents": [doc_to_out(db, d).model_dump() for d in docs],
        "part_history_summary": summarize_part_history(db, wo),
    }


@router.post("/technician/work-orders/{wo_id}/start")
def technician_start_work_order(
    wo_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status not in ("OPEN", "AUTO_APPROVED", "ON_HOLD"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Cannot start work order in status '{wo.status}'.",
        )
    now = utcnow()
    wo.status = "IN_PROGRESS"
    wo.assigned_tech_id = current_user.id
    wo.updated_at = now

    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="start",
        entity="work_order",
        entity_id=wo.id,
        summary=f"Technician {current_user.full_name} started repair on work order #{wo.id}.",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.post("/technician/work-orders/{wo_id}/submit-qa")
async def technician_submit_qa(
    wo_id: int,
    repair_notes: str = Form(...),
    files: list[UploadFile] = File(default=[]),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    wo = _get_wo_scoped(db, current_user, wo_id)
    if wo.status not in ("OPEN", "AUTO_APPROVED", "IN_PROGRESS", "ON_HOLD"):
        raise ApiException(
            status_code=400,
            code="invalid_transition",
            message=f"Cannot submit QA for work order in status '{wo.status}'.",
        )
    notes_clean = repair_notes.strip()
    if len(notes_clean) < 5:
        raise ApiException(
            status_code=422,
            code="validation_error",
            message="Repair notes must be at least 5 characters.",
            fields={"repair_notes": "Provide detailed repair actions taken."},
        )

    urls = list(wo.evidence_urls or [])
    ev_dir = _evidence_dir()
    for upload in files:
        ext = Path(upload.filename or "").suffix.lower()
        if ext not in EVIDENCE_EXTENSIONS:
            raise ApiException(
                status_code=422,
                code="invalid_file_type",
                message=f"Allowed evidence formats: {', '.join(sorted(EVIDENCE_EXTENSIONS))}.",
            )
        raw = await upload.read()
        if len(raw) > MAX_EVIDENCE_BYTES:
            raise ApiException(
                status_code=422,
                code="file_too_large",
                message="Evidence file exceeds 10 MB limit.",
            )
        stored_name = f"wo_{wo.id}_{uuid.uuid4().hex}{ext}"
        (ev_dir / stored_name).write_bytes(raw)
        urls.append(f"/api/v1/evidence/{stored_name}")

    now = utcnow()
    wo.status = "SUBMITTED_QA"
    wo.assigned_tech_id = wo.assigned_tech_id or current_user.id
    wo.repair_notes = notes_clean
    wo.evidence_urls = urls
    wo.hold_reason = None
    wo.ai_compliance_summary = summarize_repair_compliance(db, wo)
    wo.updated_at = now

    write_audit(
        db,
        org_id=wo.org_id,
        plant_id=wo.plant_id,
        user_id=current_user.id,
        action="submit_qa",
        entity="work_order",
        entity_id=wo.id,
        summary=f"Technician {current_user.full_name} submitted work order #{wo.id} for QA ({len(urls)} evidence file(s)).",
    )
    db.commit()
    ws_manager.broadcast_sync(
        "work_order_updated",
        {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
        org_id=wo.org_id,
        plant_id=wo.plant_id,
    )
    return _wo_to_dict(db, wo)


@router.get("/technician/history")
def technician_history(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(WorkOrder).where(WorkOrder.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(WorkOrder.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(WorkOrder.updated_at.desc(), WorkOrder.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [_wo_to_dict(db, w) for w in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/technician/assets")
def technician_assets(
    plant_id: int | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    eff_plant = _plant_scope_filter(current_user, plant_id)
    stmt = select(Asset).where(Asset.org_id == current_user.org_id)
    if eff_plant is not None:
        stmt = stmt.where(Asset.plant_id == eff_plant)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(Asset.name.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    items = []
    for a in rows:
        at = db.scalar(select(AssetType).where(AssetType.id == a.asset_type_id))
        pl = db.scalar(select(Plant).where(Plant.id == a.plant_id))
        rules_count = int(db.scalar(select(func.count(Rule.id)).where(Rule.asset_id == a.id)) or 0)
        items.append(
            {
                "id": a.id,
                "name": a.name,
                "tag": a.tag,
                "status": a.status,
                "plant_id": a.plant_id,
                "plant_name": pl.name if pl else "",
                "asset_type_id": a.asset_type_id,
                "asset_type_name": at.name if at else "",
                "model_key": at.model_key if at else "chlf_12_20",
                "rules_count": rules_count,
            }
        )
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/technician/assets/{asset_id}")
def technician_asset_detail(
    asset_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_technician),
):
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")
    enforce_plant_scope(current_user, asset.plant_id)
    return _asset_workings_payload(db, asset)


@router.get("/plants/{plant_id}/overview")
def plant_scoped_overview(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_role),
):
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")
    enforce_plant_scope(current_user, plant.id)

    asset_count = int(
        db.scalar(select(func.count(Asset.id)).where(Asset.plant_id == plant.id)) or 0
    )
    open_alerts = int(
        db.scalar(
            select(func.count(Alert.id)).where(Alert.plant_id == plant.id, Alert.status == "OPEN")
        )
        or 0
    )
    return {
        "plant_id": plant.id,
        "name": plant.name,
        "code": plant.code,
        "asset_count": asset_count,
        "open_alerts": open_alerts,
    }
