"""Two-Tier Short Vietnamese Meaning Backfill Pipeline (Tier 1 0đ + Tier 2 Batch LLM).

Usage:
    # Tier 1 only (0đ — promotes already-short valid meaning_vi to short_meaning_vi with status=auto_tier1)
    python backend/tools/vocab_pipeline/short_meaning_backfill.py --tier1-only --apply-to-db

    # Pilot 500 Essential words via Tier 2 LLM (batch_size=10 default, append-only JSONL checkpoint)
    python backend/tools/vocab_pipeline/short_meaning_backfill.py --pilot --limit 500 --batch-size 10 --apply-to-db
"""

import argparse
import asyncio
import json
import logging
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[3]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from tools.vocab_pipeline.enrich_and_validate import extract_json_array
from tools.vocab_pipeline.seed_library import DEFAULT_SEED_DIR, seed_library_from_dir
from tools.vocab_pipeline.validators import validate_short_meaning_vi

logger = logging.getLogger("quizfast.short_meaning_backfill")

DEFAULT_CHECKPOINT_PATH = REPO_ROOT / ".scratch" / "vocab_raw" / "short_meaning_checkpoint.jsonl"


def build_short_meaning_prompt(batch: List[Dict[str, Any]]) -> str:
    items = [
        {
            "lemma_id": r["lemma_id"],
            "word": r["word"],
            "pos": r.get("pos") or "n",
            "meaning_en": r.get("meaning_en") or "",
            "meaning_vi": r.get("meaning_vi") or "",
        }
        for r in batch
    ]
    return (
        "Bạn là biên tập viên từ điển Anh-Việt chuyên nghiệp cho người Việt.\n"
        "Với mỗi từ bên dưới, hãy trả về `short_meaning_vi`: nghĩa tiếng Việt CỐT LÕI, NGẮN GỌN, TỰ NHIÊN NHẤT "
        "(1 đến 4 từ, tối đa 35 ký tự, không viết định nghĩa dài kiểu 'một người...', không dấu chấm cuối, không giải thích vòng vo).\n"
        "Ví dụ chuẩn:\n"
        "- client (n) -> \"khách hàng\"\n"
        "- positive (adj) -> \"tích cực\"\n"
        "- afraid (adj) -> \"sợ hãi\"\n"
        "- abandon (v) -> \"từ bỏ, bỏ rơi\"\n"
        "- ability (n) -> \"khả năng, năng lực\"\n\n"
        "CHỈ trả về JSON array thuần túy, mỗi phần tử dạng:\n"
        "{\"lemma_id\": \"...\", \"short_meaning_vi\": \"...\"}\n\n"
        f"Danh sách cần xử lý:\n{json.dumps(items, ensure_ascii=False)}"
    )


def load_checkpoint(path: Path) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    if not path.exists():
        return out
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                lid = str(rec.get("lemma_id") or "").strip()
                if lid:
                    out[lid] = rec
            except Exception:
                continue
    return out


def append_checkpoint(path: Path, entries: List[Dict[str, Any]]) -> None:
    if not entries:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")


def apply_tier1_short_meanings(
    records: List[Dict[str, Any]],
    *,
    curated_overrides: Optional[Dict[str, str]] = None,
    version: int = 1,
) -> Tuple[int, int]:
    """Tier 1 (0đ): populate short_meaning_vi from curated overrides or already-short valid meaning_vi."""
    tier1_hits = 0
    already_set = 0
    overrides = curated_overrides or {}

    for rec in records:
        status = str(rec.get("short_meaning_status") or "missing").strip()
        if status == "human_verified" and rec.get("short_meaning_vi"):
            already_set += 1
            continue
        lid = str(rec.get("lemma_id") or "").strip()
        if lid in overrides:
            cand = str(overrides[lid]).strip()
            ok, _ = validate_short_meaning_vi(cand, rec.get("word", ""), rec.get("meaning_vi", ""))
            if ok:
                rec["short_meaning_vi"] = cand
                rec["short_meaning_status"] = "human_verified"
                rec["short_meaning_version"] = version
                tier1_hits += 1
                continue
        if rec.get("short_meaning_vi") and status in ("auto_tier1", "auto", "human_verified"):
            already_set += 1
            continue

        existing_vi = str(rec.get("meaning_vi") or "").strip().strip(".")
        # Only auto-promote Tier 1 when meaning_vi is genuinely concise (<= 4 words) and passes validator
        if existing_vi and len(existing_vi.split()) <= 4:
            ok, _ = validate_short_meaning_vi(existing_vi, rec.get("word", ""), "")
            if ok:
                rec["short_meaning_vi"] = existing_vi
                rec["short_meaning_status"] = "auto_tier1"
                rec["short_meaning_version"] = version
                tier1_hits += 1
    return tier1_hits, already_set


async def enrich_short_batch_via_llm(batch: List[Dict[str, Any]]) -> Dict[str, str]:
    import config
    from services.llm_router import llm_router

    prompt = build_short_meaning_prompt(batch)
    messages = [
        {"role": "system", "content": "Return strict JSON array only. Zero markdown prose."},
        {"role": "user", "content": prompt},
    ]
    raw = await llm_router.generate_chat_completion(
        messages=messages,
        model=getattr(config, "GROQ_BATCH_MODEL", "llama-3.3-70b-versatile"),
        temperature=0.1,
        max_tokens=1200,
    )
    if not raw:
        return {}
    out: Dict[str, str] = {}
    for item in extract_json_array(raw):
        lid = str(item.get("lemma_id") or "").strip()
        sv = str(item.get("short_meaning_vi") or "").strip().strip(" .;")
        if lid and sv:
            out[lid] = sv
    return out


async def run_short_meaning_backfill(
    *,
    seed_dir: Path = DEFAULT_SEED_DIR,
    checkpoint_path: Path = DEFAULT_CHECKPOINT_PATH,
    tier1_only: bool = False,
    pilot: bool = False,
    limit: int = 500,
    batch_size: int = 10,
    version: int = 1,
    apply_to_db: bool = False,
) -> Dict[str, Any]:
    bank_path = seed_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    records: List[Dict[str, Any]] = []
    with bank_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))

    tier1_hits, already_set = apply_tier1_short_meanings(records, version=version)

    # Apply existing checkpoint entries
    ckpt = load_checkpoint(checkpoint_path)
    ckpt_applied = 0
    by_id = {r["lemma_id"]: r for r in records}
    for lid, entry in ckpt.items():
        rec = by_id.get(lid)
        if not rec or rec.get("short_meaning_status") == "human_verified":
            continue
        sv = str(entry.get("short_meaning_vi") or "").strip()
        ok, _ = validate_short_meaning_vi(sv, rec.get("word", ""), rec.get("meaning_vi", ""))
        if ok:
            rec["short_meaning_vi"] = sv
            rec["short_meaning_status"] = str(entry.get("short_meaning_status") or "auto")
            rec["short_meaning_version"] = int(entry.get("short_meaning_version") or version)
            ckpt_applied += 1

    llm_passed = 0
    llm_needs_review = 0

    if not tier1_only:
        candidates = [
            r for r in records
            if not r.get("short_meaning_vi") or str(r.get("short_meaning_status") or "missing") == "missing"
        ]
        if pilot:
            candidates = [
                r for r in candidates
                if "ESSENTIAL_1000" in (r.get("list_tags") or [])
                or "ESSENTIAL_3000" in (r.get("list_tags") or [])
            ]
        candidates.sort(key=lambda r: (r.get("frequency_rank") or 999999, r.get("word") or ""))
        if limit > 0:
            candidates = candidates[:limit]

        eff_batch = max(1, min(batch_size, 30))
        for start in range(0, len(candidates), eff_batch):
            batch = candidates[start : start + eff_batch]
            try:
                generated = await enrich_short_batch_via_llm(batch)
            except Exception as err:
                logger.warning("Short meaning LLM batch %d failed: %s", start, err)
                break
            if not generated:
                logger.warning("Short meaning LLM batch %d returned empty (rate-limited/unavailable); stopping cleanly.", start)
                break

            ckpt_rows: List[Dict[str, Any]] = []
            for rec in batch:
                lid = rec["lemma_id"]
                cand = generated.get(lid, "")
                ok, reasons = validate_short_meaning_vi(cand, rec.get("word", ""), rec.get("meaning_vi", ""))
                if ok:
                    rec["short_meaning_vi"] = cand
                    rec["short_meaning_status"] = "auto"
                    rec["short_meaning_version"] = version
                    llm_passed += 1
                    ckpt_rows.append(
                        {
                            "lemma_id": lid,
                            "short_meaning_vi": cand,
                            "short_meaning_status": "auto",
                            "short_meaning_version": version,
                        }
                    )
                else:
                    rec["short_meaning_status"] = "needs_review"
                    llm_needs_review += 1
                    logger.debug("Short meaning rejected for %s (%r): %s", lid, cand, reasons)
            append_checkpoint(checkpoint_path, ckpt_rows)
            if start + eff_batch < len(candidates):
                await asyncio.sleep(2.0)

    # Atomic write back to word_bank.jsonl
    tmp_path = bank_path.with_suffix(".jsonl.tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    tmp_path.replace(bank_path)

    db_summary = None
    if apply_to_db:
        from database import SessionLocal, initialize_database

        initialize_database()
        db = SessionLocal()
        try:
            db_summary = seed_library_from_dir(db, seed_dir=seed_dir, only_short_meanings=True)
        finally:
            db.close()

    total_populated = sum(1 for r in records if r.get("short_meaning_vi"))
    return {
        "total_records": len(records),
        "total_populated": total_populated,
        "tier1_hits": tier1_hits,
        "already_set": already_set,
        "ckpt_applied": ckpt_applied,
        "llm_passed": llm_passed,
        "llm_needs_review": llm_needs_review,
        "db_summary": db_summary,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Backfill short_meaning_vi for QuizFast word_bank.")
    parser.add_argument("--tier1-only", action="store_true", help="Run 0-cost Tier 1 promotion only.")
    parser.add_argument("--pilot", action="store_true", help="Restrict Tier 2 LLM backfill to Essential tracks.")
    parser.add_argument("--limit", type=int, default=500, help="Max Tier 2 records to process.")
    parser.add_argument("--batch-size", type=int, default=10, help="LLM batch size (default 10).")
    parser.add_argument("--version", type=int, default=1, help="short_meaning_version number.")
    parser.add_argument("--apply-to-db", action="store_true", help="Seed short_meaning_vi into local DB after run.")
    args = parser.parse_args()

    result = asyncio.run(
        run_short_meaning_backfill(
            tier1_only=args.tier1_only,
            pilot=args.pilot,
            limit=args.limit,
            batch_size=args.batch_size,
            version=args.version,
            apply_to_db=args.apply_to_db,
        )
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
