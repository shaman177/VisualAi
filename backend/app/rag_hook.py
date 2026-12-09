from datetime import datetime, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import WorkOrder


def summarize_part_history(db: Session, wo: WorkOrder) -> str:
    """Summarize previous closed work orders on the same asset/part."""
    stmt = (
        select(WorkOrder)
        .where(
            WorkOrder.org_id == wo.org_id,
            WorkOrder.asset_id == wo.asset_id,
            WorkOrder.status == "CLOSED",
            WorkOrder.id != wo.id,
        )
        .order_by(WorkOrder.closed_at.desc(), WorkOrder.id.desc())
        .limit(5)
    )
    prior = db.scalars(stmt).all()
    if not prior:
        return "No prior closed repairs recorded on this asset. Recommend standard OEM inspection checklist."
    lines = []
    for item in prior:
        dt = item.closed_at or item.updated_at or item.created_at
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        note = (item.repair_notes or item.description or "Resolved without notes").strip()
        lines.append(f"WO #{item.id} ({dt.strftime('%Y-%m-%d')}): {note[:140]}")
    return "Past breakdowns: " + " | ".join(lines)


def summarize_repair_compliance(db: Session, wo: WorkOrder) -> str:
    """Baseline compliance check for technician QA submission; enhanced by Phase E vision."""
    try:
        from app.rag_service import verify_repair_evidence

        return verify_repair_evidence(db, wo)
    except Exception:
        photos = len(wo.evidence_urls or [])
        notes_len = len((wo.repair_notes or "").strip())
        if photos > 0 and notes_len >= 10:
            return (
                f"Pre-check passed: {photos} evidence file(s) attached and technician repair log provided "
                f"({notes_len} chars). Ready for Approver QA sign-off."
            )
        if photos == 0:
            return "Pre-check advisory: No photo evidence uploaded; verify physical sign-off before closing."
        return "Pre-check advisory: Repair notes are brief; confirm lock-out/tag-out verification."


def auto_embed_closed_work_order(db: Session, wo: WorkOrder) -> None:
    """Hook called when an Approver closes a work order; Phase E indexes it into the 4-scope RAG KB."""
    try:
        from app.rag_service import index_closed_work_order

        index_closed_work_order(db, wo)
    except ImportError:
        # Phase E RAG module not yet installed; record timestamp cleanly
        if not wo.ai_summary:
            wo.ai_summary = f"Closed at {datetime.now(timezone.utc).isoformat()}."
