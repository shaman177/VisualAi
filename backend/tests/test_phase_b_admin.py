from fastapi.testclient import TestClient


def _signup_admin(client: TestClient) -> None:
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    assert res.status_code == 201


def test_phase_b_explode_vector_txt_md_docs_nis_asset_and_three_tier_rules(client: TestClient):
    _signup_admin(client)

    # 1. Create a new Plant and upload a .md plant doc
    plant = client.post(
        "/api/v1/plants",
        json={"name": "West Plant", "code": "WEST-1", "location": "Building C"},
    ).json()

    md_upload = client.post(
        f"/api/v1/plants/{plant['id']}/documents",
        data={"title": "West Plant Safety SOP", "kind": "sop", "provenance": "synthetic"},
        files={"file": ("safety.md", b"# West Plant SOP\n\nAlways lock out power.\n", "text/markdown")},
    )
    assert md_upload.status_code == 201
    doc_data = md_upload.json()
    assert doc_data["scope"] == "plant"
    assert doc_data["provenance"] == "synthetic"
    assert doc_data["status"] in ("pending", "processing", "ready")

    # 2. Update explode_vector on NIS(F)50-32-160 part
    types = client.get("/api/v1/asset-types").json()["items"]
    nis_type = next(t for t in types if t["model_key"] == "nis_50_32_160")
    nis_detail = client.get(f"/api/v1/asset-types/{nis_type['id']}").json()
    bracket = next(p for p in nis_detail["parts"] if p["component_id"] == "adapterBracket")

    part_patch = client.patch(
        f"/api/v1/asset-types/{nis_type['id']}/parts/{bracket['id']}",
        json={"label": "Lantern Coupling Bracket", "explode_vector": [0.05, 0.12, 0.0]},
    )
    assert part_patch.status_code == 200
    assert part_patch.json()["label"] == "Lantern Coupling Bracket"
    assert part_patch.json()["explode_vector"] == [0.05, 0.12, 0.0]

    # 3. Create NIS(F)50-32-160 asset in West Plant
    nis_asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": nis_type["id"],
            "plant_id": plant["id"],
            "name": "NIS Transfer Pump 01",
            "tag": "NIS-WEST-01",
        },
    )
    assert nis_asset.status_code == 201
    asset_id = nis_asset.json()["id"]

    # Upload a .txt machine doc
    txt_upload = client.post(
        f"/api/v1/assets/{asset_id}/documents",
        data={"title": "Commissioning Notes", "kind": "other"},
        files={"file": ("notes.txt", b"Commissioned at 1450 RPM.", "text/plain")},
    )
    assert txt_upload.status_code == 201

    # 4. Create rules of all 3 tiers on this NIS asset
    for tier, extra in [
        ("emergency", {"sla_hours": 4, "notify_roles": []}),
        ("workorder", {"auto_approve_hours": 24, "notify_roles": []}),
        ("inspection", {"notify_roles": ["technician", "approver"]}),
    ]:
        r = client.post(
            "/api/v1/rules",
            json={
                "asset_id": asset_id,
                "type_part_id": bracket["id"],
                "name": f"NIS {tier} rule",
                "response": tier,
                "match": "all",
                "is_enabled": True,
                **extra,
                "conditions": [
                    {
                        "metric_key": "vibration",
                        "operator": "gt",
                        "value": 6.5,
                        "duration_seconds": 60,
                    }
                ],
            },
        )
        assert r.status_code == 201

    cc = client.get(f"/api/v1/command-center?plant_id={plant['id']}").json()
    assert len(cc["machines"]) == 1
    m = cc["machines"][0]
    assert m["emergency_count"] == 1
    assert m["workorder_count"] == 1
    assert m["inspection_count"] == 1
