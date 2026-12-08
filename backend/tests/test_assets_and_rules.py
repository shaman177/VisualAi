from fastapi.testclient import TestClient


def _setup_admin(client: TestClient) -> None:
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    assert res.status_code == 201


def test_asset_type_part_rename_document_upload_asset_and_rule_validation(client: TestClient):
    _setup_admin(client)

    # Create a custom asset type from fanel_mikser manifest
    models = client.get("/api/v1/asset-models").json()
    assert len(models) == 3
    fanel = next(m for m in models if m["model_key"] == "fanel_mikser")

    created_type = client.post(
        "/api/v1/asset-types",
        json={
            "name": "Line B Mixer",
            "code": "LINE-B-MIX",
            "category": "Sanitary Mixer",
            "description": "Custom line mixer",
            "model_key": "fanel_mikser",
            "parts": fanel["parts"],
            "metrics": fanel["default_metrics"],
        },
    )
    assert created_type.status_code == 201
    type_data = created_type.json()
    left_pump = next(p for p in type_data["parts"] if p["component_id"] == "leftPumpUnit")

    # Rename part label; component_id remains immutable
    renamed = client.patch(
        f"/api/v1/asset-types/{type_data['id']}/parts/{left_pump['id']}",
        json={"label": "Primary Left Pump"},
    )
    assert renamed.status_code == 200
    assert renamed.json()["component_id"] == "leftPumpUnit"
    assert renamed.json()["label"] == "Primary Left Pump"

    # Upload PDF document to part and download it
    upload = client.post(
        f"/api/v1/asset-types/{type_data['id']}/documents",
        data={
            "title": "Pump seal SOP",
            "kind": "sop",
            "type_part_id": str(left_pump["id"]),
        },
        files={"file": ("pump-sop.pdf", b"%PDF-1.4\n%fake pdf content\n", "application/pdf")},
    )
    assert upload.status_code == 201
    doc_id = upload.json()["id"]
    dl = client.get(f"/api/v1/documents/{doc_id}/download")
    assert dl.status_code == 200
    assert dl.content.startswith(b"%PDF-1.4")

    # Create plant and asset
    plant = client.post(
        "/api/v1/plants",
        json={"name": "North Plant", "code": "NORTH-1", "location": "Building 2"},
    ).json()

    tag_check = client.get("/api/v1/assets/check-tag?tag=HP-04").json()
    assert tag_check["available"] is True

    asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": type_data["id"],
            "plant_id": plant["id"],
            "name": "Hopper-pump line 04",
            "tag": "HP-04",
        },
    )
    assert asset.status_code == 201
    asset_id = asset.json()["id"]

    # Tag check now unavailable, duplicate rejected
    assert client.get("/api/v1/assets/check-tag?tag=HP-04").json()["available"] is False
    dup_asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": type_data["id"],
            "plant_id": plant["id"],
            "name": "Duplicate",
            "tag": "HP-04",
        },
    )
    assert dup_asset.status_code == 409

    # Asset type cannot be deactivated while active asset uses it
    deact_type = client.post(f"/api/v1/asset-types/{type_data['id']}/deactivate")
    assert deact_type.status_code == 409
    assert deact_type.json()["code"] == "in_use"

    # Rule validation: out of range metric (pump_temperature max is 150)
    bad_rule = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_id,
            "type_part_id": left_pump["id"],
            "name": "Too hot",
            "response": "emergency",
            "match": "all",
            "sla_hours": 4,
            "notify_roles": [],
            "is_enabled": True,
            "conditions": [
                {
                    "metric_key": "pump_temperature",
                    "operator": "gt",
                    "value": 999,
                    "duration_seconds": 120,
                }
            ],
        },
    )
    assert bad_rule.status_code == 422
    assert bad_rule.json()["code"] == "out_of_range"

    # Valid 2-condition rule
    good_rule = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_id,
            "type_part_id": left_pump["id"],
            "name": "Pump overheat and vibration",
            "response": "emergency",
            "match": "all",
            "sla_hours": 4,
            "notify_roles": [],
            "is_enabled": True,
            "conditions": [
                {
                    "metric_key": "pump_temperature",
                    "operator": "gt",
                    "value": 82,
                    "duration_seconds": 120,
                },
                {
                    "metric_key": "vibration",
                    "operator": "gte",
                    "value": 6.5,
                    "duration_seconds": 60,
                },
            ],
        },
    )
    assert good_rule.status_code == 201
    rule_data = good_rule.json()
    assert "Primary Left Pump" in rule_data["summary_sentence"]
    assert "Hopper-pump line 04" in rule_data["summary_sentence"]

    # Dashboard reflects all 4 setup steps done
    dash = client.get("/api/v1/dashboard").json()
    assert dash["setup"]["has_asset_types_ready"] is True
    assert dash["setup"]["has_assets"] is True
    assert dash["setup"]["has_rules"] is True
    assert dash["counts"]["active_rules"] == 1

    # Plant-level and asset-level documents + command center
    plant_doc = client.post(
        f"/api/v1/plants/{plant['id']}/documents",
        data={"title": "North Plant LOTO SOP", "kind": "sop"},
        files={"file": ("loto.pdf", b"%PDF-1.4\n%plant sop\n", "application/pdf")},
    )
    assert plant_doc.status_code == 201
    assert plant_doc.json()["scope"] == "plant"

    asset_doc = client.post(
        f"/api/v1/assets/{asset_id}/documents",
        data={"title": "Line 04 Commissioning", "kind": "datasheet"},
        files={"file": ("comm.pdf", b"%PDF-1.4\n%asset doc\n", "application/pdf")},
    )
    assert asset_doc.status_code == 201
    assert asset_doc.json()["scope"] == "asset"

    plant_detail = client.get(f"/api/v1/plants/{plant['id']}").json()
    assert len(plant_detail["documents"]) == 1
    assert plant_detail["rules_summary"]["emergency"] == 1

    cc = client.get(f"/api/v1/command-center?plant_id={plant['id']}").json()
    assert cc["role_counts"]["admin"] == 1
    assert len(cc["machines"]) == 1
    assert cc["machines"][0]["emergency_count"] == 1
    assert cc["machines"][0]["min_sla_hours"] == 4
    assert len(cc["rules"]) == 1
