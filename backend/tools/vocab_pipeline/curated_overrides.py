"""Reviewed, deterministic corrections for high-frequency library lemmas."""

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

OVERRIDE_FIELDS = ("pos", "meaning_en", "meaning_vi", "example_en", "example_vi")
_GENERIC_EXAMPLE = "understanding the term"


def load_curated_overrides(path: Path) -> dict[str, dict[str, str]]:
    """Load and validate word-keyed curated overrides from a JSON file."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Curated overrides must be a JSON object keyed by word.")

    validated: dict[str, dict[str, str]] = {}
    for raw_word, raw_override in raw.items():
        word = str(raw_word).strip().lower()
        if not word or not isinstance(raw_override, dict):
            raise ValueError(f"Invalid curated override for {raw_word!r}.")
        missing = [field for field in OVERRIDE_FIELDS if not str(raw_override.get(field) or "").strip()]
        if missing:
            raise ValueError(f"Curated override for {word!r} is missing: {', '.join(missing)}.")
        override = {field: str(raw_override[field]).strip() for field in OVERRIDE_FIELDS}
        if _GENERIC_EXAMPLE in override["example_en"].lower():
            raise ValueError(f"Curated override for {word!r} uses a generic example template.")
        validated[word] = override
    return validated


def apply_curated_override(
    record: Mapping[str, Any],
    overrides: Mapping[str, Mapping[str, str]],
) -> dict[str, Any]:
    """Apply reviewed content without changing a lemma's stable identity or metadata."""
    result = dict(record)
    word = str(result.get("word") or "").strip().lower()
    override = overrides.get(word)
    if override is None:
        return result

    missing = [field for field in OVERRIDE_FIELDS if not str(override.get(field) or "").strip()]
    if missing:
        raise ValueError(f"Curated override for {word!r} is missing: {', '.join(missing)}.")

    for field in OVERRIDE_FIELDS:
        result[field] = str(override[field]).strip()

    attribution = result.get("source_attribution")
    attribution = dict(attribution) if isinstance(attribution, dict) else {}
    attribution["en_source"] = "QuizFast Original"
    attribution["vi_source"] = "QuizFast Original"
    result["source_attribution"] = attribution
    return result
