"""Two-Tier Short Vietnamese Meaning Backfill & Lexicon v2 Upgrade Pipeline.

Usage:
    # Tier 1 only (0đ — promotes already-short valid meaning_vi to short_meaning_vi with status=auto_tier1)
    python backend/tools/vocab_pipeline/short_meaning_backfill.py --tier1-only --apply-to-db

    # Pilot 500 Essential words via Tier 2 LLM (batch_size=10 default, append-only JSONL checkpoint)
    python backend/tools/vocab_pipeline/short_meaning_backfill.py --pilot --limit 500 --batch-size 10 --apply-to-db

    # Full Lexicon v2 Upgrade (POS repair + GTX bilingual hints + Multi-Model LLM short_meaning_vi + natural meaning_vi)
    python backend/tools/vocab_pipeline/short_meaning_backfill.py --lexicon-v2 --batch-size 35 --apply-to-db
"""

import argparse
import asyncio
import csv
import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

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
    normalize_pos,
    normalize_vi_unicode,
    validate_lemma_record,
    validate_short_meaning_vi,
)

logger = logging.getLogger("quizfast.short_meaning_backfill")

DEFAULT_CHECKPOINT_PATH = REPO_ROOT / ".scratch" / "vocab_raw" / "short_meaning_checkpoint.jsonl"
DEFAULT_LEXICON_V2_CHECKPOINT = REPO_ROOT / ".scratch" / "vocab_raw" / "lexicon_v2_checkpoint.jsonl"
DEFAULT_GTX_CACHE_PATH = REPO_ROOT / ".scratch" / "vocab_raw" / "gtx_bd_cache.jsonl"
DEFAULT_ECDICT_PATH = REPO_ROOT / ".scratch" / "vocab_raw" / "ecdict.csv"

_ALLOWED_CANON_POS = {"n", "v", "adj", "adv", "prep", "conj", "pron", "det", "interj", "phrase"}
_ECDICT_DEF_POS_RE = re.compile(r"^(n|v|a|s|r|adj|adv|prep|conj|pron|det|interj|art)(?:\.|\s+)", re.IGNORECASE)
_STRAY_LEADING_POS_EN_RE = re.compile(r"^[nvadjrs]\s+(?=[a-z])")
_STRAY_LEADING_POS_VI_RE = re.compile(r"^[nvadjrs]\.?\s+", re.IGNORECASE)
_LY_NOUN_ALLOWLIST = {
    "ally", "anomaly", "assembly", "belly", "bully", "butterfly", "chili", "chilly",
    "curly", "dragonfly", "family", "firefly", "fly", "folly", "gully", "homily",
    "italy", "jelly", "july", "lily", "monopoly", "ply", "rally", "reply", "supply",
    "trolley", "ugly", "valley", "alley", "burly", "early", "elderly",
    "friendly", "holy", "jolly", "likely", "lively", "lonely", "lovely", "manly",
    "monthly", "orderly", "silly", "timely", "weekly", "yearly", "daily",
}
_GTX_POS_MAP = {
    "noun": "n",
    "verb": "v",
    "adjective": "adj",
    "adverb": "adv",
    "preposition": "prep",
    "conjunction": "conj",
    "pronoun": "pron",
    "determiner": "det",
    "article": "det",
    "interjection": "interj",
}


def build_short_meaning_prompt(batch: list[dict[str, Any]]) -> str:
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


def build_lexicon_v2_prompt(batch: list[dict[str, Any]], gtx_hints: dict[str, dict[str, Any]]) -> str:
    items = []
    for r in batch:
        w = str(r.get("word") or "").strip().lower()
        hint_obj = gtx_hints.get(w) or {}
        hint_parts: list[str] = []
        if hint_obj.get("top"):
            hint_parts.append(str(hint_obj["top"]))
        for p_key, vals in (hint_obj.get("bd") or {}).items():
            if vals:
                hint_parts.append(f"{p_key}: {', '.join(vals[:3])}")
        items.append(
            {
                "id": r["lemma_id"],
                "w": r["word"],
                "pos": r.get("pos") or "n",
                "en": str(r.get("meaning_en") or "")[:110],
                "hint": " | ".join(hint_parts)[:110],
            }
        )
    return (
        "Bạn là biên tập viên từ điển Anh–Việt (chuẩn Cambridge/Oxford cho người Việt học IELTS/TOEIC).\n"
        "Với MỖI mục trong danh sách, hãy chuẩn hóa theo NGHĨA PHỔ BIẾN NHẤT trong tiếng Anh hiện đại (bỏ qua nghĩa cổ hiếm gặp của WordNet nếu `en` bị lệch):\n"
        "1. `pos`: loại từ đúng chuẩn (`n`, `v`, `adj`, `adv`, `prep`, `conj`, `pron`, `det`, `interj`). Sửa nếu `pos` đầu vào bị sai (vd: trạng từ `-ly` phải là `adv`, động từ `absorb`/`dominate`/`acknowledge` phải là `v`).\n"
        "2. `short`: nghĩa tiếng Việt CỐT LÕI, TỰ NHIÊN NHẤT (1–4 từ, tối đa 35 ký tự, không dấu chấm cuối, không viết câu định nghĩa dài). VD: `abolish`->\"bãi bỏ, xóa bỏ\", `apprehensive`->\"lo lắng, e ngại\", `absolute`->\"tuyệt đối, hoàn toàn\", `die`->\"chết, qua đời\", `dominate`->\"thống trị, chi phối\", `acknowledge`->\"thừa nhận, xác nhận\".\n"
        "3. `vi`: 1 câu giải thích ngắn gọn bằng tiếng Việt TỰ NHIÊN (6–16 từ), chuẩn từ điển, TUYỆT ĐỐI không dịch máy word-by-word kiểu 'một tình huống trong đó...', 'thực hành thành lập', 'trong hoặc tới một đất nước nước ngoài'.\n\n"
        "CHỈ trả về JSON array thuần túy, không markdown, mỗi phần tử đúng 4 key:\n"
        "[{\"id\":\"...\",\"pos\":\"...\",\"short\":\"...\",\"vi\":\"...\"}]\n\n"
        f"Dữ liệu:\n{json.dumps(items, ensure_ascii=False)}"
    )


def load_checkpoint(path: Path) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    if not path.exists():
        return out
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                lid = str(rec.get("lemma_id") or rec.get("id") or "").strip()
                if lid:
                    out[lid] = rec
            except Exception:
                continue
    return out


def append_checkpoint(path: Path, entries: list[dict[str, Any]]) -> None:
    if not entries:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        for e in entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")


def _extract_ecdict_pos_map(ecdict_path: Path, target_words: set[str]) -> dict[str, str]:
    """Read dominant POS from ECDICT `pos` distribution or WordNet prefix in `definition`."""
    out: dict[str, str] = {}
    if not ecdict_path.exists() or not target_words:
        return out
    with ecdict_path.open("r", encoding="utf-8", errors="ignore") as f:
        reader = csv.DictReader(f)
        for row in reader:
            w = (row.get("word") or "").strip().lower()
            if w not in target_words:
                continue
            raw_pos = (row.get("pos") or "").strip()
            if raw_pos:
                mapped = normalize_pos(raw_pos)
                if mapped in _ALLOWED_CANON_POS:
                    out[w] = mapped
                    continue
            raw_def = (row.get("definition") or "").strip()
            if raw_def:
                first_line = raw_def.split("\\n")[0].split("\n")[0].strip()
                m = _ECDICT_DEF_POS_RE.match(first_line)
                if m:
                    mapped = normalize_pos(m.group(1))
                    if mapped in _ALLOWED_CANON_POS:
                        out[w] = mapped
    return out


def repair_pos_and_clean_tier1(
    records: list[dict[str, Any]],
    *,
    ecdict_path: Path = DEFAULT_ECDICT_PATH,
) -> dict[str, int]:
    """Deterministic pre-pass: repair misclassified `pos == 'n'`, strip stray POS prefixes, purge bad `auto_tier1`.

    INVARIANT: Never mutates `lemma_id`.
    """
    words = {str(r.get("word") or "").strip().lower() for r in records if r.get("word")}
    ecdict_pos = _extract_ecdict_pos_map(ecdict_path, words)

    pos_fixed = 0
    tier1_cleared = 0
    prefix_cleaned = 0

    for rec in records:
        w = str(rec.get("word") or "").strip().lower()
        cur_pos = str(rec.get("pos") or "n").strip().lower()
        meaning_en = str(rec.get("meaning_en") or "").strip()
        meaning_vi = str(rec.get("meaning_vi") or "").strip()

        # 1. Strip leaked leading single-letter WordNet POS prefix ("v hold back" -> "hold back")
        if _STRAY_LEADING_POS_EN_RE.match(meaning_en):
            rec["meaning_en"] = _STRAY_LEADING_POS_EN_RE.sub("", meaning_en, count=1).strip()
            prefix_cleaned += 1
        if _STRAY_LEADING_POS_VI_RE.match(meaning_vi):
            rec["meaning_vi"] = _STRAY_LEADING_POS_VI_RE.sub("", meaning_vi, count=1).strip()
            prefix_cleaned += 1

        # 2. Repair false `pos == "n"` from ECDICT / WordNet tags / -ly adverb rule
        if cur_pos == "n":
            inferred = ecdict_pos.get(w)
            if inferred and inferred != "n":
                rec["pos"] = inferred
                pos_fixed += 1
            elif (
                w.endswith("ly")
                and len(w) > 4
                and w not in _LY_NOUN_ALLOWLIST
                and re.match(r"^(in a|in an|with |to a|every |at |by |used to )", meaning_en.lower())
            ):
                rec["pos"] = "adv"
                pos_fixed += 1

        # 3. Purge old unchecked `auto_tier1` records so they get properly vetted in Lexicon v2
        if str(rec.get("short_meaning_status") or "") == "auto_tier1":
            rec["short_meaning_vi"] = None
            rec["short_meaning_status"] = "missing"
            tier1_cleared += 1

    return {
        "pos_fixed": pos_fixed,
        "tier1_cleared": tier1_cleared,
        "prefix_cleaned": prefix_cleaned,
    }


def apply_tier1_short_meanings(
    records: list[dict[str, Any]],
    *,
    curated_overrides: dict[str, str] | None = None,
    version: int = 1,
) -> tuple[int, int]:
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


async def prefetch_gtx_bilingual_hints(
    records: list[dict[str, Any]],
    cache_path: Path = DEFAULT_GTX_CACHE_PATH,
    concurrency: int = 16,
) -> dict[str, dict[str, Any]]:
    """Fetch NFC-normalized Google bilingual dictionary (`dt=t&dt=bd`) hints for all unique words."""
    import httpx

    cache: dict[str, dict[str, Any]] = {}
    if cache_path.exists():
        with cache_path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                    w = str(rec.get("w") or "").strip().lower()
                    if w:
                        cache[w] = rec
                except Exception:
                    continue

    unique_words = sorted({str(r.get("word") or "").strip().lower() for r in records if r.get("word")})
    missing = [w for w in unique_words if w not in cache]
    if not missing:
        return cache

    sem = asyncio.Semaphore(concurrency)
    pending_writes: list[dict[str, Any]] = []
    cache_path.parent.mkdir(parents=True, exist_ok=True)

    async def _fetch_one(client: httpx.AsyncClient, word: str) -> dict[str, Any]:
        async with sem:
            for attempt in range(2):
                try:
                    resp = await client.get(
                        "https://translate.googleapis.com/translate_a/single",
                        params=[
                            ("client", "gtx"),
                            ("sl", "en"),
                            ("tl", "vi"),
                            ("dt", "t"),
                            ("dt", "bd"),
                            ("q", word),
                        ],
                        headers={"User-Agent": "Mozilla/5.0"},
                        timeout=6.0,
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        top = ""
                        if isinstance(data, list) and data and isinstance(data[0], list) and data[0] and data[0][0]:
                            top = normalize_vi_unicode(data[0][0][0]).strip()
                        bd: dict[str, list[str]] = {}
                        if isinstance(data, list) and len(data) > 1 and isinstance(data[1], list):
                            for entry in data[1]:
                                if isinstance(entry, list) and len(entry) >= 2 and isinstance(entry[1], list):
                                    p_canon = _GTX_POS_MAP.get(str(entry[0] or "").strip().lower(), "")
                                    if p_canon:
                                        vals = [
                                            normalize_vi_unicode(v).strip()
                                            for v in entry[1][:5]
                                            if isinstance(v, str) and v.strip()
                                        ]
                                        if vals:
                                            bd[p_canon] = vals
                        return {"w": word, "top": top, "bd": bd}
                except Exception:
                    if attempt == 0:
                        await asyncio.sleep(0.4)
            return {"w": word, "top": "", "bd": {}}

    async with httpx.AsyncClient(limits=httpx.Limits(max_connections=concurrency + 4)) as client:
        chunk_size = 200
        for i in range(0, len(missing), chunk_size):
            chunk = missing[i : i + chunk_size]
            results = await asyncio.gather(*(_fetch_one(client, w) for w in chunk))
            for item in results:
                cache[item["w"]] = item
                pending_writes.append(item)
            if pending_writes:
                with cache_path.open("a", encoding="utf-8") as f:
                    for item in pending_writes:
                        f.write(json.dumps(item, ensure_ascii=False) + "\n")
                pending_writes.clear()

    return cache


class _MultiProviderBatchCaller:
    """Round-robin batch caller across Groq models + OpenRouter :free models with per-model cooldown."""

    def __init__(self) -> None:
        import config
        from services.llm_router import llm_router

        self.endpoints: list[dict[str, Any]] = []
        groq_base = getattr(config, "GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
        groq_keys = list(getattr(llm_router, "_keys", []) or [])
        if not groq_keys:
            single_key = llm_router.get_next_groq_key()
            if single_key:
                groq_keys = [single_key]
        for key_idx, groq_key in enumerate(dict.fromkeys(k for k in groq_keys if k), 1):
            for m in ("openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"):
                self.endpoints.append(
                    {
                        "name": f"groq#{key_idx}:{m}",
                        "url": f"{groq_base}/chat/completions",
                        "key": groq_key,
                        "model": m,
                        "cooldown_until": 0.0,
                        "daily_exhausted": False,
                        "min_interval": 2.2,
                        "last_call": 0.0,
                    }
                )

        or_key = getattr(config, "OPENROUTER_API_KEY", "") or os.getenv("OPENROUTER_API_KEY", "")
        or_base = getattr(config, "OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
        if or_key:
            for m in (
                "google/gemma-4-26b-a4b-it:free",
                "z-ai/glm-5.3:free",
                "nvidia/nemotron-3.5-lightning:free",
                "nvidia/nemotron-3-ultra-550b-a55b:free",
                "scaledown/toolcall-fast:free",
            ):
                self.endpoints.append(
                    {
                        "name": f"openrouter:{m}",
                        "url": f"{or_base}/chat/completions",
                        "key": or_key,
                        "model": m,
                        "cooldown_until": 0.0,
                        "daily_exhausted": False,
                        "min_interval": 2.5,
                        "last_call": 0.0,
                    }
                )
        self._rr = 0

    def _pick_endpoint(self) -> tuple[dict[str, Any] | None, float]:
        now = time.time()
        live = [ep for ep in self.endpoints if not ep["daily_exhausted"]]
        if not live:
            return None, 0.0
        n = len(live)
        for offset in range(n):
            ep = live[(self._rr + offset) % n]
            if now >= ep["cooldown_until"] and (now - ep["last_call"]) >= ep["min_interval"]:
                self._rr = (self._rr + offset + 1) % n
                return ep, 0.0
        soonest = min(
            live,
            key=lambda e: max(e["cooldown_until"], e["last_call"] + e["min_interval"]),
        )
        wait_s = max(0.2, max(soonest["cooldown_until"], soonest["last_call"] + soonest["min_interval"]) - now)
        return soonest, wait_s

    async def call(self, prompt: str, max_tokens: int = 3200) -> str | None:
        import httpx

        messages = [
            {"role": "system", "content": "Return strict valid JSON array only. Zero markdown, zero reasoning prose."},
            {"role": "user", "content": prompt},
        ]
        async with httpx.AsyncClient(timeout=45.0) as client:
            for _attempt in range(max(4, len(self.endpoints) * 2)):
                ep, wait_s = self._pick_endpoint()
                if ep is None:
                    return None
                if wait_s > 0:
                    if wait_s > 45.0:
                        return None
                    await asyncio.sleep(wait_s)
                ep["last_call"] = time.time()
                try:
                    resp = await client.post(
                        ep["url"],
                        headers={
                            "Content-Type": "application/json",
                            "Authorization": f"Bearer {ep['key']}",
                        },
                        json={
                            "model": ep["model"],
                            "messages": messages,
                            "temperature": 0.15,
                            "max_tokens": max_tokens,
                        },
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        msg = (data.get("choices") or [{}])[0].get("message") or {}
                        content = msg.get("content") or ""
                        if content.strip():
                            return content
                        ep["cooldown_until"] = time.time() + 5.0
                    elif resp.status_code == 429:
                        body_low = resp.text.lower()
                        rem_req = resp.headers.get("x-ratelimit-remaining-requests")
                        retry_after = float(resp.headers.get("retry-after") or 0)
                        if rem_req == "0" or "tokens per day" in body_low or "requests per day" in body_low or retry_after > 120:
                            ep["daily_exhausted"] = True
                            logger.warning("Endpoint %s daily quota exhausted", ep["name"])
                        else:
                            ep["cooldown_until"] = time.time() + max(12.0, min(retry_after or 18.0, 40.0))
                            logger.warning("Endpoint %s 429; cooling down %.1fs", ep["name"], ep["cooldown_until"] - time.time())
                    elif resp.status_code in (402, 404):
                        ep["daily_exhausted"] = True
                        logger.warning("Endpoint %s unavailable (%d)", ep["name"], resp.status_code)
                    else:
                        ep["cooldown_until"] = time.time() + 10.0
                        logger.warning("Endpoint %s HTTP %d", ep["name"], resp.status_code)
                except Exception as exc:
                    ep["cooldown_until"] = time.time() + 8.0
                    logger.warning("Endpoint %s error: %s", ep["name"], exc)
        return None


def _pick_gtx_short_fallback(rec: dict[str, Any], gtx_hints: dict[str, dict[str, Any]]) -> str:
    w = str(rec.get("word") or "").strip().lower()
    pos = str(rec.get("pos") or "n").strip().lower()
    hint = gtx_hints.get(w) or {}
    cands: list[str] = []
    if hint.get("bd") and pos in hint["bd"]:
        cands.extend(hint["bd"][pos])
    if hint.get("top"):
        cands.append(hint["top"])
    for vals in (hint.get("bd") or {}).values():
        cands.extend(vals)
    for c in cands:
        norm = normalize_vi_unicode(c).strip().strip(" .;")
        ok, _ = validate_short_meaning_vi(norm, w, "")
        if ok:
            return norm
    return ""


async def enrich_short_batch_via_llm(batch: list[dict[str, Any]]) -> dict[str, str]:
    import config
    from services.llm_router import llm_router

    prompt = build_short_meaning_prompt(batch)
    messages = [
        {"role": "system", "content": "Return strict JSON array only. Zero markdown prose."},
        {"role": "user", "content": prompt},
    ]
    raw = await llm_router.generate_chat_completion(
        messages=messages,
        model=getattr(config, "GROQ_MODEL", "qwen/qwen3.8-27b"),
        temperature=0.1,
        max_tokens=1200,
    )
    if not raw:
        return {}
    out: dict[str, str] = {}
    for item in extract_json_array(raw):
        lid = str(item.get("lemma_id") or "").strip()
        sv = normalize_vi_unicode(item.get("short_meaning_vi") or "").strip().strip(" .;")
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
) -> dict[str, Any]:
    bank_path = seed_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    records: list[dict[str, Any]] = []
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
        sv = normalize_vi_unicode(entry.get("short_meaning_vi") or "").strip()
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

            ckpt_rows: list[dict[str, Any]] = []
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


async def run_lexicon_v2_upgrade(
    *,
    seed_dir: Path = DEFAULT_SEED_DIR,
    checkpoint_path: Path = DEFAULT_LEXICON_V2_CHECKPOINT,
    gtx_cache_path: Path = DEFAULT_GTX_CACHE_PATH,
    ecdict_path: Path = DEFAULT_ECDICT_PATH,
    batch_size: int = 35,
    dataset_version: str = "2026.12.16-r2",
    short_version: int = 2,
    apply_to_db: bool = False,
) -> dict[str, Any]:
    """Full 5,586-word Lexicon v2 upgrade: POS repair + GTX hints + Multi-Model LLM short/detail VI."""
    bank_path = seed_dir / "word_bank.jsonl"
    if not bank_path.exists():
        raise FileNotFoundError(f"word_bank.jsonl not found at {bank_path}")

    records: list[dict[str, Any]] = [
        json.loads(line) for line in bank_path.read_text(encoding="utf-8").splitlines() if line.strip()
    ]
    repair_stats = repair_pos_and_clean_tier1(records, ecdict_path=ecdict_path)
    gtx_hints = await prefetch_gtx_bilingual_hints(records, cache_path=gtx_cache_path)

    # Load curated overrides keyed by lowercase word so curated fields are never clobbered
    curated_path = seed_dir / "curated_overrides.json"
    curated_overrides_by_word: dict[str, dict[str, Any]] = {}
    if curated_path.exists():
        try:
            raw_co = json.loads(curated_path.read_text(encoding="utf-8"))
            if isinstance(raw_co, dict):
                for k, v in raw_co.items():
                    if isinstance(v, dict):
                        curated_overrides_by_word[str(k).strip().lower()] = v
        except Exception:
            pass

    def _restore_curated_override_fields(rec: dict[str, Any]) -> None:
        ov = curated_overrides_by_word.get(str(rec.get("word") or "").strip().lower())
        if not ov:
            return
        for field_name, field_val in ov.items():
            if field_val is not None:
                rec[field_name] = field_val

    # Load existing Lexicon v2 checkpoint
    ckpt = load_checkpoint(checkpoint_path)
    by_id = {r["lemma_id"]: r for r in records}
    llm_refined_ids: set[str] = set()

    def _apply_entry(rec: dict[str, Any], entry: dict[str, Any], from_llm: bool = True) -> bool:
        lid = rec["lemma_id"]
        w = str(rec.get("word") or "")
        ov = curated_overrides_by_word.get(w.strip().lower(), {})
        is_human = str(rec.get("short_meaning_status") or "") == "human_verified"
        cand_pos = normalize_pos(entry.get("pos") or rec.get("pos") or "n")
        cand_short = normalize_vi_unicode(entry.get("short") or entry.get("short_meaning_vi") or "").strip().strip(" .;")
        cand_vi = normalize_vi_unicode(entry.get("vi") or entry.get("meaning_vi") or "").strip()

        ok_short, _ = validate_short_meaning_vi(cand_short, w, "")
        if not ok_short and not is_human:
            return False

        has_curated_vi = bool(ov.get("meaning_vi"))
        ok_vi = has_curated_vi or bool(
            cand_vi and len(cand_vi) >= 4 and not validate_lemma_record({**rec, "meaning_vi": cand_vi})[0]
        )
        if from_llm and not ok_vi:
            return False

        if cand_pos in _ALLOWED_CANON_POS and not ov.get("pos"):
            rec["pos"] = cand_pos

        if not is_human and not ov.get("short_meaning_vi"):
            rec["short_meaning_vi"] = cand_short
            rec["short_meaning_status"] = "auto"
            rec["short_meaning_version"] = short_version

        if not has_curated_vi and cand_vi and ok_vi:
            rec["meaning_vi"] = cand_vi

        _restore_curated_override_fields(rec)

        if str(rec.get("source_kind") or "") != "curated":
            if str(rec.get("source_kind") or "") not in ("base_ai_verified", "ai_verified"):
                rec["source_kind"] = "base_ai"
            rec["dataset_version"] = dataset_version

        if from_llm:
            llm_refined_ids.add(lid)
        return True

    for lid, entry in ckpt.items():
        rec = by_id.get(lid)
        if rec:
            _apply_entry(rec, entry, from_llm=True)

    caller = _MultiProviderBatchCaller()
    eff_batch = max(10, min(batch_size, 45))

    async def _run_llm_pass(pending_records: list[dict[str, Any]], pass_batch_size: int) -> int:
        completed = 0
        total_batches = (len(pending_records) + pass_batch_size - 1) // pass_batch_size
        for b_idx, start in enumerate(range(0, len(pending_records), pass_batch_size), 1):
            batch = pending_records[start : start + pass_batch_size]
            prompt = build_lexicon_v2_prompt(batch, gtx_hints)
            raw = await caller.call(prompt, max_tokens=min(4000, pass_batch_size * 95 + 300))
            if not raw:
                logger.warning("Lexicon v2 pass stopped at batch %d/%d: all LLM providers exhausted", b_idx, total_batches)
                break
            parsed = extract_json_array(raw)
            parsed_by_id: dict[str, dict[str, Any]] = {}
            for item in parsed:
                if isinstance(item, dict):
                    iid = str(item.get("id") or item.get("lemma_id") or "").strip()
                    if iid:
                        parsed_by_id[iid] = item

            ckpt_rows: list[dict[str, Any]] = []
            for rec in batch:
                lid = rec["lemma_id"]
                item = parsed_by_id.get(lid)
                if not item:
                    continue
                if _apply_entry(rec, item, from_llm=True):
                    completed += 1
                    ckpt_rows.append(
                        {
                            "lemma_id": lid,
                            "pos": rec["pos"],
                            "short_meaning_vi": rec.get("short_meaning_vi") or "",
                            "meaning_vi": rec.get("meaning_vi") or "",
                        }
                    )
            append_checkpoint(checkpoint_path, ckpt_rows)
            if b_idx % 10 == 0 or b_idx == total_batches:
                print(
                    f"[Lexicon v2] batch {b_idx}/{total_batches} | llm_refined={len(llm_refined_ids)}/{len(records)}",
                    flush=True,
                )
        return completed

    # Pass 1: primary batched LLM pass
    pending_1 = [r for r in records if r["lemma_id"] not in llm_refined_ids]
    pending_1.sort(key=lambda r: (r.get("frequency_rank") or 999999, r.get("word") or ""))
    await _run_llm_pass(pending_1, eff_batch)

    # Pass 2: smaller batch retry for stragglers / rejected items
    pending_2 = [r for r in records if r["lemma_id"] not in llm_refined_ids]
    if pending_2:
        await _run_llm_pass(pending_2, 15)

    # Check LLM coverage before writing final output
    llm_coverage = len(llm_refined_ids) / max(1, len(records))
    fallback_filled = 0
    if llm_coverage >= 0.98:
        # Deterministic GTX/curated fallback for the tiny <=2% tail
        curated_path = seed_dir / "curated_overrides.json"
        curated_map: dict[str, str] = {}
        if curated_path.exists():
            try:
                raw_co = json.loads(curated_path.read_text(encoding="utf-8"))
                if isinstance(raw_co, dict):
                    for k, v in raw_co.items():
                        if isinstance(v, dict) and v.get("short_meaning_vi"):
                            curated_map[k] = str(v["short_meaning_vi"])
                        elif isinstance(v, str):
                            curated_map[k] = v
            except Exception:
                pass
        for rec in records:
            _restore_curated_override_fields(rec)
            if not rec.get("short_meaning_vi") or not validate_short_meaning_vi(rec.get("short_meaning_vi"), rec.get("word", ""), "")[0]:
                fb = curated_map.get(rec["lemma_id"]) or _pick_gtx_short_fallback(rec, gtx_hints)
                if fb:
                    rec["short_meaning_vi"] = fb
                    rec["short_meaning_status"] = "auto"
                    rec["short_meaning_version"] = short_version
                    if str(rec.get("source_kind") or "") != "curated":
                        if str(rec.get("source_kind") or "") not in ("base_ai_verified", "ai_verified"):
                            rec["source_kind"] = "base_ai"
                        rec["dataset_version"] = dataset_version
                    fallback_filled += 1

        # Atomic write word_bank.jsonl + manifest
        tmp_path = bank_path.with_suffix(".jsonl.tmp")
        with tmp_path.open("w", encoding="utf-8") as f:
            for rec in records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        tmp_path.replace(bank_path)
        write_dataset_manifest(seed_dir=seed_dir, dataset_version=dataset_version)

        db_summary = None
        if apply_to_db:
            from database import SessionLocal, initialize_database

            initialize_database()
            db = SessionLocal()
            try:
                db_summary = seed_library_from_dir(db, seed_dir=seed_dir, only_short_meanings=False)
            finally:
                db.close()
    else:
        db_summary = None

    valid_short = sum(
        1 for r in records if validate_short_meaning_vi(r.get("short_meaning_vi"), r.get("word", ""), "")[0]
    )
    hard_errors = sum(1 for r in records if validate_lemma_record(r)[0])
    return {
        "total_records": len(records),
        "repair_stats": repair_stats,
        "gtx_cached": len(gtx_hints),
        "llm_refined": len(llm_refined_ids),
        "llm_coverage_pct": round(llm_coverage * 100, 2),
        "fallback_filled": fallback_filled,
        "valid_short_count": valid_short,
        "hard_errors": hard_errors,
        "wrote_word_bank": llm_coverage >= 0.98,
        "db_summary": db_summary,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Backfill short_meaning_vi / Lexicon v2 for QuizFast word_bank.")
    parser.add_argument("--tier1-only", action="store_true", help="Run 0-cost Tier 1 promotion only.")
    parser.add_argument("--pilot", action="store_true", help="Restrict Tier 2 LLM backfill to Essential tracks.")
    parser.add_argument("--lexicon-v2", action="store_true", help="Run full 5,586-word Lexicon v2 upgrade.")
    parser.add_argument("--limit", type=int, default=500, help="Max Tier 2 records to process.")
    parser.add_argument("--batch-size", type=int, default=10, help="LLM batch size (default 10; 35 for --lexicon-v2).")
    parser.add_argument("--version", type=int, default=1, help="short_meaning_version number.")
    parser.add_argument("--apply-to-db", action="store_true", help="Seed changes into local DB after run.")
    args = parser.parse_args()

    if args.lexicon_v2:
        result = asyncio.run(
            run_lexicon_v2_upgrade(
                batch_size=max(10, args.batch_size),
                short_version=max(2, args.version),
                apply_to_db=args.apply_to_db,
            )
        )
    else:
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
