"""Idempotent Vocabulary Library Seeder (SQLite + PostgreSQL compatible).

Reads canonical seed files from backend/data/library_seed/:
- word_bank.jsonl (one JSON object per line)
- library_sets.json (list of set definitions with ordered lemma_ids)

Guarantees:
- Never touches UserLemmaProgress, UserLibraryEnrollment, UserLemmaStar, StudySet, or Folder.
- Bumps WordBankLemma.content_version ONLY when card content fields actually changed.
- Bumps LibrarySet.version ONLY when set membership or ordering actually changed.
"""

import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from models import LibrarySet, LibrarySetItem, WordBankLemma, utcnow

logger = logging.getLogger("quizfast.library_seed")

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_SEED_DIR = BACKEND_DIR / "data" / "library_seed"


def _json_str(val: Any, default_empty: str) -> str:
    if isinstance(val, str):
        return val
    if val is None:
        return default_empty
    return json.dumps(val, ensure_ascii=False)


def seed_library_from_dir(db: Session, seed_dir: Optional[Path] = None) -> Dict[str, int]:
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    bank_path = target_dir / "word_bank.jsonl"
    sets_path = target_dir / "library_sets.json"

    if not bank_path.exists() or not sets_path.exists():
        return {"lemmas_inserted": 0, "lemmas_updated": 0, "sets_inserted": 0, "sets_updated": 0}

    existing_lemmas: Dict[str, WordBankLemma] = {
        row.lemma_id: row for row in db.query(WordBankLemma).all()
    }

    lemmas_inserted = 0
    lemmas_updated = 0
    updated_lemma_ids: set[str] = set()
    now = utcnow()

    with bank_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            lemma_id = str(rec["lemma_id"]).strip()
            fields = {
                "word": str(rec["word"]).strip(),
                "pos": str(rec.get("pos") or "n").strip(),
                "ipa": str(rec.get("ipa") or "").strip(),
                "ipa_us": str(rec.get("ipa_us") or "").strip(),
                "cefr": str(rec.get("cefr") or "").strip(),
                "frequency_rank": rec.get("frequency_rank"),
                "meaning_en": str(rec.get("meaning_en") or "").strip(),
                "meaning_vi": str(rec.get("meaning_vi") or "").strip(),
                "example_en": str(rec.get("example_en") or "").strip(),
                "example_vi": str(rec.get("example_vi") or "").strip(),
                "collocations": _json_str(rec.get("collocations"), "[]"),
                "word_family": _json_str(rec.get("word_family"), "[]"),
                "topic_tags": _json_str(rec.get("topic_tags"), "[]"),
                "list_tags": _json_str(rec.get("list_tags"), "[]"),
                "source_attribution": _json_str(rec.get("source_attribution"), "{}"),
                "status": str(rec.get("status") or "published").strip(),
            }
            existing = existing_lemmas.get(lemma_id)
            if existing is None:
                row = WordBankLemma(lemma_id=lemma_id, content_version=1, updated_at=now, **fields)
                db.add(row)
                existing_lemmas[lemma_id] = row
                lemmas_inserted += 1
                updated_lemma_ids.add(lemma_id)
            else:
                changed = False
                for k, v in fields.items():
                    if getattr(existing, k) != v:
                        setattr(existing, k, v)
                        changed = True
                if changed:
                    existing.content_version = int(existing.content_version or 1) + 1
                    existing.updated_at = now
                    lemmas_updated += 1
                    updated_lemma_ids.add(lemma_id)

    db.flush()

    raw_sets: List[Dict[str, Any]] = json.loads(sets_path.read_text(encoding="utf-8"))
    existing_sets: Dict[str, LibrarySet] = {row.id: row for row in db.query(LibrarySet).all()}
    sets_inserted = 0
    sets_updated = 0

    for s_rec in raw_sets:
        set_id = str(s_rec["id"]).strip()
        lemma_ids = [str(lid).strip() for lid in (s_rec.get("lemma_ids") or []) if str(lid).strip() in existing_lemmas]
        meta = {
            "slug": str(s_rec["slug"]).strip(),
            "title": str(s_rec["title"]).strip(),
            "description": str(s_rec.get("description") or "").strip(),
            "track": str(s_rec["track"]).strip(),
            "unit_group": str(s_rec.get("unit_group") or "").strip(),
            "topic_tag": str(s_rec.get("topic_tag") or "").strip(),
            "lesson_no": s_rec.get("lesson_no"),
            "cefr_band": str(s_rec.get("cefr_band") or "").strip(),
            "lemma_count": len(lemma_ids),
            "order_index": int(s_rec.get("order_index") or 0),
            "is_published": bool(s_rec.get("is_published", True)),
        }
        existing_set = existing_sets.get(set_id)
        if existing_set is None:
            existing_set = LibrarySet(id=set_id, version=1, updated_at=now, **meta)
            db.add(existing_set)
            db.flush()
            for pos_idx, lid in enumerate(lemma_ids):
                db.add(LibrarySetItem(set_id=set_id, lemma_id=lid, position=pos_idx))
            existing_sets[set_id] = existing_set
            sets_inserted += 1
        else:
            current_items = [
                r[0]
                for r in db.query(LibrarySetItem.lemma_id)
                .filter(LibrarySetItem.set_id == set_id)
                .order_by(LibrarySetItem.position.asc())
                .all()
            ]
            meta_changed = False
            for k, v in meta.items():
                if getattr(existing_set, k) != v:
                    setattr(existing_set, k, v)
                    meta_changed = True
            membership_changed = current_items != lemma_ids
            content_changed = any(lid in updated_lemma_ids for lid in lemma_ids)
            if membership_changed:
                db.query(LibrarySetItem).filter(LibrarySetItem.set_id == set_id).delete(synchronize_session=False)
                db.flush()
                for pos_idx, lid in enumerate(lemma_ids):
                    db.add(LibrarySetItem(set_id=set_id, lemma_id=lid, position=pos_idx))
            if membership_changed or content_changed:
                existing_set.version = int(existing_set.version or 1) + 1
            if meta_changed or membership_changed or content_changed:
                existing_set.updated_at = now
                sets_updated += 1

    db.commit()
    summary = {
        "lemmas_inserted": lemmas_inserted,
        "lemmas_updated": lemmas_updated,
        "sets_inserted": sets_inserted,
        "sets_updated": sets_updated,
    }
    logger.info("Library seed summary: %s", summary)
    return summary


def seed_library_if_needed(db: Session, seed_dir: Optional[Path] = None) -> Optional[Dict[str, int]]:
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    if not (target_dir / "word_bank.jsonl").exists() or not (target_dir / "library_sets.json").exists():
        return None
    return seed_library_from_dir(db, seed_dir=target_dir)


if __name__ == "__main__":
    import sys
    sys.path.insert(0, str(BACKEND_DIR))
    from database import SessionLocal, initialize_database

    initialize_database()
    session = SessionLocal()
    try:
        res = seed_library_from_dir(session)
        print(json.dumps(res, indent=2))
    finally:
        session.close()
