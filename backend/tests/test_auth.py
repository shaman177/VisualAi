from fastapi.testclient import TestClient
from app.config import get_settings


def test_first_signup_creates_admin_and_closes_second_signup(client: TestClient):
    status_res = client.get("/api/v1/auth/signup-status")
    assert status_res.status_code == 200
    assert status_res.json() == {"open": True, "mode": "first_admin", "has_users": False}

    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
            "organization_name": "Acme Plant Co",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["user"]["role"] == "admin"
    assert "password_hash" not in body["user"]
    assert "cmms_session" in client.cookies

    # Second signup must be closed
    status2 = client.get("/api/v1/auth/signup-status")
    assert status2.json() == {"open": False, "mode": "closed", "has_users": True}

    res2 = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Bob Tech",
            "email": "bob@example.com",
            "password": "Password123!",
        },
    )
    assert res2.status_code == 403
    assert res2.json()["code"] == "signup_closed"


def test_public_signup_creates_inactive_technician(client: TestClient, monkeypatch):
    client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    client.post("/api/v1/auth/logout")

    monkeypatch.setenv("ALLOW_PUBLIC_SIGNUP", "true")
    get_settings.cache_clear()

    res = client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Bob Tech",
            "email": "bob@example.com",
            "password": "Password123!",
        },
    )
    assert res.status_code == 201
    data = res.json()
    assert data["pending_approval"] is True
    assert data["user"]["role"] == "technician"
    assert data["user"]["is_active"] is False

    # Inactive user cannot sign in
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "bob@example.com", "password": "Password123!"},
    )
    assert login_res.status_code == 403
    assert login_res.json()["code"] == "account_inactive"


def test_login_rate_limiting(client: TestClient):
    client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    client.post(
        "/api/v1/users",
        json={
            "full_name": "Carl Admin",
            "email": "carl@example.com",
            "role": "admin",
        },
    )
    client.post("/api/v1/auth/logout")

    # Wrong password 10 times triggers 429
    for _ in range(10):
        r = client.post(
            "/api/v1/auth/login",
            json={"email": "carl@example.com", "password": "wrong"},
        )
        assert r.status_code == 401
    r11 = client.post(
        "/api/v1/auth/login",
        json={"email": "carl@example.com", "password": "wrong"},
    )
    assert r11.status_code == 429

    # Different email still succeeds
    ok = client.post(
        "/api/v1/auth/login",
        json={"email": "alice@example.com", "password": "Password123!"},
    )
    assert ok.status_code == 200


def test_forced_password_change(client: TestClient):
    client.post(
        "/api/v1/auth/signup",
        json={
            "full_name": "Alice Admin",
            "email": "alice@example.com",
            "password": "Password123!",
        },
    )
    create_res = client.post(
        "/api/v1/users",
        json={
            "full_name": "Carl Admin",
            "email": "carl@example.com",
            "role": "admin",
        },
    )
    assert create_res.status_code == 201
    reset_res = client.post(
        f"/api/v1/users/{create_res.json()['user']['id']}/reset-password"
    )
    new_temp = reset_res.json()["temporary_password"]
    client.post("/api/v1/auth/logout")

    carl_login = client.post(
        "/api/v1/auth/login",
        json={"email": "carl@example.com", "password": new_temp},
    )
    assert carl_login.status_code == 200
    assert carl_login.json()["must_change_password"] is True

    blocked = client.get("/api/v1/users")
    assert blocked.status_code == 403
    assert blocked.json()["code"] == "password_change_required"

    cp = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": new_temp, "new_password": "NewStrongPassword1!"},
    )
    assert cp.status_code == 200
    assert cp.json()["must_change_password"] is False
    assert client.get("/api/v1/users").status_code == 200
