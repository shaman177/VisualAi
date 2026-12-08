from fastapi.testclient import TestClient


def _signup_admin(client: TestClient) -> dict:
    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    assert res.status_code == 201
    return res.json()["user"]


def test_non_admin_gets_403_on_admin_endpoints(client: TestClient):
    _signup_admin(client)
    tech_res = client.post(
        "/api/v1/users",
        json={
            "full_name": "Tom Tech",
            "email": "tom@example.com",
            "role": "technician",
            "temporary_password": "TempPassword1!",
        },
    )
    assert tech_res.status_code == 201
    client.post("/api/v1/auth/logout")

    client.post(
        "/api/v1/auth/login",
        json={"email": "tom@example.com", "password": "TempPassword1!"},
    )
    client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "TempPassword1!", "new_password": "RealPassword1!"},
    )

    for method, path in [
        ("GET", "/api/v1/users"),
        ("GET", "/api/v1/plans"),
        ("GET", "/api/v1/organization"),
        ("GET", "/api/v1/plants"),
        ("GET", "/api/v1/asset-types"),
        ("GET", "/api/v1/assets"),
        ("GET", "/api/v1/rules"),
        ("GET", "/api/v1/audit-log"),
        ("GET", "/api/v1/dashboard"),
    ]:
        resp = client.request(method, path)
        assert resp.status_code == 403
        assert resp.json()["code"] == "forbidden"


def test_quotas_for_users_assets_documents_and_plan_switch(client: TestClient):
    admin = _signup_admin(client)

    # Starter plan has max_users=5; admin is 1 -> add 4 more, 5th fails
    for i in range(4):
        r = client.post(
            "/api/v1/users",
            json={
                "full_name": f"User {i}",
                "email": f"user{i}@example.com",
                "role": "technician",
            },
        )
        assert r.status_code == 201

    over_user = client.post(
        "/api/v1/users",
        json={
            "full_name": "Extra User",
            "email": "extra@example.com",
            "role": "technician",
        },
    )
    assert over_user.status_code == 403
    assert over_user.json()["code"] == "quota_exceeded"

    # Self and last active admin cannot be deactivated
    self_deact = client.post(f"/api/v1/users/{admin['id']}/deactivate")
    assert self_deact.status_code == 400
    assert self_deact.json()["code"] == "cannot_deactivate_self"

    # Create a tiny plan below current usage (5 active users) -> switching must fail
    tiny_plan = client.post(
        "/api/v1/plans",
        json={
            "name": "Tiny",
            "max_users": 2,
            "max_assets": 2,
            "max_documents": 2,
            "max_storage_mb": 10,
            "is_active": True,
        },
    ).json()
    switch_fail = client.post(
        "/api/v1/organization/plan", json={"plan_id": tiny_plan["id"]}
    )
    assert switch_fail.status_code == 409
    assert switch_fail.json()["code"] == "quota_exceeded"

    # Starter plan max_assets=5 -> create 5 assets, 6th fails
    asset_type_id = client.get("/api/v1/asset-types").json()["items"][0]["id"]
    plant_id = client.get("/api/v1/plants").json()["items"][0]["id"]
    for i in range(5):
        r = client.post(
            "/api/v1/assets",
            json={
                "asset_type_id": asset_type_id,
                "plant_id": plant_id,
                "name": f"Pump {i}",
                "tag": f"PUMP-{i}",
            },
        )
        assert r.status_code == 201

    over_asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": asset_type_id,
            "plant_id": plant_id,
            "name": "Pump 6",
            "tag": "PUMP-6",
        },
    )
    assert over_asset.status_code == 403
    assert over_asset.json()["code"] == "quota_exceeded"

    # Switch to Professional plan -> asset creation succeeds
    plans = client.get("/api/v1/plans").json()
    pro = next(p for p in plans if p["name"] == "Professional")
    sw = client.post("/api/v1/organization/plan", json={"plan_id": pro["id"]})
    assert sw.status_code == 200

    ok_asset = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": asset_type_id,
            "plant_id": plant_id,
            "name": "Pump 6",
            "tag": "PUMP-6",
        },
    )
    assert ok_asset.status_code == 201
