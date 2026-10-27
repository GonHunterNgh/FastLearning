from pathlib import Path
from typing import Optional, List
import logging
from fastapi import APIRouter, HTTPException, BackgroundTasks, Response, Request, Depends
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import config
from database import SessionLocal
from models import User
from auth import get_current_approved_user
from services.tts_service import TTSService, clean_text_for_tts, atomic_write_bytes, validate_speech_region
from services.voice_slots import is_local_voice, AZURE_FALLBACK_VOICE, DEFAULT_VOICE
from services.render_queue import lookup_db, save_audio, enqueue_texts, cache_key_for
from services.audio_serve import disk_path
from middleware.rate_limiter import check_tts_rate_limit, rate_limit, check_cached_playback_rate_limit

router = APIRouter(tags=["TTS"])

tts_service = TTSService()


def _request_is_admin(request: Request, db: Session) -> bool:
    """Tam thoi: giong local chi phuc vu admin (test), con lai ep ve Azure.

    H1b: check cả DB (is_approved + token_version) chứ không chỉ role trong JWT payload,
    để admin bị hạ quyền/thu hồi không còn giữ quyền local voice qua token cũ."""
    auth_header = request.headers.get("authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
    if not token:
        return False
    try:
        from auth import decode_access_token, is_token_revoked
        if is_token_revoked(token):
            return False
        payload = decode_access_token(token)
    except Exception:
        return False
    if not isinstance(payload, dict):
        return False
    user_id = payload.get("sub")
    if not user_id:
        return False
    try:
        user = db.query(User).filter(User.id == int(user_id)).first()
    except (TypeError, ValueError):
        return False
    if not user or not user.is_approved:
        return False
    if payload.get("tv", 0) != (user.token_version or 0):
        return False
    return user.role == "admin"

class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500, description="Text to pronounce (max 500 chars)")
    voice: Optional[str] = Field("en-GB-SoniaNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust, e.g. -10% or 0%")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Optional override speech key")
    speech_region: Optional[str] = Field(None, description="Optional override speech region")

class PrefetchRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=30, description="List of terms to prefetch audio for (max 30 = 10 cards x 3 strings)")
    voice: Optional[str] = Field("en-GB-SoniaNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Azure Speech API key")
    speech_region: Optional[str] = Field(None, description="Azure Speech Region")

@router.post("/api/tts")
async def text_to_speech(req: TTSRequest, request: Request):
    if not req.text or not req.text.strip():
        raise HTTPException(
            status_code=400,
            detail="Văn bản phát âm không được để trống.",
        )
    if len(req.text.strip()) > 300:
        raise HTTPException(
            status_code=400,
            detail="Văn bản phát âm không được vượt quá 300 ký tự.",
        )
    cleaned_input = clean_text_for_tts(req.text)
    if not cleaned_input:
        raise HTTPException(
            status_code=400,
            detail="Văn bản phát âm không hợp lệ hoặc chỉ chứa ký hiệu loại từ.",
        )
    try:
        service = tts_service
        if req.speech_key or req.speech_region:
            service = TTSService(
                speech_key=req.speech_key or config.SPEECH_KEY,
                speech_region=validate_speech_region(req.speech_region or config.SPEECH_REGION),
            )

        voice = req.voice or DEFAULT_VOICE
        rate = req.rate or "0%"
        pitch = req.pitch or "0%"
        _admin_db = SessionLocal()
        try:
            if is_local_voice(voice) and not _request_is_admin(request, _admin_db):
                voice = AZURE_FALLBACK_VOICE
        finally:
            _admin_db.close()

        key = cache_key_for(cleaned_input, voice, rate, pitch, service._key_hash)
        farm_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)

        # Tầng 1: Disk Cache
        if farm_disk_file.exists():
            check_cached_playback_rate_limit(request)
            return FileResponse(
                path=farm_disk_file,
                media_type="audio/mpeg",
                headers={
                    "X-Audio-Cached": "true",
                    "Cache-Control": "public, max-age=31536000",
                },
            )

        if not is_local_voice(voice):
            cached_file = service.get_cached_file(text=cleaned_input, voice=voice, rate=rate, pitch=pitch)
            if cached_file:
                check_cached_playback_rate_limit(request)
                return FileResponse(
                    path=cached_file,
                    media_type="audio/mpeg",
                    headers={
                        "X-Audio-Cached": "true",
                        "Cache-Control": "public, max-age=31536000",
                    },
                )

        # Tầng 2: Database Cache
        db = SessionLocal()
        try:
            db_bytes = lookup_db(db, key)
            if db_bytes:
                # Ghi ra disk cache để lần sau serve qua FileResponse tức thì
                atomic_write_bytes(farm_disk_file, db_bytes)
                check_cached_playback_rate_limit(request)
                return Response(
                    content=db_bytes,
                    media_type="audio/mpeg",
                    headers={
                        "X-Audio-Cached": "true",
                        "Cache-Control": "public, max-age=31536000",
                    },
                )

            # Tầng 3: Cache Miss
            if is_local_voice(voice):
                # Kiểm tra xem đã có bản Azure fallback trên disk chưa để tái sử dụng
                azure_key = cache_key_for(cleaned_input, AZURE_FALLBACK_VOICE, rate, pitch, service._key_hash)
                azure_farm_disk = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
                if azure_farm_disk.exists():
                    check_cached_playback_rate_limit(request)
                    return FileResponse(
                        path=azure_farm_disk,
                        media_type="audio/mpeg",
                        headers={
                            "X-Audio-Cached": "true",
                            "Cache-Control": "public, max-age=31536000",
                        },
                    )

                azure_cached_file = service.get_cached_file(text=cleaned_input, voice=AZURE_FALLBACK_VOICE, rate=rate, pitch=pitch)
                if azure_cached_file:
                    check_cached_playback_rate_limit(request)
                    return FileResponse(
                        path=azure_cached_file,
                        media_type="audio/mpeg",
                        headers={
                            "X-Audio-Cached": "true",
                            "Cache-Control": "public, max-age=31536000",
                        },
                    )

                azure_db_bytes = lookup_db(db, azure_key)
                if azure_db_bytes:
                    atomic_write_bytes(azure_farm_disk, azure_db_bytes)
                    check_cached_playback_rate_limit(request)
                    return Response(
                        content=azure_db_bytes,
                        media_type="audio/mpeg",
                        headers={
                            "X-Audio-Cached": "true",
                            "Cache-Control": "public, max-age=31536000",
                        },
                    )

                # Chưa có bất kỳ bản cache nào -> Enqueue từ vào RenderJob cho máy Mac worker render khi online
                enqueue_texts(db, [cleaned_input], voice, rate, pitch, service._key_hash)

                # Azure Fallback tức thì: gọi synthesize_speech với AZURE_FALLBACK_VOICE
                check_tts_rate_limit(request)
                audio_bytes, _ = await service.synthesize_speech(
                    text=cleaned_input,
                    voice=AZURE_FALLBACK_VOICE,
                    rate=rate,
                    pitch=pitch,
                )
                return Response(
                    content=audio_bytes,
                    media_type="audio/mpeg",
                    headers={
                        "X-Voice-Fallback": "true",
                        "X-Audio-Cached": "false",
                        "Cache-Control": "public, max-age=31536000",
                    },
                )
        finally:
            db.close()

        # Cache Miss cho Azure voice (ví dụ Azure Sonia): kiểm tra quota Azure synthesize
        check_tts_rate_limit(request)
        audio_bytes, is_cached = await service.synthesize_speech(
            text=cleaned_input,
            voice=voice,
            rate=rate,
            pitch=pitch,
        )

        return Response(
            content=audio_bytes,
            media_type="audio/mpeg",
            headers={
                "X-Audio-Cached": "true" if is_cached else "false",
                "Cache-Control": "public, max-age=31536000",
            },
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        # M5: không lộ chi tiết lỗi nội bộ (có thể chứa Azure key/region) ra client.
        logging.getLogger("tts").error("TTS synthesis failed: %s", e)
        raise HTTPException(status_code=500, detail="Speech synthesis failed. Vui lòng thử lại.")

@router.post("/api/tts/prefetch")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="tts_prefetch", bypass_authenticated=False)
async def prefetch_audio(
    req: PrefetchRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_approved_user),
):
    """
    Kích hoạt tải âm thầm toàn bộ file audio vào cache ổ cứng dưới nền.
    Chỉ dành cho học viên đã đăng nhập và được duyệt (tránh khách lạm dụng enqueue hoặc đốt tiền).
    """
    valid_words = []
    for word in req.words:
        if len(word.strip()) > 300:
            raise HTTPException(
                status_code=400,
                detail="Từng từ vựng prefetch không được vượt quá 300 ký tự.",
            )
        cleaned = clean_text_for_tts(word)
        if cleaned:
            valid_words.append(cleaned)

    if not valid_words:
        return {
            "status": "prefetching_started",
            "word_count": 0,
            "message": "Không có từ vựng cần tải trước",
        }

    target_service = tts_service
    if req.speech_key or req.speech_region:
        target_service = TTSService(
            speech_key=req.speech_key or config.SPEECH_KEY,
            speech_region=validate_speech_region(req.speech_region or config.SPEECH_REGION),
        )

    prefetch_voice = req.voice or "en-GB-SoniaNeural"
    if is_local_voice(prefetch_voice):
        # Enqueue các từ local voice vào RenderJob cho máy Mac worker render
        db = SessionLocal()
        try:
            enqueue_texts(db, valid_words, prefetch_voice, req.rate or "0%", req.pitch or "0%", target_service._key_hash)
        finally:
            db.close()
        prefetch_voice = AZURE_FALLBACK_VOICE
    background_tasks.add_task(
        target_service.prefetch_words,
        words=valid_words,
        voice=prefetch_voice,
        rate=req.rate or "0%",
        pitch=req.pitch or "0%",
    )
    return {
        "status": "prefetching_started",
        "word_count": len(valid_words),
        "message": "Đang tải âm thầm file âm thanh vào cache ổ cứng",
    }
