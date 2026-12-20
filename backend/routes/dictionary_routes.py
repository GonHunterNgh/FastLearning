"""Unified Dictionary API (Level 2 — Hybrid Offline DB + Zero-AI Runtime Fallback).

Shared by both Web (/tu-dien) and Chrome Extension (context lookup):
- GET /api/dict/lookup?term=&context=  -> WordBank first (ranked by context POS), deterministic fallback + dict_misses log on miss.
- GET /api/dict/suggest?q=&limit=10    -> In-memory prefix/substring index synced across workers via dataset_version + 60s TTL.
- GET /api/dict/ipa?term=              -> Lightweight UK/US IPA lookup (WordBank + offline CMUDict, supports 1-4 word phrases).
- GET /api/dict/random?cefr=&limit=1   -> Random published word for discovery.

Invariant: ZERO LLM calls on runtime lookup paths.
"""

import asyncio
import json
import logging
import random
import re
import threading
import time
from typing import Any, Literal

from database import get_db
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse
from middleware.rate_limiter import (
    get_authenticated_user_payload,
    limiter,
    resolve_client_ip,
)
from models import DictMiss, WordBankLemma, utcnow
from services.cambridge_phonetics import (
    count_syllables_from_ipa,
    normalize_to_cambridge_ipa,
    syllabify_english_word,
)
from services.context_lookup_service import (
    infer_pos_from_context,
    lookup_word_with_context,
)
from services.human_audio_service import (
    UpstreamAudioError,
    fetch_or_get_human_audio,
    normalize_word,
)
from services.phonetics_service import get_word_ipa
from sqlalchemy import func
from sqlalchemy.orm import Session

logger = logging.getLogger("quizfast.dictionary")

router = APIRouter(prefix="/api/dict", tags=["Dictionary"])

# ---------------------------------------------------------------------------
# Lightweight server-side lemma & UK/US spelling normalization
# ---------------------------------------------------------------------------
_IRREGULAR_LEMMAS: dict[str, str] = {
    "went": "go", "gone": "go", "came": "come", "took": "take", "taken": "take",
    "saw": "see", "seen": "see", "got": "get", "gotten": "get", "made": "make",
    "did": "do", "done": "do", "said": "say", "had": "have", "was": "be",
    "were": "be", "been": "be", "gave": "give", "given": "give", "found": "find",
    "told": "tell", "became": "become", "left": "leave", "felt": "feel",
    "brought": "bring", "thought": "think", "began": "begin", "begun": "begin",
    "kept": "keep", "held": "hold", "wrote": "write", "written": "write",
    "stood": "stand", "heard": "hear", "meant": "mean", "met": "meet",
    "ran": "run", "paid": "pay", "sat": "sit", "spoke": "speak", "spoken": "speak",
    "grew": "grow", "grown": "grow", "lost": "lose", "fell": "fall", "fallen": "fall",
    "sent": "send", "built": "build", "understood": "understand", "drew": "draw",
    "drawn": "draw", "broke": "break", "broken": "break", "spent": "spend",
    "rose": "rise", "risen": "rise", "drove": "drive", "driven": "drive",
    "bought": "buy", "wore": "wear", "worn": "wear", "chose": "choose",
    "chosen": "choose", "ate": "eat", "eaten": "eat", "caught": "catch",
    "taught": "teach", "sang": "sing", "sung": "sing", "drank": "drink",
    "drunk": "drink", "swam": "swim", "swum": "swim", "blew": "blow",
    "blown": "blow", "flew": "fly", "flown": "fly", "knew": "know", "known": "know",
    "threw": "throw", "thrown": "throw", "slept": "sleep", "won": "win",
    "sold": "sell", "froze": "freeze", "frozen": "freeze", "shook": "shake",
    "shaken": "shake", "hid": "hide", "hidden": "hide", "tore": "tear",
    "torn": "tear", "forgot": "forget", "forgotten": "forget", "rode": "ride",
    "ridden": "ride", "children": "child", "men": "man", "women": "woman",
    "feet": "foot", "teeth": "tooth", "mice": "mouse", "people": "person",
    "better": "good", "best": "good", "worse": "bad", "worst": "bad",
    "analyses": "analysis", "criteria": "criterion", "phenomena": "phenomenon",
}

_UK_TO_US_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"isation(s?)$"), r"ization\1"),
    (re.compile(r"ise(d|s|r|rs|ment)?$"), r"ize\1"),
    (re.compile(r"yse(d|s|r|rs)?$"), r"yze\1"),
    (re.compile(r"our(s|ful|ite|ing|ed|able|ly)?$"), r"or\1"),
    (re.compile(r"([bcdfghjklmnpqrstvwxz])re$"), r"\1er"),
    (re.compile(r"ogue$"), "og"),
    (re.compile(r"^(defen|offen|preten|licen)ce(s|d)?$"), r"\1se\2"),
]

_US_TO_UK_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"ization(s?)$"), r"isation\1"),
    (re.compile(r"ize(d|s|r|rs|ment)?$"), r"ise\1"),
    (re.compile(r"yze(d|s|r|rs)?$"), r"yse\1"),
    (re.compile(r"or(s|ful|ite|ing|ed|able|ly)?$"), r"our\1"),
    (re.compile(r"([bcdfghjklmnpqrstvwxz])er$"), r"\1re"),
    (re.compile(r"og$"), "ogue"),
    (re.compile(r"^(defen|offen|preten|licen)se(s|d)?$"), r"\1ce\2"),
]


_TRAILING_POS_PAREN_RE = re.compile(
    r"\s*\(\s*(?:n|v|adj|adv|prep|conj|pron|det|art|interj|phr\s*v|phrase|idiom|noun|verb|adjective|adverb|preposition)\.?[^)]*\)\s*$",
    re.IGNORECASE,
)


def _normalize_term(raw: str) -> str:
    s = (raw or "").strip().replace("’", "'").replace("‘", "'")
    s = _TRAILING_POS_PAREN_RE.sub("", s)
    s = re.sub(r"\s+", " ", s).strip(" .,!?;:\"'()[]{}")
    return s.lower()


def _check_dict_lookup_rate_limit(request: Request) -> None:
    payload = get_authenticated_user_payload(request)
    if payload and payload.get("sub"):
        if limiter.is_rate_limited(f"user:{payload['sub']}:dict_lookup", 90, 60):
            raise HTTPException(
                status_code=429,
                detail="Bạn tra từ hơi nhanh, vui lòng thử lại sau ít phút.",
            )
        return
    ip = resolve_client_ip(request)
    if limiter.is_rate_limited(f"guest:{ip}:dict_lookup", 30, 60):
        raise HTTPException(
            status_code=429,
            detail="Bạn tra từ hơi nhanh, vui lòng thử lại sau ít phút.",
        )


def _spelling_variants(word: str) -> list[str]:
    out: list[str] = []
    if len(word) < 4 or " " in word:
        return out
    for pat, rep in _UK_TO_US_PATTERNS + _US_TO_UK_PATTERNS:
        v = pat.sub(rep, word)
        if v != word and v not in out:
            out.append(v)
    return out


def _candidate_lemmas(term: str) -> list[str]:
    w = _normalize_term(term)
    if not w:
        return []
    out: list[str] = []

    def _add(s: str | None) -> None:
        if s and s not in out:
            out.append(s)

    _add(w)
    if w in _IRREGULAR_LEMMAS:
        _add(_IRREGULAR_LEMMAS[w])
    for v in _spelling_variants(w):
        _add(v)

    if " " not in w:
        def _undouble(stem: str) -> str | None:
            if len(stem) >= 2 and stem[-1] == stem[-2] and stem[-1] not in "aeiou":
                return stem[:-1]
            return None

        if w.endswith("ies") and len(w) > 4:
            _add(w[:-3] + "y")
        if w.endswith("ing") and len(w) > 4:
            st = w[:-3]
            _add(st)
            _add(_undouble(st))
            _add(st + "e")
        if w.endswith("ed") and len(w) > 3:
            st = w[:-2]
            _add(st)
            _add(_undouble(st))
            _add(st + "e")
            if w.endswith("ied"):
                _add(w[:-3] + "y")
        if w.endswith("es") and len(w) > 3:
            _add(w[:-2])
            _add(w[:-1])
        if w.endswith("s") and not w.endswith("ss") and len(w) > 2:
            _add(w[:-1])
        if w.endswith("er") and len(w) > 3:
            st = w[:-2]
            _add(st)
            _add(_undouble(st))
            _add(st + "e")
            if w.endswith("ier"):
                _add(w[:-3] + "y")
        if w.endswith("est") and len(w) > 4:
            st = w[:-3]
            _add(st)
            _add(_undouble(st))
            _add(st + "e")
            if w.endswith("iest"):
                _add(w[:-4] + "y")

    return out


def _safe_json_loads(raw: Any, default: Any) -> Any:
    if raw is None:
        return default
    if not isinstance(raw, str):
        return raw
    s = raw.strip()
    if not s:
        return default
    try:
        return json.loads(s)
    except Exception:
        return default


def _serialize_lemma(row: WordBankLemma) -> dict[str, Any]:
    ipa_uk = row.ipa or ""
    ipa_us = row.ipa_us or ""
    return {
        "lemma_id": row.lemma_id,
        "word": row.word,
        "syllables": syllabify_english_word(row.word),
        "syllable_count": count_syllables_from_ipa(ipa_uk or ipa_us),
        "pos": row.pos,
        "ipa": ipa_uk,
        "ipa_us": ipa_us,
        "cefr": row.cefr or "",
        "frequency_rank": row.frequency_rank,
        "meaning_en": row.meaning_en or "",
        "meaning_vi": row.meaning_vi or "",
        "short_meaning_vi": getattr(row, "short_meaning_vi", None) or "",
        "example_en": row.example_en or "",
        "example_vi": row.example_vi or "",
        "collocations": _safe_json_loads(row.collocations, []),
        "word_family": _safe_json_loads(row.word_family, []),
        "synonyms": _safe_json_loads(getattr(row, "synonyms", "[]"), []),
        "antonyms": _safe_json_loads(getattr(row, "antonyms", "[]"), []),
        "confusables": _safe_json_loads(getattr(row, "confusables", "[]"), []),
        "register": getattr(row, "register", "") or "",
        "topic_tags": _safe_json_loads(row.topic_tags, []),
        "list_tags": _safe_json_loads(row.list_tags, []),
        "source_kind": getattr(row, "source_kind", "base") or "base",
        "field_sources": _safe_json_loads(getattr(row, "field_sources", "{}"), {}),
        "confidence": getattr(row, "confidence", None),
        "dataset_version": getattr(row, "dataset_version", None),
    }


def _record_miss(db: Session, term_norm: str, raw_term: str) -> None:
    if not term_norm or len(term_norm) > 120:
        return
    try:
        now = utcnow()
        existing = db.query(DictMiss).filter(DictMiss.term_norm == term_norm).first()
        if existing:
            existing.hit_count = int(existing.hit_count or 0) + 1
            existing.last_seen_at = now
        else:
            db.add(DictMiss(term_norm=term_norm, raw_term=raw_term[:120], hit_count=1, last_seen_at=now))
        db.commit()
    except Exception as ex:
        db.rollback()
        logger.debug("Failed to log dict_miss for %r: %s", term_norm, ex)


# ---------------------------------------------------------------------------
# Multi-worker synchronized in-memory suggest index (dataset_version + 60s TTL)
# ---------------------------------------------------------------------------
class _SuggestIndexCache:
    TTL_SECONDS = 60.0

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._items: list[dict[str, Any]] = []
        self._signature: tuple[str | None, int, str | None] | None = None
        self._last_checked: float = 0.0

    def invalidate(self) -> None:
        with self._lock:
            self._signature = None
            self._last_checked = 0.0
            self._items = []

    def _current_db_signature(self, db: Session) -> tuple[str | None, int, str | None]:
        row = db.query(
            func.max(WordBankLemma.dataset_version),
            func.count(WordBankLemma.lemma_id),
            func.max(WordBankLemma.updated_at),
        ).first()
        if not row:
            return (None, 0, None)
        max_upd = row[2]
        max_upd_str = max_upd.isoformat() if hasattr(max_upd, "isoformat") else (str(max_upd) if max_upd is not None else None)
        return (row[0], int(row[1] or 0), max_upd_str)

    def get_items(self, db: Session) -> list[dict[str, Any]]:
        now = time.monotonic()
        with self._lock:
            if self._items and (now - self._last_checked) < self.TTL_SECONDS:
                return self._items

        sig = self._current_db_signature(db)
        with self._lock:
            if self._items and self._signature == sig:
                self._last_checked = now
                return self._items

        rows = (
            db.query(
                WordBankLemma.lemma_id,
                WordBankLemma.word,
                WordBankLemma.pos,
                WordBankLemma.meaning_vi,
                WordBankLemma.cefr,
                WordBankLemma.frequency_rank,
                WordBankLemma.source_kind,
                WordBankLemma.short_meaning_vi,
            )
            .filter(WordBankLemma.status == "published")
            .order_by(WordBankLemma.frequency_rank.asc().nullslast(), WordBankLemma.word.asc())
            .all()
        )
        # Deduplicate by lowercased word (keep highest-frequency / first sense for crisp suggest list)
        seen: set[str] = set()
        built: list[dict[str, Any]] = []
        for r in rows:
            w = (r[1] or "").strip()
            wl = w.lower()
            if not wl or wl in seen:
                continue
            seen.add(wl)
            built.append({
                "lemma_id": r[0],
                "term": w,
                "term_lower": wl,
                "pos": r[2] or "",
                "meaning": ((r[7] or "").strip() or (r[3] or "").strip()),
                "cefr": r[4] or "",
                "rank": r[5] if r[5] is not None else 999999,
                "source_kind": r[6] or "base",
            })

        with self._lock:
            self._items = built
            self._signature = sig
            self._last_checked = time.monotonic()
            return self._items


_suggest_cache = _SuggestIndexCache()


def invalidate_suggest_cache() -> None:
    """Explicit hook for tests & seed routines."""
    _suggest_cache.invalidate()


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
def _lookup_wordbank_sync(
    db: Session,
    norm: str,
    raw_term: str,
    candidates: list[str],
    context: str | None,
) -> dict[str, Any] | None:
    rows: list[WordBankLemma] = (
        db.query(WordBankLemma)
        .filter(
            WordBankLemma.status == "published",
            func.lower(WordBankLemma.word).in_(candidates),
        )
        .all()
    )
    if not rows:
        return None

    inferred_pos = infer_pos_from_context(raw_term, context or "") if context else None
    cand_order = {c: idx for idx, c in enumerate(candidates)}

    def _sort_key(r: WordBankLemma) -> tuple[int, int, int]:
        wl = (r.word or "").strip().lower()
        exact_pen = 0 if wl == norm else 1
        pos_pen = 0 if (inferred_pos and (r.pos or "").lower() == inferred_pos) else 1
        rank = r.frequency_rank if r.frequency_rank is not None else 999999
        return (pos_pen, exact_pen, cand_order.get(wl, 50) * 100000 + rank)

    rows.sort(key=_sort_key)
    serialized = [_serialize_lemma(r) for r in rows]
    primary = serialized[0]
    return {
        "found": True,
        "term": raw_term,
        "matched_word": primary["word"],
        "primary_lemma_id": primary["lemma_id"],
        "inferred_pos": inferred_pos,
        "entries": serialized,
        "source_kind": primary["source_kind"],
        "degraded": False,
        "reason": None,
    }


@router.get("/lookup")
async def dict_lookup(
    request: Request,
    term: str = Query(..., min_length=1, max_length=120, description="Word or short phrase to look up"),
    context: str | None = Query(None, max_length=500, description="Optional surrounding sentence for POS/sense ranking"),
    db: Session = Depends(get_db),
):
    await asyncio.to_thread(_check_dict_lookup_rate_limit, request)
    raw_term = term.strip()
    norm = _normalize_term(raw_term)
    if not norm:
        return {"found": False, "term": raw_term, "primary_lemma_id": None, "entries": [], "source_kind": "none", "degraded": False, "reason": "empty_term"}

    candidates = _candidate_lemmas(norm)
    hit = await asyncio.to_thread(_lookup_wordbank_sync, db, norm, raw_term, candidates, context)
    if hit is not None:
        return hit

    # WordBank miss -> log to dict_misses & run deterministic zero-AI fallback
    await asyncio.to_thread(_record_miss, db, norm, raw_term)
    fallback = await lookup_word_with_context(norm, context or "")
    if isinstance(fallback, dict) and fallback.get("ok") is True:
        fb_word = fallback.get("lemma") or fallback.get("term") or norm
        fb_pos = fallback.get("posTag") or ""
        raw_fb_ipa = fallback.get("ipa") or ""
        raw_fb_ipa_us = fallback.get("ipaUs") or raw_fb_ipa
        fb_ipa = normalize_to_cambridge_ipa(raw_fb_ipa, accent="uk", word=fb_word) if raw_fb_ipa else ""
        fb_ipa_us = normalize_to_cambridge_ipa(raw_fb_ipa_us, accent="us", word=fb_word) if raw_fb_ipa_us else fb_ipa
        fallback_entry = {
            "lemma_id": None,
            "word": fb_word,
            "syllables": syllabify_english_word(fb_word),
            "syllable_count": count_syllables_from_ipa(fb_ipa or fb_ipa_us),
            "pos": fb_pos,
            "ipa": fb_ipa,
            "ipa_us": fb_ipa_us,
            "cefr": "",
            "frequency_rank": None,
            "meaning_en": fallback.get("definitionEn") or "",
            "meaning_vi": fallback.get("meaningVi") or "",
            "example_en": fallback.get("example") or "",
            "example_vi": fallback.get("exampleVi") or "",
            "collocations": [],
            "word_family": [],
            "synonyms": fallback.get("synonyms") or [],
            "antonyms": fallback.get("antonyms") or [],
            "confusables": [],
            "register": "",
            "topic_tags": [],
            "list_tags": [],
            "source_kind": "fallback",
            "field_sources": {},
            "confidence": None,
            "dataset_version": None,
        }
        return {
            "found": True,
            "term": raw_term,
            "matched_word": fallback_entry["word"],
            "primary_lemma_id": None,
            "inferred_pos": fb_pos or None,
            "entries": [fallback_entry],
            "source_kind": "fallback",
            "degraded": True,
            "reason": "fallback_live",
        }

    err_reason = (fallback.get("errorCode") if isinstance(fallback, dict) else None) or "not_found"
    return {
        "found": False,
        "term": raw_term,
        "primary_lemma_id": None,
        "entries": [],
        "source_kind": "none",
        "degraded": True,
        "reason": err_reason,
    }


@router.get("/suggest")
def dict_suggest(
    q: str = Query(..., min_length=1, max_length=80),
    limit: int = Query(10, ge=1, le=25),
    db: Session = Depends(get_db),
):
    ql = _normalize_term(q)
    if len(ql) < 1:
        return {"items": []}

    items = _suggest_cache.get_items(db)
    prefix_hits: list[dict[str, Any]] = []
    substr_hits: list[dict[str, Any]] = []

    for it in items:
        tl = it["term_lower"]
        if tl.startswith(ql):
            prefix_hits.append(it)
            if len(prefix_hits) >= limit:
                break
        elif len(ql) >= 2 and ql in tl and len(substr_hits) < limit:
            substr_hits.append(it)

    merged = (prefix_hits + substr_hits)[:limit]
    return {
        "items": [
            {
                "lemma_id": it["lemma_id"],
                "term": it["term"],
                "pos": it["pos"],
                "meaning": it["meaning"],
                "cefr": it["cefr"],
                "source_kind": it["source_kind"],
            }
            for it in merged
        ]
    }


@router.get("/ipa")
def dict_ipa(
    term: str = Query(..., min_length=1, max_length=80),
    db: Session = Depends(get_db),
):
    norm = _normalize_term(term)
    if not norm:
        return {"term": term, "ipaUk": None, "ipaUs": None}

    tokens = norm.split()
    if len(tokens) > 4:
        return {"term": term, "ipaUk": None, "ipaUs": None}

    # Exact lookup first (published only)
    row = (
        db.query(WordBankLemma)
        .filter(
            WordBankLemma.status == "published",
            func.lower(WordBankLemma.word) == norm,
        )
        .order_by(WordBankLemma.frequency_rank.asc().nullslast())
        .first()
    )
    if row and (row.ipa or row.ipa_us):
        return {
            "term": term,
            "ipaUk": row.ipa or row.ipa_us or None,
            "ipaUs": row.ipa_us or row.ipa or None,
        }

    # Per-token assembly using WordBank (published only) + offline CMUDict
    rows = (
        db.query(WordBankLemma)
        .filter(
            WordBankLemma.status == "published",
            func.lower(WordBankLemma.word).in_(tokens),
        )
        .all()
    )
    by_word: dict[str, WordBankLemma] = {}
    for r in rows:
        wl = (r.word or "").lower()
        if wl not in by_word or (r.frequency_rank or 999999) < (by_word[wl].frequency_rank or 999999):
            by_word[wl] = r

    uk_parts: list[str] = []
    us_parts: list[str] = []
    for tok in tokens:
        r = by_word.get(tok)
        if r and (r.ipa or r.ipa_us):
            uk_parts.append((r.ipa or r.ipa_us).strip("/ "))
            us_parts.append((r.ipa_us or r.ipa).strip("/ "))
        else:
            cmu = get_word_ipa(tok)
            if not cmu:
                return {"term": term, "ipaUk": None, "ipaUs": None}
            clean = cmu.strip("/ ")
            uk_parts.append(clean)
            us_parts.append(clean)

    return {
        "term": term,
        "ipaUk": f"/{' '.join(uk_parts)}/" if uk_parts else None,
        "ipaUs": f"/{' '.join(us_parts)}/" if us_parts else None,
    }


@router.get("/random")
def dict_random(
    cefr: str | None = Query(None, max_length=4, description="Optional CEFR band A1..C2"),
    limit: int = Query(1, ge=1, le=10),
    db: Session = Depends(get_db),
):
    q = db.query(WordBankLemma).filter(WordBankLemma.status == "published")
    if cefr:
        band = cefr.strip().upper()
        if band not in {"A1", "A2", "B1", "B2", "C1", "C2"}:
            raise HTTPException(status_code=400, detail="CEFR phải thuộc A1, A2, B1, B2, C1 hoặc C2.")
        q = q.filter(func.upper(WordBankLemma.cefr) == band)

    total = q.count()
    if total == 0:
        return {"items": []}

    picked_offsets = random.sample(range(total), k=min(limit, total))
    items: list[dict[str, Any]] = []
    for off in picked_offsets:
        row = q.offset(off).limit(1).first()
        if row:
            items.append(_serialize_lemma(row))
    return {"items": items}


def _check_human_audio_rate_limit(request: Request) -> None:
    payload = get_authenticated_user_payload(request)
    if isinstance(payload, dict) and payload.get("sub"):
        if payload.get("role") == "admin":
            return
        if limiter.is_rate_limited(f"user:{payload['sub']}:human_audio", 120, 60):
            raise HTTPException(
                status_code=429,
                detail="Bạn nghe âm thanh hơi nhanh, vui lòng thử lại sau giây lát.",
                headers={"Retry-After": "60"},
            )
        return
    ip = resolve_client_ip(request)
    if limiter.is_rate_limited(f"guest:{ip}:human_audio", 45, 60):
        raise HTTPException(
            status_code=429,
            detail="Bạn nghe âm thanh quá nhanh, vui lòng thử lại sau ít phút.",
            headers={"Retry-After": "60"},
        )


@router.get("/human-audio")
async def dict_human_audio(
    request: Request,
    word: str = Query(..., min_length=1, max_length=50, description="Single English word"),
    accent: Literal["uk", "us", "any"] = Query("any", description="Preferred accent: uk, us, or any"),
    pos: str = Query("", max_length=16, description="Optional POS hint: n, v, adj, adv"),
):
    await asyncio.to_thread(_check_human_audio_rate_limit, request)
    try:
        normalize_word(word)
    except ValueError:
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ phát âm người thật cho một từ tiếng Anh đơn.")

    try:
        result = await fetch_or_get_human_audio(word, accent=accent, pos=pos)
    except UpstreamAudioError:
        raise HTTPException(status_code=503, detail="Nguồn âm thanh người thật đang bận, vui lòng thử lại sau.")
    if not result:
        raise HTTPException(status_code=404, detail="Không có bản thu âm người thật cho từ này.")
    mp3_path, cache_hit = result
    return FileResponse(
        path=mp3_path,
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Audio-Source": "human-wiktionary",
            "X-Audio-Cached": "true" if cache_hit else "false",
        },
    )
