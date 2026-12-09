from types import SimpleNamespace
from fastapi.testclient import TestClient

from app.ai_router import ai_router, get_cooldown_remaining, reset_cooldowns
from app.config import get_settings


def _fake_completion_response(text: str):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=text))])


def test_phase_e_router_failover_cooldown_vision_filter_and_mock_fallback(monkeypatch):
    reset_cooldowns()
    monkeypatch.setenv("GEMINI_API_KEY", "bad-gemini-key")
    monkeypatch.setenv("GROQ_API_KEY", "good-groq-key")
    monkeypatch.setenv("CEREBRAS_API_KEY", "cb-text-only-key")
    monkeypatch.setenv("OPENROUTER_API_KEY", "or-vision-key")
    monkeypatch.setenv("AI_COOLDOWN_SECONDS", "60")
    get_settings.cache_clear()

    called_models: list[str] = []

    def fake_litellm(**kwargs):
        model = kwargs["model"]
        called_models.append(model)
        if model.startswith("gemini/"):
            raise RuntimeError("429 Rate limit exceeded")
        return _fake_completion_response(f"Answered by {model}")

    monkeypatch.setattr("app.ai_router.litellm.completion", fake_litellm)

    # 1. Gemini raises 429 -> fails over to Groq and puts Gemini on cooldown
    r1 = ai_router.complete([{"role": "user", "content": "Check pump vibration limits"}])
    assert r1.provider == "groq"
    assert "groq/" in r1.model
    assert get_cooldown_remaining("gemini") > 0

    # 2. Second request skips Gemini immediately while on cooldown
    called_models.clear()
    r2 = ai_router.complete([{"role": "user", "content": "Next question"}])
    assert r2.provider == "groq"
    assert not any(m.startswith("gemini/") for m in called_models)

    # 3. Vision task skips text-only Cerebras when Groq & Gemini are cooled down, hits OpenRouter
    reset_cooldowns()
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GROQ_API_KEY", "")
    monkeypatch.setenv("AI_PROVIDER_ORDER", "cerebras,openrouter,ollama")
    get_settings.cache_clear()
    called_models.clear()

    r3 = ai_router.complete(
        [{"role": "user", "content": "Inspect repair photo"}],
        require_vision=True,
    )
    assert r3.provider == "openrouter"
    assert not any(m.startswith("cerebras/") for m in called_models)

    # 4. Zero keys & unreachable Ollama -> deterministic Mock fallback (never crashes)
    reset_cooldowns()
    monkeypatch.setenv("CEREBRAS_API_KEY", "")
    monkeypatch.setenv("OPENROUTER_API_KEY", "")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:19999")
    get_settings.cache_clear()

    r4 = ai_router.complete(
        [{"role": "user", "content": "Offline test"}],
        mock_fallback_text="Deterministic offline answer.",
    )
    assert r4.provider == "mock"
    assert r4.used_fallback is True
    assert "Deterministic offline answer." in r4.text


def test_phase_e_rag_ingestion_hybrid_retrieval_abstention_and_wo_auto_embed(
    client: TestClient,
    monkeypatch,
):
    reset_cooldowns()
    # Ensure zero cloud keys & unreachable Ollama so ingestion/chat tests offline path cleanly
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GROQ_API_KEY", "")
    monkeypatch.setenv("CEREBRAS_API_KEY", "")
    monkeypatch.setenv("OPENROUTER_API_KEY", "")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:19999")
    get_settings.cache_clear()

    assert (
        client.post(
            "/api/v1/auth/signup",
            json={"full_name": "Admin", "email": "admin@example.com", "password": "Password123!"},
        ).status_code
        == 201
    )

    plant_a = client.post(
        "/api/v1/plants",
        json={"name": "Plant Alpha", "code": "ALP", "location": "Zone 1"},
    ).json()
    plant_b = client.post(
        "/api/v1/plants",
        json={"name": "Plant Beta", "code": "BET", "location": "Zone 2"},
    ).json()

    types = client.get("/api/v1/asset-types").json()["items"]
    pump_type = next(t for t in types if t["model_key"] == "chlf_12_20")
    pump_detail = client.get(f"/api/v1/asset-types/{pump_type['id']}").json()
    motor_part = next(p for p in pump_detail["parts"] if p["component_id"] == "electricMotor")

    asset_a = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": pump_type["id"],
            "plant_id": plant_a["id"],
            "name": "Alpha Booster Pump",
            "tag": "ALP-P1",
        },
    ).json()

    # Upload structured Markdown SOP (with Markdown table!) scoped to Electric Motor
    sop_md = (
        "# CHLF(T)12-20 Motor Maintenance SOP\n\n"
        "## Bearing Limits & Replacement\n"
        "Fault code F-402 indicates drive-end bearing overtemperature above 85 C.\n\n"
        "| Parameter | Nominal | Critical Threshold |\n"
        "|---|---|---|\n"
        "| Bearing Temp | 55 C | 88 C |\n"
        "| Axial Clearance | 0.08 mm | 0.25 mm |\n"
    ).encode("utf-8")
    up_doc = client.post(
        f"/api/v1/asset-types/{pump_type['id']}/documents",
        data={
            "title": "CHLF Motor Bearing SOP",
            "kind": "sop",
            "type_part_id": str(motor_part["id"]),
            "provenance": "synthetic",
        },
        files={"file": ("motor_sop.md", sop_md, "text/markdown")},
    )
    assert up_doc.status_code == 201
    doc_id = up_doc.json()["id"]
    assert up_doc.json()["status"] == "ready"

    # 1. Part-scoped RAG question retrieves exact fault code F-402 & cites doc_id
    chat_ok = client.post(
        "/api/v1/ai/chat",
        json={
            "question": "What does fault code F-402 mean for bearing clearance?",
            "asset_id": asset_a["id"],
            "type_part_id": motor_part["id"],
        },
    )
    assert chat_ok.status_code == 200
    body_ok = chat_ok.json()
    assert body_ok["abstained"] is False
    assert any(c["document_id"] == doc_id for c in body_ok["citations"])
    assert "F-402" in body_ok["answer"]

    # 2. Unrelated question must abstain cleanly with empty citations
    chat_abs = client.post(
        "/api/v1/ai/chat",
        json={
            "question": "What is the nitrogen liquefaction temperature on Neptune?",
            "asset_id": asset_a["id"],
        },
    )
    assert chat_abs.status_code == 200
    assert chat_abs.json()["abstained"] is True
    assert chat_abs.json()["citations"] == []

    # 3. Click-a-part drawer endpoint returns inherited docs & AI summary
    drawer = client.get(
        f"/api/v1/ai/part-drawer?asset_id={asset_a['id']}&component_id=electricMotor"
    )
    assert drawer.status_code == 200
    assert drawer.json()["part_label"] == motor_part["label"]
    assert any(d["id"] == doc_id for d in drawer.json()["documents"])

    # 4. Auto-embed closed work order into machine-instance RAG KB
    rule = client.post(
        "/api/v1/rules",
        json={
            "asset_id": asset_a["id"],
            "type_part_id": motor_part["id"],
            "name": "Motor Seal Overheat",
            "response": "emergency",
            "match": "all",
            "sla_hours": 4,
            "is_enabled": True,
            "conditions": [
                {"metric_key": "pump_temperature", "operator": "gt", "value": 88.0, "duration_seconds": 0}
            ],
        },
    ).json()
    wo_id = client.post(
        f"/api/v1/telemetry/assets/{asset_a['id']}/inject-fault",
        json={"rule_id": rule["id"]},
    ).json()["work_orders_created"][0]["id"]

    # Create Approver + Tech for Plant A
    client.post(
        "/api/v1/users",
        json={
            "full_name": "Tech A",
            "email": "tech_e@example.com",
            "temporary_password": "Password123!",
            "role": "technician",
            "plant_id": plant_a["id"],
        },
    )
    client.post(
        "/api/v1/users",
        json={
            "full_name": "App A",
            "email": "app_e@example.com",
            "temporary_password": "Password123!",
            "role": "approver",
            "plant_id": plant_a["id"],
        },
    )

    tc = TestClient(client.app)
    tc.post("/api/v1/auth/login", json={"email": "tech_e@example.com", "password": "Password123!"})
    tc.post("/api/v1/auth/change-password", json={"current_password": "Password123!", "new_password": "Password123!9"})
    tc.post(
        f"/api/v1/technician/work-orders/{wo_id}/submit-qa",
        data={"repair_notes": "Replaced faulty mechanical seal SKF-9912 and torqued shaft collar."},
    )

    ac = TestClient(client.app)
    ac.post("/api/v1/auth/login", json={"email": "app_e@example.com", "password": "Password123!"})
    ac.post("/api/v1/auth/change-password", json={"current_password": "Password123!", "new_password": "Password123!9"})
    assert ac.post(f"/api/v1/approver/work-orders/{wo_id}/qa-close").status_code == 200

    # Ask chatbot about SKF-9912 -> retrieves auto-embedded Repair Record!
    kb_chat = tc.post(
        "/api/v1/ai/chat",
        json={"question": "Which seal kit replaced on Alpha Booster Pump SKF-9912?", "asset_id": asset_a["id"]},
    )
    assert kb_chat.status_code == 200
    assert kb_chat.json()["abstained"] is False
    assert "SKF-9912" in kb_chat.json()["answer"]

    # Cross-plant check: Plant A chatbot cannot read Plant B asset
    asset_b = client.post(
        "/api/v1/assets",
        json={
            "asset_type_id": pump_type["id"],
            "plant_id": plant_b["id"],
            "name": "Beta Pump",
            "tag": "BET-P1",
        },
    ).json()
    assert tc.post(
        "/api/v1/ai/chat",
        json={"question": "Pump limits", "asset_id": asset_b["id"]},
    ).status_code == 403
