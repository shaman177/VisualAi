import os
from pathlib import Path
from urllib.parse import urlparse, urlunparse
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker

from app.config import get_settings
from app.database import Base, get_db, refresh_vector_mode
from app.main import app
from app.security import reset_rate_limiter
from app.seed import seed_database


def _build_pg_test_url(base_url: str) -> str:
    parsed = urlparse(base_url)
    return urlunparse(parsed._replace(path="/plantguard_test"))


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True, exist_ok=True)
    use_postgres = os.environ.get("TEST_USE_POSTGRES") == "1"

    if use_postgres:
        base_settings = get_settings()
        pg_url = _build_pg_test_url(base_settings.normalized_database_url)
        admin_eng = create_engine(
            base_settings.normalized_database_url, isolation_level="AUTOCOMMIT"
        )
        with admin_eng.connect() as conn:
            exists = conn.execute(
                text("SELECT 1 FROM pg_database WHERE datname = 'plantguard_test'")
            ).first()
            if exists is None:
                conn.execute(text("CREATE DATABASE plantguard_test"))
        admin_eng.dispose()

        monkeypatch.setenv("DATABASE_URL", pg_url)
        monkeypatch.setenv("STORAGE_DIR", str(storage_dir))
        monkeypatch.setenv("ALLOW_PUBLIC_SIGNUP", "false")
        get_settings.cache_clear()
        reset_rate_limiter()

        engine = create_engine(pg_url, pool_pre_ping=True)
        refresh_vector_mode(engine)
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)
    else:
        db_file = tmp_path / "test_cmms.db"
        monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
        monkeypatch.setenv("STORAGE_DIR", str(storage_dir))
        monkeypatch.setenv("ALLOW_PUBLIC_SIGNUP", "false")
        get_settings.cache_clear()
        reset_rate_limiter()

        engine = create_engine(
            f"sqlite:///{db_file}", connect_args={"check_same_thread": False}
        )

        @event.listens_for(engine, "connect")
        def _pragma(dbapi_connection, _record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        refresh_vector_mode(engine)
        Base.metadata.create_all(bind=engine)

    TestingSessionLocal = sessionmaker(
        bind=engine, autoflush=False, autocommit=False, expire_on_commit=False
    )

    db = TestingSessionLocal()
    try:
        seed_database(db)
    finally:
        db.close()

    def override_get_db():
        s = TestingSessionLocal()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    engine.dispose()
    get_settings.cache_clear()
