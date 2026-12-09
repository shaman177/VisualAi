from sqlalchemy.orm import Session
from app.models import AuditLog


def write_audit(
    db: Session,
    *,
    org_id: int,
    user_id: int | None,
    action: str,
    entity: str,
    entity_id: int | None,
    summary: str,
    plant_id: int | None = None,
    details_json: dict | None = None,
) -> AuditLog:
    entry = AuditLog(
        org_id=org_id,
        plant_id=plant_id,
        user_id=user_id,
        action=action,
        entity=entity,
        entity_id=entity_id,
        summary=summary,
        details_json=details_json,
    )
    db.add(entry)
    return entry
