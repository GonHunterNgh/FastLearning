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
import logging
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
MP3_BITRATE = os.getenv("KOKORO_MP3_BITRATE", "64k")
ALLOWED_VOICES = {"af_bella", "af_heart", "bf_emma"}

app = FastAPI(title="QuizFast Kokoro TTS Service", docs_url=None, redoc_url=None)

_kokoro_instance: Any = None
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


@app.on_event("startup")
async def _warmup():
    try:
        await asyncio.to_thread(_load_kokoro)
    except Exception as exc:
        print(f"[kokoro-tts] Startup warmup deferred/failed: {exc}")


@app.get("/health")
async def health():
    ready = _kokoro_instance is not None
    return {
        "ok": True,
        "ready": ready,
        "model": MODEL_PATH.name,
        "voices": sorted(ALLOWED_VOICES),
    }


@app.post("/synthesize")
async def synthesize(req: SynthRequest):
    voice = req.voice if req.voice in ALLOWED_VOICES else "af_heart"
    lang = "en-gb" if voice.startswith("b") else "en-us"
    text = req.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty text")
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
