"""Level 2 Dictionary Batch Enrichment Pipeline (Resumable, Adaptive Batching, Multi-Key).

Publishing workflow agreed in Dual-Brain PLAN.md:
- Wave 1 (batch_size=10): fix generic_example / empty_collocations / empty_word_family (frequency_rank ASC).
- Wave 2 (batch_size=5, or 3 for top-1000 polysemous words): enrich synonyms, antonyms, confusables, register.
- Uses llm_router (GROQ_API_KEYS rotation + GROQ_BATCH_MODEL + OpenCode/OpenRouter/Ollama fallback).
- Append-only JSONL checkpoint after every batch -> zero wasted tokens on 429 or interruption.
- Strict formal validator -> promotes to `base_ai` ONLY.
  `base_ai_verified` requires independent semantic check (--verify-semantic) or human review.
- Never overwrites `curated` records.
- Runs golden_set.json regression before writing word_bank.jsonl + dataset_manifest.json + seeding DB.
"""

import argparse
import asyncio
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Tuple

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[3]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from tools.vocab_pipeline.enrich_and_validate import extract_json_array
from tools.vocab_pipeline.seed_library import (
    DEFAULT_SEED_DIR,
    seed_library_from_dir,
    write_dataset_manifest,
)
from tools.vocab_pipeline.validators import (
    contains_cjk,
    is_generic_placeholder_example,
    validate_dict_enrichment,
)

logger = logging.getLogger("quizfast.dict_batch_enrich")

DEFAULT_CHECKPOINT_PATH = REPO_ROOT / ".scratch" / "vocab_raw" / "dict_enrich_checkpoint.jsonl"
DEFAULT_GOLDEN_PATH = DEFAULT_SEED_DIR / "golden_set.json"


def _parse_list(val: Any) -> List[Any]:
    if isinstance(val, list):
        return val
    if isinstance(val, str) and val.strip():
        try:
            p = json.loads(val)
            return p if isinstance(p, list) else []
        except Exception:
            return []
    return []


def _parse_dict(val: Any) -> Dict[str, Any]:
    if isinstance(val, dict):
        return val
    if isinstance(val, str) and val.strip():
        try:
            p = json.loads(val)
            return p if isinstance(p, dict) else {}
        except Exception:
            return {}
    return {}


_FUNCTION_WORD_POS = {"det", "prep", "conj", "pron", "interj", "art"}


def needs_wave1(rec: Dict[str, Any]) -> bool:
    sk = str(rec.get("source_kind") or "base").lower()
    if sk == "curated":
        return False
    if is_generic_placeholder_example(rec.get("example_en")):
        return True
    fs = _parse_dict(rec.get("field_sources"))
    relations_done = str(fs.get("relations") or sk).lower() in ("base_ai", "base_ai_verified", "ai_verified", "curated")
    if relations_done:
        return False
    if not _parse_list(rec.get("collocations")):
        return True
    pos = str(rec.get("pos") or "").strip().lower()
    if pos not in _FUNCTION_WORD_POS and not _parse_list(rec.get("word_family")):
        return True
    return False


def needs_wave2(rec: Dict[str, Any]) -> bool:
    if str(rec.get("source_kind") or "base").lower() == "curated":
        return False
    has_syn = bool(_parse_list(rec.get("synonyms")))
    has_ant = bool(_parse_list(rec.get("antonyms")))
    has_conf = bool(_parse_list(rec.get("confusables")))
    has_reg = bool(str(rec.get("register") or "").strip())
    return not (has_syn and has_reg and (has_ant or has_conf))


def select_adaptive_batch_size(wave: int, rec: Dict[str, Any], multi_pos_words: set[str]) -> int:
    """Adaptive batch sizing agreed with Muse:
    - Wave 1: 10 words/batch
    - Wave 2 top-1000 polysemous words: 3 words/batch
    - Wave 2 remaining words: 5 words/batch
    """
    if wave == 1:
        return 10
    rank = rec.get("frequency_rank")
    w = str(rec.get("word") or "").strip().lower()
    if (rank is not None and rank <= 1000) and w in multi_pos_words:
        return 3
    return 5


def build_adaptive_batches(
    records: List[Dict[str, Any]],
    wave: int,
    multi_pos_words: set[str],
) -> List[List[Dict[str, Any]]]:
    batches: List[List[Dict[str, Any]]] = []
    cur: List[Dict[str, Any]] = []
    cur_cap = 10
    for rec in records:
        cap = select_adaptive_batch_size(wave, rec, multi_pos_words)
        if cur and (len(cur) >= cur_cap or cap < cur_cap):
            batches.append(cur)
            cur = []
            cur_cap = cap
        elif not cur:
            cur_cap = cap
        cur.append(rec)
        if len(cur) >= cur_cap:
            batches.append(cur)
            cur = []
    if cur:
        batches.append(cur)
    return batches


def load_checkpoint(path: Path = DEFAULT_CHECKPOINT_PATH) -> Dict[str, Dict[str, Any]]:
    data: Dict[str, Dict[str, Any]] = {}
    if not path.exists():
        return data
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                lid = str(rec.get("lemma_id") or "").strip()
                if lid:
                    data[lid] = rec
            except Exception:
                continue
    return data


def append_checkpoint(records: List[Dict[str, Any]], path: Path = DEFAULT_CHECKPOINT_PATH) -> None:
    if not records:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def build_dict_enrich_prompt(batch: List[Dict[str, Any]], wave: int) -> str:
    compact = [
        {
            "lemma_id": r["lemma_id"],
            "word": r["word"],
            "pos": r.get("pos", "n"),
            "meaning_en": (r.get("meaning_en") or "")[:120],
            "meaning_vi": (r.get("meaning_vi") or "")[:100],
            "needs_example": is_generic_placeholder_example(r.get("example_en")),
        }
        for r in batch
    ]
    return (
        "You are an expert English-Vietnamese lexicographer enriching QuizFast dictionary entries.\n"
        f"Mode: Wave {wave}. For EACH item below, return a JSON object with the EXACT same `lemma_id`.\n"
        "Strict rules:\n"
        "- Stay strictly aligned with the given `pos` and `meaning_vi`.\n"
        "- If `needs_example` is true, provide natural `example_en` (7-16 words containing the target word) and `example_vi` (natural Vietnamese).\n"
        "- `collocations`: 2-4 high-frequency natural collocations (English strings).\n"
        "- `word_family`: 0-4 true morphological derivations ONLY (e.g. 'acquire' -> 'acquisition', 'acquired'). NEVER invent homophones or prefix-similar unrelated words (e.g. 'to'->'too/two', 'for'->'forest', 'all'->'alleged'). Return [] for function words (det, prep, conj, pron, auxiliary) or words without true derivations; NEVER repeat the target word itself.\n"
        "- `synonyms`: 1-4 sense-aligned English synonyms (NEVER include the target word itself).\n"
        "- `antonyms`: 0-3 sense-aligned English antonyms (empty list [] if none).\n"
        "- `confusables`: 0-2 commonly confused words as objects [{\"word\": \"...\", \"note_vi\": \"ngắn gọn phân biệt\"}].\n"
        "- `register`: one of neutral, formal, informal, slang, academic, technical, business, medical, legal, literary.\n"
        "- NO Chinese characters, NO placeholders.\n"
        "Output ONLY a valid JSON array, zero markdown prose.\n"
        f"Input:\n{json.dumps(compact, ensure_ascii=False)}"
    )


def apply_enrichment_to_record(
    base_rec: Dict[str, Any],
    enriched: Dict[str, Any],
    *,
    dataset_version: str,
    semantic_verified: bool = False,
    verifier_name: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """Merge AI enrichment into a copy of base_rec and run formal validator.

    Never mutates `curated` records. Passing formal validation sets `base_ai` ONLY;
    `base_ai_verified` is only set when `semantic_verified=True`.
    """
    if str(base_rec.get("source_kind") or "base").lower() == "curated":
        return None, ["curated_locked"]

    merged = dict(base_rec)
    now_iso = datetime.now(timezone.utc).isoformat()
    word_low = str(merged.get("word") or "").strip().lower()

    examples_updated = False
    if is_generic_placeholder_example(merged.get("example_en")):
        ex_en = str(enriched.get("example_en") or "").strip()
        ex_vi = str(enriched.get("example_vi") or "").strip()
        if ex_en and ex_vi and not is_generic_placeholder_example(ex_en):
            merged["example_en"] = ex_en
            merged["example_vi"] = ex_vi
            examples_updated = True

    for list_field in ("collocations", "word_family", "synonyms", "antonyms"):
        # Preserve existing non-empty curated/base collocations and word_family
        if list_field in ("collocations", "word_family") and _parse_list(base_rec.get(list_field)):
            continue
        incoming = enriched.get(list_field)
        if isinstance(incoming, list):
            cleaned = [
                str(x).strip()
                for x in incoming
                if isinstance(x, str) and x.strip() and not contains_cjk(x)
            ]
            if list_field in ("word_family", "synonyms", "antonyms"):
                cleaned = [x for x in cleaned if x.lower() != word_low]
            if cleaned:
                merged[list_field] = list(dict.fromkeys(cleaned))[:6]
            elif list_field in ("synonyms", "antonyms") and merged.get(list_field) is None:
                merged[list_field] = []

    conf = enriched.get("confusables")
    if isinstance(conf, list):
        valid_conf = []
        for item in conf[:3]:
            if isinstance(item, dict):
                cw = str(item.get("word") or "").strip()
                cn = str(item.get("note_vi") or "").strip()
                if cw and cn and cw.lower() != word_low and not contains_cjk(cw) and not contains_cjk(cn):
                    valid_conf.append({"word": cw, "note_vi": cn})
        if valid_conf:
            merged["confusables"] = valid_conf

    reg = str(enriched.get("register") or "").strip().lower()
    if reg:
        merged["register"] = reg

    hard, _soft = validate_dict_enrichment(merged)
    if hard:
        return None, hard

    target_kind = "base_ai_verified" if semantic_verified else "base_ai"
    fs = _parse_dict(merged.get("field_sources"))
    fs.setdefault("meaning", str(base_rec.get("source_kind") or "base"))
    fs.setdefault("examples", str(base_rec.get("source_kind") or "base"))
    if examples_updated:
        fs["examples"] = target_kind
    fs["relations"] = target_kind
    merged["source_kind"] = target_kind
    merged["field_sources"] = fs
    merged["dataset_version"] = dataset_version
    merged["enriched_at"] = now_iso
    if semantic_verified and verifier_name:
        merged["reviewed_by"] = f"verifier:{verifier_name}"
        merged["reviewed_at"] = now_iso
        merged["confidence"] = 0.92
    else:
        merged["confidence"] = 0.78

    return merged, []


def run_golden_set_check(
    records_by_id: Dict[str, Dict[str, Any]],
    golden_path: Path = DEFAULT_GOLDEN_PATH,
) -> List[str]:
    """Verify golden regression words have valid meanings & non-placeholder examples."""
    if not golden_path.exists():
        return []
    golden = json.loads(golden_path.read_text(encoding="utf-8"))
    failures: List[str] = []
    for item in golden:
        lid = item.get("lemma_id")
        rec = records_by_id.get(lid)
        if not rec:
            failures.append(f"missing_golden:{lid}")
            continue
        hard, _ = validate_dict_enrichment(rec)
        if hard:
            failures.append(f"golden_failed:{lid}:{','.join(hard)}")
        for banned in item.get("banned_meaning_substrings") or []:
            if banned.lower() in str(rec.get("meaning_vi") or "").lower():
                failures.append(f"golden_banned_meaning:{lid}:{banned}")
    return failures


async def enrich_batch_call(batch: List[Dict[str, Any]], wave: int) -> Dict[str, Dict[str, Any]]:
    import config
    from services.llm_router import llm_router

    prompt = build_dict_enrich_prompt(batch, wave)
    messages = [
        {"role": "system", "content": "Return strict JSON array only. Zero markdown prose."},
        {"role": "user", "content": prompt},
    ]
    raw = await llm_router.generate_chat_completion(
        messages=messages,
        model=None,
        temperature=0.2,
        max_tokens=3600,
    )
    if not raw:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for item in extract_json_array(raw):
        lid = str(item.get("lemma_id") or "").strip()
        if lid:
            out[lid] = item
    return out


async def run_pipeline(
    *,
    wave: int = 1,
    limit: int = 50,
    dataset_version: Optional[str] = None,
    seed_dir: Path = DEFAULT_SEED_DIR,
    checkpoint_path: Path = DEFAULT_CHECKPOINT_PATH,
    apply_to_db: bool = False,
) -> Dict[str, Any]:
    bank_path = seed_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    version = dataset_version or datetime.now(timezone.utc).strftime("%Y.%m.%d-r1")
    all_records: List[Dict[str, Any]] = []
    word_counts: Dict[str, int] = {}
    with bank_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            all_records.append(rec)
            wl = str(rec.get("word") or "").strip().lower()
            word_counts[wl] = word_counts.get(wl, 0) + 1

    multi_pos_words = {w for w, c in word_counts.items() if c > 1}
    ckpt = load_checkpoint(checkpoint_path)

    # First apply any already-checkpointed valid records
    records_by_id = {r["lemma_id"]: r for r in all_records}
    for lid, c_rec in ckpt.items():
        if lid in records_by_id and str(records_by_id[lid].get("source_kind") or "base") != "curated":
            records_by_id[lid] = c_rec

    predicate = needs_wave1 if wave == 1 else needs_wave2
    candidates = [r for r in records_by_id.values() if predicate(r)]
    candidates.sort(key=lambda r: (r.get("frequency_rank") if r.get("frequency_rank") is not None else 999999, r["lemma_id"]))
    if limit > 0:
        candidates = candidates[:limit]

    batches = build_adaptive_batches(candidates, wave, multi_pos_words)
    enriched_ok = 0
    enriched_fail = 0

    for idx, batch in enumerate(batches, start=1):
        llm_out: Dict[str, Dict[str, Any]] = {}
        for attempt in range(2):
            try:
                llm_out = await enrich_batch_call(batch, wave)
            except Exception as ex:
                logger.warning("Batch %d/%d LLM error (attempt %d): %s", idx, len(batches), attempt + 1, ex)
                llm_out = {}
            if llm_out:
                break
            if attempt == 0:
                logger.info("Batch %d/%d empty/rate-limited; backing off 15s before retry...", idx, len(batches))
                await asyncio.sleep(15.0)

        batch_saved: List[Dict[str, Any]] = []
        for rec in batch:
            lid = rec["lemma_id"]
            if lid not in llm_out:
                enriched_fail += 1
                continue
            merged, errs = apply_enrichment_to_record(rec, llm_out[lid], dataset_version=version)
            if merged is not None:
                records_by_id[lid] = merged
                batch_saved.append(merged)
                enriched_ok += 1
            else:
                logger.debug("Validation failed for %s: %s", lid, errs)
                enriched_fail += 1

        append_checkpoint(batch_saved, checkpoint_path)
        if idx < len(batches):
            await asyncio.sleep(4.0)

    golden_failures = run_golden_set_check(records_by_id)
    if golden_failures:
        logger.error("Golden set regression FAILED (%d): %s", len(golden_failures), golden_failures[:10])
        raise RuntimeError(f"Golden set regression blocked publish: {golden_failures[:5]}")

    # Write updated word_bank.jsonl atomically
    tmp_path = bank_path.with_suffix(".jsonl.tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        for orig in all_records:
            f.write(json.dumps(records_by_id[orig["lemma_id"]], ensure_ascii=False) + "\n")
    tmp_path.replace(bank_path)

    manifest = write_dataset_manifest(seed_dir=seed_dir, dataset_version=version)

    seed_summary = None
    if apply_to_db:
        from database import SessionLocal, initialize_database
        initialize_database()
        db = SessionLocal()
        try:
            seed_summary = seed_library_from_dir(db, seed_dir=seed_dir)
        finally:
            db.close()

    return {
        "wave": wave,
        "candidates": len(candidates),
        "batches": len(batches),
        "enriched_ok": enriched_ok,
        "enriched_fail": enriched_fail,
        "golden_failures": len(golden_failures),
        "dataset_version": manifest["dataset_version"],
        "seed_summary": seed_summary,
    }


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="QuizFast Level 2 Dictionary Batch Enricher")
    parser.add_argument("--wave", type=int, choices=[1, 2], default=1)
    parser.add_argument("--limit", type=int, default=50, help="Max words to process in this run (0 = all)")
    parser.add_argument("--version", type=str, default=None)
    parser.add_argument("--apply-db", action="store_true", help="Also seed updated word_bank.jsonl into DB")
    args = parser.parse_args()

    res = asyncio.run(
        run_pipeline(
            wave=args.wave,
            limit=args.limit,
            dataset_version=args.version,
            apply_to_db=args.apply_db,
        )
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
