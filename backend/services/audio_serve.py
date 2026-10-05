"""Serve audio 3 tang: RAM (ngoai) -> file disk -> Postgres -> synthesize.

Giu key md5 cu nen file Azure cu va DB dung chung 1 key.
"""

from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

import config
import models
from services.render_queue import cache_key_for, is_free_ready, lookup_db, save_audio
from services.tts_service import atomic_write_bytes, get_audio_cache_key  # noqa  # re-export cho worker


def disk_path(cache_dir: Path, cache_key: str) -> Path:
    return Path(cache_dir) / f"{cache_key}.mp3"


def lookup_cached(db: Session, text: str, voice: str, rate: str, pitch: str,
                  cache_dir: Optional[Path] = None) -> Optional[bytes]:
    """Tra ve mp3 bytes neu co tren disk hoac DB (DB hit thi phuc hoi file disk)."""
    key = cache_key_for(text, voice, rate, pitch)
    f = disk_path(cache_dir or config.AUDIO_CACHE_DIR, key)
    if f.exists():
        return f.read_bytes()
    mp3 = lookup_db(db, key)
    if mp3 is not None:
        mp3 = bytes(mp3)
        atomic_write_bytes(f, mp3)
        return mp3
    return None


def store_synthesized(db: Session, text: str, voice: str, rate: str, pitch: str,
                      mp3: bytes, origin: str, cache_dir: Optional[Path] = None) -> None:
    key = cache_key_for(text, voice, rate, pitch)
    atomic_write_bytes(disk_path(cache_dir or config.AUDIO_CACHE_DIR, key), mp3)
    save_audio(db, key, text, voice, rate, pitch, mp3, origin)
