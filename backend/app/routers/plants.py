from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.database import get_db
from app.errors import ApiException
from app.models import Asset, Document, Plant, Rule, User
from app.routers.assets import _asset_to_out
from app.routers.documents import doc_to_out
from app.schemas import PlantCreateUpdate, PlantDetailOut, PlantOut
from app.security import require_admin

router = APIRouter(prefix="/plants", tags=["plants"])


def _plant_to_out(db: Session, plant: Plant) -> PlantOut:
    count = int(
        db.scalar(select(func.count(Asset.id)).where(Asset.plant_id == plant.id)) or 0
    )
    docs_count = int(
        db.scalar(select(func.count(Document.id)).where(Document.plant_id == plant.id)) or 0
    )
    return PlantOut(
        id=plant.id,
        org_id=plant.org_id,
        name=plant.name,
        code=plant.code,
        location=plant.location,
        is_active=plant.is_active,
        asset_count=count,
        documents_count=docs_count,
    )


@router.get("")
def list_plants(
    q: str | None = None,
    status: str | None = None,
    sort: str = "name",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    stmt = select(Plant).where(Plant.org_id == current_user.org_id)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Plant.name.ilike(term),
                Plant.code.ilike(term),
                Plant.location.ilike(term),
            )
        )
    if status == "active":
        stmt = stmt.where(Plant.is_active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(Plant.is_active.is_(False))

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    order_col = Plant.code.asc() if sort == "code" else Plant.name.asc()
    rows = db.scalars(
        stmt.order_by(order_col).offset((page - 1) * page_size).limit(page_size)
    ).all()

    return {
        "items": [_plant_to_out(db, p) for p in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("", response_model=PlantOut, status_code=201)
def create_plant(
    body: PlantCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantOut:
    code = body.code.strip().upper()
    if db.scalar(
        select(Plant).where(Plant.org_id == current_user.org_id, Plant.code == code)
    ) is not None:
        raise ApiException(
            status_code=409,
            code="duplicate_code",
            message="A plant with this code already exists.",
            fields={"code": "Plant code must be unique."},
        )

    plant = Plant(
        org_id=current_user.org_id,
        name=body.name.strip(),
        code=code,
        location=body.location.strip() if body.location else None,
        is_active=True,
    )
    db.add(plant)
    db.flush()
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="create",
        entity="plant",
        entity_id=plant.id,
        summary=f"Added plant {plant.name} ({plant.code}).",
    )
    db.commit()
    db.refresh(plant)
    return _plant_to_out(db, plant)


@router.get("/{plant_id}", response_model=PlantDetailOut)
def get_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantDetailOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    summary = _plant_to_out(db, plant)
    assets = db.scalars(
        select(Asset).where(Asset.plant_id == plant.id).order_by(Asset.name.asc())
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.plant_id == plant.id)
        .order_by(Document.uploaded_at.desc())
    ).all()

    asset_ids = [a.id for a in assets]
    rules_summary = {"emergency": 0, "workorder": 0, "inspection": 0}
    if asset_ids:
        rules = db.scalars(select(Rule).where(Rule.asset_id.in_(asset_ids))).all()
        for r in rules:
            if r.response in rules_summary:
                rules_summary[r.response] += 1

    return PlantDetailOut(
        **summary.model_dump(),
        documents=[doc_to_out(db, d) for d in docs],
        assets=[_asset_to_out(db, a) for a in assets],
        rules_summary=rules_summary,
    )


@router.patch("/{plant_id}", response_model=PlantOut)
def update_plant(
    plant_id: int,
    body: PlantCreateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    code = body.code.strip().upper()
    dup = db.scalar(
        select(Plant).where(
            Plant.org_id == current_user.org_id,
            Plant.code == code,
            Plant.id != plant_id,
        )
    )
    if dup is not None:
        raise ApiException(
            status_code=409,
            code="duplicate_code",
            message="Another plant already uses this code.",
            fields={"code": "Plant code must be unique."},
        )

    plant.name = body.name.strip()
    plant.code = code
    plant.location = body.location.strip() if body.location else None

    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="update",
        entity="plant",
        entity_id=plant.id,
        summary=f"Updated plant {plant.name} ({plant.code}).",
    )
    db.commit()
    db.refresh(plant)
    return _plant_to_out(db, plant)


@router.get("/{plant_id}", response_model=PlantDetailOut)
def get_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantDetailOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    summary = _plant_to_out(db, plant)
    assets = db.scalars(
        select(Asset).where(Asset.plant_id == plant.id).order_by(Asset.name.asc())
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.plant_id == plant.id)
        .order_by(Document.uploaded_at.desc())
    ).all()

    asset_ids = [a.id for a in assets]
    rules_summary = {"emergency": 0, "workorder": 0, "inspection": 0}
    if asset_ids:
        rules = db.scalars(select(Rule).where(Rule.asset_id.in_(asset_ids))).all()
        for r in rules:
            if r.response in rules_summary:
                rules_summary[r.response] += 1

    return PlantDetailOut(
        **summary.model_dump(),
        documents=[doc_to_out(db, d) for d in docs],
        assets=[_asset_to_out(db, a) for a in assets],
        rules_summary=rules_summary,
    )


@router.post("/{plant_id}/deactivate", response_model=PlantOut)
def deactivate_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    plant.is_active = False
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="deactivate",
        entity="plant",
        entity_id=plant.id,
        summary=f"Deactivated plant {plant.name} ({plant.code}).",
    )
    db.commit()
    db.refresh(plant)
    return _plant_to_out(db, plant)


@router.get("/{plant_id}", response_model=PlantDetailOut)
def get_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantDetailOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    summary = _plant_to_out(db, plant)
    assets = db.scalars(
        select(Asset).where(Asset.plant_id == plant.id).order_by(Asset.name.asc())
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.plant_id == plant.id)
        .order_by(Document.uploaded_at.desc())
    ).all()

    asset_ids = [a.id for a in assets]
    rules_summary = {"emergency": 0, "workorder": 0, "inspection": 0}
    if asset_ids:
        rules = db.scalars(select(Rule).where(Rule.asset_id.in_(asset_ids))).all()
        for r in rules:
            if r.response in rules_summary:
                rules_summary[r.response] += 1

    return PlantDetailOut(
        **summary.model_dump(),
        documents=[doc_to_out(db, d) for d in docs],
        assets=[_asset_to_out(db, a) for a in assets],
        rules_summary=rules_summary,
    )


@router.post("/{plant_id}/reactivate", response_model=PlantOut)
def reactivate_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    plant.is_active = True
    write_audit(
        db,
        org_id=current_user.org_id,
        user_id=current_user.id,
        action="reactivate",
        entity="plant",
        entity_id=plant.id,
        summary=f"Reactivated plant {plant.name} ({plant.code}).",
    )
    db.commit()
    db.refresh(plant)
    return _plant_to_out(db, plant)


@router.get("/{plant_id}", response_model=PlantDetailOut)
def get_plant(
    plant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
) -> PlantDetailOut:
    plant = db.scalar(
        select(Plant).where(Plant.id == plant_id, Plant.org_id == current_user.org_id)
    )
    if plant is None:
        raise ApiException(status_code=404, code="not_found", message="Plant not found.")

    summary = _plant_to_out(db, plant)
    assets = db.scalars(
        select(Asset).where(Asset.plant_id == plant.id).order_by(Asset.name.asc())
    ).all()
    docs = db.scalars(
        select(Document)
        .where(Document.plant_id == plant.id)
        .order_by(Document.uploaded_at.desc())
    ).all()

    asset_ids = [a.id for a in assets]
    rules_summary = {"emergency": 0, "workorder": 0, "inspection": 0}
    if asset_ids:
        rules = db.scalars(select(Rule).where(Rule.asset_id.in_(asset_ids))).all()
        for r in rules:
            if r.response in rules_summary:
                rules_summary[r.response] += 1

    return PlantDetailOut(
        **summary.model_dump(),
        documents=[doc_to_out(db, d) for d in docs],
        assets=[_asset_to_out(db, a) for a in assets],
        rules_summary=rules_summary,
    )
