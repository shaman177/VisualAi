import argparse
from pathlib import Path
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import SessionLocal
from app.manifests_loader import load_all_manifests
from app.models import (
    Asset,
    AssetType,
    Document,
    Organization,
    Plan,
    Plant,
    Rule,
    RuleCondition,
    TypeMetric,
    TypePart,
    User,
)
from app.rag_service import ingest_document_sync
from app.security import hash_password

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
                source_type=manifest.get("source_type", "CAD_STEP"),
                model_url=manifest.get("model_url"),
                manifest_json=manifest,
                is_active=True,
            )
            db.add(asset_type)
            db.flush()
        else:
            asset_type = existing_type
            asset_type.source_type = manifest.get("source_type", asset_type.source_type)
            if manifest.get("model_url") is not None:
                asset_type.model_url = manifest.get("model_url")
            asset_type.manifest_json = manifest

        existing_parts_by_id = {
            p.component_id: p
            for p in db.scalars(
                select(TypePart).where(TypePart.asset_type_id == asset_type.id)
            ).all()
        }
        for part_data in manifest.get("parts", []):
            ev = [float(x) for x in part_data.get("explode_vector", [0.0, 0.0, 0.0])]
            existing_part = existing_parts_by_id.get(part_data["component_id"])
            if existing_part is None:
                db.add(
                    TypePart(
                        asset_type_id=asset_type.id,
                        component_id=part_data["component_id"],
                        label=part_data["label"],
                        parent_component_id=part_data.get("parent_component_id"),
                        explode_vector=ev,
                    )
                )
            elif not existing_part.explode_vector or existing_part.explode_vector == [0.0, 0.0, 0.0]:
                existing_part.explode_vector = ev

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


def seed_demo_data(db: Session) -> None:
    """Idempotently seed demo users, plants, all 3 machine assets (incl. NIS), and 3-tier rules."""
    seed_database(db)
    org = db.scalar(select(Organization).order_by(Organization.id))
    assert org is not None

    # Ensure Professional plan so demo assets & users fit comfortably
    pro = db.scalar(select(Plan).where(Plan.name == "Professional"))
    if pro is not None and org.plan_id != pro.id:
        org.plan_id = pro.id

    main_plant = db.scalar(select(Plant).where(Plant.org_id == org.id, Plant.code == "MAIN"))
    assert main_plant is not None

    plant_b = db.scalar(select(Plant).where(Plant.org_id == org.id, Plant.code == "PLANT-B"))
    if plant_b is None:
        plant_b = Plant(
            org_id=org.id,
            name="Plant B — Bottling",
            code="PLANT-B",
            location="South Packaging Wing",
            is_active=True,
        )
        db.add(plant_b)
        db.flush()

    demo_users = [
        ("admin@plantguard.io", "Shaman Krishna", "admin", None, "Admin123!"),
        ("approver@plantguard.io", "Priya Approver", "approver", main_plant.id, "Approver123!"),
        ("tech@plantguard.io", "Rohan Technician", "technician", main_plant.id, "Tech123!"),
    ]
    for email, name, role, pid, pw in demo_users:
        legacy_email = email.replace("@plantguard.io", "@plantguard.local")
        legacy = db.scalar(select(User).where(User.email == legacy_email))
        if legacy is not None and db.scalar(select(User).where(User.email == email)) is None:
            legacy.email = email
            legacy.password_hash = hash_password(pw)
            legacy.must_change_password = False
            legacy.is_active = True
            continue
        if db.scalar(select(User).where(User.email == email)) is None:
            db.add(
                User(
                    org_id=org.id,
                    plant_id=pid,
                    email=email,
                    full_name=name,
                    password_hash=hash_password(pw),
                    role=role,
                    is_active=True,
                    must_change_password=False,
                )
            )
    db.flush()

    types_by_key = {
        at.model_key: at
        for at in db.scalars(select(AssetType).where(AssetType.org_id == org.id)).all()
    }

    demo_assets = [
        (
            "fanel_mikser",
            main_plant.id,
            "Mixer Line 2",
            "MACHINE2034",
            "FM-2024-034",
            "Synthetic demo asset: primary sanitary hopper mixer.",
        ),
        (
            "chlf_12_20",
            main_plant.id,
            "Booster Pump 1",
            "PUMP-1",
            "CHLF-2024-101",
            "Synthetic demo asset: multistage centrifugal booster pump.",
        ),
        (
            "nis_50_32_160",
            main_plant.id,
            "Transfer Pump NIS-01",
            "NIS-01",
            "NIS-2025-055",
            "Synthetic demo asset: NIS(F)50-32-160 (0.55) end-suction transfer pump.",
        ),
    ]

    assets_by_tag: dict[str, Asset] = {}
    for mkey, pid, name, tag, serial, notes in demo_assets:
        at = types_by_key.get(mkey)
        if at is None:
            continue
        existing = db.scalar(select(Asset).where(Asset.org_id == org.id, Asset.tag == tag))
        if existing is None:
            existing = Asset(
                org_id=org.id,
                asset_type_id=at.id,
                plant_id=pid,
                name=name,
                tag=tag,
                serial_no=serial,
                status="active",
                notes=notes,
            )
            db.add(existing)
            db.flush()
        assets_by_tag[tag] = existing

    def _ensure_rule(
        asset: Asset,
        part_comp_id: str | None,
        rule_name: str,
        response: str,
        metric_key: str,
        op: str,
        val: float,
        duration_s: int,
        sla_h: int | None = None,
        auto_h: int | None = None,
        notify: list[str] | None = None,
    ) -> None:
        existing_r = db.scalar(
            select(Rule).where(Rule.asset_id == asset.id, Rule.name == rule_name)
        )
        if existing_r is not None:
            return
        part_id = None
        if part_comp_id:
            part = db.scalar(
                select(TypePart).where(
                    TypePart.asset_type_id == asset.asset_type_id,
                    TypePart.component_id == part_comp_id,
                )
            )
            part_id = part.id if part else None
        r = Rule(
            org_id=org.id,
            asset_id=asset.id,
            type_part_id=part_id,
            name=rule_name,
            response=response,
            match="all",
            sla_hours=sla_h,
            auto_approve_hours=auto_h,
            notify_roles=notify or [],
            is_enabled=True,
        )
        db.add(r)
        db.flush()
        db.add(
            RuleCondition(
                rule_id=r.id,
                metric_key=metric_key,
                operator=op,
                value=val,
                duration_seconds=duration_s,
            )
        )

    if "PUMP-1" in assets_by_tag:
        p1 = assets_by_tag["PUMP-1"]
        _ensure_rule(
            p1,
            "electricMotor",
            "Motor Winding Overheat (Emergency)",
            "emergency",
            "pump_temperature",
            "gt",
            85.0,
            60,
            sla_h=4,
        )
        _ensure_rule(
            p1,
            "pumpCasing",
            "Casing High Vibration (Work Order)",
            "workorder",
            "vibration",
            "gt",
            7.5,
            120,
            auto_h=24,
        )
        _ensure_rule(
            p1,
            "portPlugs",
            "Port Plug Pressure Drop (Inspection)",
            "inspection",
            "discharge_pressure",
            "lt",
            2.5,
            60,
            notify=["technician", "approver"],
        )

    if "NIS-01" in assets_by_tag:
        nis = assets_by_tag["NIS-01"]
        _ensure_rule(
            nis,
            "electricMotor",
            "NIS Motor Overcurrent (Emergency)",
            "emergency",
            "motor_current",
            "gt",
            14.0,
            30,
            sla_h=4,
        )
        _ensure_rule(
            nis,
            "adapterBracket",
            "Lantern Bracket Vibration (Work Order)",
            "workorder",
            "vibration",
            "gt",
            6.5,
            60,
            auto_h=24,
        )

    if "MACHINE2034" in assets_by_tag:
        fm = assets_by_tag["MACHINE2034"]
        _ensure_rule(
            fm,
            "leftPumpUnit",
            "Left Pump Overtemp (Emergency)",
            "emergency",
            "pump_temperature",
            "gt",
            82.0,
            60,
            sla_h=4,
        )
        _ensure_rule(
            fm,
            "hopperAndTray",
            "Low Hopper Level Advisory",
            "inspection",
            "hopper_level",
            "lt",
            15.0,
            60,
            notify=["technician"],
        )

    # Seed realistic synthetic RAG documents across all 4 scopes
    kb_dir = Path(get_settings().STORAGE_DIR) / "demo_kb"
    kb_dir.mkdir(parents=True, exist_ok=True)
    chlf_at = types_by_key.get("chlf_12_20")
    nis_at = types_by_key.get("nis_50_32_160")
    chlf_motor = (
        db.scalar(
            select(TypePart).where(
                TypePart.asset_type_id == chlf_at.id, TypePart.component_id == "electricMotor"
            )
        )
        if chlf_at
        else None
    )
    pump_1 = assets_by_tag.get("PUMP-1")

    synthetic_docs = [
        (
            "Main Plant Lockout-Tagout & Safety SOP (Synthetic)",
            "sop",
            "plant_main_loto.md",
            {"plant_id": main_plant.id},
            (
                "# Main Plant Lockout-Tagout (LOTO) & Safety SOP\n\n"
                "## Mandatory Isolation Before Pump or Mixer Service\n"
                "Before opening any motor terminal box or coupling guard, isolate the 415V feeder breaker, "
                "apply personal padlock LOTO-PL1, and verify zero energy (< 2 V) at load terminals.\n\n"
                "| Tier | Response Window | Approver Sign-off |\n"
                "|---|---|---|\n"
                "| EMERGENCY_4H | 4 hours max | Post-repair QA with photo evidence |\n"
                "| WARNING_24H_AUTO | 24 hours auto-approve | Pre-work approve or dismiss |\n"
                "| INSPECTION_ALERT | Advisory inspection | Technician raises WO if confirmed |\n"
            ),
        ),
        (
            "CHLF(T)12-20 Electric Motor & Bearing Manual (Synthetic)",
            "manual",
            "chlf_motor_manual.md",
            {"asset_type_id": chlf_at.id, "type_part_id": chlf_motor.id} if chlf_at and chlf_motor else None,
            (
                "# CHLF(T)12-20 Electric Motor Service Manual\n\n"
                "## Drive-End Bearing & Temperature Fault E-401\n"
                "Bearing code SKF-6205-2Z should operate between 45 C and 72 C. "
                "Fault E-401 indicates winding or drive-end bearing overheating above 85 C.\n\n"
                "| Metric | Normal Range | Alarm Limit |\n"
                "|---|---|---|\n"
                "| pump_temperature | 40 - 72 C | > 85 C (Emergency 4h SLA) |\n"
                "| motor_current | 4.5 - 11.5 A | > 13.0 A |\n\n"
                "### Corrective Procedure\n"
                "Inspect cooling fan shroud for blockage, measure insulation resistance (> 100 MOhm at 500V DC), "
                "and re-grease drive bearing with Polyrex EM grease.\n"
            ),
        ),
        (
            "NIS(F)50-32-160 Coupling & Vibration Guide (Synthetic)",
            "datasheet",
            "nis_alignment_guide.md",
            {"asset_type_id": nis_at.id} if nis_at else None,
            (
                "# NIS(F)50-32-160 End-Suction Pump Alignment Datasheet\n\n"
                "## Lantern Bracket & Shaft Alignment Tolerances\n"
                "Fault V-204 occurs when RMS casing vibration exceeds 6.5 mm/s due to angular misalignment "
                "or loose M12 baseplate anchor bolts.\n"
                "Maximum radial runout at the adapter bracket coupling is 0.05 mm; tighten M12 baseplate bolts to 48 Nm.\n"
            ),
        ),
        (
            "PUMP-1 Historical Mechanical Seal Commissioning Log (Synthetic)",
            "other",
            "pump1_seal_history.md",
            {"asset_id": pump_1.id} if pump_1 else None,
            (
                "# PUMP-1 Machine Commissioning & Seal Log\n\n"
                "## Replacement Seal Cartridge Specification\n"
                "Booster Pump 1 (PUMP-1) uses silicon-carbide mechanical seal kit GRUNDFOS-CR12-SIC (16 mm shaft). "
                "During Q1 commissioning, discharge pressure stabilized at 6.4 bar at 185 L/min flow rate.\n"
            ),
        ),
    ]

    for title, kind, fname, scope_kwargs, content in synthetic_docs:
        if not scope_kwargs:
            continue
        existing_doc = db.scalar(
            select(Document).where(Document.org_id == org.id, Document.file_name == fname)
        )
        if existing_doc is None:
            fpath = kb_dir / fname
            fpath.write_text(content, encoding="utf-8")
            doc = Document(
                org_id=org.id,
                title=title,
                kind=kind,
                file_name=fname,
                file_path=str(fpath),
                size_bytes=len(content.encode("utf-8")),
                status="pending",
                revision="1.0",
                approval_status="approved",
                provenance="synthetic",
                **scope_kwargs,
            )
            db.add(doc)
            db.flush()
            ingest_document_sync(db, doc)

    db.commit()


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed PlantGuard CMMS database")
    parser.add_argument("--demo", action="store_true", help="Include synthetic demo users, assets, and rules")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        if args.demo:
            seed_demo_data(db)
            print("Database seeded with synthetic demo data successfully.")
        else:
            seed_database(db)
            print("Database seeded successfully.")
    finally:
        db.close()


if __name__ == "__main__":
    main()
