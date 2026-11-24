"""Hang doi render Mac: enqueue + lookup/save audio dung chung server/worker."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import logging
import re
from typing import Iterable, List, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import config
import models
from services.tts_service import get_legacy_audio_cache_key, normalize_for_cache, clean_text_for_tts
from services.voice_slots import AZURE_FALLBACK_VOICE

logger = logging.getLogger("render_queue")

STALE_PROCESSING_SECONDS = 300
MAX_RENDER_ATTEMPTS = 3
MAX_DB_AUDIO_CACHE_ROWS = 500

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


def cache_key_for(text: str, voice: str, rate: str = "0%", pitch: str = "0%", key_hash: str = "") -> str:
    """Tao ma bam MD5 dong nhat 100% voi TTSService.synthesize_speech (f'{voice}:{t}[:{key_hash}]')."""
    cleaned = clean_text_for_tts(text) or (text or "").strip()
    return normalize_for_cache(f"{cleaned}_{rate}_{pitch}", voice, key_hash)


def existing_audio_keys(db: Session, keys: Iterable[str]) -> set[str]:
    """Batch-check existing AudioCache cache_keys without loading LargeBinary mp3 blobs."""
    unique_keys = [k for k in dict.fromkeys(keys) if k]
    if not unique_keys:
        return set()
    found: set[str] = set()
    for i in range(0, len(unique_keys), 500):
        chunk = unique_keys[i:i + 500]
        rows = db.query(models.AudioCache.cache_key).filter(models.AudioCache.cache_key.in_(chunk)).all()
        found.update(r[0] for r in rows)
    return found


def _key_exists_on_disk_or_db(db: Session, key: str) -> bool:
    disk_file = Path(config.AUDIO_CACHE_DIR) / f"{key}.mp3"
    if disk_file.exists():
        return True
    return db.query(models.AudioCache.cache_key).filter(models.AudioCache.cache_key == key).first() is not None


def has_voice_audio_exact(db: Session, text: str, voice: str, rate: str = "0%", pitch: str = "0%", key_hash: str = "") -> bool:
    """True CHỈ KHI chính giọng đọc này đã có audio trên disk hoặc DB (không tính fallback)."""
    key_requested = cache_key_for(text, voice, rate, pitch, key_hash)
    return _key_exists_on_disk_or_db(db, key_requested)


def has_audio_available(db: Session, text: str, voice: str, rate: str = "0%", pitch: str = "0%", key_hash: str = "") -> bool:
    """True neu tu nay da co audio san (o disk hoac DB), bao gom ca ban Azure da co."""
    # 1. Kiem tra key cua voice yeu cau (local hoac azure)
    key_requested = cache_key_for(text, voice, rate, pitch, key_hash)
    if _key_exists_on_disk_or_db(db, key_requested):
        return True

    # 2. Kiem tra key cua ban Azure Sonia fallback da co san truoc day
    if voice != AZURE_FALLBACK_VOICE:
        azure_key = cache_key_for(text, AZURE_FALLBACK_VOICE, rate, pitch, key_hash)
        if _key_exists_on_disk_or_db(db, azure_key):
            return True

    return False



def recover_stale_jobs(db: Session, stale_seconds: int = STALE_PROCESSING_SECONDS) -> int:
    """Thu hoi cac job bi ket o trang thai processing qua thoi gian quy dinh."""
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(seconds=stale_seconds)
    stale_jobs = (
        db.query(models.RenderJob)
        .filter(models.RenderJob.status == "processing")
        .all()
    )
    recovered = 0
    for job in stale_jobs:
        updated = job.updated_at
        if updated is not None and updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        if updated is None or updated <= cutoff:
            if (job.attempts or 0) >= MAX_RENDER_ATTEMPTS:
                job.status = "failed"
            else:
                job.status = "pending"
            job.updated_at = now
            recovered += 1
    if recovered > 0:
        try:
            db.commit()
        except Exception:
            db.rollback()
    return recovered


def fail_job(db: Session, cache_key: str, reason: str = "") -> Optional[str]:
    """Xu ly khi worker bao loi render: dua ve failed neu qua so lan hoac audio degenerate, nguoc lai tra ve pending."""
    job = db.get(models.RenderJob, cache_key)
    if job is None or job.status == "done":
        return None
    now = datetime.now(timezone.utc)
    is_degenerate = "degenerate" in (reason or "").lower()
    if is_degenerate or (job.attempts or 0) >= MAX_RENDER_ATTEMPTS:
        job.status = "failed"
    else:
        job.status = "pending"
    job.updated_at = now
    db.commit()
    return job.status


def enqueue_texts(db: Session, texts: List[str], voice: str,
                  rate: str = "0%", pitch: str = "0%", key_hash: str = "") -> int:
    """Xep hang cac text chua co job va chua co audio san. Idempotent theo PK. Tra ve so job moi."""
    candidates: List[tuple[str, str]] = []
    seen_keys: set[str] = set()
    for raw in texts:
        text = (raw or "").strip()
        if not text or len(text) > 300:
            continue
        key = cache_key_for(text, voice, rate, pitch, key_hash)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        candidates.append((key, text))

    if not candidates:
        return 0

    cache_dir = Path(config.AUDIO_CACHE_DIR)
    missing_disk = [(k, t) for (k, t) in candidates if not (cache_dir / f"{k}.mp3").exists()]
    if not missing_disk:
        return 0

    check_keys = [k for k, _ in missing_disk]
    existing_audio = existing_audio_keys(db, check_keys)
    existing_jobs: set[str] = set()
    for i in range(0, len(check_keys), 500):
        chunk = check_keys[i:i + 500]
        existing_jobs.update(
            r[0] for r in db.query(models.RenderJob.cache_key).filter(models.RenderJob.cache_key.in_(chunk)).all()
        )

    skip_keys = existing_audio | existing_jobs
    to_insert = [
        models.RenderJob(cache_key=k, text=t, voice=voice, rate=rate, pitch=pitch)
        for (k, t) in missing_disk
        if k not in skip_keys
    ]
    if not to_insert:
        return 0

    try:
        db.add_all(to_insert)
        db.commit()
        return len(to_insert)
    except IntegrityError:  # dua job cung key (worker/server chay song song)
        db.rollback()
        queued = 0
        for job in to_insert:
            if db.get(models.RenderJob, job.cache_key) is not None:
                continue
            db.add(models.RenderJob(
                cache_key=job.cache_key, text=job.text, voice=job.voice, rate=job.rate, pitch=job.pitch
            ))
            try:
                db.commit()
                queued += 1
            except IntegrityError:
                db.rollback()
        return queued


def enqueue_words(db: Session, words: List[str], voice: str,
                  rate: str = "0%", pitch: str = "0%", key_hash: str = "") -> int:
    """Clean cac tu roi dua vao hang doi render."""
    cleaned_words = [clean_text_for_tts(w) for w in words]
    return enqueue_texts(db, cleaned_words, voice, rate, pitch, key_hash)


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


def prune_audio_cache_if_needed(db: Session, max_rows: int = MAX_DB_AUDIO_CACHE_ROWS,
                               max_disk_files: Optional[int] = None,
                               max_disk_bytes: Optional[int] = None) -> int:
    """Gioi han so ban ghi nhi phan MP3 trong bang audio_cache va file tren dia."""
    import os
    cache_dir = Path(config.AUDIO_CACHE_DIR)
    deleted = 0

    total = db.query(models.AudioCache).count()
    if total > max_rows:
        excess = total - max_rows
        oldest_keys = [
            r[0]
            for r in db.query(models.AudioCache.cache_key)
            .order_by(models.AudioCache.created_at.asc())
            .limit(excess)
            .all()
        ]
        if oldest_keys:
            for k in oldest_keys:
                try:
                    (cache_dir / f"{k}.mp3").unlink(missing_ok=True)
                except Exception as e:
                    logger.warning("prune: unlink %s failed: %s", k, e)
            deleted = (
                db.query(models.AudioCache)
                .filter(models.AudioCache.cache_key.in_(oldest_keys))
                .delete(synchronize_session=False)
            )
            db.commit()

    # Disk eviction by count / size (only when explicitly requested)
    if cache_dir.exists() and (max_disk_files is not None or max_disk_bytes is not None):
        files = sorted(cache_dir.glob("*.mp3"), key=lambda p: p.stat().st_mtime)
        file_limit = max_disk_files if max_disk_files is not None else len(files)
        size_limit = max_disk_bytes
        if size_limit is not None:
            total_size = sum(p.stat().st_size for p in files)
            while files and total_size > size_limit:
                victim = files.pop(0)
                try:
                    total_size -= victim.stat().st_size
                    victim.unlink(missing_ok=True)
                except Exception as e:
                    logger.warning("prune: unlink %s failed: %s", victim, e)
                try:
                    db.query(models.AudioCache).filter(models.AudioCache.cache_key == victim.stem).delete(synchronize_session=False)
                    db.commit()
                except Exception as e:
                    logger.warning("prune: DB delete %s failed: %s", victim.stem, e)
                    db.rollback()
        while len(files) > file_limit:
            victim = files.pop(0)
            try:
                victim.unlink(missing_ok=True)
            except Exception as e:
                logger.warning("prune: unlink %s failed: %s", victim, e)
            try:
                db.query(models.AudioCache).filter(models.AudioCache.cache_key == victim.stem).delete(synchronize_session=False)
                db.commit()
            except Exception as e:
                logger.warning("prune: DB delete %s failed: %s", victim.stem, e)
                db.rollback()

    return deleted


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
        prune_audio_cache_if_needed(db)
    except IntegrityError:
        db.rollback()
