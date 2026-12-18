"""Idempotent Vocabulary Library Seeder (SQLite + PostgreSQL compatible).

Reads canonical seed files from backend/data/library_seed/:
- word_bank.jsonl (one JSON object per line)
- library_sets.json (list of set definitions with ordered lemma_ids)

Guarantees:
- Never touches UserLemmaProgress, UserLibraryEnrollment, UserLemmaStar, StudySet, or Folder.
- Enforces monotonic field-group provenance guard (meaning, examples, relations)
  across 6 source_kind ranks: curated > base_ai_verified > ai_verified > base_ai > base > ai.
- Supports intentional override when incoming record is `curated` with `reviewed_by`
  and a newer `dataset_version` (or CLI `--force-override`), logging an audit trail.
- Bumps WordBankLemma.content_version ONLY when card content fields actually changed.
- Bumps LibrarySet.version ONLY when set membership or ordering actually changed.
"""

import hashlib
import json
import logging
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from models import LibrarySet, LibrarySetItem, WordBankLemma, utcnow
from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger("quizfast.library_seed")

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_SEED_DIR = BACKEND_DIR / "data" / "library_seed"

SOURCE_KIND_RANK: dict[str, int] = {
    "ai": 1,
    "base": 2,
    "base_ai": 3,
    "ai_verified": 4,
    "base_ai_verified": 5,
    "curated": 6,
}

FIELD_GROUPS: dict[str, tuple[str, ...]] = {
    "meaning": ("meaning_en", "meaning_vi", "ipa", "ipa_us", "cefr", "register"),
    "examples": ("example_en", "example_vi"),
    "relations": ("collocations", "word_family", "synonyms", "antonyms", "confusables"),
}

META_FIELDS: tuple[str, ...] = (
    "word",
    "pos",
    "frequency_rank",
    "topic_tags",
    "list_tags",
    "source_attribution",
    "status",
)


def _json_str(val: Any, default_empty: str) -> str:
    if isinstance(val, str):
        return val
    if val is None:
        return default_empty
    return json.dumps(val, ensure_ascii=False)


def _parse_json_dict(val: Any) -> dict[str, str]:
    if isinstance(val, dict):
        return {str(k): str(v) for k, v in val.items()}
    if isinstance(val, str) and val.strip():
        try:
            parsed = json.loads(val)
            if isinstance(parsed, dict):
                return {str(k): str(v) for k, v in parsed.items()}
        except Exception:
            pass
    return {}


def _parse_dt(val: Any) -> datetime | None:
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val
    if isinstance(val, str):
        try:
            return datetime.fromisoformat(val.replace("Z", "+00:00"))
        except Exception:
            return None
    return None


def _normalize_source_kind(val: Any) -> str:
    s = str(val or "base").strip().lower()
    return s if s in SOURCE_KIND_RANK else "base"


def _source_rank(kind: str) -> int:
    return SOURCE_KIND_RANK.get(_normalize_source_kind(kind), 2)


def _parse_version_tuple(version: str | None) -> tuple[int, ...]:
    """Parse numeric segments of a dataset_version so '2026.11.29-r10' > '2026.11.29-r2'."""
    if not version:
        return ()
    nums = re.findall(r"\d+", str(version))
    return tuple(int(n) for n in nums)


def _is_intentional_override(
    existing: WordBankLemma,
    incoming_source: str,
    incoming_reviewed_by: str | None,
    incoming_version: str | None,
    force_override: bool,
) -> bool:
    if force_override:
        return True
    if incoming_source == "curated" and incoming_reviewed_by:
        existing_version = existing.dataset_version or ""
        if _normalize_source_kind(existing.source_kind) != "curated":
            return True
        if incoming_version and _parse_version_tuple(incoming_version) > _parse_version_tuple(existing_version):
            return True
    return False


def write_dataset_manifest(
    seed_dir: Path | None = None,
    dataset_version: str | None = None,
) -> dict[str, Any]:
    """Generate dataset_manifest.json with SHA256 and source_kind counts for rollback."""
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    bank_path = target_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    raw_bytes = bank_path.read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    counts: dict[str, int] = {k: 0 for k in SOURCE_KIND_RANK}
    total = 0
    for line in raw_bytes.decode("utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        rec = json.loads(line)
        sk = _normalize_source_kind(rec.get("source_kind"))
        counts[sk] = counts.get(sk, 0) + 1
        total += 1

    now_iso = datetime.now(UTC).isoformat()
    version = dataset_version or datetime.now(UTC).strftime("%Y.%m.%d-r1")
    manifest = {
        "dataset_version": version,
        "generated_at": now_iso,
        "word_bank_sha256": sha256,
        "total_lemmas": total,
        "source_kind_counts": counts,
    }
    manifest_path = target_dir / "dataset_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def seed_library_from_dir(
    db: Session,
    seed_dir: Path | None = None,
    *,
    force_override: bool = False,
    only_short_meanings: bool = False,
) -> dict[str, int]:
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    bank_path = target_dir / "word_bank.jsonl"
    sets_path = target_dir / "library_sets.json"

    if not bank_path.exists() or not sets_path.exists():
        return {"lemmas_inserted": 0, "lemmas_updated": 0, "lemmas_skipped_guard": 0, "sets_inserted": 0, "sets_updated": 0}

    manifest_version: str | None = None
    manifest_path = target_dir / "dataset_manifest.json"
    if manifest_path.exists():
        try:
            manifest_version = json.loads(manifest_path.read_text(encoding="utf-8")).get("dataset_version")
        except Exception:
            manifest_version = None

    existing_lemmas: dict[str, WordBankLemma] = {
        row.lemma_id: row for row in db.query(WordBankLemma).all()
    }

    lemmas_inserted = 0
    lemmas_updated = 0
    lemmas_skipped_guard = 0
    updated_lemma_ids: set[str] = set()
    now = utcnow()

    with bank_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            lemma_id = str(rec["lemma_id"]).strip()
            incoming_source = _normalize_source_kind(rec.get("source_kind"))
            incoming_field_sources = _parse_json_dict(rec.get("field_sources"))
            for grp in FIELD_GROUPS:
                incoming_field_sources.setdefault(grp, incoming_source)

            incoming_version = str(rec.get("dataset_version") or manifest_version or "").strip() or None
            incoming_reviewed_by = str(rec.get("reviewed_by") or "").strip() or None
            incoming_reviewed_at = _parse_dt(rec.get("reviewed_at"))
            incoming_enriched_at = _parse_dt(rec.get("enriched_at"))
            incoming_confidence = rec.get("confidence")
            if incoming_confidence is not None:
                try:
                    incoming_confidence = float(incoming_confidence)
                except (TypeError, ValueError):
                    incoming_confidence = None

            fields = {
                "word": str(rec["word"]).strip(),
                "pos": str(rec.get("pos") or "n").strip(),
                "ipa": str(rec.get("ipa") or "").strip(),
                "ipa_us": str(rec.get("ipa_us") or "").strip(),
                "cefr": str(rec.get("cefr") or "").strip(),
                "frequency_rank": rec.get("frequency_rank"),
                "meaning_en": str(rec.get("meaning_en") or "").strip(),
                "meaning_vi": str(rec.get("meaning_vi") or "").strip(),
                "short_meaning_vi": (str(rec.get("short_meaning_vi") or "").strip() or None),
                "short_meaning_status": str(rec.get("short_meaning_status") or ("auto" if str(rec.get("short_meaning_vi") or "").strip() else "missing")).strip(),
                "short_meaning_version": int(rec.get("short_meaning_version") or 1),
                "example_en": str(rec.get("example_en") or "").strip(),
                "example_vi": str(rec.get("example_vi") or "").strip(),
                "collocations": _json_str(rec.get("collocations"), "[]"),
                "word_family": _json_str(rec.get("word_family"), "[]"),
                "synonyms": _json_str(rec.get("synonyms"), "[]"),
                "antonyms": _json_str(rec.get("antonyms"), "[]"),
                "confusables": _json_str(rec.get("confusables"), "[]"),
                "register": str(rec.get("register") or "").strip(),
                "topic_tags": _json_str(rec.get("topic_tags"), "[]"),
                "list_tags": _json_str(rec.get("list_tags"), "[]"),
                "source_attribution": _json_str(rec.get("source_attribution"), "{}"),
                "status": str(rec.get("status") or "published").strip(),
            }

            existing = existing_lemmas.get(lemma_id)
            if only_short_meanings:
                if existing is None:
                    continue
                if existing.short_meaning_status == "human_verified" and not force_override:
                    lemmas_skipped_guard += 1
                    continue
                in_short = fields["short_meaning_vi"]
                in_status = fields["short_meaning_status"]
                in_ver = fields["short_meaning_version"]
                if in_short and (
                    existing.short_meaning_vi != in_short
                    or existing.short_meaning_status != in_status
                    or int(existing.short_meaning_version or 1) != in_ver
                ):
                    existing.short_meaning_vi = in_short
                    existing.short_meaning_status = in_status
                    existing.short_meaning_version = in_ver
                    existing.content_version = int(existing.content_version or 1) + 1
                    existing.updated_at = now
                    lemmas_updated += 1
                    updated_lemma_ids.add(lemma_id)
                continue

            if existing is None:
                row = WordBankLemma(
                    lemma_id=lemma_id,
                    content_version=1,
                    updated_at=now,
                    source_kind=incoming_source,
                    field_sources=json.dumps(incoming_field_sources, ensure_ascii=False),
                    confidence=incoming_confidence,
                    reviewed_at=incoming_reviewed_at,
                    reviewed_by=incoming_reviewed_by,
                    dataset_version=incoming_version,
                    enriched_at=incoming_enriched_at,
                    **fields,
                )
                db.add(row)
                existing_lemmas[lemma_id] = row
                lemmas_inserted += 1
                updated_lemma_ids.add(lemma_id)
            else:
                override = _is_intentional_override(
                    existing, incoming_source, incoming_reviewed_by, incoming_version, force_override
                )
                existing_source = _normalize_source_kind(existing.source_kind)
                existing_fs = _parse_json_dict(existing.field_sources)
                for grp in FIELD_GROUPS:
                    existing_fs.setdefault(grp, existing_source)

                changed = False
                blocked_any = False

                if override:
                    logger.info(
                        "[Seed Override] lemma=%s %s(%s) -> %s(%s) by=%s force=%s",
                        lemma_id,
                        existing_source,
                        existing.dataset_version,
                        incoming_source,
                        incoming_version,
                        incoming_reviewed_by,
                        force_override,
                    )
                    short_fields = {"short_meaning_vi", "short_meaning_status", "short_meaning_version"}
                    preserve_short = (not force_override) and (
                        existing.short_meaning_status == "human_verified"
                        or not fields.get("short_meaning_vi")
                    )
                    for k, v in fields.items():
                        if preserve_short and k in short_fields:
                            continue
                        if getattr(existing, k) != v:
                            setattr(existing, k, v)
                            changed = True
                    existing.source_kind = incoming_source
                    existing.field_sources = json.dumps(incoming_field_sources, ensure_ascii=False)
                    if incoming_confidence is not None:
                        existing.confidence = incoming_confidence
                    if incoming_reviewed_by is not None:
                        existing.reviewed_by = incoming_reviewed_by
                    if incoming_reviewed_at is not None:
                        existing.reviewed_at = incoming_reviewed_at
                    if incoming_enriched_at is not None:
                        existing.enriched_at = incoming_enriched_at
                    if incoming_version is not None:
                        existing.dataset_version = incoming_version
                else:
                    # Update non-guarded metadata fields if row is not curated-locked
                    if existing_source != "curated":
                        for k in META_FIELDS:
                            if getattr(existing, k) != fields[k]:
                                setattr(existing, k, fields[k])
                                changed = True

                    # Monotonic field-group guard for meaning / examples / relations.
                    # Existing `curated` groups are strictly locked unless `override=True`.
                    new_fs = dict(existing_fs)
                    for grp, grp_cols in FIELD_GROUPS.items():
                        in_grp_src = _normalize_source_kind(incoming_field_sources.get(grp, incoming_source))
                        ex_grp_src = _normalize_source_kind(existing_fs.get(grp, existing_source))
                        if ex_grp_src == "curated":
                            if any(getattr(existing, col) != fields[col] for col in grp_cols):
                                blocked_any = True
                            continue
                        if _source_rank(in_grp_src) >= _source_rank(ex_grp_src):
                            grp_changed = False
                            for col in grp_cols:
                                if getattr(existing, col) != fields[col]:
                                    setattr(existing, col, fields[col])
                                    grp_changed = True
                            if grp_changed or _source_rank(in_grp_src) > _source_rank(ex_grp_src):
                                new_fs[grp] = in_grp_src
                                changed = True
                        else:
                            if any(getattr(existing, col) != fields[col] for col in grp_cols):
                                blocked_any = True

                    if _source_rank(incoming_source) > _source_rank(existing_source):
                        existing.source_kind = incoming_source
                        changed = True
                    # Update short_meaning_vi unless locked by human_verified
                    if existing.short_meaning_status != "human_verified" and fields["short_meaning_vi"]:
                        if (
                            existing.short_meaning_vi != fields["short_meaning_vi"]
                            or existing.short_meaning_status != fields["short_meaning_status"]
                            or int(existing.short_meaning_version or 1) != fields["short_meaning_version"]
                        ):
                            existing.short_meaning_vi = fields["short_meaning_vi"]
                            existing.short_meaning_status = fields["short_meaning_status"]
                            existing.short_meaning_version = fields["short_meaning_version"]
                            changed = True
                    if new_fs != existing_fs:
                        existing.field_sources = json.dumps(new_fs, ensure_ascii=False)
                        changed = True
                    if changed:
                        if incoming_confidence is not None:
                            existing.confidence = incoming_confidence
                        if incoming_reviewed_by is not None:
                            existing.reviewed_by = incoming_reviewed_by
                        if incoming_reviewed_at is not None:
                            existing.reviewed_at = incoming_reviewed_at
                        if incoming_enriched_at is not None:
                            existing.enriched_at = incoming_enriched_at
                        if incoming_version is not None:
                            existing.dataset_version = incoming_version

                if blocked_any and not changed:
                    lemmas_skipped_guard += 1
                if changed:
                    existing.content_version = int(existing.content_version or 1) + 1
                    existing.updated_at = now
                    lemmas_updated += 1
                    updated_lemma_ids.add(lemma_id)

    db.flush()

    sets_inserted = 0
    sets_updated = 0
    if only_short_meanings:
        if updated_lemma_ids:
            affected_set_ids = [
                r[0]
                for r in db.query(LibrarySetItem.set_id)
                .filter(LibrarySetItem.lemma_id.in_(updated_lemma_ids))
                .distinct()
                .all()
            ]
            for sid in affected_set_ids:
                existing_set = db.get(LibrarySet, sid)
                if existing_set is not None:
                    existing_set.version = int(existing_set.version or 1) + 1
                    existing_set.updated_at = now
                    sets_updated += 1
        db.commit()
        summary = {
            "lemmas_inserted": lemmas_inserted,
            "lemmas_updated": lemmas_updated,
            "sets_inserted": sets_inserted,
            "sets_updated": sets_updated,
        }
        if lemmas_skipped_guard:
            summary["lemmas_skipped_guard"] = lemmas_skipped_guard
        logger.info("Library seed summary (only_short_meanings): %s", summary)
        return summary

    raw_sets: list[dict[str, Any]] = json.loads(sets_path.read_text(encoding="utf-8"))
    existing_sets: dict[str, LibrarySet] = {row.id: row for row in db.query(LibrarySet).all()}
    existing_items_by_set: dict[str, list[str]] = {}
    for sid, lid in (
        db.query(LibrarySetItem.set_id, LibrarySetItem.lemma_id)
        .order_by(LibrarySetItem.set_id.asc(), LibrarySetItem.position.asc())
        .all()
    ):
        existing_items_by_set.setdefault(sid, []).append(lid)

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
            current_items = existing_items_by_set.get(set_id, [])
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

    if lemmas_inserted or lemmas_updated or sets_inserted or sets_updated:
        bump_library_catalog_revision(db)

    db.commit()
    summary = {
        "lemmas_inserted": lemmas_inserted,
        "lemmas_updated": lemmas_updated,
        "sets_inserted": sets_inserted,
        "sets_updated": sets_updated,
    }
    if lemmas_skipped_guard:
        summary["lemmas_skipped_guard"] = lemmas_skipped_guard
    logger.info("Library seed summary: %s", summary)
    return summary


SEED_FINGERPRINT_PREFIX = "library_seed_sha256:"
CATALOG_REVISION_PREFIX = "library_catalog_rev:"


def bump_library_catalog_revision(db: Session) -> str:
    """Update the DB-backed catalog revision token inside the caller's active transaction."""
    rev = f"{CATALOG_REVISION_PREFIX}{uuid.uuid4().hex}"
    db.execute(
        text(
            "CREATE TABLE IF NOT EXISTS schema_migrations "
            "(version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
        )
    )
    db.execute(
        text("DELETE FROM schema_migrations WHERE version LIKE :prefix"),
        {"prefix": f"{CATALOG_REVISION_PREFIX}%"},
    )
    db.execute(
        text("INSERT INTO schema_migrations (version) VALUES (:v)"),
        {"v": rev},
    )
    return rev


def get_library_catalog_revision(db: Session) -> str | None:
    """Read current DB-backed catalog revision token, or None if table/row doesn't exist yet."""
    try:
        with db.begin_nested():
            row = db.execute(
                text("SELECT version FROM schema_migrations WHERE version LIKE :prefix LIMIT 1"),
                {"prefix": f"{CATALOG_REVISION_PREFIX}%"},
            ).fetchone()
            return str(row[0]) if row else None
    except Exception:
        return None


def compute_seed_fingerprint(seed_dir: Path | None = None) -> str | None:
    """Compute combined SHA-256 hex digest of (word_bank.jsonl, library_sets.json, optional dataset_manifest.json)."""
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    bank_path = target_dir / "word_bank.jsonl"
    sets_path = target_dir / "library_sets.json"
    if not bank_path.exists() or not sets_path.exists():
        return None
    paths = [bank_path, sets_path]
    manifest_path = target_dir / "dataset_manifest.json"
    if manifest_path.exists():
        paths.append(manifest_path)
    h = hashlib.sha256()
    for p in paths:
        h.update(p.name.encode("utf-8"))
        h.update(b"\0")
        with p.open("rb") as fh:
            for chunk in iter(lambda: fh.read(65536), b""):
                h.update(chunk)
        h.update(b"\0")
    return h.hexdigest()


def seed_library_if_needed(db: Session, seed_dir: Path | None = None) -> dict[str, int] | None:
    target_dir = Path(seed_dir) if seed_dir else DEFAULT_SEED_DIR
    digest = compute_seed_fingerprint(target_dir)
    if digest is None:
        return None

    marker = f"{SEED_FINGERPRINT_PREFIX}{digest}"
    try:
        db.execute(
            text(
                "CREATE TABLE IF NOT EXISTS schema_migrations "
                "(version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
            )
        )
        found = db.execute(
            text("SELECT version FROM schema_migrations WHERE version = :v"),
            {"v": marker},
        ).fetchone()
        if found is not None:
            has_lemmas = db.query(WordBankLemma.lemma_id).first() is not None
            has_sets = db.query(LibrarySet.id).first() is not None
            if has_lemmas and has_sets:
                logger.info("Library seed unchanged (%s); skipping full parse.", digest[:12])
                return {
                    "lemmas_inserted": 0,
                    "lemmas_updated": 0,
                    "sets_inserted": 0,
                    "sets_updated": 0,
                    "skipped_unchanged": 1,
                }
    except Exception as exc:
        db.rollback()
        logger.debug("Seed fingerprint check fallback to full seed: %s", exc)

    summary = seed_library_from_dir(db, seed_dir=target_dir)
    try:
        db.execute(
            text("DELETE FROM schema_migrations WHERE version LIKE :prefix"),
            {"prefix": f"{SEED_FINGERPRINT_PREFIX}%"},
        )
        db.execute(
            text("INSERT INTO schema_migrations (version) VALUES (:v)"),
            {"v": marker},
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.warning("Failed to record library seed fingerprint: %s", exc)
    return summary


if __name__ == "__main__":
    import argparse
    import sys
    sys.path.insert(0, str(BACKEND_DIR))
    from database import SessionLocal, initialize_database

    parser = argparse.ArgumentParser(description="Seed QuizFast vocabulary library.")
    parser.add_argument("--force-override", action="store_true", help="Force override existing guarded rows (audited).")
    parser.add_argument("--only-short-meanings", action="store_true", help="Idempotently update only short_meaning_vi fields for non-human_verified rows.")
    parser.add_argument("--write-manifest", action="store_true", help="Write dataset_manifest.json before seeding.")
    parser.add_argument("--version", type=str, default=None, help="Optional dataset_version tag.")
    args = parser.parse_args()

    if args.write_manifest:
        m = write_dataset_manifest(dataset_version=args.version)
        print("Manifest:", json.dumps(m, ensure_ascii=False))

    initialize_database()
    session = SessionLocal()
    try:
        res = seed_library_from_dir(
            session,
            force_override=args.force_override,
            only_short_meanings=args.only_short_meanings,
        )
        print(json.dumps(res, indent=2))
    finally:
        session.close()
