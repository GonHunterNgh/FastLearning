"""Hang doi render Mac: enqueue + lookup/save audio dung chung server/worker."""

from typing import List, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models
from services.tts_service import get_audio_cache_key


def cache_key_for(text: str, voice: str, rate: str = "0%", pitch: str = "0%") -> str:
    return get_audio_cache_key(f"{text}_{rate}_{pitch}", voice)


def enqueue_texts(db: Session, texts: List[str], voice: str,
                  rate: str = "0%", pitch: str = "0%") -> int:
    """Xep hang cac text chua co job. Idempotent theo PK. Tra ve so job moi."""
    queued = 0
    for raw in texts:
        text = (raw or "").strip()
        if not text or len(text) > 300:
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


def is_free_ready(db: Session, cache_key: str) -> bool:
    """True neu key da co ban free (job done hoac origin free)."""
    job = db.get(models.RenderJob, cache_key)
    if job is not None and job.status == "done":
        return True
    row = db.get(models.AudioCache, cache_key)
    return row is not None and row.origin == "free"


def lookup_db(db: Session, cache_key: str) -> Optional[bytes]:
    row = db.get(models.AudioCache, cache_key)
    return row.mp3 if row is not None else None


def save_audio(db: Session, cache_key: str, text: str, voice: str,
               rate: str, pitch: str, mp3: bytes, origin: str) -> None:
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
