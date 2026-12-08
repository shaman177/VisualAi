from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.models import Asset, Rule, RuleCondition, TypeMetric, TypePart, User
from app.schemas import RuleConditionOut, RuleCreateUpdate, RuleEnabledPatch, RuleOut
from app.security import require_admin

router = APIRouter(prefix="/rules", tags=["rules"])


def _fmt_num(val: float) -> str:
    return str(int(val)) if float(val).is_integer() else f"{val:g}"


def _fmt_duration(seconds: int) -> str:
    if seconds <= 0:
        return ""
    if seconds < 60:
        return f" for at least {seconds} second{'s' if seconds != 1 else ''}"
    if seconds % 60 == 0:
        mins = seconds // 60
        return f" for at least {mins} minute{'s' if mins != 1 else ''}"
    mins, rem = divmod(seconds, 60)
    return f" for at least {mins}m {rem}s"


def build_rule_sentence(
    rule: Rule,
    asset: Asset,
    part: TypePart | None,
    metrics_by_key: dict[str, TypeMetric],
) -> str:
    op_phrases = {
        "gt": "is above",
        "gte": "is at least",
        "lt": "is below",
        "lte": "is at most",
        "eq": "equals",
    }
    cond_parts: list[str] = []
    for cond in rule.conditions:
        metric = metrics_by_key.get(cond.metric_key)
        m_label = metric.label if metric else cond.metric_key
        unit = f" {metric.unit}" if metric else ""
        if cond.operator == "between" and cond.value_to is not None:
            clause = (
                f"{m_label} is between {_fmt_num(cond.value)} and "
                f"{_fmt_num(cond.value_to)}{unit}"
            )
        else:
            phrase = op_phrases.get(cond.operator, cond.operator)
            clause = f"{m_label} {phrase} {_fmt_num(cond.value)}{unit}"
        clause += _fmt_duration(cond.duration_seconds)
        cond_parts.append(clause)

    joiner = " and " if rule.match == "all" else " or "
    when_text = joiner.join(cond_parts)
    target = (
        f"on {part.label} of {asset.name}"
        if part
        else f"on {asset.name} (whole machine)"
    )

    if rule.response == "emergency":
        hrs = rule.sla_hours or 4
        then_text = (
            f"raise an Emergency work order. The technician must respond within "
            f"{hrs} hour{'s' if hrs != 1 else ''}."
        )
    elif rule.response == "workorder":
        hrs = rule.auto_approve_hours or 24
        then_text = (
            f"send a Work order request to the approver. If nobody responds, it is "
            f"approved automatically after {hrs} hour{'s' if hrs != 1 else ''}."
        )
    else:
        roles = [r.capitalize() for r in (rule.notify_roles or [])]
        who = " and ".join(roles) if roles else "the team"
        then_text = (
            f"send an Inspection alert to {who}. No work order is created automatically."
        )

    return f"When {when_text} {target}, {then_text}"


def _rule_to_out(db: Session, rule: Rule) -> RuleOut:
    asset = db.scalar(select(Asset).where(Asset.id == rule.asset_id))
    assert asset is not None
    part = (
        db.scalar(select(TypePart).where(TypePart.id == rule.type_part_id))
        if rule.type_part_id
        else None
    )
    metrics = db.scalars(
        select(TypeMetric).where(TypeMetric.asset_type_id == asset.asset_type_id)
    ).all()
    metrics_by_key = {m.key: m for m in metrics}
    conditions = db.scalars(
        select(RuleCondition)
        .where(RuleCondition.rule_id == rule.id)
        .order_by(RuleCondition.id)
    ).all()
    # ensure rule.conditions has fresh objects for sentence builder
    rule.conditions = list(conditions)
    sentence = build_rule_sentence(rule, asset, part, metrics_by_key)
    return RuleOut(
        id=rule.id,
        org_id=rule.org_id,
        asset_id=rule.asset_id,
        asset_name=asset.name,
        asset_tag=asset.tag,
        asset_type_id=asset.asset_type_id,
        type_part_id=rule.type_part_id,
        part_label=part.label if part else None,
        component_id=part.component_id if part else None,
        name=rule.name,
        response=rule.response,
        match=rule.match,
        sla_hours=rule.sla_hours,
        auto_approve_hours=rule.auto_approve_hours,
        notify_roles=list(rule.notify_roles or []),
        is_enabled=rule.is_enabled,
        created_by=rule.created_by,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
        conditions=[RuleConditionOut.model_validate(c) for c in conditions],
        summary_sentence=sentence,
    )


def _validate_rule_payload(
    db: Session, org_id: int, body: RuleCreateUpdate
) -> tuple[Asset, TypePart | None]:
    asset = db.scalar(
        select(Asset).where(Asset.id == body.asset_id, Asset.org_id == org_id)
    )
    if asset is None:
        raise ApiException(
            status_code=404,
            code="asset_not_found",
            message="Choose a valid asset for this rule.",
            fields={"asset_id": "Asset not found."},
        )

    part: TypePart | None = None
    if body.type_part_id is not None:
        part = db.scalar(
            select(TypePart).where(
                TypePart.id == body.type_part_id,
                TypePart.asset_type_id == asset.asset_type_id,
            )
        )
        if part is None:
            raise ApiException(
                status_code=400,
                code="invalid_part",
                message="Selected part does not belong to this asset's type.",
                fields={"type_part_id": "Invalid part for this machine."},
            )

    metrics = {
        m.key: m
        for m in db.scalars(
            select(TypeMetric).where(TypeMetric.asset_type_id == asset.asset_type_id)
        ).all()
    }

    for idx, cond in enumerate(body.conditions):
        metric = metrics.get(cond.metric_key)
        if metric is None:
            raise ApiException(
                status_code=422,
                code="invalid_metric",
                message=f"Metric '{cond.metric_key}' is not defined for this asset type.",
                fields={f"conditions.{idx}.metric_key": "Unknown metric."},
            )
        if cond.value < metric.min_value or cond.value > metric.max_value:
            raise ApiException(
                status_code=422,
                code="out_of_range",
                message=(
                    f"We couldn't save this rule. {metric.label} must be between "
                    f"{_fmt_num(metric.min_value)} and {_fmt_num(metric.max_value)} {metric.unit}."
                ),
                fields={
                    f"conditions.{idx}.value": (
                        f"Must be between {_fmt_num(metric.min_value)} and "
                        f"{_fmt_num(metric.max_value)} {metric.unit}."
                    )
                },
            )
        if cond.operator == "between":
            if cond.value_to is None:
                raise ApiException(
                    status_code=422,
                    code="missing_range_end",
                    message=f"Enter both minimum and maximum values for {metric.label}.",
                    fields={f"conditions.{idx}.value_to": "Enter the upper bound."},
                )
            if cond.value_to < metric.min_value or cond.value_to > metric.max_value:
                raise ApiException(
                    status_code=422,
                    code="out_of_range",
                    message=(
                        f"We couldn't save this rule. {metric.label} must be between "
                        f"{_fmt_num(metric.min_value)} and {_fmt_num(metric.max_value)} {metric.unit}."
                    ),
                    fields={
                        f"conditions.{idx}.value_to": (
                            f"Must be between {_fmt_num(metric.min_value)} and "
                            f"{_fmt_num(metric.max_value)} {metric.unit}."
                        )
                    },
                )
            if cond.value >= cond.value_to:
                raise ApiException(
                    status_code=422,
                    code="invalid_range",
                    message=f"For {metric.label}, the first value must be less than the second value.",
                    fields={f"conditions.{idx}.value_to": "Must be greater than the start value."},
                )

    if body.response == "emergency":
        sla = body.sla_hours if body.sla_hours is not None else 4
        if sla < 1 or sla > 4:
            raise ApiException(
                status_code=422,
                code="invalid_sla",
                message="Emergency response time must be between 1 and 4 hours.",
                fields={"sla_hours": "Enter 1 to 4 hours."},
            )
    elif body.response == "workorder":
        auto_h = body.auto_approve_hours if body.auto_approve_hours is not None else 24
        if auto_h < 1 or auto_h > 72:
            raise ApiException(
                status_code=422,
                code="invalid_auto_approve",
                message="Auto-approve time must be between 1 and 72 hours.",
                fields={"auto_approve_hours": "Enter 1 to 72 hours."},
            )
    elif body.response == "inspection":
        if not body.notify_roles:
            raise ApiException(
                status_code=422,
                code="missing_notify_roles",
                message="Choose at least one role to notify for an inspection alert.",
                fields={"notify_roles": "Select Approver, Technician, or both."},
            )

    return asset, part


@router.get("")
def list_rules(
    q: str | None = None,
    asset_id: int | None = None,
    response: str | None = None,
    status: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(Rule).where(Rule.org_id == current_user.org_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(Rule.name.ilike(term))
    if asset_id is not None:
        stmt = stmt.where(Rule.asset_id == asset_id)
    if response in ("emergency", "workorder", "inspection"):
        stmt = stmt.where(Rule.response == response)
    if status == "enabled":
        stmt = stmt.where(Rule.is_enabled.is_(True))
    elif status == "disabled":
        stmt = stmt.where(Rule.is_enabled.is_(False))

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(Rule.updated_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return {
        "items": [_rule_to_out(db, r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", response_model=RuleOut, status_code=201)
def create_rule(
    body: RuleCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RuleOut:
    asset, _ = _validate_rule_payload(db, current_user.org_id, body)
    rule = Rule(
        org_id=current_user.org_id,
        asset_id=asset.id,
        type_part_id=body.type_part_id,
        name=body.name.strip(),
        response=body.response,
        match=body.match,
        sla_hours=(body.sla_hours or 4) if body.response == "emergency" else None,
        auto_approve_hours=(
            (body.auto_approve_hours or 24) if body.response == "workorder" else None
        ),
        notify_roles=list(body.notify_roles) if body.response == "inspection" else [],
        is_enabled=body.is_enabled,
        created_by=current_user.id,
    )
    db.add(rule)
    db.flush()

    for c in body.conditions:
        db.add(
            RuleCondition(
                rule_id=rule.id,
                metric_key=c.metric_key,
                operator=c.operator,
                value=float(c.value),
                value_to=float(c.value_to) if c.operator == "between" and c.value_to is not None else None,
                duration_seconds=c.duration_seconds,
            )
        )

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="rule",
        entity_id=rule.id,
        summary=f"Created rule '{rule.name}' on {asset.name}.",
    )
    db.commit()
    db.refresh(rule)
    return _rule_to_out(db, rule)


@router.get("/{rule_id}", response_model=RuleOut)
def get_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RuleOut:
    rule = db.scalar(
        select(Rule).where(Rule.id == rule_id, Rule.org_id == current_user.org_id)
    )
    if rule is None:
        raise ApiException(status_code=404, code="not_found", message="Rule not found.")
    return _rule_to_out(db, rule)


@router.put("/{rule_id}", response_model=RuleOut)
def update_rule(
    rule_id: int,
    body: RuleCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RuleOut:
    rule = db.scalar(
        select(Rule).where(Rule.id == rule_id, Rule.org_id == current_user.org_id)
    )
    if rule is None:
        raise ApiException(status_code=404, code="not_found", message="Rule not found.")

    asset, _ = _validate_rule_payload(db, current_user.org_id, body)
    rule.asset_id = asset.id
    rule.type_part_id = body.type_part_id
    rule.name = body.name.strip()
    rule.response = body.response
    rule.match = body.match
    rule.sla_hours = (body.sla_hours or 4) if body.response == "emergency" else None
    rule.auto_approve_hours = (
        (body.auto_approve_hours or 24) if body.response == "workorder" else None
    )
    rule.notify_roles = list(body.notify_roles) if body.response == "inspection" else []
    rule.is_enabled = body.is_enabled

    existing_conds = db.scalars(
        select(RuleCondition).where(RuleCondition.rule_id == rule.id)
    ).all()
    for old in existing_conds:
        db.delete(old)
    db.flush()

    for c in body.conditions:
        db.add(
            RuleCondition(
                rule_id=rule.id,
                metric_key=c.metric_key,
                operator=c.operator,
                value=float(c.value),
                value_to=float(c.value_to) if c.operator == "between" and c.value_to is not None else None,
                duration_seconds=c.duration_seconds,
            )
        )

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="rule",
        entity_id=rule.id,
        summary=f"Updated rule '{rule.name}' on {asset.name}.",
    )
    db.commit()
    db.refresh(rule)
    return _rule_to_out(db, rule)


@router.patch("/{rule_id}/enabled", response_model=RuleOut)
def set_rule_enabled(
    rule_id: int,
    body: RuleEnabledPatch,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RuleOut:
    rule = db.scalar(
        select(Rule).where(Rule.id == rule_id, Rule.org_id == current_user.org_id)
    )
    if rule is None:
        raise ApiException(status_code=404, code="not_found", message="Rule not found.")

    rule.is_enabled = body.is_enabled
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="rule",
        entity_id=rule.id,
        summary=f"{'Enabled' if rule.is_enabled else 'Disabled'} rule '{rule.name}'.",
    )
    db.commit()
    db.refresh(rule)
    return _rule_to_out(db, rule)


@router.post("/{rule_id}/duplicate", response_model=RuleOut, status_code=201)
def duplicate_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> RuleOut:
    orig = db.scalar(
        select(Rule).where(Rule.id == rule_id, Rule.org_id == current_user.org_id)
    )
    if orig is None:
        raise ApiException(status_code=404, code="not_found", message="Rule not found.")

    copy_rule = Rule(
        org_id=orig.org_id,
        asset_id=orig.asset_id,
        type_part_id=orig.type_part_id,
        name=f"{orig.name} (copy)",
        response=orig.response,
        match=orig.match,
        sla_hours=orig.sla_hours,
        auto_approve_hours=orig.auto_approve_hours,
        notify_roles=list(orig.notify_roles or []),
        is_enabled=orig.is_enabled,
        created_by=current_user.id,
    )
    db.add(copy_rule)
    db.flush()

    orig_conds = db.scalars(
        select(RuleCondition).where(RuleCondition.rule_id == orig.id).order_by(RuleCondition.id)
    ).all()
    for c in orig_conds:
        db.add(
            RuleCondition(
                rule_id=copy_rule.id,
                metric_key=c.metric_key,
                operator=c.operator,
                value=c.value,
                value_to=c.value_to,
                duration_seconds=c.duration_seconds,
            )
        )

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="rule",
        entity_id=copy_rule.id,
        summary=f"Duplicated rule '{orig.name}' as '{copy_rule.name}'.",
    )
    db.commit()
    db.refresh(copy_rule)
    return _rule_to_out(db, copy_rule)


@router.delete("/{rule_id}", status_code=204)
def delete_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> None:
    rule = db.scalar(
        select(Rule).where(Rule.id == rule_id, Rule.org_id == current_user.org_id)
    )
    if rule is None:
        raise ApiException(status_code=404, code="not_found", message="Rule not found.")

    name = rule.name
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="delete",
        entity="rule",
        entity_id=rule.id,
        summary=f"Deleted rule '{name}'.",
    )
    db.delete(rule)
    db.commit()
