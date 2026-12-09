import os
from pathlib import Path
from urllib.parse import urlparse, urlunparse
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.ai_status import check_ollama_startup, get_ai_status_summary
from app.config import get_settings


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


def test_alembic_migrations_clean_from_scratch(tmp_path: Path, monkeypatch):
    use_postgres = os.environ.get("TEST_USE_POSTGRES") == "1"
    if use_postgres:
        base_url = get_settings().normalized_database_url
        parsed = urlparse(base_url)
        target_url = urlunparse(parsed._replace(path="/plantguard_test"))
        eng_reset = create_engine(target_url, isolation_level="AUTOCOMMIT")
        with eng_reset.connect() as conn:
            conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
        eng_reset.dispose()
    else:
        db_file = tmp_path / "alembic_fresh.db"
        target_url = f"sqlite:///{db_file}"

    monkeypatch.setenv("DATABASE_URL", target_url)
    get_settings.cache_clear()

    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", target_url)

    command.upgrade(cfg, "head")

    eng = create_engine(target_url)
    insp = inspect(eng)
    tables = set(insp.get_table_names())
    expected = {
        "plans",
        "organizations",
        "users",
        "plants",
        "asset_types",
        "type_parts",
        "type_metrics",
        "documents",
        "doc_chunks",
        "assets",
        "rules",
        "rule_conditions",
        "telemetry_streams",
        "telemetry_points",
        "alerts",
        "work_orders",
        "audit_log",
    }
    assert expected.issubset(tables)

    user_cols = {c["name"] for c in insp.get_columns("users")}
    part_cols = {c["name"] for c in insp.get_columns("type_parts")}
    doc_cols = {c["name"] for c in insp.get_columns("documents")}
    chunk_cols = {c["name"]: c for c in insp.get_columns("doc_chunks")}
    assert "plant_id" in user_cols
    assert "explode_vector" in part_cols
    assert {"status", "revision", "approval_status", "provenance"}.issubset(doc_cols)
    assert {"embedding", "embedding_model", "embedding_dim", "search_tsv"}.issubset(chunk_cols)
    if use_postgres:
        idx_names = {ix["name"] for ix in insp.get_indexes("doc_chunks")}
        assert "ix_doc_chunks_search_tsv_gin" in idx_names
    eng.dispose()
    get_settings.cache_clear()


def test_chlf_four_parts_and_explode_vectors_seeded(client: TestClient):
    _signup_admin(client)
    types = client.get("/api/v1/asset-types").json()["items"]
    chlf = next(t for t in types if t["model_key"] == "chlf_12_20")
    assert chlf["parts_count"] == 4

    detail = client.get(f"/api/v1/asset-types/{chlf['id']}").json()
    part_ids = [p["component_id"] for p in detail["parts"]]
    assert part_ids == ["mountingBase", "pumpCasing", "portPlugs", "electricMotor"]
    for p in detail["parts"]:
        assert isinstance(p["explode_vector"], list)
        assert len(p["explode_vector"]) == 3
        assert any(v != 0 for v in p["explode_vector"])


def test_three_roles_login_refresh_and_mutual_rbac_blocks(client: TestClient):
    _signup_admin(client)

    plants = client.get("/api/v1/plants").json()["items"]
    plant_main = plants[0]
    plant_two = client.post(
        "/api/v1/plants",
        json={"name": "South Plant", "code": "SOUTH-1", "location": "Wing B"},
    ).json()

    # Admin can use admin endpoints, blocked from approver/technician queues
    assert client.get("/api/v1/ai/status").status_code == 200
    assert client.get("/api/v1/approver/work-orders").status_code == 403
    assert client.get("/api/v1/technician/work-orders").status_code == 403

    # Create plant-scoped Approver (plant_main) and Technician (plant_two)
    app_res = client.post(
        "/api/v1/users",
        json={
            "full_name": "Andy Approver",
            "email": "approver@example.com",
            "role": "approver",
            "plant_id": plant_main["id"],
            "temporary_password": "TempPassword1!",
        },
    )
    assert app_res.status_code == 201
    assert app_res.json()["user"]["plant_id"] == plant_main["id"]

    tech_res = client.post(
        "/api/v1/users",
        json={
            "full_name": "Tara Tech",
            "email": "tech@example.com",
            "role": "technician",
            "plant_id": plant_two["id"],
            "temporary_password": "TempPassword1!",
        },
    )
    assert tech_res.status_code == 201
    assert tech_res.json()["user"]["plant_id"] == plant_two["id"]

    # Approver logs in, changes temp password, refreshes session
    client.post("/api/v1/auth/logout")
    login_app = client.post(
        "/api/v1/auth/login",
        json={"email": "approver@example.com", "password": "TempPassword1!"},
    )
    assert login_app.status_code == 200
    assert "cmms_refresh" in client.cookies
    assert (
        client.post(
            "/api/v1/auth/change-password",
            json={"current_password": "TempPassword1!", "new_password": "RealPassword1!"},
        ).status_code
        == 200
    )
    assert client.post("/api/v1/auth/refresh").status_code == 200

    # Approver allowed on approver queue and own plant, blocked on admin, technician, other plant
    assert client.get("/api/v1/approver/work-orders").status_code == 200
    assert client.get(f"/api/v1/plants/{plant_main['id']}/overview").status_code == 200
    assert client.get(f"/api/v1/plants/{plant_two['id']}/overview").status_code == 403
    assert client.get(f"/api/v1/approver/work-orders?plant_id={plant_two['id']}").status_code == 403
    assert client.get("/api/v1/technician/work-orders").status_code == 403
    assert client.get("/api/v1/users").status_code == 403
    assert client.get("/api/v1/ai/status").status_code == 403

    # Technician logs in, changes temp password, refreshes session
    client.post("/api/v1/auth/logout")
    login_tech = client.post(
        "/api/v1/auth/login",
        json={"email": "tech@example.com", "password": "TempPassword1!"},
    )
    assert login_tech.status_code == 200
    assert (
        client.post(
            "/api/v1/auth/change-password",
            json={"current_password": "TempPassword1!", "new_password": "RealPassword1!"},
        ).status_code
        == 200
    )
    assert client.post("/api/v1/auth/refresh").status_code == 200

    # Technician allowed on technician queue and own plant (plant_two), blocked on admin, approver, plant_main
    assert client.get("/api/v1/technician/work-orders").status_code == 200
    assert client.get(f"/api/v1/plants/{plant_two['id']}/overview").status_code == 200
    assert client.get(f"/api/v1/plants/{plant_main['id']}/overview").status_code == 403
    assert client.get(f"/api/v1/technician/work-orders?plant_id={plant_main['id']}").status_code == 403
    assert client.get("/api/v1/approver/work-orders").status_code == 403
    assert client.get("/api/v1/plants").status_code == 403
    assert client.get("/api/v1/ai/status").status_code == 403


def test_ollama_startup_check_falls_back_to_mock(monkeypatch):
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:59999")
    get_settings.cache_clear()
    status = check_ollama_startup()
    assert status.ollama_reachable is False
    assert status.fallback_mode == "mock"
    summary = get_ai_status_summary()
    assert summary["ollama_reachable"] is False
    assert summary["fallback_mode"] == "mock"
    get_settings.cache_clear()
