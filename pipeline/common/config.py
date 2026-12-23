"""Project configuration and the method gates that protect unverified formulas."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CONFIG_DIR = ROOT / "config"
PUBLIC_DATA = ROOT / "public" / "data"


class MethodNotVerified(RuntimeError):
    """Raised when production code asks for a formula nobody has confirmed yet."""


#: Sections a study configuration may override. publication.json is not one of them, so a private
#: file can never loosen what a public build may contain.
OVERRIDABLE = {"methods", "qaqc", "fixed_r", "rusle", "project", "kma"}


def study_path() -> Path:
    """Private study parameters. STUDY_CONFIG points to another file, for example in a CI checkout."""
    return Path(os.environ.get("STUDY_CONFIG") or ROOT / "data_private" / "config" / "study.json")


def _merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in over.items():
        out[k] = _merge(out[k], v) if isinstance(v, dict) and isinstance(out.get(k), dict) else v
    return out


def load(name: str, profile: str = "study") -> dict[str, Any]:
    """config/<name>.json, overlaid with the settings of a profile.

    public: the repository file alone. demo: synthetic settings. study: private settings when installed.
    """
    base = json.loads((CONFIG_DIR / f"{name}.json").read_text(encoding="utf-8"))
    if profile == "public" or name not in OVERRIDABLE:
        return base
    path = CONFIG_DIR / "demo" / "study.json" if profile == "demo" else study_path()
    return _merge(base, json.loads(path.read_text(encoding="utf-8")).get(name, {})) if path.exists() else base


def require_method(name: str, methods: dict[str, Any] | None = None) -> dict[str, Any]:
    entry = (methods or load("methods"))[name]
    if not entry.get("verified"):
        raise MethodNotVerified(f"'{name}' is not verified in config/methods.json. {entry.get('question', '')}")
    if not entry.get("evidence"):
        raise MethodNotVerified(f"'{name}' is marked verified but 'evidence' is empty.")
    if missing := [k for k, v in (entry.get("parameters") or {}).items() if v is None]:
        raise MethodNotVerified(f"'{name}' has no value for {', '.join(missing)}. {entry.get('question', '')}")
    return entry


def write_json(path: Path, data: Any, *, compact: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    kwargs = {"separators": (",", ":")} if compact else {"indent": 2}
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, **kwargs) + "\n", encoding="utf-8")
