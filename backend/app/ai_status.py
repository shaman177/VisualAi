from dataclasses import dataclass, field
import logging
import httpx
from app.config import get_settings

logger = logging.getLogger("plantguard.ai")


@dataclass
class AiRuntimeStatus:
    ollama_reachable: bool = False
    ollama_models: list[str] = field(default_factory=list)
    ollama_message: str = "Not checked yet"
    fallback_mode: str = "mock"


_STATUS = AiRuntimeStatus()


def check_ollama_startup() -> AiRuntimeStatus:
    settings = get_settings()
    base = settings.OLLAMA_BASE_URL.rstrip("/")
    try:
        with httpx.Client(timeout=2.0) as client:
            resp = client.get(f"{base}/api/tags")
            resp.raise_for_status()
            data = resp.json()
            models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
            _STATUS.ollama_reachable = True
            _STATUS.ollama_models = models
            _STATUS.ollama_message = f"Ollama reachable ({len(models)} model(s) installed)"
            _STATUS.fallback_mode = "ollama"
            logger.info(_STATUS.ollama_message)
    except Exception as exc:
        _STATUS.ollama_reachable = False
        _STATUS.ollama_models = []
        _STATUS.ollama_message = (
            f"Ollama unreachable at {base} ({exc.__class__.__name__}). "
            "Falling back to cloud providers (if configured) or deterministic mock provider."
        )
        _STATUS.fallback_mode = "mock"
        logger.warning(_STATUS.ollama_message)
    return _STATUS


def get_ai_status_summary() -> dict:
    settings = get_settings()
    providers = [
        {"name": "gemini", "configured": bool(settings.GEMINI_API_KEY.strip())},
        {"name": "groq", "configured": bool(settings.GROQ_API_KEY.strip())},
        {"name": "cerebras", "configured": bool(settings.CEREBRAS_API_KEY.strip())},
        {"name": "openrouter", "configured": bool(settings.OPENROUTER_API_KEY.strip())},
        {"name": "xai", "configured": bool(settings.XAI_API_KEY.strip())},
        {"name": "mistral", "configured": bool(settings.MISTRAL_API_KEY.strip())},
        {
            "name": "ollama",
            "configured": True,
            "reachable": _STATUS.ollama_reachable,
            "chat_model": settings.OLLAMA_CHAT_MODEL,
            "embed_model": settings.OLLAMA_EMBED_MODEL,
            "installed_models": _STATUS.ollama_models,
        },
    ]
    return {
        "providers": providers,
        "provider_order": [p.strip() for p in settings.AI_PROVIDER_ORDER.split(",") if p.strip()],
        "ollama_reachable": _STATUS.ollama_reachable,
        "ollama_message": _STATUS.ollama_message,
        "fallback_mode": _STATUS.fallback_mode,
    }
