from datetime import timedelta
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.database import get_db
from app.main import app
from app.models import Asset, WorkOrder, utcnow
from app.telemetry_engine import (
    run_escalation_tick,
    set_custom_replay_rows,
    step_asset_telemetry,
)


def _signup_admin(client: TestClient) -> dict:
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Admin User",
            "email": "admin@example.com",
            "password": "Password123!",
        },
    )
    assert res.status_code == 201
    return res.json()


def _setup_asset_with_three_tier_rules(client: TestClient):
    _signup_admin(client)
    plant = client.post(
        "/api/v1/plants",
        json={"name": "Plant Alpha", "code": "ALPHA", "location": "Sector 1"},
    ).json()

    types = client.get("/api/v1/asset-types").json()["items"]
    pump_type = next(t for t in types if t["model_key"] == "chlf_12_20")
    pump_detail = client.get(f"/api/v1/asset-types/{pump_type['id']}").json()
    motor_part = next(p for p in pump_detail["parts"] if p["component_id"] == "electricMotor")
    casing_part = next(p for p in pump_detail["parts"] if p["component_id"] == "pumpCasing")
    plugs_part = next(p for p in pump_detail["parts"] if p["component_id"] == "portPlugs")

    asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": pump_type["id"],
            "plant_id": plant["id"],
            "name": "Booster Pump C1",
            "tag": "PUMP-C1",
        },
    ).json()

    # Tier 1: Emergency (4h SLA) on electricMotor
    r1 = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset["id"],
            "type_part_id": motor_part["id"],
            "name": "Motor Overheat Emergency",
            "response": "emergency",
            "match": "all",
            "is_enabled": True,
            "sla_hours": 4,
            "notify_roles": ["technician"],
            "conditions": [
                {"metric_key": "pump_temperature", "operator": "gt", "value": 90.0, "duration_seconds": 60}
            ],
        },
    )
    assert r1.status_code == 201

    # Tier 2: Warning (24h auto-approve) on pumpCasing
    r2 = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset["id"],
            "type_part_id": casing_part["id"],
            "name": "Casing High Vibration Warning",
            "response": "workorder",
            "match": "all",
            "is_enabled": True,
            "auto_approve_hours": 24,
            "notify_roles": ["approver"],
            "conditions": [
                {"metric_key": "vibration", "operator": "gte", "value": 5.0, "duration_seconds": 60}
            ],
        },
    )
    assert r2.status_code == 201

    # Tier 3: Inspection alert only on portPlugs
    r3 = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset["id"],
            "type_part_id": plugs_part["id"],
            "name": "Seal Port Flow Advisory",
            "response": "inspection",
            "match": "all",
            "is_enabled": True,
            "notify_roles": ["technician", "approver"],
            "conditions": [
                {"metric_key": "flow_rate", "operator": "lt", "value": 40.0, "duration_seconds": 0}
            ],
        },
    )
    assert r3.status_code == 201

    return asset, [r1.json(), r2.json(), r3.json()], [motor_part, casing_part, plugs_part]


def test_phase_c_three_tier_fault_injection_dedup_and_fast_forward(client: TestClient):
    asset, rules, _parts = _setup_asset_with_three_tier_rules(client)
    asset_id = asset["id"]
    r_emerg, r_warn, r_insp = rules

    # 1. Step CSV replay once and verify telemetry point recorded
    step_res = client.post(f"/api/v1/telemetry/assets/{asset_id}/step")
    assert step_res.status_code == 200
    assert "point" in step_res.json()

    # 2. Inject Tier 1 Emergency fault -> creates Alert + OPEN WorkOrder with sla_deadline (~4h)
    inj1 = client.post(
        f"/api/v1/telemetry/assets/{asset_id}/inject-fault",
        json={"rule_id": r_emerg["id"]},
    )
    assert inj1.status_code == 200
    d1 = inj1.json()
    assert len(d1["alerts_created"]) == 1
    assert d1["alerts_created"][0]["tier"] == "EMERGENCY_4H"
    assert len(d1["work_orders_created"]) == 1
    assert d1["work_orders_created"][0]["tier"] == "EMERGENCY_4H"
    assert d1["work_orders_created"][0]["status"] == "OPEN"

    # 3. De-duplication: injecting the exact same Tier 1 fault again must NOT create a duplicate WO or alert
    inj1_dup = client.post(
        f"/api/v1/telemetry/assets/{asset_id}/inject-fault",
        json={"rule_id": r_emerg["id"]},
    )
    assert inj1_dup.status_code == 200
    assert inj1_dup.json()["alerts_created"] == []
    assert inj1_dup.json()["work_orders_created"] == []

    # 4. Inject Tier 2 Warning fault -> creates Alert + PENDING_APPROVAL WorkOrder
    inj2 = client.post(
        f"/api/v1/telemetry/assets/{asset_id}/inject-fault",
        json={"rule_id": r_warn["id"]},
    )
    assert inj2.status_code == 200
    d2 = inj2.json()
    assert len(d2["alerts_created"]) == 1
    assert d2["alerts_created"][0]["tier"] == "WARNING_24H_AUTO"
    assert len(d2["work_orders_created"]) == 1
    assert d2["work_orders_created"][0]["status"] == "PENDING_APPROVAL"
    tier2_wo_id = d2["work_orders_created"][0]["id"]

    # 5. Fast-forward 25 hours -> un-actioned Tier 2 WO auto-approves (AUTO_APPROVED) idempotently
    ff = client.post("/api/v1/telemetry/fast-forward", json={"hours": 25})
    assert ff.status_code == 200
    assert tier2_wo_id in ff.json()["auto_approved_ids"]

    # Calling fast-forward again does NOT re-approve the already AUTO_APPROVED WO
    ff2 = client.post("/api/v1/telemetry/fast-forward", json={"hours": 1})
    assert ff2.status_code == 200
    assert tier2_wo_id not in ff2.json()["auto_approved_ids"]

    # 6. Inject Tier 3 Inspection fault -> creates Alert ONLY, no automatic WorkOrder
    inj3 = client.post(
        f"/api/v1/telemetry/assets/{asset_id}/inject-fault",
        json={"rule_id": r_insp["id"]},
    )
    assert inj3.status_code == 200
    d3 = inj3.json()
    assert len(d3["alerts_created"]) == 1
    assert d3["alerts_created"][0]["tier"] == "INSPECTION_ALERT"
    assert d3["work_orders_created"] == []

    insp_alert_id = d3["alerts_created"][0]["id"]
    # Manual Raise Work Order from Tier 3 alert
    raise_res = client.post(f"/api/v1/alerts/{insp_alert_id}/raise-work-order")
    assert raise_res.status_code == 201
    assert raise_res.json()["status"] == "OPEN"
    assert raise_res.json()["already_exists"] is False

    # Re-raising on same alert returns existing WO without duplicating
    raise_dup = client.post(f"/api/v1/alerts/{insp_alert_id}/raise-work-order")
    assert raise_dup.status_code == 201
    assert raise_dup.json()["already_exists"] is True

    # Telemetry snapshot includes all 3 faulty component_ids
    tel = client.get(f"/api/v1/telemetry/assets/{asset_id}").json()
    assert set(tel["fault_component_ids"]) >= {"electricMotor", "pumpCasing", "portPlugs"}


def test_phase_c_csv_upload_and_duration_window_evaluation(client: TestClient):
    asset, _rules, _parts = _setup_asset_with_three_tier_rules(client)
    asset_id = asset["id"]

    # Upload custom CSV telemetry where vibration stays >= 5.0 across steps
    csv_body = (
        "pump_temperature,vibration,flow_rate\n"
        "55.0,6.2,60.0\n"
        "56.0,6.5,60.0\n"
    )
    up = client.post(
        f"/api/v1/telemetry/assets/{asset_id}/upload",
        files={"file": ("custom.csv", csv_body.encode("utf-8"), "text/csv")},
    )
    assert up.status_code == 200
    assert up.json()["rows_loaded"] == 2

    db_gen = app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        db_asset = db.scalar(select(Asset).where(Asset.id == asset_id))
        assert db_asset is not None
        t0 = utcnow() - timedelta(seconds=90)
        # First point at t0 -> duration 60s not yet met, so no Tier 2 alert yet
        _, out1 = step_asset_telemetry(db, db_asset, ts_override=t0)
        assert [a for a in out1["alerts"] if a.tier == "WARNING_24H_AUTO"] == []

        # Second point at t0 + 70s -> duration >= 60s met! Tier 2 WO must trigger
        _, out2 = step_asset_telemetry(db, db_asset, ts_override=t0 + timedelta(seconds=70))
        warn_wos = [w for w in out2["work_orders"] if w.tier == "WARNING_24H_AUTO"]
        assert len(warn_wos) == 1

        # Verify run_escalation_tick idempotency directly
        wo = db.scalar(select(WorkOrder).where(WorkOrder.id == warn_wos[0].id))
        assert wo is not None
        assert run_escalation_tick(db, now=t0 + timedelta(hours=26)) == [wo]
        assert wo.status == "AUTO_APPROVED"
    finally:
        set_custom_replay_rows(asset_id, [])
        try:
            next(db_gen)
        except StopIteration:
            pass
