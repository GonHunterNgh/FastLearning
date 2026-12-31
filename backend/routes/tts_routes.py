import asyncio
import ipaddress
import logging
from pathlib import Path

import config
import models
from auth import get_current_approved_user
from database import SessionLocal
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    Response,
)
from fastapi.responses import FileResponse
from middleware.rate_limiter import (
    check_cached_playback_rate_limit,
    get_tts_budget_actor_key,
    rate_limit,
    reserve_tts_budget,
)
from models import User
from pydantic import BaseModel, Field
from services.audio_serve import (
    admit_and_write_audio,
    disk_path,
    is_audio_cache_full,
    maybe_trigger_audio_cache_alert,
)
from services.render_queue import (
    cache_key_for,
    enqueue_texts,
    existing_audio_keys,
    lookup_db,
)
from services.server_kokoro_tts import (
    DEFAULT_KOKORO_EMOTION,
    azure_fallback_voice_for,
    is_kokoro_vi_voice,
    is_kokoro_voice,
    is_server_kokoro_enabled,
    kokoro_cache_key,
    normalize_kokoro_emotion,
    normalize_kokoro_voice,
    synthesize_via_server_kokoro,
)
from services.tts_service import (
    PrefetchBudgetTracker,
    TTSService,
    _tts_dispatch_observer,
    _tts_prefetch_refund_ctx,
    build_tts_cache_input,
    claim_prefetch_reservation,
    clean_text_for_tts,
    normalize_for_cache,
    register_prefetch_reservations,
    sanitize_server_ipa,
    unregister_prefetch_reservations,
    validate_speech_region,
    validate_ssml_params,
)
from services.voice_slots import AZURE_FALLBACK_VOICE, DEFAULT_VOICE, is_local_voice
from sqlalchemy.orm import Session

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
        if is_token_revoked(token, db=db):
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
    voice: str | None = Field("us-female", description="Voice identifier")
    rate: str | None = Field("0%", description="Speech rate adjust, e.g. -10% or 0%")
    pitch: str | None = Field("0%", description="Pitch adjustment")
    emotion: str | None = Field(DEFAULT_KOKORO_EMOTION, description="Speech style preset: articulate | natural | energetic")
    purpose: str | None = Field(None, max_length=64, description="Optional playback context (e.g. hands_free_meaning for Vietnamese TTS)")
    lemma_id: str | None = Field(None, max_length=120, description="Optional WordBank lemma_id for server-resolved heteronym IPA")
    speech_key: str | None = Field(None, description="Optional override speech key")
    speech_region: str | None = Field(None, description="Optional override speech region")


def _resolve_server_ipa(db: Session, lemma_id: str | None, cleaned_text: str, voice: str) -> str | None:
    """Resolve IPA strictly from DB by lemma_id (never trusts raw IPA from client).

    Only applies when cleaned_text is a single word matching the lemma's canonical word.
    """
    if not lemma_id or not cleaned_text or " " in cleaned_text:
        return None
    lid = lemma_id.strip()
    if not lid:
        return None
    row = db.query(models.WordBankLemma).filter(models.WordBankLemma.lemma_id == lid).first()
    if not row:
        return None
    if (row.word or "").strip().lower() != cleaned_text.strip().lower():
        return None
    v_low = (voice or "").strip().lower()
    is_us = v_low.startswith(("en-us", "us-female", "af_"))
    raw_ipa = (row.ipa_us or row.ipa) if is_us else (row.ipa or row.ipa_us)
    return sanitize_server_ipa(raw_ipa)

class PrefetchRequest(BaseModel):
    words: list[str] = Field(..., min_length=1, max_length=30, description="List of terms to prefetch audio for (max 30 = 10 cards x 3 strings)")
    voice: str | None = Field("us-female", description="Voice identifier")
    rate: str | None = Field("0%", description="Speech rate adjust")
    pitch: str | None = Field("0%", description="Pitch adjustment")
    emotion: str | None = Field(DEFAULT_KOKORO_EMOTION, description="Speech style preset")
    speech_key: str | None = Field(None, description="Azure Speech API key")
    speech_region: str | None = Field(None, description="Azure Speech Region")

def _is_trusted_accel_hop(request: Request) -> bool:
    if not request.client or not request.client.host:
        return False
    direct = request.client.host.strip()
    if direct == "testclient":
        return True
    try:
        return ipaddress.ip_address(direct).is_loopback
    except ValueError:
        return False


def make_cached_audio_response(
    file_path: Path,
    request: Request,
    extra_headers: dict[str, str] | None = None,
) -> Response:
    """
    Trả file audio cache. Hỗ trợ X-Accel-Redirect (Phase 4) khi chạy sau Nginx reverse proxy
    để đạt 0ms Python CPU bằng cách ủy quyền cho Linux kernel sendfile.
    Tự động fallback về FileResponse tiêu chuẩn nếu không bật Nginx internal redirect.
    Deploy invariant: khi bật ENABLE_X_ACCEL_REDIRECT=true, Uvicorn BẮT BUỘC chỉ bind 127.0.0.1.
    """
    headers = {
        "X-Audio-Cached": "true",
        "Cache-Control": "public, max-age=31536000, immutable",
    }
    if extra_headers:
        headers.update(extra_headers)
    use_accel = getattr(config, "ENABLE_X_ACCEL_REDIRECT", False) or (
        request.headers.get("X-Accel-Support", "").lower() in ("true", "1")
        and _is_trusted_accel_hop(request)
    )
    if use_accel:
        prefix = getattr(config, "X_ACCEL_PREFIX", "/internal-cache/audio").rstrip("/")
        headers["X-Accel-Redirect"] = f"{prefix}/{Path(file_path).name}"
        return Response(content=b"", media_type="audio/mpeg", headers=headers)
    return FileResponse(path=file_path, media_type="audio/mpeg", headers=headers)


def _prepare_tts_sync(
    request: Request,
    service: TTSService,
    cleaned_input: str,
    voice: str,
    rate: str,
    pitch: str,
    lemma_id: str | None = None,
):
    """Sync disk/DB lookup and local-voice enqueue offloaded via asyncio.to_thread."""
    db: Session | None = None
    try:
        if is_local_voice(voice):
            db = SessionLocal()
            if not _request_is_admin(request, db):
                voice = AZURE_FALLBACK_VOICE

        resolved_ipa: str | None = None
        if lemma_id and " " not in cleaned_input:
            if db is None:
                db = SessionLocal()
            resolved_ipa = _resolve_server_ipa(db, lemma_id, cleaned_input, voice)

        is_local_req = is_local_voice(voice)
        # Invariant: local-* voices share global key_hash="" to match render_routes.py, sync_routes.py & Mac worker.
        local_key_hash = "" if is_local_req else service._key_hash
        key = (
            normalize_for_cache(build_tts_cache_input(cleaned_input, rate, pitch, resolved_ipa), voice, local_key_hash)
            if resolved_ipa
            else cache_key_for(cleaned_input, voice, rate, pitch, local_key_hash)
        )
        farm_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)

        # Tầng 1: Disk Cache
        if farm_disk_file.exists():
            check_cached_playback_rate_limit(request)
            return ("file", farm_disk_file, None, resolved_ipa)

        if not is_local_req:
            cached_file = service.get_cached_file(
                text=cleaned_input, voice=voice, rate=rate, pitch=pitch, resolved_ipa=resolved_ipa
            )
            if cached_file:
                check_cached_playback_rate_limit(request)
                return ("file", cached_file, None, resolved_ipa)

        # Tầng 2: Database Cache
        if db is None:
            db = SessionLocal()
        db_bytes = lookup_db(db, key)
        if db_bytes:
            check_cached_playback_rate_limit(request)
            admit_and_write_audio(Path(config.AUDIO_CACHE_DIR), key, db_bytes)
            return ("bytes", db_bytes, {
                "X-Audio-Cached": "true",
                "Cache-Control": "public, max-age=31536000, immutable",
            }, resolved_ipa)

        # Tầng 3: Cache Miss
        if is_local_req:
            # Local voice miss -> LUÔN enqueue RenderJob cho máy Mac worker trước khi fallback Azure
            enqueue_texts(db, [cleaned_input], voice, rate, pitch, "")

            azure_key = (
                normalize_for_cache(
                    build_tts_cache_input(cleaned_input, rate, pitch, resolved_ipa),
                    AZURE_FALLBACK_VOICE,
                    service._key_hash,
                )
                if resolved_ipa
                else cache_key_for(cleaned_input, AZURE_FALLBACK_VOICE, rate, pitch, service._key_hash)
            )
            azure_farm_disk = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
            if azure_farm_disk.exists():
                check_cached_playback_rate_limit(request)
                return ("file", azure_farm_disk, {"X-Voice-Fallback": "true"}, resolved_ipa)

            azure_cached_file = service.get_cached_file(
                text=cleaned_input, voice=AZURE_FALLBACK_VOICE, rate=rate, pitch=pitch, resolved_ipa=resolved_ipa
            )
            if azure_cached_file:
                check_cached_playback_rate_limit(request)
                return ("file", azure_cached_file, {"X-Voice-Fallback": "true"}, resolved_ipa)

            azure_db_bytes = lookup_db(db, azure_key)
            if azure_db_bytes:
                check_cached_playback_rate_limit(request)
                admit_and_write_audio(Path(config.AUDIO_CACHE_DIR), azure_key, azure_db_bytes)
                return ("bytes", azure_db_bytes, {
                    "X-Voice-Fallback": "true",
                    "X-Audio-Cached": "true",
                    "Cache-Control": "public, max-age=31536000, immutable",
                }, resolved_ipa)

            return ("synthesize", AZURE_FALLBACK_VOICE, True, resolved_ipa)

        return ("synthesize", voice, False, resolved_ipa)
    finally:
        if db is not None:
            db.close()


async def _synthesize_with_budget(
    request: Request,
    service: TTSService,
    cleaned_input: str,
    voice: str,
    rate: str,
    pitch: str,
    *,
    is_voice_fallback: bool = False,
    resolved_ipa: str | None = None,
) -> Response:
    clean_v, clean_r, clean_p = validate_ssml_params(
        voice, rate, pitch, allow_custom_key=bool(service._key_hash)
    )
    key_payload = build_tts_cache_input(cleaned_input, clean_r, clean_p, resolved_ipa)
    synth_key = normalize_for_cache(key_payload, clean_v, service._key_hash)
    is_coalesced = synth_key in service._active_tasks

    claimed_tracker: PrefetchBudgetTracker | None = None
    if is_coalesced:
        def refund(_n: int = 1) -> int:
            return 0
    else:
        actor_key = await asyncio.to_thread(get_tts_budget_actor_key, request)
        claimed_tracker = claim_prefetch_reservation(actor_key, synth_key)
        if claimed_tracker is not None:
            def refund(_n: int = 1) -> int:
                return claimed_tracker.refund_once(synth_key, allow_claimed=True)
        else:
            refund = await asyncio.to_thread(reserve_tts_budget, request, 1)

    dispatched = False

    def _mark_dispatched(ck: str) -> None:
        nonlocal dispatched
        if ck == synth_key:
            dispatched = True
            if claimed_tracker is not None:
                claimed_tracker.mark_dispatched(ck)

    tok = _tts_dispatch_observer.set(_mark_dispatched)
    try:
        audio_bytes, is_cached = await service.synthesize_speech(
            text=cleaned_input,
            voice=voice,
            rate=rate,
            pitch=pitch,
            resolved_ipa=resolved_ipa,
        )
        if is_cached and not dispatched:
            refund(1)
    except BaseException:
        if not dispatched:
            refund(1)
        raise
    finally:
        _tts_dispatch_observer.reset(tok)

    headers = {
        "X-Audio-Cached": "true" if is_cached else "false",
        "Cache-Control": "public, max-age=31536000, immutable",
    }
    if is_voice_fallback:
        headers["X-Voice-Fallback"] = "true"
    return Response(content=audio_bytes, media_type="audio/mpeg", headers=headers)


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
    if not req.speech_key and is_kokoro_vi_voice(req.voice):
        if (req.purpose or "").strip().lower() != "hands_free_meaning":
            raise HTTPException(
                status_code=400,
                detail="Giọng tiếng Việt chỉ được tạo trong chế độ Nghe rảnh tay.",
            )
        if len(cleaned_input) > 280:
            cleaned_input = cleaned_input[:280].rsplit(" ", 1)[0] or cleaned_input[:280]
    try:
        # VPS-hosted neural TTS fast path (0đ Azure, Zero-CPU via Nginx X-Accel-Redirect)
        if not req.speech_key and is_server_kokoro_enabled() and is_kokoro_voice(req.voice):
            k_voice = normalize_kokoro_voice(req.voice)
            k_emo = "natural" if is_kokoro_vi_voice(req.voice) else normalize_kokoro_emotion(req.emotion)
            k_ipa: str | None = None
            if req.lemma_id and " " not in cleaned_input and not is_kokoro_vi_voice(req.voice):
                def _lookup_kokoro_ipa() -> str | None:
                    db_ipa = None
                    try:
                        db_ipa = SessionLocal()
                        return _resolve_server_ipa(db_ipa, req.lemma_id, cleaned_input, k_voice)
                    except Exception as exc:
                        logging.getLogger("tts").warning(
                            "Kokoro IPA lookup failed for lemma_id=%s: %s", req.lemma_id, type(exc).__name__
                        )
                        return None
                    finally:
                        if db_ipa is not None:
                            db_ipa.close()
                k_ipa = await asyncio.to_thread(_lookup_kokoro_ipa)
            k_key = kokoro_cache_key(cleaned_input, k_voice, k_emo, resolved_ipa=k_ipa)
            cache_dir = Path(config.AUDIO_CACHE_DIR)
            k_file = disk_path(cache_dir, k_key)
            if k_file.exists():
                await asyncio.to_thread(check_cached_playback_rate_limit, request)
                return make_cached_audio_response(k_file, request)

            mp3_bytes = await synthesize_via_server_kokoro(
                cleaned_input, voice=k_voice, emotion=k_emo, resolved_ipa=k_ipa
            )
            if mp3_bytes:
                await asyncio.to_thread(admit_and_write_audio, cache_dir, k_key, mp3_bytes)
                return Response(
                    content=mp3_bytes,
                    media_type="audio/mpeg",
                    headers={
                        "X-Audio-Cached": "false",
                        "Cache-Control": "public, max-age=31536000, immutable",
                    },
                )
            # Server TTS unavailable -> fall back to Azure US/UK voice transparently
            req = req.model_copy(update={"voice": azure_fallback_voice_for(req.voice)})

        service = tts_service
        if req.speech_key or req.speech_region:
            service = TTSService(
                speech_key=req.speech_key or config.SPEECH_KEY,
                speech_region=validate_speech_region(req.speech_region or config.SPEECH_REGION),
            )

        voice = req.voice or DEFAULT_VOICE
        if is_kokoro_voice(voice):
            voice = azure_fallback_voice_for(voice)
        rate = req.rate or "0%"
        pitch = req.pitch or "0%"

        action, payload, extra, resolved_ipa = await asyncio.to_thread(
            _prepare_tts_sync, request, service, cleaned_input, voice, rate, pitch, req.lemma_id
        )
        if action == "file":
            return make_cached_audio_response(payload, request, extra_headers=extra)
        if action == "bytes":
            return Response(content=payload, media_type="audio/mpeg", headers=extra)
        return await _synthesize_with_budget(
            request,
            service,
            cleaned_input,
            payload,
            rate,
            pitch,
            is_voice_fallback=bool(extra),
            resolved_ipa=resolved_ipa,
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        # M5: không lộ chi tiết lỗi nội bộ (có thể chứa Azure key/region) ra client.
        logging.getLogger("tts").error("TTS synthesis failed: %s", e)
        raise HTTPException(status_code=500, detail="Speech synthesis failed. Vui lòng thử lại.")


def _prepare_prefetch_sync(
    request: Request,
    valid_words: list[str],
    target_service: TTSService,
    prefetch_voice: str,
    clean_v: str,
    clean_r: str,
    clean_p: str,
    is_local_req: bool,
    active_task_keys: set[str],
    actor_key: str,
):
    """Sync batch cache check, DB->disk hydration, budget reservation, and local RenderJob enqueue."""
    unique_words: list[str] = []
    seen_synth_keys: set[str] = set()
    candidates = []  # (word, synth_key, farm_key, local_key_or_none)
    cache_dir_path = Path(config.AUDIO_CACHE_DIR)

    for w in valid_words:
        synth_key = normalize_for_cache(f"{w}_{clean_r}_{clean_p}", clean_v, target_service._key_hash)
        if synth_key in seen_synth_keys:
            continue
        seen_synth_keys.add(synth_key)
        unique_words.append(w)

        if synth_key in active_task_keys:
            continue
        if target_service.get_cached_file(text=w, voice=clean_v, rate=clean_r, pitch=clean_p):
            continue
        farm_key = cache_key_for(w, clean_v, clean_r, clean_p, target_service._key_hash)
        if disk_path(cache_dir_path, farm_key).exists():
            continue
        local_key = None
        if is_local_req:
            local_key = cache_key_for(w, prefetch_voice, clean_r, clean_p, "")
            if disk_path(cache_dir_path, local_key).exists():
                continue
        candidates.append((w, synth_key, farm_key, local_key))

    miss_words: list[str] = []
    miss_synth_keys: set[str] = set()
    tracker: PrefetchBudgetTracker | None = None

    db = SessionLocal()
    try:
        if candidates:
            db_check_keys = []
            for _, _, fk, lk in candidates:
                db_check_keys.append(fk)
                if lk:
                    db_check_keys.append(lk)
            existing_keys = existing_audio_keys(db, db_check_keys)

            # Hydrate any DB AudioCache hit onto farm_disk so subsequent /api/tts hits disk in 0ms
            keys_to_hydrate = [
                k for k in existing_keys if not disk_path(cache_dir_path, k).exists()
            ]
            if keys_to_hydrate:
                cache_dir_path.mkdir(parents=True, exist_ok=True)
                for i in range(0, len(keys_to_hydrate), 500):
                    chunk = keys_to_hydrate[i:i + 500]
                    rows = (
                        db.query(models.AudioCache.cache_key, models.AudioCache.mp3)
                        .filter(models.AudioCache.cache_key.in_(chunk))
                        .all()
                    )
                    for ck, mp3_bytes in rows:
                        if mp3_bytes:
                            written, _, _ = admit_and_write_audio(cache_dir_path, ck, mp3_bytes)
                            if not written:
                                break

            for w, synth_key, farm_key, local_key in candidates:
                if farm_key in existing_keys or (local_key and local_key in existing_keys):
                    continue
                miss_synth_keys.add(synth_key)
                miss_words.append(w)

        if miss_words:
            full, full_stats = is_audio_cache_full(cache_dir_path, 64 * 1024)
            if full:
                maybe_trigger_audio_cache_alert(cache_dir_path, "full", full_stats)
                miss_words = []
                miss_synth_keys.clear()

        # Reserve nguyên tử toàn bộ số miss trước khi enqueue hoặc chạy background synthesis.
        refund = reserve_tts_budget(request, count=len(miss_synth_keys))
        if miss_synth_keys:
            tracker = PrefetchBudgetTracker(actor_key, miss_synth_keys, refund)
            register_prefetch_reservations(tracker)

        if is_local_req and unique_words:
            enqueue_texts(db, unique_words, prefetch_voice, clean_r, clean_p, "")
    finally:
        db.close()

    return miss_words, tracker


@router.post("/api/tts/prefetch")
@rate_limit(
    max_requests=20,
    window_seconds=60,
    endpoint_name="tts_prefetch",
    bypass_authenticated=False,
    key_by_user=True,
)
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

    # Server-side Kokoro prefetch fast path: sequential background synthesis on VPS (0 Azure quota)
    if not req.speech_key and is_server_kokoro_enabled() and is_kokoro_voice(req.voice):
        k_voice = normalize_kokoro_voice(req.voice)
        k_emo = normalize_kokoro_emotion(req.emotion)
        cache_dir = Path(config.AUDIO_CACHE_DIR)
        seen_keys: set[str] = set()
        miss_pairs: list[tuple[str, str]] = []
        for w in valid_words:
            ck = kokoro_cache_key(w, k_voice, k_emo)
            if ck in seen_keys or disk_path(cache_dir, ck).exists():
                continue
            seen_keys.add(ck)
            miss_pairs.append((w, ck))

        async def _prefetch_kokoro_seq(items: list[tuple[str, str]], v: str, emo: str):
            for word_text, ckey in items:
                if disk_path(cache_dir, ckey).exists():
                    continue
                if is_audio_cache_full(cache_dir, 64 * 1024)[0]:
                    break
                mp3 = await synthesize_via_server_kokoro(word_text, voice=v, emotion=emo)
                if mp3:
                    await asyncio.to_thread(admit_and_write_audio, cache_dir, ckey, mp3)

        if miss_pairs:
            background_tasks.add_task(_prefetch_kokoro_seq, miss_pairs, k_voice, k_emo)
        return {
            "status": "prefetching_started",
            "word_count": len(miss_pairs),
            "engine": "studio",
            "message": f"Đang tạo trước {len(miss_pairs)} mục âm thanh trên máy chủ",
        }

    target_service = tts_service
    if req.speech_key or req.speech_region:
        target_service = TTSService(
            speech_key=req.speech_key or config.SPEECH_KEY,
            speech_region=validate_speech_region(req.speech_region or config.SPEECH_REGION),
        )

    prefetch_voice = req.voice or "us-female"
    if is_kokoro_voice(prefetch_voice):
        prefetch_voice = azure_fallback_voice_for(prefetch_voice)
    rate = req.rate or "0%"
    pitch = req.pitch or "0%"
    if is_local_voice(prefetch_voice) and current_user.role != "admin":
        prefetch_voice = AZURE_FALLBACK_VOICE
    is_local_req = is_local_voice(prefetch_voice)
    effective_azure_voice = AZURE_FALLBACK_VOICE if is_local_req else prefetch_voice

    try:
        clean_v, clean_r, clean_p = validate_ssml_params(
            effective_azure_voice, rate, pitch, allow_custom_key=bool(target_service._key_hash)
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    active_task_keys = set(target_service._active_tasks.keys())
    actor_key = f"user:{current_user.id}"
    miss_words, tracker = await asyncio.to_thread(
        _prepare_prefetch_sync,
        request,
        valid_words,
        target_service,
        prefetch_voice,
        clean_v,
        clean_r,
        clean_p,
        is_local_req,
        active_task_keys,
        actor_key,
    )

    if miss_words:
        async def _run_prefetch_with_budget():
            prev_obs = _tts_dispatch_observer.get()

            def _obs(ck: str) -> None:
                if tracker is not None:
                    tracker.mark_dispatched(ck)
                if prev_obs is not None:
                    prev_obs(ck)

            tok_ctx = _tts_prefetch_refund_ctx.set(tracker)
            tok_obs = _tts_dispatch_observer.set(_obs)
            try:
                await target_service.prefetch_words(
                    words=miss_words,
                    voice=clean_v,
                    rate=clean_r,
                    pitch=clean_p,
                )
            finally:
                if tracker is not None:
                    tracker.refund_remaining_unspent()
                    unregister_prefetch_reservations(tracker)
                _tts_dispatch_observer.reset(tok_obs)
                _tts_prefetch_refund_ctx.reset(tok_ctx)

        background_tasks.add_task(_run_prefetch_with_budget)

    return {
        "status": "prefetching_started",
        "word_count": len(valid_words),
        "message": "Đang tải âm thầm file âm thanh vào cache ổ cứng",
    }
