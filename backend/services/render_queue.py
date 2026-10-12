"""Hang doi render Mac: enqueue + lookup/save audio dung chung server/worker."""

import re
from typing import List, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models
from services.tts_service import get_audio_cache_key

# Port 1-1 tu cleanTextForTTS (frontend/src/services/termParser.js) de key
# enqueue KHOP key playAudio. KHONG dung clean_text_for_tts cua warm_audio_cache
# (regex [nva] cua no an chu cai trong tu, vd "abandon" -> "b do").
_POS_PATTERNS = [
    r"\((?:n|n\.|noun)\)", r"\((?:v|v\.|verb)\)",
    r"\((?:adj|adj\.|a|adjective)\)", r"\((?:adv|adv\.|adverb)\)",
    r"\((?:prep|prep\.|preposition)\)", r"\((?:conj|conj\.|conjunction)\)",
    r"\((?:pron|pron\.|pronoun)\)", r"\((?:phr\s*v|phrasal\s*verb)\)",
    r"\((?:idiom)\)", r"\((?:n[,\/]\s*v|v[,\/]\s*n|noun[,\/]\s*verb|verb[,\/]\s*noun)\)",
]
_CJK = "\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef"


# Port 1-1 frontend parseCardTerm (termParser.js): tach headword / cau vi du.
_POS_INLINE_RE = re.compile(
    r"^([a-zA-Z0-9\s\-']+\s*\([a-zA-Z\s,./]+\))\s+([A-Z][^.?!]*[.?!]?.*)$")
_SENTENCE_RE = re.compile(
    r"^([a-zA-Z0-9\s\-']+?)\s+([A-Z][a-zA-Z0-9\s\-',;:\"'()\u2019\u201c\u201d]+[.?!]['\"\u201d\u2019]?)$")


def parse_card_term(raw) -> tuple:
    """Port frontend parseCardTerm. Tra ve (headword_line, example)."""
    if not raw or not isinstance(raw, str):
        return ("", "")
    t = re.sub(r"<br\s*/?>", "\n", raw, flags=re.IGNORECASE)
    t = re.sub(r"</?(?:div|p)[^>]*>", "\n", t, flags=re.IGNORECASE).strip()
    if "\n" in t:
        lines = [x.strip() for x in re.split(r"\r?\n", t) if x.strip()]
        return (lines[0] if lines else "", " ".join(lines[1:]))
    primary, example = t, ""
    m = _POS_INLINE_RE.match(primary)
    if m:
        return (m.group(1).strip(), m.group(2).strip())
    words = primary.split()
    for ln in range(1, min(5, len(words) // 2) + 1):
        if " ".join(words[:ln]).lower() == " ".join(words[ln:ln * 2]).lower():
            return (" ".join(words[:ln]), " ".join(words[ln:]))
    m = _SENTENCE_RE.match(primary)
    if m:
        tw, sw = m.group(1).strip().split(), m.group(2).strip().split()
        if 1 <= len(tw) <= 5 and len(sw) >= 3:
            return (m.group(1).strip(), m.group(2).strip())
    return (primary, "")


def _strip_pipeline(t: str) -> str:
    for p in _POS_PATTERNS:
        t = re.sub(p, "", t, flags=re.IGNORECASE)
    # Mirror frontend cleanTextForTTS: mo rong viet tat tu dien
    t = re.sub(r"\bs\.o\.?", "someone", t, flags=re.IGNORECASE)
    t = re.sub(r"\bs\.t\.?", "something", t, flags=re.IGNORECASE)
    t = re.sub(r"\bsth\b\.?", "something", t, flags=re.IGNORECASE)
    t = re.sub(r"\bsb\b\.?", "somebody", t, flags=re.IGNORECASE)
    t = re.sub(r"\([^)]*\)", "", t)
    t = re.sub(r"\[[^\]]*\]", "", t)
    t = re.sub(r"\s*\([a-zA-Z0-9\s.,\-_/]*$", "", t)
    t = re.sub(r"\s*\[[a-zA-Z0-9\s.,\-_/]*$", "", t)
    t = re.sub(r"\s*[-:,/]\s*(?:n|v|adj|adv|prep|conj|pron|phr\s*v|idiom)\.?\s*$", "", t, flags=re.IGNORECASE)
    t = t.replace("~", "")
    t = t.replace("\u2018", "'").replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    t = re.sub(f"[{_CJK}]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def clean_for_tts(text: str) -> str:
    """Headword only (khop key playAudio). Vi du render thanh audio rieng."""
    if not text:
        return ""
    head, _ = parse_card_term(text)
    return _strip_pipeline(head.strip())


def extract_tts_texts(term: str, example_field: str = "") -> list:
    """Mirror frontend extractWords: [headword, ...vi du] de render rieng."""
    out = []
    head, inline_ex = parse_card_term(term or "")
    h = _strip_pipeline(head.strip())
    if h and h not in out:
        out.append(h)
    ex_raw = (example_field or "").strip() or inline_ex
    if ex_raw:
        e = _strip_pipeline(ex_raw.strip())
        if e and e not in out:
            out.append(e)
    return out


from pathlib import Path
import config
from services.voice_slots import AZURE_FALLBACK_VOICE


def cache_key_for(text: str, voice: str, rate: str = "0%", pitch: str = "0%") -> str:
    return get_audio_cache_key(f"{text}_{rate}_{pitch}", voice)


def has_audio_available(db: Session, text: str, voice: str, rate: str = "0%", pitch: str = "0%") -> bool:
    """True neu tu nay da co audio san (o disk hoac DB), bao gom ca ban Azure da co."""
    # 1. Kiem tra key cua voice yeu cau (local hoac azure)
    key_requested = cache_key_for(text, voice, rate, pitch)
    disk_file = Path(config.AUDIO_CACHE_DIR) / f"{key_requested}.mp3"
    if disk_file.exists() or db.get(models.AudioCache, key_requested) is not None:
        return True

    # 2. Kiem tra key cua ban Azure Sonia fallback da co san truoc day
    if voice != AZURE_FALLBACK_VOICE:
        azure_key = cache_key_for(text, AZURE_FALLBACK_VOICE, rate, pitch)
        azure_disk_file = Path(config.AUDIO_CACHE_DIR) / f"{azure_key}.mp3"
        if azure_disk_file.exists() or db.get(models.AudioCache, azure_key) is not None:
            return True

    return False


def enqueue_texts(db: Session, texts: List[str], voice: str,
                  rate: str = "0%", pitch: str = "0%") -> int:
    """Xep hang cac text chua co job va chua co audio san. Idempotent theo PK. Tra ve so job moi."""
    queued = 0
    for raw in texts:
        text = (raw or "").strip()
        if not text or len(text) > 300:
            continue
        # Neu da co san audio (ke ca giong Azure truoc do) -> bo qua, khong can render lai!
        if has_audio_available(db, text, voice, rate, pitch):
            continue
        key = cache_key_for(text, voice, rate, pitch)
        if db.get(models.RenderJob, key) is not None:
            continue
        db.add(models.RenderJob(cache_key=key, text=text, voice=voice, rate=rate, pitch=pitch))
        try:
            db.commit()
            queued += 1
        except IntegrityError:  # dua job cung key (worker/server chay song song)
            db.rollback()
    return queued


def enqueue_words(db: Session, words: List[str], voice: str,
                  rate: str = "0%", pitch: str = "0%") -> int:
    """Clean cac tu roi dua vao hang doi render."""
    cleaned_words = [clean_for_tts(w) for w in words]
    return enqueue_texts(db, cleaned_words, voice, rate, pitch)


def is_free_ready(db: Session, cache_key: str) -> bool:
    """True neu key da co ban free/local (job done hoac origin local/free)."""
    job = db.get(models.RenderJob, cache_key)
    if job is not None and job.status == "done":
        return True
    row = db.get(models.AudioCache, cache_key)
    return row is not None and row.origin in ("local", "free")


def lookup_db(db: Session, cache_key: str) -> Optional[bytes]:
    row = db.get(models.AudioCache, cache_key)
    return row.mp3 if row is not None else None


def save_audio(db: Session, cache_key: str, text: str, voice: str,
               rate: str, pitch: str, mp3: bytes, origin: str = "local") -> None:
    row = db.get(models.AudioCache, cache_key)
    if row is None:
        db.add(models.AudioCache(cache_key=cache_key, text=text, voice=voice,
                                 rate=rate, pitch=pitch, mp3=mp3, origin=origin))
    else:
        row.mp3, row.origin = mp3, origin
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
