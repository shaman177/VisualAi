import asyncio
from contextlib import asynccontextmanager
import os
import threading
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select, text

from app.ai_status import check_ollama_startup
from app.config import get_settings
from app.database import Base, SessionLocal, engine, get_vector_mode, log_database_mode
from app.errors import register_exception_handlers
from app.models import Plan
from app.routers import (
    ai,
    asset_types,
    assets,
    auth,
    dashboard,
    documents,
    plans,
    plants,
    rules,
    telemetry,
    users,
    workspaces,
)
from app.scheduler import start_scheduler, stop_scheduler
from app.seed import seed_database
from app.ws_manager import ws_manager

settings = get_settings()
_INIT_LOCK = threading.Lock()
_INITIALIZED = False


def ensure_db_initialized() -> None:
    global _INITIALIZED
    if _INITIALIZED or os.environ.get("PYTEST_CURRENT_TEST"):
        return
    with _INIT_LOCK:
        if _INITIALIZED:
            return
        Base.metadata.create_all(bind=engine)
        db = SessionLocal()
        try:
            if db.scalar(select(Plan.id).limit(1)) is None:
                seed_database(db)
        finally:
            db.close()
        _INITIALIZED = True


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_db_initialized()
    ws_manager.set_loop(asyncio.get_running_loop())
    if not os.environ.get("PYTEST_CURRENT_TEST"):
        log_database_mode(engine)
        check_ollama_startup()
        start_scheduler()
    try:
        yield
    finally:
        if not os.environ.get("PYTEST_CURRENT_TEST"):
            stop_scheduler()


app = FastAPI(title="CMMS Admin API", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def _init_db_middleware(request, call_next):
    ensure_db_initialized()
    return await call_next(request)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_exception_handlers(app)
app.include_router(auth.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(plans.router, prefix="/api/v1")
app.include_router(plants.router, prefix="/api/v1")
app.include_router(asset_types.router, prefix="/api/v1")
app.include_router(documents.router, prefix="/api/v1")
app.include_router(assets.router, prefix="/api/v1")
app.include_router(rules.router, prefix="/api/v1")
app.include_router(dashboard.router, prefix="/api/v1")
app.include_router(workspaces.router, prefix="/api/v1")
app.include_router(telemetry.router, prefix="/api/v1")
app.include_router(ai.router, prefix="/api/v1")


@app.get("/api/v1/health")
def health_check():
    ensure_db_initialized()
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
    finally:
        db.close()
    return {"status": "ok", "vector_mode": get_vector_mode()}
