"""Resumable Bilingual Enrichment & QA Validation for QuizFast Word Bank.

Reads normalized open-license inputs from .scratch/vocab_raw/ and produces
original Vietnamese meanings, concise learner English definitions, original
bilingual examples, and topic tags using batched LLM synthesis + automated
Hard/Soft QA gate validation.

Caches every completed lemma to .scratch/vocab_raw/enriched_cache.jsonl so
interrupted runs resume with zero wasted work.
"""

import asyncio
import json
from pathlib import Path
import re
import sys
from typing import Any, Dict, List, Optional

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[3]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.library_taxonomy import ESSENTIAL_1000_TOPICS
from tools.vocab_pipeline.validators import (
    contains_cjk,
    make_lemma_id,
    normalize_pos,
    validate_lemma_record,
)

RAW_DIR = REPO_ROOT / ".scratch" / "vocab_raw"
ENRICHED_CACHE_PATH = RAW_DIR / "enriched_cache.jsonl"
SEED_DIR = BACKEND_DIR / "data" / "library_seed"

_VALID_ESSENTIAL_TOPIC_IDS = [t["id"] for t in ESSENTIAL_1000_TOPICS]


def load_enriched_cache(path: Path = ENRICHED_CACHE_PATH) -> Dict[str, Dict[str, Any]]:
    cache: Dict[str, Dict[str, Any]] = {}
    if not path.exists():
        return cache
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                lid = rec.get("lemma_id")
                if lid:
                    cache[lid] = rec
            except Exception:
                continue
    return cache


def append_enriched_cache(records: List[Dict[str, Any]], path: Path = ENRICHED_CACHE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def extract_json_array(raw_text: str) -> List[Dict[str, Any]]:
    text = str(raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    start = text.find("[")
    end = text.rfind("]")
    if start == -1 or end == -1 or end <= start:
        return []
    try:
        parsed = json.loads(text[start : end + 1])
        return [x for x in parsed if isinstance(x, dict)] if isinstance(parsed, list) else []
    except Exception:
        return []


def build_batch_prompt(items: List[Dict[str, Any]], include_essential_topic: bool = False) -> str:
    topic_note = ""
    if include_essential_topic:
        topic_note = (
            f"\n- topic: choose 1 primary topic_id from this exact list: {', '.join(_VALID_ESSENTIAL_TOPIC_IDS)}"
        )
    compact_items = [
        {
            "lemma_id": it["lemma_id"],
            "word": it["word"],
            "pos": it["pos"],
            "gloss_en": (it.get("gloss_en") or "")[:140],
        }
        for it in items
    ]
    return (
        "You are an expert Vietnamese-English lexicographer creating ORIGINAL learner flashcards for QuizFast.\n"
        "For each item below, output a JSON array with the EXACT same `lemma_id` values.\n"
        "Rules (STRICT):\n"
        "- meaning_vi: concise, natural Vietnamese meaning (2-8 words, proper Vietnamese diacritics, NO Chinese characters).\n"
        "- meaning_en: short original learner-friendly English gloss (4-14 words, do NOT copy dictionary text verbatim).\n"
        "- example_en: 1 natural original English sentence (7-16 words) clearly using the target word in the given POS.\n"
        "- example_vi: natural Vietnamese translation of example_en.\n"
        "- cefr: one of A1, A2, B1, B2, C1, C2."
        f"{topic_note}\n"
        "Return ONLY valid JSON array, no commentary.\n"
        f"Input:\n{json.dumps(compact_items, ensure_ascii=False)}"
    )


async def enrich_batch_via_llm_router(
    items: List[Dict[str, Any]],
    include_essential_topic: bool = False,
) -> Dict[str, Dict[str, Any]]:
    from services.llm_router import llm_router

    prompt = build_batch_prompt(items, include_essential_topic=include_essential_topic)
    messages = [
        {"role": "system", "content": "Return strict JSON array only. Zero markdown prose."},
        {"role": "user", "content": prompt},
    ]
    resp = await llm_router.call_with_fallback(
        messages=messages,
        task_type="batch_fill",
        temperature=0.25,
        max_tokens=4096,
    )
    content = ""
    if isinstance(resp, dict):
        content = (
            resp.get("content")
            or resp.get("text")
            or (resp.get("choices") or [{}])[0].get("message", {}).get("content", "")
        )
    elif isinstance(resp, str):
        content = resp
    parsed = extract_json_array(content)
    out: Dict[str, Dict[str, Any]] = {}
    for row in parsed:
        lid = str(row.get("lemma_id") or "").strip()
        if not lid:
            continue
        if any(contains_cjk(row.get(k)) for k in ("meaning_vi", "meaning_en", "example_en", "example_vi")):
            continue
        out[lid] = row
    return out


def finalize_lemma_record(
    base_item: Dict[str, Any],
    enriched: Dict[str, Any],
) -> Dict[str, Any]:
    word = str(base_item["word"]).strip().lower()
    pos = normalize_pos(base_item.get("pos") or "n")
    lemma_id = base_item.get("lemma_id") or make_lemma_id(word, pos)

    topic_tags = list(base_item.get("topic_tags") or [])
    et = str(enriched.get("topic") or "").strip()
    if et in _VALID_ESSENTIAL_TOPIC_IDS and et not in topic_tags:
        topic_tags.append(et)

    rec = {
        "lemma_id": lemma_id,
        "word": word,
        "pos": pos,
        "ipa": str(base_item.get("ipa") or "").strip(),
        "ipa_us": str(base_item.get("ipa_us") or "").strip(),
        "cefr": str(enriched.get("cefr") or base_item.get("cefr") or "").strip().upper()[:2],
        "frequency_rank": base_item.get("frequency_rank"),
        "meaning_en": str(enriched.get("meaning_en") or base_item.get("gloss_en") or "").strip(),
        "meaning_vi": str(enriched.get("meaning_vi") or "").strip(),
        "example_en": str(enriched.get("example_en") or "").strip(),
        "example_vi": str(enriched.get("example_vi") or "").strip(),
        "collocations": base_item.get("collocations") or [],
        "word_family": base_item.get("word_family") or [],
        "topic_tags": topic_tags,
        "list_tags": base_item.get("list_tags") or [],
        "source_attribution": base_item.get("source_attribution") or {},
        "status": "published",
    }
    hard, soft = validate_lemma_record(rec)
    if hard:
        rec["status"] = "draft"
        rec["_hard_errors"] = hard
    elif soft and base_item.get("is_candidate"):
        rec["status"] = "needs_review"
    return rec
