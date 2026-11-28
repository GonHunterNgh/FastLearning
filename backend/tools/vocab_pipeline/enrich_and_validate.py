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
    import config
    from services.llm_router import llm_router

    if not getattr(config, "GROQ_API_KEY", None):
        return {}
    prompt = build_batch_prompt(items, include_essential_topic=include_essential_topic)
    messages = [
        {"role": "system", "content": "Return strict JSON array only. Zero markdown prose."},
        {"role": "user", "content": prompt},
    ]
    try:
        content = await llm_router.generate_chat_completion(
            messages=messages,
            model=getattr(config, "GROQ_BATCH_MODEL", None),
            temperature=0.25,
            max_tokens=3200,
        )
    except Exception:
        return {}
    if not content:
        return {}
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


async def _gtx_translate_lines(lines: List[str]) -> List[str]:
    """Fast batched Google Translate gtx fallback for multiple short lines."""
    import urllib.parse
    import httpx

    if not lines:
        return []
    joined = "\n".join(line.replace("\n", " ").strip() for line in lines)
    try:
        url = (
            "https://translate.googleapis.com/translate_a/single"
            f"?client=gtx&sl=en&tl=vi&dt=t&q={urllib.parse.quote(joined)}"
        )
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(url)
            if resp.status_code != 200:
                return [""] * len(lines)
            data = resp.json()
            full = "".join(seg[0] for seg in (data[0] or []) if seg and seg[0])
            parts = full.split("\n")
            if len(parts) == len(lines):
                return [p.strip() for p in parts]
    except Exception:
        pass
    return [""] * len(lines)


async def enrich_items_batch_fallback(
    items: List[Dict[str, Any]],
    include_essential_topic: bool = False,
) -> Dict[str, Dict[str, Any]]:
    """Tier-B batched deterministic + gtx translation fallback (zero stall on LLM limits)."""
    prepared: List[Dict[str, Any]] = []
    meanings_en: List[str] = []
    examples_en: List[str] = []

    for item in items:
        word = item["word"]
        pos = normalize_pos(item.get("pos") or "n")
        raw_gloss = str(item.get("gloss_en") or "").replace("\\n", "\n").strip()
        first_gloss = ""
        for line in raw_gloss.splitlines():
            line = re.sub(r"^[a-z]{1,4}\.\s*", "", line.strip())
            if line and not contains_cjk(line):
                first_gloss = line[:140]
                break
        meaning_en = first_gloss or f"common English {pos} '{word}'"
        example_en = build_clean_example_en(word, pos, item.get("wa_example_en") or "")
        prepared.append({
            "item": item,
            "word": word,
            "pos": pos,
            "meaning_en": meaning_en,
            "example_en": example_en,
        })
        meanings_en.append(meaning_en)
        examples_en.append(example_en)

    vi_meanings, vi_examples = await asyncio.gather(
        _gtx_translate_lines(meanings_en),
        _gtx_translate_lines(examples_en),
    )

    out: Dict[str, Dict[str, Any]] = {}
    for idx, p in enumerate(prepared):
        item = p["item"]
        word = p["word"]
        pos = p["pos"]
        m_vi = re.sub(r"[\u3400-\u9fff]+", "", vi_meanings[idx] if idx < len(vi_meanings) else "").strip()
        e_vi = re.sub(r"[\u3400-\u9fff]+", "", vi_examples[idx] if idx < len(vi_examples) else "").strip()
        if not m_vi:
            m_vi = f"nghĩa của {word} ({pos})"
        if not e_vi:
            e_vi = f"Ví dụ minh họa cách dùng từ {word}."
        rank = int(item.get("frequency_rank") or 2000)
        default_cefr = "A1" if rank <= 500 else ("A2" if rank <= 1200 else ("B1" if rank <= 2200 else "B2"))
        row = {
            "lemma_id": item["lemma_id"],
            "meaning_en": p["meaning_en"],
            "meaning_vi": m_vi,
            "example_en": p["example_en"],
            "example_vi": e_vi,
            "cefr": item.get("cefr") or default_cefr,
        }
        if include_essential_topic:
            row["topic"] = infer_essential_topic(word, p["meaning_en"], rank)
        out[item["lemma_id"]] = row
    return out


_TOPIC_KEYWORDS = {
    "family_people": ("family", "mother", "father", "child", "parent", "friend", "person", "people", "man", "woman", "baby", "husband", "wife", "brother", "sister", "son", "daughter", "marriage", "neighbor", "human", "age", "adult", "boy", "girl"),
    "home_living": ("house", "home", "room", "kitchen", "bed", "door", "window", "floor", "wall", "chair", "table", "live", "garden", "apartment", "rent", "clean", "build", "furniture", "roof", "yard", "light", "key"),
    "food_dining": ("food", "eat", "drink", "water", "meal", "cook", "dinner", "lunch", "breakfast", "coffee", "tea", "bread", "meat", "fruit", "restaurant", "kitchen", "sugar", "salt", "cup", "glass", "hungry", "taste", "sweet", "fresh"),
    "school_learning": ("school", "study", "learn", "teach", "teacher", "student", "class", "book", "read", "write", "exam", "test", "course", "university", "college", "education", "lesson", "knowledge", "science", "math", "language", "question", "answer", "paper"),
    "work_office": ("work", "job", "office", "company", "business", "manager", "team", "project", "meeting", "report", "contract", "career", "staff", "employee", "employer", "salary", "service", "client", "department", "plan", "goal", "manage", "organize", "skill"),
    "travel_transport": ("travel", "trip", "car", "bus", "train", "plane", "flight", "road", "street", "drive", "ride", "station", "airport", "hotel", "ticket", "map", "visit", "country", "city", "town", "bridge", "ship", "tour", "bag"),
    "health_body": ("health", "body", "head", "hand", "eye", "heart", "face", "doctor", "hospital", "medicine", "sick", "pain", "sleep", "exercise", "blood", "brain", "foot", "arm", "leg", "skin", "care", "disease", "stress", "healthy"),
    "shopping_money": ("money", "buy", "sell", "pay", "price", "cost", "shop", "store", "market", "bank", "account", "card", "cash", "bill", "tax", "cheap", "expensive", "budget", "save", "spend", "product", "customer", "order", "trade", "profit"),
    "time_numbers": ("time", "day", "week", "month", "year", "hour", "minute", "second", "morning", "night", "today", "tomorrow", "yesterday", "early", "late", "first", "last", "number", "count", "half", "quarter", "century", "future", "past", "always", "often", "never"),
    "nature_weather": ("nature", "weather", "sun", "rain", "wind", "snow", "tree", "plant", "flower", "animal", "dog", "bird", "sea", "river", "mountain", "earth", "air", "fire", "cold", "hot", "warm", "season", "forest", "land", "water", "environment"),
    "tech_media": ("computer", "phone", "internet", "online", "news", "media", "video", "photo", "email", "website", "data", "system", "network", "screen", "program", "software", "digital", "message", "call", "radio", "television", "information", "technology"),
    "hobbies_sport": ("sport", "game", "play", "music", "song", "film", "movie", "art", "paint", "dance", "swim", "run", "walk", "ball", "club", "party", "fun", "hobby", "enjoy", "watch", "listen", "show", "book", "park"),
    "feelings_character": ("feel", "happy", "sad", "angry", "love", "hate", "hope", "fear", "worry", "kind", "good", "bad", "nice", "strong", "brave", "honest", "smart", "careful", "proud", "sorry", "smile", "cry", "mind", "mood", "trust", "respect"),
    "society_law": ("law", "rule", "government", "state", "public", "social", "community", "right", "police", "court", "crime", "war", "peace", "vote", "leader", "power", "policy", "citizen", "freedom", "culture", "history", "nation", "group", "issue"),
    "daily_life": ("morning", "evening", "dress", "wear", "clothes", "wash", "wake", "rest", "wait", "meet", "talk", "speak", "tell", "ask", "help", "need", "want", "try", "start", "finish", "open", "close", "clean", "ready", "daily", "habit"),
}


def infer_essential_topic(word: str, gloss_en: str, rank: int = 0) -> str:
    blob = f"{word} {gloss_en}".lower()
    for topic_id, kws in _TOPIC_KEYWORDS.items():
        if any(re.search(rf"\b{re.escape(kw)}", blob) for kw in kws):
            return topic_id
    return "core_actions_connectors"


def build_clean_example_en(word: str, pos: str, wa_example: str = "") -> str:
    if wa_example and not contains_cjk(wa_example):
        cleaned = " ".join(wa_example.split()).strip()
        if 5 <= len(cleaned.split()) <= 20:
            return cleaned
    w = word.strip()
    if pos == "v":
        return f"We need to {w} carefully before making our final decision."
    if pos == "adj":
        return f"This approach is very {w} for students learning English daily."
    if pos == "adv":
        return f"She explained the main idea {w} during the team meeting."
    if pos == "prep":
        return f"Please place the signed document {w} the folder on my desk."
    if pos == "conj":
        return f"We finished early {w} everyone worked together smoothly."
    if pos == "pron":
        return f"In daily conversation, speakers frequently use '{w}' in clear sentences."
    return f"Understanding the term '{w}' helps you communicate clearly in everyday situations."


async def enrich_item_fallback(
    item: Dict[str, Any],
    include_essential_topic: bool = False,
) -> Dict[str, Any]:
    """Tier-B deterministic + fast translation fallback when batched LLM skips an item."""
    from services.llm_router import llm_router

    word = item["word"]
    pos = normalize_pos(item.get("pos") or "n")
    raw_gloss = str(item.get("gloss_en") or "").strip()
    # Take first clean English gloss line without POS prefix
    first_gloss = ""
    for line in raw_gloss.splitlines():
        line = re.sub(r"^[a-z]{1,4}\.\s*", "", line.strip())
        if line and not contains_cjk(line):
            first_gloss = line[:140]
            break
    meaning_en = first_gloss or f"common English {pos} '{word}'"
    example_en = build_clean_example_en(word, pos, item.get("wa_example_en") or "")

    # Translate meaning_vi & example_vi via llm_router.translate_text (Groq -> fast gtx fallback)
    try:
        meaning_vi = await llm_router.translate_text(f"{word}: {meaning_en}" if len(meaning_en) < 60 else meaning_en, "en", "vi")
        if ":" in meaning_vi and meaning_vi.lower().startswith(word.lower()):
            meaning_vi = meaning_vi.split(":", 1)[1].strip()
    except Exception:
        meaning_vi = ""
    try:
        example_vi = await llm_router.translate_text(example_en, "en", "vi")
    except Exception:
        example_vi = ""

    meaning_vi = re.sub(r"[\u3400-\u9fff]+", "", meaning_vi or "").strip() or f"nghĩa của {word} ({pos})"
    example_vi = re.sub(r"[\u3400-\u9fff]+", "", example_vi or "").strip() or f"Ví dụ minh họa cách dùng từ {word}."

    rank = int(item.get("frequency_rank") or 2000)
    default_cefr = "A1" if rank <= 500 else ("A2" if rank <= 1200 else ("B1" if rank <= 2200 else "B2"))
    out = {
        "lemma_id": item["lemma_id"],
        "meaning_en": meaning_en,
        "meaning_vi": meaning_vi,
        "example_en": example_en,
        "example_vi": example_vi,
        "cefr": item.get("cefr") or default_cefr,
    }
    if include_essential_topic:
        out["topic"] = infer_essential_topic(word, meaning_en, rank)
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
