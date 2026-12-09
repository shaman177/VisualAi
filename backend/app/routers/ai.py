from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.errors import ApiException
from app.models import Asset, Document, Rule, TypePart, User, WorkOrder
from app.rag_service import answer_question, ingest_document_sync
from app.routers.documents import doc_to_out
from app.security import enforce_plant_scope, require_admin, require_any_role

router = APIRouter(tags=["ai"])


class ChatRequest(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    asset_id: int | None = None
    type_part_id: int | None = None
    asset_type_id: int | None = None
    plant_id: int | None = None


@router.post("/ai/chat")
def ai_rag_chat(
    body: ChatRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_role),
):
    eff_plant_id = body.plant_id
    if body.asset_id is not None:
        asset = db.scalar(
            select(Asset).where(Asset.id == body.asset_id, Asset.org_id == current_user.org_id)
        )
        if asset is None:
            raise ApiException(status_code=404, code="not_found", message="Asset not found.")
        enforce_plant_scope(current_user, asset.plant_id)
        eff_plant_id = asset.plant_id
    elif body.plant_id is not None:
        enforce_plant_scope(current_user, body.plant_id)
    elif current_user.role != "admin" and current_user.plant_id is not None:
        eff_plant_id = current_user.plant_id

    return answer_question(
        db,
        org_id=current_user.org_id,
        question=body.question,
        asset_id=body.asset_id,
        type_part_id=body.type_part_id,
        asset_type_id=body.asset_type_id,
        plant_id=eff_plant_id,
        role=current_user.role,
    )


@router.get("/ai/part-drawer")
def get_part_drawer_context(
    asset_id: int = Query(...),
    component_id: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_role),
):
    asset = db.scalar(
        select(Asset).where(Asset.id == asset_id, Asset.org_id == current_user.org_id)
    )
    if asset is None:
        raise ApiException(status_code=404, code="not_found", message="Asset not found.")
    enforce_plant_scope(current_user, asset.plant_id)

    part = (
        db.scalar(
            select(TypePart).where(
                TypePart.asset_type_id == asset.asset_type_id,
                TypePart.component_id == component_id,
            )
        )
        if component_id
        else None
    )

    rules = db.scalars(
        select(Rule).where(
            Rule.asset_id == asset.id,
            Rule.type_part_id == part.id if part else True,
        )
    ).all()

    docs = db.scalars(
        select(Document)
        .where(
            Document.org_id == asset.org_id,
            (Document.asset_id == asset.id)
            | (Document.plant_id == asset.plant_id)
            | (
                (Document.asset_type_id == asset.asset_type_id)
                & (
                    (Document.type_part_id == part.id) | Document.type_part_id.is_(None)
                    if part
                    else True
                )
            ),
        )
        .order_by(Document.uploaded_at.desc())
    ).all()

    closed_wos = db.scalars(
        select(WorkOrder)
        .where(
            WorkOrder.asset_id == asset.id,
            WorkOrder.status == "CLOSED",
            *(
                [WorkOrder.type_part_id == part.id]
                if part
                else []
            ),
        )
        .order_by(WorkOrder.closed_at.desc(), WorkOrder.id.desc())
        .limit(5)
    ).all()

    summary_q = f"Maintenance SOP, limits, and past faults for {part.label if part else asset.name}"
    rag_summary = answer_question(
        db,
        org_id=asset.org_id,
        question=summary_q,
        asset_id=asset.id,
        type_part_id=part.id if part else None,
        role=current_user.role,
    )

    return {
        "asset_id": asset.id,
        "asset_name": asset.name,
        "component_id": part.component_id if part else None,
        "type_part_id": part.id if part else None,
        "part_label": part.label if part else "Whole machine",
        "rules_count": len(rules),
        "documents": [doc_to_out(db, d).model_dump() for d in docs],
        "past_repairs": [
            {
                "id": w.id,
                "title": w.title,
                "repair_notes": w.repair_notes,
                "closed_at": w.closed_at,
            }
            for w in closed_wos
        ],
        "ai_summary": rag_summary,
    }


@router.post("/ai/reindex")
def reindex_knowledge_base(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    docs = db.scalars(select(Document).where(Document.org_id == current_user.org_id)).all()
    indexed_docs = 0
    total_chunks = 0
    for d in docs:
        chunks_created = ingest_document_sync(db, d)
        indexed_docs += 1
        total_chunks += chunks_created
    return {"documents_reindexed": indexed_docs, "chunks_created": total_chunks}
