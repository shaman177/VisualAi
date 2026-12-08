import json
from pathlib import Path
from typing import Any

MANIFEST_DIR = Path(__file__).resolve().parent / "manifests"
MODEL_ORDER = ["fanel_mikser", "chlf_12_20", "nis_50_32_160"]


def load_all_manifests() -> list[dict[str, Any]]:
    manifests: list[dict[str, Any]] = []
    by_key: dict[str, dict[str, Any]] = {}
    for file_path in sorted(MANIFEST_DIR.glob("*.manifest.json")):
        data = json.loads(file_path.read_text(encoding="utf-8"))
        by_key[data["model_key"]] = data

    for key in MODEL_ORDER:
        if key in by_key:
            manifests.append(by_key.pop(key))
    for key in sorted(by_key):
        manifests.append(by_key[key])
    return manifests


def get_manifest_by_key(model_key: str) -> dict[str, Any] | None:
    for manifest in load_all_manifests():
        if manifest["model_key"] == model_key:
            return manifest
    return None
