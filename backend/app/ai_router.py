from dataclasses import dataclass
import base64
import json
import logging
from pathlib import Path
import time
from typing import Any, Protocol
import litellm

from app.ai_status import check_ollama_startup
from app.config import get_settings

logger = logging.getLogger("plantguard.ai_router")

_MODELS_PATH = Path(__file__).resolve().parent / "ai_models.json"
_COOLDOWNS: dict[str, float] = {}


def load_ai_models_config() -> dict[str, Any]:
    return json.loads(_MODELS_PATH.read_text(encoding="utf-8"))


def reset_cooldowns() -> None:
    _COOLDOWNS.clear()


def get_cooldown_remaining(provider: str) -> int:
    until = _COOLDOWNS.get(provider, 0.0)
    rem = int(round(until - time.monotonic()))
    return rem if rem > 0 else 0


@dataclass
class LLMResponse:
    text: str
    provider: str
    model: str
    badge: str
    used_fallback: bool = False


class LLMProvider(Protocol):
    def complete(
        self,
        messages: list[dict[str, Any]],
        *,
        require_vision: bool = False,
        image_paths: list[Path] | None = None,
        mock_fallback_text: str | None = None,
    ) -> LLMResponse: ...


def _encode_image_part(path: Path) -> dict[str, Any] | None:
    suffix = path.suffix.lower()
    mime = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }.get(suffix)
    if not mime or not path.exists():
        return None
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}


def _build_vision_messages(
    messages: list[dict[str, Any]], image_paths: list[Path] | None
) -> list[dict[str, Any]]:
    if not image_paths:
        return messages
    image_parts = [p for p in (_encode_image_part(ip) for ip in image_paths) if p is not None]
    if not image_parts:
        return messages
    cloned = [dict(m) for m in messages]
    last = cloned[-1]
    text_body = last.get("content", "")
    last["content"] = [{"type": "text", "text": str(text_body)}, *image_parts]
    return cloned


class MultiProviderRouter:
    """Routes chat and vision requests across configured providers with cooldown failover."""

    def _provider_chain(self) -> list[str]:
        settings = get_settings()
        base = [p.strip().lower() for p in settings.AI_PROVIDER_ORDER.split(",") if p.strip()]
        for optional_key, name in ((settings.XAI_API_KEY, "xai"), (settings.MISTRAL_API_KEY, "mistral")):
            if optional_key.strip() and name not in base:
                if "ollama" in base:
                    base.insert(base.index("ollama"), name)
                else:
                    base.append(name)
        return base

    def _call_provider(
        self,
        provider_name: str,
        model_id: str,
        messages: list[dict[str, Any]],
        api_key: str | None,
        api_base: str | None,
        timeout: int,
    ) -> str:
        kwargs: dict[str, Any] = {
            "model": model_id,
            "messages": messages,
            "timeout": timeout,
            "num_retries": 0,
        }
        if api_key:
            kwargs["api_key"] = api_key
        if api_base:
            kwargs["api_base"] = api_base
        resp = litellm.completion(**kwargs)
        content = resp.choices[0].message.content  # type: ignore[union-attr]
        return str(content or "").strip()

    def complete(
        self,
        messages: list[dict[str, Any]],
        *,
        require_vision: bool = False,
        image_paths: list[Path] | None = None,
        mock_fallback_text: str | None = None,
    ) -> LLMResponse:
        settings = get_settings()
        cfg = load_ai_models_config().get("providers", {})
        payload_messages = _build_vision_messages(messages, image_paths) if require_vision else messages
        cooldown_sec = max(1, settings.AI_COOLDOWN_SECONDS)
        timeout = max(5, settings.AI_REQUEST_TIMEOUT_SECONDS)

        for provider_name in self._provider_chain():
            meta = cfg.get(provider_name)
            if not meta:
                continue
            if get_cooldown_remaining(provider_name) > 0:
                continue
            if require_vision and not meta.get("supports_vision"):
                continue

            env_key = meta.get("api_key_env")
            api_key = getattr(settings, env_key, "").strip() if env_key else None
            if env_key and not api_key:
                continue

            api_base: str | None = None
            model_id = meta.get("vision_model" if require_vision else "chat_model")
            if provider_name == "ollama":
                status = check_ollama_startup()
                target_model = settings.OLLAMA_CHAT_MODEL
                has_model = any(
                    m == target_model or m.split(":")[0] == target_model.split(":")[0]
                    for m in status.ollama_models
                )
                if not status.ollama_reachable or not has_model:
                    _COOLDOWNS[provider_name] = time.monotonic() + cooldown_sec
                    continue
                model_id = f"ollama_chat/{target_model}"
                api_base = settings.OLLAMA_BASE_URL.rstrip("/")

            if not model_id:
                continue

            try:
                text = self._call_provider(
                    provider_name,
                    model_id,
                    payload_messages,
                    api_key,
                    api_base,
                    timeout,
                )
                if text:
                    return LLMResponse(
                        text=text,
                        provider=provider_name,
                        model=model_id,
                        badge=meta.get("badge", provider_name.title()),
                        used_fallback=False,
                    )
            except Exception as exc:
                logger.warning(
                    "AI provider '%s' (%s) failed (%s); putting on %ss cooldown.",
                    provider_name,
                    model_id,
                    exc.__class__.__name__,
                    cooldown_sec,
                )
                _COOLDOWNS[provider_name] = time.monotonic() + cooldown_sec

        fallback_text = (
            mock_fallback_text
            or "No external LLM or local Ollama service is currently reachable. "
            "Responded using PlantGuard deterministic fallback."
        )
        return LLMResponse(
            text=fallback_text,
            provider="mock",
            model="plantguard-deterministic-mock",
            badge="Deterministic Mock",
            used_fallback=True,
        )


ai_router = MultiProviderRouter()
