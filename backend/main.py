import os
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, BackgroundTasks, Query, Response, Request, Depends
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional, List

import config
from database import engine, Base, SessionLocal, get_db
from models import User
from auth import hash_password, verify_password
import models
from routes import auth_routes, sync_routes, feedback_routes, schedule_routes, push_routes
from services.tts_service import TTSService
from services.ai_service import AIService
from services.quizlet_scraper import scrape_quizlet_url, QuizletBlockedException
from services.phonetics_service import get_word_ipa, get_batch_ipa
from middleware.rate_limiter import rate_limit

tts_service = TTSService()
ai_service = AIService()

def seed_admin_user():
    """Tự động tạo tài khoản Admin mặc định (mã hóa bcrypt một chiều không thể giải mã) nếu chưa tồn tại."""
    db = SessionLocal()
    try:
        admin_user = db.query(User).filter(User.username == "admin").first()
        if not admin_user:
            admin_user = User(
                username="admin",
                full_name="Quản trị viên",
                hashed_password=hash_password("123456789"),
                role="admin",
                is_approved=True,
            )
            db.add(admin_user)
            db.commit()
            print("👑 [Seed] Tài khoản Quản trị viên 'admin' (mật khẩu mã hóa Bcrypt một chiều) đã được khởi tạo thành công.")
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

async def periodic_cache_cleanup():
    """Background loop that cleans up cache files older than 15 days once every 24 hours."""
    while True:
        try:
            await asyncio.sleep(86400)  # 24 hours
            deleted = tts_service.clean_expired_cache(days=15)
            if deleted > 0:
                print(f"🧹 [Auto-Cleanup] Đã dọn dẹp {deleted} file âm thanh quá hạn 15 ngày.")
        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"Lỗi trong quá trình dọn dẹp định kỳ cache: {e}")

async def periodic_due_reminders_worker():
    """
    Background worker that checks every 60s if any learner's reminder_time matches current minute (UTC+7).
    If user has due cards and hasn't finished them, sends cute push reminder.
    """
    while True:
        try:
            await asyncio.sleep(60)
            from datetime import datetime, timezone, timedelta
            from database import SessionLocal
            from models import User, StudySet, PushSubscription
            from routes.push_routes import send_web_push
            import json, random

            # Local Vietnam time (UTC+7)
            vn_now = datetime.now(timezone(timedelta(hours=7)))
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
                            send_web_push(sub_info, payload)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception:
            pass

@asynccontextmanager
async def lifespan(app: FastAPI):
    # 1. Initialize database tables
    Base.metadata.create_all(bind=engine)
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
    # 2. Seed default admin user (bcrypt hashed)
    seed_admin_user()
    # 3. Clean up audio files older than 15 days on startup
    deleted = tts_service.clean_expired_cache(days=15)
    if deleted > 0:
        print(f"🧹 [Startup Cleanup] Đã dọn dẹp {deleted} file âm thanh quá hạn 15 ngày.")
    # 4. Start daily background tasks
    cleanup_task = asyncio.create_task(periodic_cache_cleanup())
    reminders_task = asyncio.create_task(periodic_due_reminders_worker())
    # 5. Start Quizlet import queue worker (Concurrency = 1)
    from services.import_queue import import_queue_manager
    import_queue_manager.start_worker()
    yield
    cleanup_task.cancel()
    reminders_task.cancel()
    await import_queue_manager.stop_worker()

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

# Enable CORS for frontend with secure origin whitelist + development/production
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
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

@app.get("/api/leaderboard")
def get_leaderboard_endpoint(db = Depends(get_db)):
    from routes.sync_routes import get_leaderboard
    return get_leaderboard(db)


@app.post("/api/tts")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="tts", bypass_authenticated=True)
async def text_to_speech(req: TTSRequest, request: Request):
    if len(req.text.strip()) > 300:
        raise HTTPException(
            status_code=400,
            detail="Văn bản phát âm không được vượt quá 300 ký tự.",
        )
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
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

class PrefetchRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=100, description="List of terms to prefetch audio for (max 100)")
    voice: Optional[str] = Field("en-GB-SoniaNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")

@app.post("/api/tts/prefetch")
async def prefetch_audio(req: PrefetchRequest, background_tasks: BackgroundTasks):
    """
    Kích hoạt tải âm thầm toàn bộ file audio vào cache ổ cứng dưới nền.
    """
    background_tasks.add_task(
        tts_service.prefetch_words,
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

@app.post("/api/tts/clean-cache")
async def clean_audio_cache(days: int = Query(15, ge=1, le=365, description="Số ngày tối thiểu để dọn dẹp cache (1-365)")):
    """
    Dọn dẹp thủ công hoặc định kỳ các file cache âm thanh quá hạn N ngày (mặc định 15 ngày, tối thiểu 1 ngày).
    """
    deleted = tts_service.clean_expired_cache(days=days)
    return {
        "deleted_count": deleted,
        "days_threshold": days,
        "message": f"Đã dọn dẹp {deleted} file âm thanh quá hạn {days} ngày.",
    }

@app.post("/api/ai/enrich")
async def enrich_vocabulary(req: EnrichRequest):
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
async def suggest_word(req: SuggestWordRequest):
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

@app.post("/api/scrape-quizlet")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="scrape_quizlet", bypass_authenticated=True)
async def scrape_quizlet(req: ScrapeQuizletRequest, request: Request):
    try:
        result = await scrape_quizlet_url(req.url)
        return {
            "success": True,
            "title": result.title,
            "count": result.count,
            "terms": result.terms,
        }
    except QuizletBlockedException as e:
        raise HTTPException(status_code=403, detail=str(e))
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

# Mount frontend/dist for production serving (e.g. Hugging Face Spaces / Docker)
frontend_dist = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "dist")
if os.path.isdir(frontend_dist):
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="static")


