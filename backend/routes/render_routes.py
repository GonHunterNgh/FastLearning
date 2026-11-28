"""Hang doi render cho Mac worker: enqueue -> pending -> upload/fail -> status."""

import base64
import binascii
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import config
import models
from auth import get_admin_user
from database import get_db
from middleware.rate_limiter import rate_limit
from models import User
from services.audio_serve import admit_and_write_audio, is_audio_cache_full, maybe_trigger_audio_cache_alert
from services.render_queue import (
    enqueue_texts,
    enqueue_words,
    fail_job,
    has_voice_audio_exact,
    recover_stale_jobs,
    save_audio,
)
from services.tts_service import validate_ssml_params

router = APIRouter(prefix="/api/render", tags=["render"])

_worker_last_seen: float = 0.0


def is_mac_online() -> bool:
    return (time.time() - _worker_last_seen) < 90


class EnqueueRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=30)
    voice: str = "local-nu-anh-nhe"
    rate: str = "0%"
    pitch: str = "0%"


class UploadRequest(BaseModel):
    cache_key: str = Field(..., min_length=32, max_length=32)
    mp3_base64: str = Field(..., min_length=100)


class FailJobRequest(BaseModel):
    cache_key: str = Field(..., min_length=32, max_length=32)
    reason: str = Field(default="", max_length=300)


def _is_mp3(data: bytes) -> bool:
    if data.startswith(b"ID3"):
        return True
    return len(data) > 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0


@router.post("/enqueue")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="render_enqueue", bypass_authenticated=False)
def enqueue_jobs(req: EnqueueRequest, request: Request,
                 user: User = Depends(get_admin_user),
                 db: Session = Depends(get_db)):
    try:
        voice, rate, pitch = validate_ssml_params(req.voice, req.rate, req.pitch)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    clean_voice = req.voice.strip() if req.voice and req.voice.strip().startswith("local-") else voice
    queued = enqueue_texts(db, req.words, clean_voice, rate, pitch)
    return {"queued": queued}


@router.get("/pending")
def pending_jobs(limit: int = 10, db: Session = Depends(get_db),
                 admin: User = Depends(get_admin_user)):
    cache_dir = Path(config.AUDIO_CACHE_DIR)
    full, full_stats = is_audio_cache_full(cache_dir, incoming_bytes=500 * 1024)
    if full:
        maybe_trigger_audio_cache_alert(cache_dir, "full", full_stats)
        return []
    limit = max(1, min(limit, 50))
    recover_stale_jobs(db)
    now = datetime.now(timezone.utc)
    jobs = (db.query(models.RenderJob)
            .filter(models.RenderJob.status == "pending")
            .order_by(models.RenderJob.created_at.asc())
            .limit(limit).all())
    out = []
    for j in jobs:
        # CHỈ đánh dấu done nếu CHÍNH GIỌNG NÀY đã có audio trên disk/DB (không tính fallback Sonia)
        if has_voice_audio_exact(db, j.text, j.voice, j.rate, j.pitch):
            j.status, j.updated_at = "done", now
            continue
        j.status, j.attempts, j.updated_at = "processing", (j.attempts or 0) + 1, now
        out.append({
            "cache_key": j.cache_key,
            "text": j.text,
            "voice": j.voice,
            "rate": j.rate,
            "pitch": j.pitch,
        })
    db.commit()
    return out


@router.post("/upload")
def upload_render(req: UploadRequest, db: Session = Depends(get_db),
                  admin: User = Depends(get_admin_user)):
    try:
        mp3 = base64.b64decode(req.mp3_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="mp3_base64 khong hop le.")
    if len(mp3) > 500 * 1024 or not _is_mp3(mp3):
        raise HTTPException(status_code=400, detail="File khong phai MP3 hoac qua lon.")
    job = db.get(models.RenderJob, req.cache_key)
    if job is None:
        raise HTTPException(status_code=404, detail="Khong tim thay job.")
    cache_dir = Path(config.AUDIO_CACHE_DIR)
    written, _, _ = admit_and_write_audio(cache_dir, req.cache_key, mp3)
    if not written:
        job.status = "pending"
        job.attempts = max(0, (job.attempts or 1) - 1)
        job.updated_at = datetime.now(timezone.utc)
        db.commit()
        raise HTTPException(
            status_code=507,
            detail="Audio cache đã đạt giới hạn dung lượng, tạm dừng lưu thêm file mới.",
            headers={"Retry-After": "300"},
        )
    save_audio(db, req.cache_key, job.text, job.voice, job.rate, job.pitch, mp3, origin="local")
    job.status = "done"
    job.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, "cache_key": req.cache_key}


@router.post("/fail")
def fail_render_job(req: FailJobRequest, db: Session = Depends(get_db),
                    admin: User = Depends(get_admin_user)):
    new_status = fail_job(db, req.cache_key, req.reason)
    if new_status is None:
        raise HTTPException(status_code=404, detail="Khong tim thay job.")
    return {"ok": True, "cache_key": req.cache_key, "status": new_status}


@router.post("/heartbeat")
def worker_heartbeat(admin: User = Depends(get_admin_user)):
    global _worker_last_seen
    _worker_last_seen = time.time()
    return {"ok": True}


@router.get("/status")
def worker_status(
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    recover_stale_jobs(db)
    pending = db.query(models.RenderJob).filter(models.RenderJob.status == "pending").count()
    processing = db.query(models.RenderJob).filter(models.RenderJob.status == "processing").count()
    return {"mac_online": is_mac_online(), "pending_jobs": pending, "processing_jobs": processing}

