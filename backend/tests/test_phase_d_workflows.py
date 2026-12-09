from fastapi.testclient import TestClient


def _create_role_client(
    admin_client: TestClient,
    *,
    full_name: str,
    email: str,
    password: str,
    role: str,
    plant_id: int | None,
) -> TestClient:
    created = admin_client.post(
        "/api/v1/users",
        json={
            "full_name": full_name,
            "email": email,
            "temporary_password": password,
            "role": role,
            "plant_id": plant_id,
        },
    )
    assert created.status_code == 201
    role_client = TestClient(admin_client.app)
    login = role_client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    chg = role_client.post(
        "/api/v1/auth/change-password",
        json={"current_password": password, "new_password": f"{password}9"},
    )
    assert chg.status_code == 200
    return role_client


def test_phase_d_tier1_tier2_tier3_lifecycles_and_plant_rbac(client: TestClient):
    # 1. Admin signup + setup two plants
    assert (
        client.post(
            "/api/v1/auth/signup",
            json={"full_name": "Admin", "email": "admin@example.com", "password": "Password123!"},
        ).status_code
        == 201
    )

    plant_a = client.post(
        "/api/v1/plants",
        json={"name": "Plant A", "code": "PLA", "location": "North"},
    ).json()
    plant_b = client.post(
        "/api/v1/plants",
        json={"name": "Plant B", "code": "PLB", "location": "South"},
    ).json()

    types = client.get("/api/v1/asset-types").json()["items"]
    pump_type = next(t for t in types if t["model_key"] == "chlf_12_20")
    pump_detail = client.get(f"/api/v1/asset-types/{pump_type['id']}").json()
    motor = next(p for p in pump_detail["parts"] if p["component_id"] == "electricMotor")
    casing = next(p for p in pump_detail["parts"] if p["component_id"] == "pumpCasing")
    plugs = next(p for p in pump_detail["parts"] if p["component_id"] == "portPlugs")

    asset_a = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": pump_type["id"],
            "plant_id": plant_a["id"],
            "name": "Pump A1",
            "tag": "PMP-A1",
        },
    ).json()
    asset_b = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": pump_type["id"],
            "plant_id": plant_b["id"],
            "name": "Pump B1",
            "tag": "PMP-B1",
        },
    ).json()

    # Rules on Asset A (all 3 tiers) and Asset B (Tier 1)
    r_emerg_a = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_a["id"],
            "type_part_id": motor["id"],
            "name": "Motor Hot",
            "response": "emergency",
            "match": "all",
            "sla_hours": 4,
            "is_enabled": True,
            "conditions": [{"metric_key": "pump_temperature", "operator": "gt", "value": 88.0, "duration_seconds": 0}],
        },
    ).json()
    r_warn_a = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_a["id"],
            "type_part_id": casing["id"],
            "name": "Casing Vib",
            "response": "workorder",
            "match": "all",
            "auto_approve_hours": 24,
            "is_enabled": True,
            "conditions": [{"metric_key": "vibration", "operator": "gt", "value": 5.5, "duration_seconds": 0}],
        },
    ).json()
    r_insp_a = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_a["id"],
            "type_part_id": plugs["id"],
            "name": "Low Flow Advisory",
            "response": "inspection",
            "match": "all",
            "notify_roles": ["technician", "approver"],
            "is_enabled": True,
            "conditions": [{"metric_key": "flow_rate", "operator": "lt", "value": 30.0, "duration_seconds": 0}],
        },
    )
    assert r_insp_a.status_code == 201
    r_insp_a = r_insp_a.json()
    r_emerg_b = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_b["id"],
            "type_part_id": motor["id"],
            "name": "Plant B Motor Hot",
            "response": "emergency",
            "match": "all",
            "sla_hours": 4,
            "is_enabled": True,
            "conditions": [{"metric_key": "pump_temperature", "operator": "gt", "value": 90.0, "duration_seconds": 0}],
        },
    ).json()

    # Create Plant A Approver and Plant A Technician
    approver_c = _create_role_client(
        client,
        full_name="App A",
        email="app_a@example.com",
        password="Password123!",
        role="approver",
        plant_id=plant_a["id"],
    )
    tech_c = _create_role_client(
        client,
        full_name="Tech A",
        email="tech_a@example.com",
        password="Password123!",
        role="technician",
        plant_id=plant_a["id"],
    )

    # Inject faults on Asset A (Tier 1, 2, 3) and Asset B (Tier 1)
    wo_t1_id = client.post(
        f"/api/v1/telemetry/assets/{asset_a['id']}/inject-fault",
        json={"rule_id": r_emerg_a["id"]},
    ).json()["work_orders_created"][0]["id"]
    wo_t2_id = client.post(
        f"/api/v1/telemetry/assets/{asset_a['id']}/inject-fault",
        json={"rule_id": r_warn_a["id"]},
    ).json()["work_orders_created"][0]["id"]
    alert_t3_id = client.post(
        f"/api/v1/telemetry/assets/{asset_a['id']}/inject-fault",
        json={"rule_id": r_insp_a["id"]},
    ).json()["alerts_created"][0]["id"]
    wo_b_id = client.post(
        f"/api/v1/telemetry/assets/{asset_b['id']}/inject-fault",
        json={"rule_id": r_emerg_b["id"]},
    ).json()["work_orders_created"][0]["id"]

    # Mutual RBAC & plant scope checks
    assert tech_c.get("/api/v1/approver/queues").status_code == 403
    assert approver_c.get("/api/v1/technician/workspace").status_code == 403
    assert tech_c.get(f"/api/v1/technician/work-orders/{wo_b_id}").status_code == 403
    assert approver_c.post(f"/api/v1/approver/work-orders/{wo_b_id}/hold", json={"hold_reason": "test"}).status_code == 403

    # --- TIER 1 FULL LIFECYCLE ---
    ws = tech_c.get("/api/v1/technician/workspace").json()
    assert any(w["id"] == wo_t1_id for w in ws["work_orders"])
    assert ws["work_orders"][0]["id"] == wo_t1_id  # Emergency sorted first
    assert any(a["id"] == alert_t3_id for a in ws["inspection_alerts"])

    detail = tech_c.get(f"/api/v1/technician/work-orders/{wo_t1_id}")
    assert detail.status_code == 200
    assert detail.json()["work_order"]["component_id"] == "electricMotor"

    assert tech_c.post(f"/api/v1/technician/work-orders/{wo_t1_id}/start").json()["status"] == "IN_PROGRESS"

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    qa_sub = tech_c.post(
        f"/api/v1/technician/work-orders/{wo_t1_id}/submit-qa",
        data={"repair_notes": "Replaced drive-end bearing and verified motor alignment."},
        files={"files": ("bearing_fix.png", png_bytes, "image/png")},
    )
    assert qa_sub.status_code == 200
    assert qa_sub.json()["status"] == "SUBMITTED_QA"
    ev_url = qa_sub.json()["evidence_urls"][0]

    # Approver downloads evidence photo and closes Tier 1 job
    ev_dl = approver_c.get(ev_url)
    assert ev_dl.status_code == 200
    assert ev_dl.content.startswith(b"\x89PNG")

    queues = approver_c.get("/api/v1/approver/queues").json()
    assert any(w["id"] == wo_t1_id for w in queues["qa_queue"])
    assert any(w["id"] == wo_t2_id for w in queues["pending_approval"])

    closed_t1 = approver_c.post(
        f"/api/v1/approver/work-orders/{wo_t1_id}/qa-close",
        json={"notes": "Vibration back under 2.0 mm/s"},
    )
    assert closed_t1.status_code == 200
    assert closed_t1.json()["status"] == "CLOSED"

    # --- TIER 2 FULL LIFECYCLE (APPROVE -> SUBMIT -> HOLD -> RE-SUBMIT -> CLOSE) ---
    assert approver_c.post(f"/api/v1/approver/work-orders/{wo_t2_id}/approve").json()["status"] == "OPEN"
    assert (
        tech_c.post(
            f"/api/v1/technician/work-orders/{wo_t2_id}/submit-qa",
            data={"repair_notes": "Torqued casing bolts."},
        ).json()["status"]
        == "SUBMITTED_QA"
    )
    # Empty hold reason rejected
    assert (
        approver_c.post(
            f"/api/v1/approver/work-orders/{wo_t2_id}/hold",
            json={"hold_reason": ""},
        ).status_code
        == 422
    )
    held = approver_c.post(
        f"/api/v1/approver/work-orders/{wo_t2_id}/hold",
        json={"hold_reason": "Attach torque wrench calibration photo."},
    )
    assert held.status_code == 200
    assert held.json()["status"] == "ON_HOLD"

    # Technician re-submits -> Approver closes
    assert (
        tech_c.post(
            f"/api/v1/technician/work-orders/{wo_t2_id}/submit-qa",
            data={"repair_notes": "Re-torqued to 45 Nm and attached calibration photo."},
            files={"files": ("torque.png", png_bytes, "image/png")},
        ).json()["status"]
        == "SUBMITTED_QA"
    )
    assert (
        approver_c.post(f"/api/v1/approver/work-orders/{wo_t2_id}/qa-close").json()["status"]
        == "CLOSED"
    )

    # --- TIER 3 LIFECYCLE ---
    raised = tech_c.post(f"/api/v1/alerts/{alert_t3_id}/raise-work-order")
    assert raised.status_code == 201
    wo_t3_id = raised.json()["work_order_id"]
    assert (
        tech_c.post(
            f"/api/v1/technician/work-orders/{wo_t3_id}/submit-qa",
            data={"repair_notes": "Cleaned inlet screen and verified normal flow."},
        ).json()["status"]
        == "SUBMITTED_QA"
    )
    assert (
        approver_c.post(f"/api/v1/approver/work-orders/{wo_t3_id}/qa-close").json()["status"]
        == "CLOSED"
    )

    # History & read-only asset workings endpoints return populated items
    assert approver_c.get("/api/v1/approver/history").json()["total"] == 3
    assert tech_c.get("/api/v1/technician/history").json()["total"] == 3
    assert approver_c.get(f"/api/v1/approver/assets/{asset_a['id']}").status_code == 200
    assert (
        len(tech_c.get(f"/api/v1/technician/assets/{asset_a['id']}").json()["repair_history"])
        == 3
    )
