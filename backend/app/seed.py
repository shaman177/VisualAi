from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.manifests_loader import load_all_manifests
from app.models import AssetType, Organization, Plan, Plant, TypeMetric, TypePart

SEED_PLANS = [
    {
        "name": "Starter",
        "max_users": 5,
        "max_assets": 5,
        "max_documents": 20,
        "max_storage_mb": 500,
        "is_active": True,
    },
    {
        "name": "Professional",
        "max_users": 25,
        "max_assets": 50,
        "max_documents": 200,
        "max_storage_mb": 5120,
        "is_active": True,
    },
    {
        "name": "Enterprise",
        "max_users": None,
        "max_assets": None,
        "max_documents": None,
        "max_storage_mb": None,
        "is_active": True,
    },
]


def seed_database(db: Session) -> None:
    plans_by_name: dict[str, Plan] = {}
    for p_data in SEED_PLANS:
        existing = db.scalar(select(Plan).where(Plan.name == p_data["name"]))
        if existing is None:
            plan = Plan(**p_data)
            db.add(plan)
            db.flush()
            plans_by_name[plan.name] = plan
        else:
            plans_by_name[existing.name] = existing

    starter = plans_by_name["Starter"]
    org = db.scalar(select(Organization).order_by(Organization.id))
    if org is None:
        org = Organization(name="Default Organization", plan_id=starter.id)
        db.add(org)
        db.flush()

    main_plant = db.scalar(
        select(Plant).where(Plant.org_id == org.id, Plant.code == "MAIN")
    )
    if main_plant is None:
        main_plant = Plant(
            org_id=org.id,
            name="Main plant",
            code="MAIN",
            location="Primary facility",
            is_active=True,
        )
        db.add(main_plant)
        db.flush()

    for manifest in load_all_manifests():
        existing_type = db.scalar(
            select(AssetType).where(
                AssetType.org_id == org.id,
                AssetType.model_key == manifest["model_key"],
            )
        )
        if existing_type is None:
            asset_type = AssetType(
                org_id=org.id,
                name=manifest["name"],
                code=manifest["code"],
                category=manifest["category"],
                description=manifest.get("description"),
                model_key=manifest["model_key"],
                is_active=True,
            )
            db.add(asset_type)
            db.flush()
        else:
            asset_type = existing_type

        existing_part_ids = {
            p.component_id
            for p in db.scalars(
                select(TypePart).where(TypePart.asset_type_id == asset_type.id)
            ).all()
        }
        for part_data in manifest.get("parts", []):
            if part_data["component_id"] not in existing_part_ids:
                db.add(
                    TypePart(
                        asset_type_id=asset_type.id,
                        component_id=part_data["component_id"],
                        label=part_data["label"],
                        parent_component_id=part_data.get("parent_component_id"),
                    )
                )

        existing_metric_keys = {
            m.key
            for m in db.scalars(
                select(TypeMetric).where(TypeMetric.asset_type_id == asset_type.id)
            ).all()
        }
        for metric_data in manifest.get("default_metrics", []):
            if metric_data["key"] not in existing_metric_keys:
                db.add(
                    TypeMetric(
                        asset_type_id=asset_type.id,
                        key=metric_data["key"],
                        label=metric_data["label"],
                        unit=metric_data["unit"],
                        min_value=float(metric_data["min_value"]),
                        max_value=float(metric_data["max_value"]),
                    )
                )

    db.commit()


def main() -> None:
    db = SessionLocal()
    try:
        seed_database(db)
        print("Database seeded successfully.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
