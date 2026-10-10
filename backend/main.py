import os
import re
import secrets
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, BackgroundTasks, Response, Request, Depends
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional, List

import config
from database import engine, Base, SessionLocal
from models import User
from auth import hash_password, get_current_approved_user
from routes import auth_routes, sync_routes, feedback_routes, schedule_routes, push_routes, admin_disk, report_routes
from services.tts_service import TTSService, aclose_shared_http_client
from services.ai_service import AIService
from services.phonetics_service import get_word_ipa, get_batch_ipa
from middleware.rate_limiter import check_tts_rate_limit, rate_limit

tts_service = TTSService()
ai_service = AIService()

def seed_admin_user():
    """Tự động tạo tài khoản Admin mặc định (mã hóa bcrypt một chiều không thể giải mã) nếu chưa tồn tại."""
    db = SessionLocal()
    try:
        admin_user = db.query(User).filter(User.username == "admin").first()
        if not admin_user:
            initial_password = os.getenv("ADMIN_INITIAL_PASSWORD", "").strip()
            if not initial_password:
                initial_password = secrets.token_urlsafe(12)
                print(
                    "🔐 [Seed] Biến ADMIN_INITIAL_PASSWORD chưa được đặt — đã tạo mật khẩu ngẫu nhiên cho admin. "
                    f"Mật khẩu khởi tạo (in ra 1 lần, hãy lưu lại và đăng nhập đổi ngay): {initial_password}"
                )
            admin_user = User(
                username="admin",
                full_name="Quản trị viên",
                hashed_password=hash_password(initial_password),
                role="admin",
                is_approved=True,
            )
            db.add(admin_user)
            db.commit()
            print("👑 [Seed] Tài khoản Quản trị viên 'admin' đã được khởi tạo thành công.")
        else:
            updated = False
            if admin_user.role != "admin":
                admin_user.role = "admin"
                updated = True
            if not admin_user.is_approved:
                admin_user.is_approved = True
                updated = True
            if updated:
                db.commit()
                print("👑 [Seed] Tài khoản 'admin' đã được đồng bộ quyền quản trị viên.")
    except Exception as e:
        db.rollback()
        print(f"Lỗi khi seed tài khoản admin: {e}")
    finally:
        db.close()

def _due_reminder_tick_sync(now=None):
    """
    Một lượt quét nhắc ôn tập (sync, blocking) — CHỈ được gọi qua asyncio.to_thread.
    Quét user có reminder_time trùng phút hiện tại (UTC+7) và có từ vựng tới hạn,
    gửi web push cho từng subscription.
    """
    from datetime import datetime, timezone, timedelta
    from database import SessionLocal
    from models import User, StudySet, PushSubscription
    from routes.push_routes import send_web_push
    import json

    vn_now = now or datetime.now(timezone(timedelta(hours=7)))
    now_time_str = vn_now.strftime("%H:%M")
    today_str = vn_now.strftime("%Y-%m-%d")

    db = SessionLocal()
    try:
        users = db.query(User).filter(User.reminder_time == now_time_str, User.role != "admin").all()
        for u in users:
            sets = db.query(StudySet).filter(StudySet.user_id == u.id).all()
            due_cards_count = 0
            due_sets_count = 0
            for s in sets:
                if not s.cards:
                    continue
                try:
                    cards = json.loads(s.cards) if isinstance(s.cards, str) else s.cards
                    set_due = False
                    for c in cards:
                        srs = c.get("srs", {})
                        due_date = srs.get("dueDate", "")
                        if due_date and due_date <= today_str:
                            due_cards_count += 1
                            set_due = True
                    if set_due:
                        due_sets_count += 1
                except Exception:
                    pass

            if due_cards_count > 0:
                user_subs = db.query(PushSubscription).filter(PushSubscription.user_id == u.id).all()
                if not user_subs:
                    continue

                title = "Bạn ơi hôm nay chưa vào học nè! 🌸"
                if due_sets_count == 1:
                    body = f"Hôm nay bạn có 1 bộ từ ({due_cards_count} từ vựng) đang đợi bạn nè. Vào lướt xíu là xong ngay thui hà! 🥰"
                else:
                    body = f"Hôm nay bạn có {due_sets_count} bộ từ ({due_cards_count} từ vựng) cần hoàn thành nè, vào học xíu nha bạn iu! 🌸✨"

                payload = {
                    "title": title,
                    "body": body,
                    "url": "/",
                    "tag": f"due-reminder-{today_str}",
                    "icon": "/logo192.png",
                    "badge": "/logo192.png",
                }

                for s in user_subs:
                    sub_info = {
                        "endpoint": s.endpoint,
                        "keys": {
                            "p256dh": s.p256dh,
                            "auth": s.auth,
                        }
                    }
                    status = send_web_push(sub_info, payload)
                    if status == "expired":
                        row = db.query(PushSubscription).filter(PushSubscription.id == s.id).first()
                        if row is not None:
                            db.delete(row)
                            db.commit()
    finally:
        db.close()


async def run_due_reminder_tick(now=None) -> None:
    """Chạy một lượt quét trong threadpool — DB sync + HTTP push không được chặn event loop."""
    await asyncio.to_thread(_due_reminder_tick_sync, now)


async def periodic_due_reminders_worker():
    """
    Background worker: mỗi 60s gọi một lượt quét nhắc ôn tập.
    Toàn bộ công việc blocking nằm trong thread (run_due_reminder_tick).
    """
    while True:
        try:
            await asyncio.sleep(60)
            await run_due_reminder_tick()
        except asyncio.CancelledError:
            break
        except Exception:
            pass

@asynccontextmanager
async def lifespan(app: FastAPI):
    # 0. Fail-fast: không cho production chạy với SQLite ephemeral (mất dữ liệu mỗi redeploy)
    from database import ensure_durable_storage
    ensure_durable_storage()
    # 1. Initialize database tables
    Base.metadata.create_all(bind=engine)
    try:
        from database import ensure_composite_pk
        ensure_composite_pk()
    except Exception:
        pass
    try:
        from sqlalchemy import text
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN class_name VARCHAR(50) DEFAULT 'Lớp A'"))
            conn.commit()
    except Exception:
        pass
    try:
        from sqlalchemy import text
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN reminder_time VARCHAR(10) DEFAULT '20:00'"))
            conn.commit()
    except Exception:
        pass
    try:
        from sqlalchemy import text
        with engine.connect() as conn:
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_reminder_time ON users (reminder_time)"))
            conn.commit()
    except Exception:
        pass
    # 2. Seed default admin user (bcrypt hashed)
    seed_admin_user()
    # 3. Start daily background tasks
    reminders_task = asyncio.create_task(periodic_due_reminders_worker())
    # 4. Start Quizlet import queue worker (Concurrency = 1)
    from services.import_queue import import_queue_manager
    import_queue_manager.start_worker()
    yield
    reminders_task.cancel()
    await import_queue_manager.stop_worker()
    await aclose_shared_http_client()

app = FastAPI(
    title="QuizFast Spaced Repetition API",
    lifespan=lifespan,
)

# Include Auth, Sync, Feedback, Schedule & Push Routers
app.include_router(auth_routes.router)
app.include_router(sync_routes.router)
app.include_router(feedback_routes.router)
app.include_router(schedule_routes.router)
app.include_router(push_routes.router)
app.include_router(admin_disk.router)
app.include_router(report_routes.router)

# Enable CORS for frontend with secure origin whitelist + development/production
cors_origins_env = os.getenv("CORS_ORIGINS", "").strip()
allowed_origins = [o.strip() for o in cors_origins_env.split(",") if o.strip()] if cors_origins_env else [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def limit_payload_size(request: Request, call_next):
    # Reject requests with Content-Length > 2MB (2 * 1024 * 1024 bytes)
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > 2 * 1024 * 1024:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Kích thước gói tin quá lớn (vượt quá 2MB)."},
                )
        except ValueError:
            pass
    return await call_next(request)



class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=500, description="Text to pronounce (max 500 chars)")
    voice: Optional[str] = Field("en-GB-SoniaNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust, e.g. -10% or 0%")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Optional override speech key")
    speech_region: Optional[str] = Field(None, description="Optional override speech region")

class EnrichRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=50, description="List of English words to enrich (max 50 words)")
    api_key: Optional[str] = Field(None, description="Optional override API key")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")
    model: Optional[str] = Field(None, description="Model name, e.g. llama-3.3-70b-versatile or zen-default")

class SuggestWordRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=100, description="Word to suggest details for (1-100 chars)")
    api_key: Optional[str] = Field(None, description="Optional override API key")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")

class TranslateExampleRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000, description="English example sentence to translate")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")

class SenseItem(BaseModel):
    id: Optional[str] = Field(None, description="Sense ID")
    pos: Optional[str] = Field(None, description="Part of speech")
    definition: str = Field(..., description="Vietnamese definition")

class SenseExamplesRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=100, description="Target word")
    senses: List[SenseItem] = Field(..., min_length=1, max_length=10, description="List of senses")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")
    api_key: Optional[str] = Field(None, description="Optional override API key")

class ScrapeQuizletRequest(BaseModel):
    url: str = Field(..., min_length=5, description="Quizlet study set URL")

@app.get("/api/health")
async def health():
    return {
        "status": "healthy",
        "azure_configured": bool(config.SPEECH_KEY),
        "opencode_zen_configured": bool(config.OPENCODE_API_KEY),
    }

@app.get("/api/config")
async def get_config():
    return {
        "azure_region": config.SPEECH_REGION,
        "azure_voice": config.SPEECH_VOICE,
        "azure_key_set": bool(config.SPEECH_KEY),
        "opencode_zen_base_url": config.OPENCODE_ZEN_BASE_URL,
        "opencode_key_set": bool(config.OPENCODE_API_KEY),
    }



@app.post("/api/tts")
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
    # Rate limit TRƯỚC cả cache-hit: nghe lại từ cũ cũng tốn lượt (guest 10/phút, user 45/phút,
    # admin miễn). Chặn bot replay 1 từ vô hạn để né limit.
    check_tts_rate_limit(request)
    try:
        service = tts_service
        if req.speech_key or req.speech_region:
            service = TTSService(
                speech_key=req.speech_key or config.SPEECH_KEY,
                speech_region=req.speech_region or config.SPEECH_REGION,
            )

        voice = req.voice or "en-GB-SoniaNeural"
        rate = req.rate or "0%"
        pitch = req.pitch or "0%"

        # Check if file exists in cache first to serve FileResponse (zero Python RAM overhead via kernel sendfile)
        cached_file = service.get_cached_file(text=req.text, voice=voice, rate=rate, pitch=pitch)
        if cached_file:
            return FileResponse(
                path=cached_file,
                media_type="audio/mpeg",
                headers={
                    "X-Audio-Cached": "true",
                    "Cache-Control": "public, max-age=31536000",
                },
            )

        audio_bytes, is_cached = await service.synthesize_speech(
            text=req.text,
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

class PrefetchRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=30, description="List of terms to prefetch audio for (max 30 = 10 cards x 3 strings)")
    voice: Optional[str] = Field("en-GB-SoniaNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Azure Speech API key")
    speech_region: Optional[str] = Field(None, description="Azure Speech Region")

@app.post("/api/tts/prefetch")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="tts_prefetch", bypass_authenticated=True)
async def prefetch_audio(req: PrefetchRequest, request: Request, background_tasks: BackgroundTasks):
    """
    Kích hoạt tải âm thầm toàn bộ file audio vào cache ổ cứng dưới nền.
    Không bắt đăng nhập (giữ trải nghiệm khách), nhưng có rate limit cho MỌI người
    và chặn văn bản quá dài để không lọt lỗ chống đốt tiền Azure.
    """
    for word in req.words:
        if len(word.strip()) > 300:
            raise HTTPException(
                status_code=400,
                detail="Từng từ vựng prefetch không được vượt quá 300 ký tự.",
            )

    target_service = tts_service
    if req.speech_key or req.speech_region:
        target_service = TTSService(
            speech_key=req.speech_key or config.SPEECH_KEY,
            speech_region=req.speech_region or config.SPEECH_REGION,
        )

    background_tasks.add_task(
        target_service.prefetch_words,
        words=req.words,
        voice=req.voice or "en-GB-SoniaNeural",
        rate=req.rate or "0%",
        pitch=req.pitch or "0%",
    )
    return {
        "status": "prefetching_started",
        "word_count": len(req.words),
        "message": "Đang tải âm thầm file âm thanh vào cache ổ cứng",
    }

@app.post("/api/ai/enrich")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="ai_enrich", bypass_authenticated=False)
async def enrich_vocabulary(
    req: EnrichRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    try:
        results = await ai_service.enrich_words(
            words=req.words,
            api_key=req.api_key,
            model=req.model,
            groq_api_key=req.groq_api_key,
        )
        return {"success": True, "cards": results}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/ai/suggest")
@rate_limit(max_requests=30, window_seconds=60, endpoint_name="ai_suggest", bypass_authenticated=True)
async def suggest_word(req: SuggestWordRequest, request: Request):
    try:
        suggestion = await ai_service.suggest_word_details(
            word=req.word,
            groq_api_key=req.groq_api_key,
            api_key=req.api_key,
        )
        return {"success": True, "suggestion": suggestion}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/ai/sense-examples")
@rate_limit(max_requests=30, window_seconds=60, endpoint_name="sense_examples", bypass_authenticated=True)
async def generate_sense_examples_route(req: SenseExamplesRequest, request: Request):
    try:
        senses_dict = [{"id": s.id, "pos": s.pos, "definition": s.definition} for s in req.senses]
        examples = await ai_service.generate_sense_examples(
            word=req.word,
            senses=senses_dict,
            groq_api_key=req.groq_api_key,
            api_key=req.api_key,
        )
        return {"success": True, "examples": examples}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/ai/translate-example")
@rate_limit(max_requests=60, window_seconds=3600, endpoint_name="translate_example", bypass_authenticated=True)
async def translate_example_sentence(req: TranslateExampleRequest, request: Request):
    raw_text = req.text.strip()
    if not raw_text:
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp câu ví dụ cần dịch.")

    # Strip term / POS header if user sent whole card term
    clean_sentence = raw_text
    if "\n" in raw_text:
        lines = [l.strip() for l in raw_text.splitlines() if l.strip()]
        clean_sentence = " ".join(lines[1:]) if len(lines) > 1 else lines[0]

    # Strip any dangling (v), (n) tags
    clean_sentence = re.sub(r"\s*\([^)]*\)", "", clean_sentence).strip()
    if not clean_sentence:
        raise HTTPException(status_code=400, detail="Không tìm thấy câu ví dụ hợp lệ sau khi làm sạch.")

    from services.llm_router import llm_router
    translated = await llm_router.translate_text(
        text=clean_sentence,
        source_lang="en",
        target_lang="vi",
        custom_key=req.groq_api_key
    )

    return {
        "success": True,
        "original_text": clean_sentence,
        "translated_text": translated,
    }

@app.post("/api/scrape-quizlet")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="scrape_quizlet", bypass_authenticated=True)
async def scrape_quizlet(req: ScrapeQuizletRequest, request: Request):
    try:
        from services.import_queue import import_queue_manager
        job_info = await import_queue_manager.enqueue(url=req.url)
        return {"success": True, **job_info}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

class EnqueueImportRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Quizlet set URL")
    folder_id: Optional[str] = Field(None, description="Optional target folder ID")
    auto_ipa: bool = Field(True, description="Whether to automatically generate IPA")

@app.post("/api/import-quizlet/enqueue")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="import_quizlet_enqueue", bypass_authenticated=True)
async def enqueue_quizlet_import(req: EnqueueImportRequest, request: Request):
    try:
        from services.import_queue import import_queue_manager
        job_info = await import_queue_manager.enqueue(
            url=req.url,
            folder_id=req.folder_id,
            auto_ipa=req.auto_ipa,
        )
        return {
            "success": True,
            **job_info,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/import-quizlet/status/{job_id}")
async def get_quizlet_import_status(job_id: str):
    from services.import_queue import import_queue_manager
    status = import_queue_manager.get_status(job_id)
    if not status:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình import này.")
    return {
        "success": True,
        **status,
    }

@app.post("/api/import-quizlet/cancel/{job_id}")
async def cancel_quizlet_import(job_id: str):
    from services.import_queue import import_queue_manager
    cancelled = await import_queue_manager.cancel(job_id)
    return {
        "success": cancelled,
        "message": "Đã hủy tiến trình thành công." if cancelled else "Không thể hủy (tiến trình đã bắt đầu hoặc đã hoàn thành).",
    }

class PhoneticsBatchRequest(BaseModel):
    terms: List[str] = Field(..., description="List of terms to get IPA transcription for")

@app.post("/api/phonetics/batch")
async def get_phonetics_batch(req: PhoneticsBatchRequest):
    if len(req.terms) > 50:
        raise HTTPException(status_code=400, detail="Tối đa 50 từ mỗi lần tra phiên âm.")
    return {"success": True, "phonetics": get_batch_ipa(req.terms)}

@app.get("/api/phonetics")
async def get_single_phonetic(word: str):
    return {"word": word, "ipa": get_word_ipa(word)}

from services.sheet_service import parse_google_sheet_url

class ParseGoogleSheetRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Google Sheet public URL")

@app.post("/api/parse-google-sheet")
async def parse_google_sheet(req: ParseGoogleSheetRequest):
    try:
        data = await parse_google_sheet_url(req.url)
        return data
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# Gộp landing + app thành 1 web: GET / trả landing, app SPA phục vụ tại /home
# (/app cũ redirect sang /home để tương thích link cũ)
frontend_dist = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "dist")
if os.path.isdir(frontend_dist):
    @app.get("/")
    async def serve_landing():
        landing = os.path.join(frontend_dist, "landing-quizfast-public.html")
        if os.path.isfile(landing):
            return FileResponse(landing, media_type="text/html")
        return FileResponse(os.path.join(frontend_dist, "index.html"), media_type="text/html")

    @app.get("/landing-quizfast-public.html")
    async def hide_landing_file():
        # Ẩn URL file .html thô: trang chủ duy nhất là /, app là /home
        return RedirectResponse(url="/", status_code=301)

    @app.get("/home")
    @app.get("/app")
    async def serve_spa_root():
        return FileResponse(os.path.join(frontend_dist, "index.html"), media_type="text/html")

    @app.get("/home/{full_path:path}")
    async def serve_spa_fallback(full_path: str):
        candidate = os.path.normpath(os.path.join(frontend_dist, full_path))
        if full_path and candidate.startswith(frontend_dist) and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(frontend_dist, "index.html"), media_type="text/html")

    @app.get("/app/{full_path:path}")
    async def redirect_legacy_app(full_path: str):
        return RedirectResponse(url=f"/home/{full_path}", status_code=307)

    @app.get("/og-cover.png")
    async def serve_og_cover():
        path = os.path.join(frontend_dist, "og-cover.png")
        if not os.path.isfile(path):
            path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "public", "og-cover.png")
        if os.path.isfile(path):
            return FileResponse(
                path,
                media_type="image/png",
                headers={
                    "Cache-Control": "public, max-age=86400",
                    "Access-Control-Allow-Origin": "*",
                }
            )
        return Response(status_code=404)

    @app.get("/favicon.ico")
    async def serve_favicon():
        path = os.path.join(frontend_dist, "favicon.ico")
        if not os.path.isfile(path):
            path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "public", "favicon.ico")
        if os.path.isfile(path):
            return FileResponse(path, media_type="image/x-icon", headers={"Cache-Control": "no-cache, must-revalidate"})
        return Response(status_code=404)

    app.mount("/home", StaticFiles(directory=frontend_dist, html=True), name="home")

    # Static còn lại ở root cho landing/crawler/PWA (audio demo, og-cover, fonts,
    # sw.js, manifest...). Đặt CUỐI để không nuốt /api/*, /home/* và GET / ở trên.
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="static")


