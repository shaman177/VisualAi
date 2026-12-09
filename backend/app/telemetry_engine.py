import csv
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from typing import Any
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.models import (
    Alert,
    Asset,
    AssetType,
    Rule,
    RuleCondition,
    TelemetryPoint,
    TelemetryStream,
    TypeMetric,
    TypePart,
    User,
    WorkOrder,
    utcnow,
)
from app.ws_manager import ws_manager

DATA_DIR = Path(__file__).resolve().parent / "data"
COOLDOWN_SECONDS = 60

TIER_MAP = {
    "emergency": "EMERGENCY_4H",
    "workorder": "WARNING_24H_AUTO",
    "inspection": "INSPECTION_ALERT",
}

_CUSTOM_REPLAY_BUFFERS: dict[int, list[dict[str, float]]] = {}


def set_custom_replay_rows(asset_id: int, rows: list[dict[str, float]]) -> None:
    _CUSTOM_REPLAY_BUFFERS[asset_id] = rows


def load_replay_rows(db: Session, asset: Asset) -> list[dict[str, float]]:
    if asset.id in _CUSTOM_REPLAY_BUFFERS and _CUSTOM_REPLAY_BUFFERS[asset.id]:
        return _CUSTOM_REPLAY_BUFFERS[asset.id]

    at = db.scalar(select(AssetType).where(AssetType.id == asset.asset_type_id))
    model_key = at.model_key if at else "chlf_12_20"
    if model_key == "fanel_mikser":
        json_path = DATA_DIR / "mixer_telemetry.json"
        if json_path.exists():
            return json.loads(json_path.read_text(encoding="utf-8"))
    csv_path = DATA_DIR / "pump_telemetry.csv"
    if csv_path.exists():
        rows: list[dict[str, float]] = []
        with csv_path.open("r", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                rows.append({k: float(v) for k, v in row.items() if v != ""})
        if rows:
            return rows

    metrics = db.scalars(
        select(TypeMetric).where(TypeMetric.asset_type_id == asset.asset_type_id)
    ).all()
    return [
        {m.key: round((m.min_value + m.max_value) * 0.3, 2) for m in metrics}
    ]


def ensure_telemetry_stream(db: Session, asset: Asset) -> TelemetryStream:
    stream = db.scalar(
        select(TelemetryStream).where(TelemetryStream.asset_id == asset.id)
    )
    if stream is None:
        stream = TelemetryStream(
            asset_id=asset.id,
            source_name=f"{asset.tag}-sim-stream",
            source_type="simulated",
            is_active=True,
            cursor_index=0,
        )
        db.add(stream)
        db.flush()
        asset.telemetry_stream_id = stream.source_name
    return stream


def evaluate_condition(cond: RuleCondition, metrics: dict[str, Any]) -> bool:
    if cond.metric_key not in metrics:
        return False
    try:
        val = float(metrics[cond.metric_key])
    except (TypeError, ValueError):
        return False

    op = cond.operator
    if op == "gt":
        return val > cond.value
    if op == "gte":
        return val >= cond.value
    if op == "lt":
        return val < cond.value
    if op == "lte":
        return val <= cond.value
    if op == "eq":
        return abs(val - cond.value) < 1e-6
    if op == "between" and cond.value_to is not None:
        return cond.value <= val <= cond.value_to
    return False


def _condition_held_for_duration(
    db: Session,
    asset_id: int,
    cond: RuleCondition,
    current_ts: datetime,
    current_metrics: dict[str, Any],
    bypass_duration: bool,
) -> bool:
    if not evaluate_condition(cond, current_metrics):
        return False
    if bypass_duration or cond.duration_seconds <= 0:
        return True

    window_start = current_ts - timedelta(seconds=cond.duration_seconds)
    lookback_floor = window_start - timedelta(seconds=max(cond.duration_seconds * 2, 120))
    prior_pt = db.scalar(
        select(TelemetryPoint)
        .where(
            TelemetryPoint.asset_id == asset_id,
            TelemetryPoint.ts < window_start,
            TelemetryPoint.ts >= lookback_floor,
        )
        .order_by(TelemetryPoint.ts.desc())
        .limit(1)
    )
    window_points = db.scalars(
        select(TelemetryPoint)
        .where(
            TelemetryPoint.asset_id == asset_id,
            TelemetryPoint.ts >= window_start,
            TelemetryPoint.ts <= current_ts,
        )
        .order_by(TelemetryPoint.ts.asc())
    ).all()
    points = ([prior_pt] if prior_pt is not None else []) + list(window_points)
    if len(points) < 2:
        return False
    earliest_ts = points[0].ts
    if earliest_ts.tzinfo is None:
        earliest_ts = earliest_ts.replace(tzinfo=timezone.utc)
    cmp_ts = current_ts if current_ts.tzinfo else current_ts.replace(tzinfo=timezone.utc)
    if (cmp_ts - earliest_ts).total_seconds() < cond.duration_seconds:
        return False
    return all(evaluate_condition(cond, pt.metrics_json) for pt in points)


def _has_open_duplicate(
    db: Session,
    *,
    rule: Rule,
    asset_id: int,
    now: datetime,
    bypass_cooldown: bool,
) -> bool:
    part_clause = (
        WorkOrder.type_part_id == rule.type_part_id
        if rule.type_part_id is not None
        else WorkOrder.type_part_id.is_(None)
    )
    open_wo = db.scalar(
        select(WorkOrder).where(
            WorkOrder.asset_id == asset_id,
            WorkOrder.rule_id == rule.id,
            part_clause,
            WorkOrder.status.notin_(["CLOSED", "DISMISSED"]),
        )
    )
    if open_wo is not None:
        return True

    alert_part_clause = (
        Alert.type_part_id == rule.type_part_id
        if rule.type_part_id is not None
        else Alert.type_part_id.is_(None)
    )
    open_alert = db.scalar(
        select(Alert).where(
            Alert.asset_id == asset_id,
            Alert.rule_id == rule.id,
            alert_part_clause,
            Alert.status == "OPEN",
        )
    )
    if open_alert is not None:
        return True

    if not bypass_cooldown:
        cutoff = now - timedelta(seconds=COOLDOWN_SECONDS)
        recent_alert = db.scalar(
            select(Alert).where(
                Alert.asset_id == asset_id,
                Alert.rule_id == rule.id,
                Alert.created_at >= cutoff,
            )
        )
        if recent_alert is not None:
            return True
    return False


def evaluate_rules_for_asset(
    db: Session,
    asset: Asset,
    point: TelemetryPoint,
    *,
    actor_user_id: int | None = None,
    bypass_duration: bool = False,
    bypass_cooldown: bool = False,
) -> dict[str, list]:
    rules = db.scalars(
        select(Rule)
        .where(Rule.asset_id == asset.id, Rule.is_enabled.is_(True))
        .order_by(Rule.id.asc())
    ).all()

    now = point.ts if point.ts.tzinfo else point.ts.replace(tzinfo=timezone.utc)
    created_alerts: list[Alert] = []
    created_wos: list[WorkOrder] = []

    plant_tech = db.scalar(
        select(User)
        .where(
            User.org_id == asset.org_id,
            User.role == "technician",
            User.is_active.is_(True),
            (User.plant_id == asset.plant_id) | User.plant_id.is_(None),
        )
        .order_by(User.id.asc())
    )

    for rule in rules:
        conds = db.scalars(
            select(RuleCondition).where(RuleCondition.rule_id == rule.id)
        ).all()
        if not conds:
            continue
        results = [
            _condition_held_for_duration(
                db, asset.id, c, now, point.metrics_json, bypass_duration
            )
            for c in conds
        ]
        triggered = all(results) if rule.match == "all" else any(results)
        if not triggered:
            continue

        if _has_open_duplicate(
            db,
            rule=rule,
            asset_id=asset.id,
            now=now,
            bypass_cooldown=bypass_cooldown,
        ):
            continue

        tier = TIER_MAP.get(rule.response, "INSPECTION_ALERT")
        part = (
            db.scalar(select(TypePart).where(TypePart.id == rule.type_part_id))
            if rule.type_part_id
            else None
        )
        part_name = part.label if part else "Whole machine"
        alert = Alert(
            org_id=asset.org_id,
            plant_id=asset.plant_id,
            asset_id=asset.id,
            type_part_id=rule.type_part_id,
            rule_id=rule.id,
            tier=tier,
            status="OPEN",
            title=f"{rule.name} · {asset.name}",
            summary=f"Rule '{rule.name}' triggered on {part_name} ({asset.tag}).",
            metrics_snapshot=point.metrics_json,
            created_at=now,
        )
        db.add(alert)
        db.flush()
        created_alerts.append(alert)

        write_audit(
            db,
            org_id=asset.org_id,
            plant_id=asset.plant_id,
            user_id=actor_user_id,
            action="trigger",
            entity="alert",
            entity_id=alert.id,
            summary=alert.summary,
            details_json={"tier": tier, "metrics": point.metrics_json},
        )

        if rule.response == "emergency":
            sla_h = rule.sla_hours or 4
            wo = WorkOrder(
                org_id=asset.org_id,
                plant_id=asset.plant_id,
                asset_id=asset.id,
                type_part_id=rule.type_part_id,
                rule_id=rule.id,
                alert_id=alert.id,
                tier=tier,
                status="OPEN",
                title=f"[EMERGENCY {sla_h}h SLA] {rule.name} — {asset.name}",
                description=f"Auto-dispatched Tier 1 Emergency work order on {part_name}.",
                sla_deadline=now + timedelta(hours=sla_h),
                assigned_tech_id=plant_tech.id if plant_tech else None,
                evidence_urls=[],
                created_at=now,
                updated_at=now,
            )
            db.add(wo)
            db.flush()
            created_wos.append(wo)
            write_audit(
                db,
                org_id=asset.org_id,
                plant_id=asset.plant_id,
                user_id=actor_user_id,
                action="create",
                entity="work_order",
                entity_id=wo.id,
                summary=f"Created Tier 1 Emergency work order #{wo.id} ({sla_h}h SLA) for {asset.name}.",
                details_json={"tier": tier, "sla_hours": sla_h},
            )
        elif rule.response == "workorder":
            auto_h = rule.auto_approve_hours or 24
            wo = WorkOrder(
                org_id=asset.org_id,
                plant_id=asset.plant_id,
                asset_id=asset.id,
                type_part_id=rule.type_part_id,
                rule_id=rule.id,
                alert_id=alert.id,
                tier=tier,
                status="PENDING_APPROVAL",
                title=f"[Approval Needed] {rule.name} — {asset.name}",
                description=(
                    f"Tier 2 warning breach on {part_name}. "
                    f"Auto-approves after {auto_h}h if un-actioned."
                ),
                auto_approve_at=now + timedelta(hours=auto_h),
                assigned_tech_id=plant_tech.id if plant_tech else None,
                evidence_urls=[],
                created_at=now,
                updated_at=now,
            )
            db.add(wo)
            db.flush()
            created_wos.append(wo)
            write_audit(
                db,
                org_id=asset.org_id,
                plant_id=asset.plant_id,
                user_id=actor_user_id,
                action="create",
                entity="work_order",
                entity_id=wo.id,
                summary=f"Created Tier 2 work order request #{wo.id} ({auto_h}h auto-approve) for {asset.name}.",
                details_json={"tier": tier, "auto_approve_hours": auto_h},
            )

    return {"alerts": created_alerts, "work_orders": created_wos}


def step_asset_telemetry(
    db: Session,
    asset: Asset,
    *,
    metrics_override: dict[str, float] | None = None,
    is_injected: bool = False,
    bypass_duration: bool = False,
    bypass_cooldown: bool = False,
    actor_user_id: int | None = None,
    ts_override: datetime | None = None,
) -> tuple[TelemetryPoint, dict[str, list]]:
    stream = ensure_telemetry_stream(db, asset)
    rows = load_replay_rows(db, asset)
    base_metrics = dict(rows[stream.cursor_index % len(rows)]) if rows else {}
    if metrics_override:
        base_metrics.update({k: float(v) for k, v in metrics_override.items()})

    ts = ts_override or utcnow()
    point = TelemetryPoint(
        stream_id=stream.id,
        asset_id=asset.id,
        ts=ts,
        metrics_json=base_metrics,
        is_injected=is_injected,
    )
    db.add(point)
    stream.cursor_index = (stream.cursor_index + 1) % max(1, len(rows))
    db.flush()

    outcome = evaluate_rules_for_asset(
        db,
        asset,
        point,
        actor_user_id=actor_user_id,
        bypass_duration=bypass_duration,
        bypass_cooldown=bypass_cooldown,
    )
    db.commit()
    db.refresh(point)

    ws_manager.broadcast_sync(
        "telemetry_point",
        {
            "asset_id": asset.id,
            "asset_tag": asset.tag,
            "ts": point.ts.isoformat(),
            "metrics": point.metrics_json,
            "is_injected": point.is_injected,
        },
        org_id=asset.org_id,
        plant_id=asset.plant_id,
    )
    for alert in outcome["alerts"]:
        ws_manager.broadcast_sync(
            "alert_created",
            {
                "id": alert.id,
                "asset_id": alert.asset_id,
                "type_part_id": alert.type_part_id,
                "tier": alert.tier,
                "title": alert.title,
            },
            org_id=asset.org_id,
            plant_id=asset.plant_id,
        )
    for wo in outcome["work_orders"]:
        ws_manager.broadcast_sync(
            "work_order_created",
            {
                "id": wo.id,
                "asset_id": wo.asset_id,
                "tier": wo.tier,
                "status": wo.status,
                "title": wo.title,
            },
            org_id=asset.org_id,
            plant_id=asset.plant_id,
        )
    return point, outcome


def run_escalation_tick(db: Session, now: datetime | None = None) -> list[WorkOrder]:
    """Idempotently auto-approve any Tier 2 pending work orders past auto_approve_at."""
    ref_now = now or utcnow()
    pending = db.scalars(
        select(WorkOrder).where(
            WorkOrder.status == "PENDING_APPROVAL",
            WorkOrder.auto_approve_at.is_not(None),
        )
    ).all()

    auto_approved: list[WorkOrder] = []
    for wo in pending:
        deadline = wo.auto_approve_at
        if deadline is None:
            continue
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=timezone.utc)
        cmp_now = ref_now if ref_now.tzinfo else ref_now.replace(tzinfo=timezone.utc)
        if deadline <= cmp_now:
            wo.status = "AUTO_APPROVED"
            wo.approved_at = cmp_now
            wo.sla_deadline = cmp_now + timedelta(hours=24)
            wo.updated_at = cmp_now
            write_audit(
                db,
                org_id=wo.org_id,
                plant_id=wo.plant_id,
                user_id=None,
                action="auto_approve",
                entity="work_order",
                entity_id=wo.id,
                summary=f"Auto-approved Tier 2 work order #{wo.id} after 24h deadline.",
                details_json={"previous_status": "PENDING_APPROVAL", "new_status": "AUTO_APPROVED"},
            )
            auto_approved.append(wo)

    if auto_approved:
        db.commit()
        for wo in auto_approved:
            ws_manager.broadcast_sync(
                "work_order_updated",
                {"id": wo.id, "asset_id": wo.asset_id, "status": wo.status, "title": wo.title},
                org_id=wo.org_id,
                plant_id=wo.plant_id,
            )
    return auto_approved
