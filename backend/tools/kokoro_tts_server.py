#!/usr/bin/env python3
"""Standalone Kokoro-82M ONNX TTS Microservice for VPS (127.0.0.1:8880).

Designed to run in its own systemd unit (quizfast-kokoro.service) with OMP_NUM_THREADS=2
so ONNX inference never blocks FastAPI/uvicorn workers and uses ~500-800 MB RAM total.

Usage:
  uvicorn tools.kokoro_tts_server:app --host 127.0.0.1 --port 8880 --workers 1
  python tools/kokoro_tts_server.py --benchmark
"""

from __future__ import annotations

import argparse
import asyncio
<<<<<<< HEAD
import logging
=======
import gc
>>>>>>> origin/develop
import os
import subprocess
import time
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel, Field

logger = logging.getLogger("quizfast.kokoro_tts_server")

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("ONNXRUNTIME_INTRA_OP_NUM_THREADS", "2")

MODEL_PATH = Path(os.getenv("KOKORO_MODEL_PATH", "/opt/quizfast/models/kokoro-v1.0.int8.onnx"))
VOICES_PATH = Path(os.getenv("KOKORO_VOICES_PATH", "/opt/quizfast/models/voices-v1.0.bin"))
VI_MODEL_DIR = Path(os.getenv("KOKORO_VI_MODEL_DIR", "/opt/quizfast/models/kokoro-vi"))
VI_MODEL_PATH = Path(os.getenv("KOKORO_VI_MODEL_PATH", str(VI_MODEL_DIR / "kokoro_vi.onnx")))
VI_VOICES_PATH = Path(os.getenv("KOKORO_VI_VOICES_PATH", str(VI_MODEL_DIR / "voices.bin")))
VI_IDLE_UNLOAD_SECONDS = max(60, int(os.getenv("KOKORO_VI_IDLE_UNLOAD_SECONDS", "600")))
MP3_BITRATE = os.getenv("KOKORO_MP3_BITRATE", "64k")
ALLOWED_VOICES = {"af_bella", "af_heart", "bf_emma"}
ALLOWED_VI_VOICES = {"diem_trinh", "mai_linh", "ngoc_huyen", "hung_thinh"}
DEFAULT_VI_VOICE = "diem_trinh"

app = FastAPI(title="QuizFast Kokoro TTS Service", docs_url=None, redoc_url=None)

_kokoro_instance: Any = None
_kokoro_vi_instance: Any = None
_vi_last_used_at: float = 0.0
_synth_lock = asyncio.Lock()


def _load_kokoro():
    global _kokoro_instance
    if _kokoro_instance is not None:
        return _kokoro_instance
    from kokoro_onnx import Kokoro  # type: ignore

    if not MODEL_PATH.exists() or not VOICES_PATH.exists():
        raise RuntimeError(f"Kokoro model files not found: {MODEL_PATH} / {VOICES_PATH}")
    _kokoro_instance = Kokoro(str(MODEL_PATH), str(VOICES_PATH))
    return _kokoro_instance


def _pcm_to_mp3(samples, sample_rate: int = 24000) -> bytes:
    """Encode float32 mono PCM array to compact MP3 via ffmpeg pipe (zero temp files)."""
    import numpy as np

    pcm16 = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2").tobytes()
    proc = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            MP3_BITRATE,
            "-f",
            "mp3",
            "pipe:1",
        ],
        input=pcm16,
        capture_output=True,
        check=True,
        timeout=15,
    )
    return proc.stdout


def _load_kokoro_vi():
    """Lazy-load Kokoro-Vietnamese ONNX only when Hands-Free requests Vietnamese audio."""
    global _kokoro_vi_instance, _vi_last_used_at
    _vi_last_used_at = time.monotonic()
    if _kokoro_vi_instance is not None:
        return _kokoro_vi_instance

    # Prefer official iamdinhthuan/Kokoro-Vietnamese package if installed
    pkg_error: Exception | None = None
    try:
        from kokoro_vietnamese import KokoroVietnamese  # type: ignore

        kwargs: dict[str, Any] = {"device": "cpu", "voice": DEFAULT_VI_VOICE}
        if VI_MODEL_PATH.exists():
            kwargs["model_path"] = str(VI_MODEL_PATH)
        _kokoro_vi_instance = ("kokoro_vietnamese", KokoroVietnamese(**kwargs))
        return _kokoro_vi_instance
    except Exception as exc:
        pkg_error = exc

    # Fallback: direct kokoro-onnx with exported kokoro_vi.onnx + voices.bin
    if VI_MODEL_PATH.exists() and VI_VOICES_PATH.exists():
        from kokoro_onnx import Kokoro  # type: ignore

        _kokoro_vi_instance = ("kokoro_onnx", Kokoro(str(VI_MODEL_PATH), str(VI_VOICES_PATH)))
        return _kokoro_vi_instance

    raise RuntimeError(
        f"Kokoro-Vietnamese model/package unavailable ({VI_MODEL_PATH}; pkg_error={pkg_error}). "
        "Run install-kokoro-vps.sh --with-vietnamese."
    )


def _unload_kokoro_vi_if_idle() -> bool:
    global _kokoro_vi_instance
    if _kokoro_vi_instance is None:
        return False
    if (time.monotonic() - _vi_last_used_at) < VI_IDLE_UNLOAD_SECONDS:
        return False
    _kokoro_vi_instance = None
    gc.collect()
    return True


def _synthesize_vi_sync(text: str, voice: str, speed: float) -> tuple[bytes, float]:
    global _vi_last_used_at
    t0 = time.perf_counter()
    backend_kind, engine = _load_kokoro_vi()
    _vi_last_used_at = time.monotonic()

    if backend_kind == "kokoro_vietnamese":
        audio, _phonemes = engine.synthesize(text, voice=voice, speed=speed)
        sample_rate = 24000
    else:
        audio, sample_rate = engine.create(text, voice=voice, speed=speed, lang="vi")

    mp3_bytes = _pcm_to_mp3(audio, sample_rate)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return mp3_bytes, elapsed_ms


def _synthesize_sync(
    text: str, voice: str, speed: float, lang: str, ipa: str | None = None
) -> tuple[bytes, float]:
    t0 = time.perf_counter()
    kokoro = _load_kokoro()
    samples = None
    sample_rate = 24000
    clean_ipa = (ipa or "").strip().strip("/[]").strip()
    if clean_ipa:
        try:
            cand_samples, cand_sr = kokoro.create(
                clean_ipa, voice=voice, speed=speed, lang=lang, is_phonemes=True
            )
            if cand_samples is not None and len(cand_samples) > 0:
                samples, sample_rate = cand_samples, cand_sr
            else:
                logger.warning("Kokoro IPA synthesis returned empty samples for voice=%s; falling back to text", voice)
        except Exception as exc:
            logger.warning("Kokoro IPA synthesis failed (%s) for voice=%s; falling back to text", type(exc).__name__, voice)
            samples = None
    if samples is None or len(samples) == 0:
        samples, sample_rate = kokoro.create(text, voice=voice, speed=speed, lang=lang)
    mp3_bytes = _pcm_to_mp3(samples, sample_rate)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return mp3_bytes, elapsed_ms


class SynthRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=400)
    voice: str = Field("af_heart")
    speed: float = Field(0.92, ge=0.5, le=2.0)
    lang: str = Field("en-us")
    ipa: str | None = Field(None, max_length=200)


async def _vi_idle_reaper():
    while True:
        await asyncio.sleep(60)
        async with _synth_lock:
            _unload_kokoro_vi_if_idle()


@app.on_event("startup")
async def _warmup():
    asyncio.create_task(_vi_idle_reaper())
    try:
        await asyncio.to_thread(_load_kokoro)
    except Exception as exc:
        print(f"[kokoro-tts] Startup warmup deferred/failed: {exc}")


def _is_vi_runtime_available() -> bool:
    if _kokoro_vi_instance is not None:
        return True
    if not VI_MODEL_PATH.exists():
        return False
    if VI_VOICES_PATH.exists():
        return True
    try:
        import importlib.util
        return importlib.util.find_spec("kokoro_vietnamese") is not None
    except Exception:
        return False


@app.get("/health")
async def health():
    ready = _kokoro_instance is not None
    return {
        "ok": True,
        "ready": ready,
        "model": MODEL_PATH.name,
        "voices": sorted(ALLOWED_VOICES),
        "vietnamese_available": _is_vi_runtime_available(),
        "vietnamese_loaded": _kokoro_vi_instance is not None,
        "vietnamese_voices": sorted(ALLOWED_VI_VOICES),
    }


@app.post("/synthesize")
async def synthesize(req: SynthRequest):
    text = req.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty text")

    is_vi = req.lang.strip().lower().startswith("vi") or req.voice in ALLOWED_VI_VOICES
    if is_vi:
        vi_voice = req.voice if req.voice in ALLOWED_VI_VOICES else DEFAULT_VI_VOICE
        async with _synth_lock:
            try:
                mp3_bytes, elapsed_ms = await asyncio.to_thread(
                    _synthesize_vi_sync, text, vi_voice, req.speed
                )
            except Exception as exc:
                raise HTTPException(status_code=503, detail=f"Kokoro-VI synthesis unavailable: {exc}") from exc
        return Response(
            content=mp3_bytes,
            media_type="audio/mpeg",
            headers={"X-Synth-Ms": f"{elapsed_ms:.1f}", "X-Kokoro-Voice": vi_voice, "X-Kokoro-Lang": "vi"},
        )

    voice = req.voice if req.voice in ALLOWED_VOICES else "af_heart"
    lang = "en-gb" if voice.startswith("b") else "en-us"
    async with _synth_lock:
        try:
            mp3_bytes, elapsed_ms = await asyncio.to_thread(
                _synthesize_sync, text, voice, req.speed, lang, req.ipa
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Kokoro synthesis failed: {exc}") from exc
    return Response(
        content=mp3_bytes,
        media_type="audio/mpeg",
        headers={"X-Synth-Ms": f"{elapsed_ms:.1f}", "X-Kokoro-Voice": voice},
    )


def _run_benchmark():
    samples = [
        ("word", "resilient"),
        ("word", "ubiquitous"),
        ("sentence", "Children are remarkably resilient after difficult changes in their lives."),
        ("sentence", "Smartphones have become ubiquitous in modern classrooms and workplaces."),
    ]
    print(f"Benchmarking Kokoro ONNX ({MODEL_PATH.name}) with af_bella...")
    for kind, txt in samples:
        mp3_bytes, ms = _synthesize_sync(txt, "af_bella", 0.92, "en-us")
        print(f"  [{kind:8s}] {ms:6.1f} ms | {len(mp3_bytes):6d} bytes | {txt}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--benchmark", action="store_true", help="Run local synthesis benchmark")
    args = parser.parse_args()
    if args.benchmark:
        _run_benchmark()
