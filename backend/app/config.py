import os
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

_IS_VERCEL = os.environ.get("VERCEL") == "1"


def normalize_database_url(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+psycopg://" + url[len("postgres://") :]
    if url.startswith("postgresql://") and "+" not in url.split("://", 1)[0]:
        return "postgresql+psycopg://" + url[len("postgresql://") :]
    return url


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = (
        os.environ.get("POSTGRES_URL")
        or os.environ.get("DATABASE_URL")
        or ("sqlite:////tmp/cmms_dev.db" if _IS_VERCEL else "sqlite:///./cmms_dev.db")
    )
    SECRET_KEY: str = "dev-cmms-secret-key-change-in-production"
    STORAGE_DIR: str = "/tmp/storage" if _IS_VERCEL else "./storage"
    ALLOW_PUBLIC_SIGNUP: bool = False
    COOKIE_SECURE: bool = _IS_VERCEL
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 720
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    AUTH_COOKIE_NAME: str = "cmms_session"
    REFRESH_COOKIE_NAME: str = "cmms_refresh"
    DEV_MODE: bool = True

    # --- Cloud AI providers (optional; never sent to browser) ---
    GEMINI_API_KEY: str = ""
    GROQ_API_KEY: str = ""
    CEREBRAS_API_KEY: str = ""
    OPENROUTER_API_KEY: str = ""
    XAI_API_KEY: str = ""
    MISTRAL_API_KEY: str = ""

    # --- Local AI (Ollama) ---
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OLLAMA_CHAT_MODEL: str = "qwen2.5:7b"
    OLLAMA_EMBED_MODEL: str = "nomic-embed-text"

    # --- AI router behavior ---
    AI_COOLDOWN_SECONDS: int = 60
    AI_REQUEST_TIMEOUT_SECONDS: int = 30
    AI_PROVIDER_ORDER: str = "gemini,groq,cerebras,openrouter,ollama"

    @property
    def normalized_database_url(self) -> str:
        return normalize_database_url(self.DATABASE_URL)

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        for env_key in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
            host = os.environ.get(env_key)
            if host:
                origin = f"https://{host}"
                if origin not in origins:
                    origins.append(origin)
        return origins

    @property
    def storage_path(self) -> Path:
        p = Path(self.STORAGE_DIR)
        p.mkdir(parents=True, exist_ok=True)
        return p


@lru_cache
def get_settings() -> Settings:
    return Settings()
