"""Upgrade all lemmas in word_bank.jsonl to Cambridge-style syllabified IPA.

- Preserves exact lemma count (5,586), keys, meanings, examples, and curated overrides.
- Bumps dataset_version to NEW_VERSION on every record so seed_library_from_dir
  updates existing SQLite/PostgreSQL rows automatically on startup (including the
  13 curated rows by ensuring reviewed_by is populated).
- Validates every record with validate_lemma_record() before atomic write.
- Updates dataset_manifest.json via write_dataset_manifest().
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.cambridge_phonetics import normalize_to_cambridge_ipa
from tools.vocab_pipeline.seed_library import write_dataset_manifest
from tools.vocab_pipeline.validators import validate_lemma_record

SEED_DIR = BACKEND_DIR / "data" / "library_seed"
NEW_VERSION = "2026.12.20-r1"


def upgrade_word_bank(seed_dir: Path = SEED_DIR, dataset_version: str = NEW_VERSION) -> dict[str, int]:
    bank_path = seed_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    raw_lines = [ln for ln in bank_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    out_lines: list[str] = []
    updated_uk = 0
    updated_us = 0
    dots_uk = 0
    dots_us = 0
    hard_error_count = 0

    for line in raw_lines:
        rec = json.loads(line)
        word = str(rec.get("word") or "").strip()
        old_uk = str(rec.get("ipa") or "").strip()
        old_us = str(rec.get("ipa_us") or "").strip()

        new_uk = normalize_to_cambridge_ipa(old_uk, accent="uk", word=word) if old_uk else ""
        new_us = normalize_to_cambridge_ipa(old_us, accent="us", word=word) if old_us else ""

        if new_uk != old_uk:
            rec["ipa"] = new_uk
            updated_uk += 1
        if new_us != old_us:
            rec["ipa_us"] = new_us
            updated_us += 1
        if "." in str(rec.get("ipa") or ""):
            dots_uk += 1
        if "." in str(rec.get("ipa_us") or ""):
            dots_us += 1

        rec["dataset_version"] = dataset_version
        if str(rec.get("source_kind") or "").strip().lower() == "curated":
            if not str(rec.get("reviewed_by") or "").strip():
                rec["reviewed_by"] = "cambridge_ipa_upgrade"

        hard_errors, _soft = validate_lemma_record(rec)
        if hard_errors:
            hard_error_count += 1
            print(f"HARD ERROR on {rec.get('lemma_id')}: {hard_errors}")

        out_lines.append(json.dumps(rec, ensure_ascii=False))

    if hard_error_count > 0:
        raise RuntimeError(f"Aborting write: {hard_error_count} hard validation errors detected.")

    # Atomic write back to word_bank.jsonl
    fd, tmp_name = tempfile.mkstemp(prefix=".word_bank_", suffix=".tmp", dir=str(seed_dir))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as tmp_f:
            tmp_f.write("\n".join(out_lines) + "\n")
        os.replace(tmp_name, bank_path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise

    manifest = write_dataset_manifest(seed_dir=seed_dir, dataset_version=dataset_version)
    return {
        "total": len(out_lines),
        "updated_uk": updated_uk,
        "updated_us": updated_us,
        "dots_uk": dots_uk,
        "dots_us": dots_us,
        "manifest_total": int(manifest["total_lemmas"]),
    }


if __name__ == "__main__":
    stats = upgrade_word_bank()
    print(json.dumps(stats, indent=2))
