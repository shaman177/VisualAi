from collections.abc import Generator
import logging
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from app.config import get_settings

logger = logging.getLogger("plantguard.db")

_PGVECTOR_ACTIVE = False
_VECTOR_MODE = "sqlite_numpy"


class Base(DeclarativeBase):
    pass


def detect_pgvector_on_engine(eng) -> tuple[bool, str]:
    """Detect whether pgvector is installed & active on the given engine."""
    if eng.dialect.name != "postgresql":
        return False, "sqlite_numpy"
    try:
        with eng.connect() as conn:
            ext = conn.execute(
                text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
            ).first()
            if ext is None:
                return False, "postgres_numpy"
            col = conn.execute(
                text(
                    "SELECT udt_name FROM information_schema.columns "
                    "WHERE table_name = 'doc_chunks' AND column_name = 'embedding'"
                )
            ).first()
            if col is not None and col[0] != "vector":
                return False, "postgres_numpy"
            return True, "pgvector"
    except Exception:
        return False, "postgres_numpy"


def is_pgvector_active() -> bool:
    return _PGVECTOR_ACTIVE


def get_vector_mode() -> str:
    return _VECTOR_MODE


def refresh_vector_mode(eng=None) -> str:
    global _PGVECTOR_ACTIVE, _VECTOR_MODE
    target = eng or engine
    _PGVECTOR_ACTIVE, _VECTOR_MODE = detect_pgvector_on_engine(target)
    return _VECTOR_MODE


def log_database_mode(eng=None) -> str:
    mode = refresh_vector_mode(eng)
    if mode == "pgvector":
        logger.info("Database mode: PostgreSQL + pgvector (HNSW vector + tsvector GIN + RRF)")
    elif mode == "postgres_numpy":
        logger.info(
            "Database mode: PostgreSQL without pgvector "
            "(JSON embeddings + NumPy cosine + tsvector GIN + RRF)"
        )
    else:
        logger.info("Database mode: SQLite fallback (JSON embeddings + NumPy cosine + lexical RRF)")
    return mode


def _create_engine(url: str):
    if url.startswith("sqlite"):
        eng = create_engine(url, connect_args={"check_same_thread": False})

        @event.listens_for(eng, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        return eng
    return create_engine(url, pool_pre_ping=True)


settings = get_settings()
engine = _create_engine(settings.normalized_database_url)
refresh_vector_mode(engine)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
