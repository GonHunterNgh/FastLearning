"""Client & helpers for the VPS-hosted Kokoro-82M TTS microservice.

When KOKORO_TTS_URL (e.g. http://127.0.0.1:8880) is configured on the VPS:
- FastAPI serves cached MP3s via Nginx X-Accel-Redirect (Zero-CPU).
- On cache miss, FastAPI calls the dedicated kokoro-onnx systemd service on loopback,
  writes the resulting MP3 atomically into AUDIO_CACHE_DIR, and returns audio/mpeg.
- Users get instant US/UK neural speech with 0 MB model download and 0% client CPU/RAM.
"""

from __future__ import annotations

import logging
import time
from typing import Any

import config

from services.render_queue import cache_key_for
from services.tts_service import (
    build_tts_cache_input,
    get_shared_http_client,
    normalize_for_cache,
)

logger = logging.getLogger(__name__)

SERVER_KOKORO_VOICES: tuple[str, ...] = ("af_bella", "af_heart", "bf_emma")
SERVER_KOKORO_VI_VOICES: tuple[str, ...] = ("diem_trinh", "mai_linh", "ngoc_huyen", "hung_thinh")
DEFAULT_KOKORO_VI_VOICE = "diem_trinh"

PUBLIC_VOICE_ALIASES: dict[str, str] = {
    "us-female": "af_bella",
    "us-female-alt": "af_heart",
    "uk-female": "bf_emma",
    "vi-female": DEFAULT_KOKORO_VI_VOICE,
    "vi_female": DEFAULT_KOKORO_VI_VOICE,
}

SERVER_KOKORO_VOICE_META: list[dict[str, str]] = [
    {"id": "af_bella", "label": "🇺🇸 Bella (Nữ Mỹ — Mặc định)", "lang": "en-us", "gender": "female"},
    {"id": "af_heart", "label": "🇺🇸 Heart (Nữ Mỹ — Hạng A)", "lang": "en-us", "gender": "female"},
    {"id": "bf_emma", "label": "🇬🇧 Emma (Nữ Anh)", "lang": "en-gb", "gender": "female"},
]

SERVER_KOKORO_EMOTIONS: dict[str, float] = {
    "articulate": 0.92,
    "natural": 1.0,
    "energetic": 1.05,
}

DEFAULT_KOKORO_EMOTION = "articulate"

_health_cache: dict[str, Any] = {"checked_at": 0.0, "ok": False}
_HEALTH_TTL_SECONDS = 30.0


def is_server_kokoro_enabled() -> bool:
    return bool(getattr(config, "KOKORO_TTS_URL", ""))


def is_kokoro_vi_voice(voice: str | None) -> bool:
    v = str(voice or "").strip().lower()
    return v in SERVER_KOKORO_VI_VOICES or v in ("vi-female", "vi_female")


def is_kokoro_voice(voice: str | None) -> bool:
    v = str(voice or "").strip().lower()
    return v in SERVER_KOKORO_VOICES or v in SERVER_KOKORO_VI_VOICES or v in PUBLIC_VOICE_ALIASES


def normalize_kokoro_voice(voice: str | None) -> str:
    v = str(voice or "").strip().lower()
    if v in PUBLIC_VOICE_ALIASES:
        return PUBLIC_VOICE_ALIASES[v]
    if v in SERVER_KOKORO_VOICES or v in SERVER_KOKORO_VI_VOICES:
        return v
    default_v = getattr(config, "KOKORO_DEFAULT_VOICE", "af_bella")
    if default_v in PUBLIC_VOICE_ALIASES:
        return PUBLIC_VOICE_ALIASES[default_v]
    return default_v if default_v in SERVER_KOKORO_VOICES else "af_bella"


def azure_fallback_voice_for(voice: str | None) -> str:
    v = str(voice or "").strip().lower()
    if is_kokoro_vi_voice(v) or v.startswith("vi-vn"):
        return "vi-VN-HoaiMyNeural"
    if v == "uk-female" or v.startswith(("bf_", "en-gb")):
        return "en-GB-SoniaNeural"
    return "en-US-JennyNeural"


def normalize_kokoro_emotion(emotion: str | None) -> str:
    e = str(emotion or "").strip().lower()
    return e if e in SERVER_KOKORO_EMOTIONS else DEFAULT_KOKORO_EMOTION


def kokoro_speed_for_emotion(emotion: str | None) -> float:
    return SERVER_KOKORO_EMOTIONS[normalize_kokoro_emotion(emotion)]


def kokoro_lang_for_voice(voice: str) -> str:
    normalized = normalize_kokoro_voice(voice)
    if normalized in SERVER_KOKORO_VI_VOICES:
        return "vi"
    return "en-gb" if normalized.startswith("b") else "en-us"


def kokoro_cache_key(
    cleaned_text: str,
    voice: str,
    emotion: str = DEFAULT_KOKORO_EMOTION,
    resolved_ipa: str | None = None,
) -> str:
    """Canonical MD5 cache key shared between /api/tts, /api/tts/prefetch, and pregen_audio_worker.

    Uses normalized emotion as the rate slot (speed is adjusted client-side via playbackRate)
    so a single pre-generated MP3 serves all playback speeds with maximum cache hit rate.
    """
    v = normalize_kokoro_voice(voice)
    emo = normalize_kokoro_emotion(emotion)
    voice_tag = f"kokoro:{v}:{emo}"
    if resolved_ipa:
        return normalize_for_cache(build_tts_cache_input(cleaned_text, "0%", "0%", resolved_ipa), voice_tag, "")
    return cache_key_for(cleaned_text, voice_tag, "0%", "0%", "")


async def synthesize_via_server_kokoro(
    cleaned_text: str,
    voice: str = "af_bella",
    emotion: str = DEFAULT_KOKORO_EMOTION,
    resolved_ipa: str | None = None,
) -> bytes | None:
    """Call local VPS Kokoro TTS microservice and return MP3 bytes (or None on error)."""
    base_url = getattr(config, "KOKORO_TTS_URL", "").strip().rstrip("/")
    if not base_url:
        return None

    v = normalize_kokoro_voice(voice)
    emo = normalize_kokoro_emotion(emotion)
    payload: dict[str, Any] = {
        "text": cleaned_text,
        "voice": v,
        "speed": kokoro_speed_for_emotion(emo),
        "lang": kokoro_lang_for_voice(v),
    }
    if resolved_ipa:
        payload["ipa"] = resolved_ipa

    timeout = float(getattr(config, "KOKORO_TTS_TIMEOUT_SECONDS", 15.0))
    try:
        resp = await get_shared_http_client().post(
            f"{base_url}/synthesize",
            json=payload,
            timeout=timeout,
        )
        if resp.status_code == 200 and resp.content and len(resp.content) > 256:
            return resp.content
        logger.warning(
            "Server Kokoro TTS returned status=%s len=%s for voice=%s",
            resp.status_code,
            len(resp.content or b""),
            v,
        )
    except Exception as exc:
        logger.warning("Server Kokoro TTS error for voice=%s: %s", v, exc)
    return None


async def check_server_kokoro_health(force: bool = False) -> bool:
    """Cached health probe for GET /api/tts/capabilities."""
    base_url = getattr(config, "KOKORO_TTS_URL", "").strip().rstrip("/")
    if not base_url:
        return False
    now = time.monotonic()
    if not force and (now - _health_cache["checked_at"]) < _HEALTH_TTL_SECONDS:
        return bool(_health_cache["ok"])
    ok = False
    try:
        resp = await get_shared_http_client().get(f"{base_url}/health", timeout=2.0)
        ok = resp.status_code == 200
    except Exception:
        ok = False
    _health_cache["checked_at"] = now
    _health_cache["ok"] = ok
    return ok
