from pathlib import Path
from typing import Optional, List
from fastapi import APIRouter, HTTPException, BackgroundTasks, Response, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import config
from database import SessionLocal
from services.tts_service import TTSService, clean_text_for_tts, get_audio_cache_key, atomic_write_bytes
from services.render_queue import lookup_db, save_audio, enqueue_texts, cache_key_for
from services.voice_slots import is_local_voice, AZURE_FALLBACK_VOICE, DEFAULT_VOICE
from services.audio_serve import disk_path
from middleware.rate_limiter import check_tts_rate_limit, check_cached_playback_rate_limit, rate_limit

router = APIRouter(tags=["TTS"])

tts_service = TTSService()


def _request_is_admin(request: Request) -> bool:
    """Tam thoi: giong local chi phuc vu admin (test), con lai ep ve Azure."""
    auth_header = request.headers.get("authorization", "")
    token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
    if not token:
        return False
    try:
        from auth import decode_access_token
        payload = decode_access_token(token)
    except Exception:
        return False
    return isinstance(payload, dict) and payload.get("role") == "admin"

class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500, description="Text to pronounce (max 500 chars)")
    voice: Optional[str] = Field(DEFAULT_VOICE, description="Voice name (local or Azure)")
    rate: Optional[str] = Field("0%", description="Speech rate adjust, e.g. -10% or 0%")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Optional override speech key")
    speech_region: Optional[str] = Field(None, description="Optional override speech region")

class PrefetchRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=30, description="List of terms to prefetch audio for (max 30 = 10 cards x 3 strings)")
    voice: Optional[str] = Field(DEFAULT_VOICE, description="Voice name (local or Azure)")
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
    # Tầng phân loại Rate Limit:
    # - Cache Hit: check_cached_playback_rate_limit (120 req/phút theo IP chống spam bot)
    # - Cache Miss: check_tts_rate_limit (khách 10/phút, user 45/phút bảo vệ quota Azure)
    try:
        service = tts_service
        if req.speech_key or req.speech_region:
            service = TTSService(
                speech_key=req.speech_key or config.SPEECH_KEY,
                speech_region=req.speech_region or config.SPEECH_REGION,
            )

        voice = req.voice or DEFAULT_VOICE
        rate = req.rate or "0%"
        pitch = req.pitch or "0%"

        # Tầng 1: Disk Cache
        # 1.1: Kiểm tra xem chính voice yêu cầu đã có trên đĩa chưa
        key = cache_key_for(cleaned_input, voice, rate, pitch)
        farm_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)
        cached_file = farm_disk_file if farm_disk_file.exists() else service.get_cached_file(text=cleaned_input, voice=voice, rate=rate, pitch=pitch)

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

        # Tầng 2: Database Cache & Enqueueing
        db = SessionLocal()
        try:
            # 2.1: Kiểm tra chính voice yêu cầu trong DB
            key = cache_key_for(cleaned_input, voice, rate, pitch)
            db_bytes = lookup_db(db, key)
            if db_bytes:
                check_cached_playback_rate_limit(request)
                target_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)
                atomic_write_bytes(target_disk_file, db_bytes)
                return Response(
                    content=db_bytes,
                    media_type="audio/mpeg",
                    headers={
                        "X-Audio-Cached": "true",
                        "Cache-Control": "public, max-age=31536000",
                    },
                )

            # Tầng 3: Cache Miss cho Voice yêu cầu
            if is_local_voice(voice):
                # LUÔN enqueue từ vào RenderJob cho máy Mac worker render khi chưa có audio của giọng local!
                enqueue_texts(db, [cleaned_input], voice, rate, pitch)

                # Kiểm tra xem bản Azure Sonia fallback đã có trên disk hoặc DB chưa:
                azure_key = cache_key_for(cleaned_input, AZURE_FALLBACK_VOICE, rate, pitch)
                azure_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
                cached_azure = azure_disk_file if azure_disk_file.exists() else service.get_cached_file(text=cleaned_input, voice=AZURE_FALLBACK_VOICE, rate=rate, pitch=pitch)

                if cached_azure:
                    check_cached_playback_rate_limit(request)
                    return FileResponse(
                        path=cached_azure,
                        media_type="audio/mpeg",
                        headers={
                            "X-Audio-Cached": "true",
                            "X-Voice-Fallback": "true",
                            "Cache-Control": "public, max-age=31536000",
                        },
                    )

                azure_db_bytes = lookup_db(db, azure_key)
                if azure_db_bytes:
                    check_cached_playback_rate_limit(request)
                    target_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
                    atomic_write_bytes(target_disk_file, azure_db_bytes)
                    return Response(
                        content=azure_db_bytes,
                        media_type="audio/mpeg",
                        headers={
                            "X-Audio-Cached": "true",
                            "X-Voice-Fallback": "true",
                            "Cache-Control": "public, max-age=31536000",
                        },
                    )

                # Nếu cả bản Sonia cũng chưa có: kiểm tra quota Azure trước khi synthesize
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

        # Không phải local voice (ví dụ Azure Sonia): kiểm tra quota Azure trước khi synthesize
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
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/api/tts/prefetch")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="tts_prefetch", bypass_authenticated=True)
async def prefetch_audio(req: PrefetchRequest, request: Request, background_tasks: BackgroundTasks):
    """
    Kích hoạt tải âm thầm toàn bộ file audio vào cache ổ cứng dưới nền.
    Không bắt đăng nhập (giữ trải nghiệm khách), nhưng có rate limit cho MỌI người
    và chặn văn bản quá dài để không lọt lỗ chống đốt tiền Azure.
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
            speech_region=req.speech_region or config.SPEECH_REGION,
        )

    prefetch_voice = req.voice or "en-GB-SoniaNeural"
    if is_local_voice(prefetch_voice):
        # Enqueue các từ local voice vào RenderJob cho máy Mac worker render
        db = SessionLocal()
        try:
            enqueue_texts(db, valid_words, prefetch_voice, req.rate or "0%", req.pitch or "0%")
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
