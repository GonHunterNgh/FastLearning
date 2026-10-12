import os
import secrets
import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Response, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

import logging
from pathlib import Path
from typing import Optional, Union, Dict, Any

import config
from database import engine, Base, SessionLocal
from models import User
from auth import hash_password
from routes import (
    auth_routes,
    sync_routes,
    feedback_routes,
    schedule_routes,
    push_routes,
    admin_disk,
    report_routes,
    tts_routes,
    ai_routes,
    import_routes,
    render_routes,
)
from routes.tts_routes import tts_service
from routes.ai_routes import ai_service
from services.tts_service import aclose_shared_http_client

logger = logging.getLogger("quizfast.startup")

def check_audio_cache_telemetry(target_dir: Optional[Union[str, Path]] = None) -> Dict[str, Any]:
    """
    Kiểm tra số lượng file mp3 trong audio cache khi server khởi động.
    Ghi log info/warning về trạng thái cache để chủ động phòng tránh rủi ro
    mất ephemeral disk trên Render free tier làm nghẽn quota Azure TTS.
    """
    target = Path(target_dir) if target_dir is not None else getattr(config, "AUDIO_CACHE_DIR", None)
    audio_count = 0
    dir_exists = False

    if target:
        path = Path(target)
        if path.exists() and path.is_dir():
            dir_exists = True
            try:
                audio_count = sum(1 for f in path.iterdir() if f.is_file() and f.suffix.lower() == ".mp3")
            except Exception as e:
                logger.warning(f"⚠️ [Startup Cache] Lỗi khi quét thư mục audio cache '{path}': {e}")
        else:
            dir_exists = False

    info_msg = (
        f"🎙️ [Startup Cache] Thư mục audio cache: '{target}' (tồn tại={dir_exists}) "
        f"— Đang lưu trữ {audio_count} file MP3."
    )
    logger.info(info_msg)
    print(info_msg)

    if audio_count < 10:
        warning_msg = (
            f"⚠️ [Startup Cache Cảnh Báo] Số lượng file audio cache hiện tại rất thấp ({audio_count} < 10 file). "
            f"Trên môi trường ephemeral như Render Free Tier, mỗi lần reboot đĩa cục bộ có thể bị xoá trắng. "
            f"Khuyến nghị: Chạy 'python backend/tools/warm_audio_cache.py' để pre-cache âm thanh, "
            f"tránh nghẽn quota Azure TTS và giảm độ trễ khi có 50+ người học truy cập đồng thời."
        )
        logger.warning(warning_msg)
        print(warning_msg)

    return {
        "cache_dir": str(target) if target else None,
        "exists": dir_exists,
        "count": audio_count,
        "warning": audio_count < 10,
    }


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
    # 0.1. Kiểm tra telemetry audio cache & cảnh báo cold-start trên Render ephemeral storage
    check_audio_cache_telemetry()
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
    try:
        from services.quizlet_scraper import normalize_all_cached_and_saved_sets
        normalize_all_cached_and_saved_sets()
    except Exception as e:
        print(f"Lỗi chuẩn hóa dữ liệu khi khởi động: {e}")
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

# Include Routers
app.include_router(auth_routes.router)
app.include_router(sync_routes.router)
app.include_router(feedback_routes.router)
app.include_router(schedule_routes.router)
app.include_router(push_routes.router)
app.include_router(admin_disk.router)
app.include_router(report_routes.router)
app.include_router(tts_routes.router)
app.include_router(ai_routes.router)
app.include_router(import_routes.router)
app.include_router(render_routes.router)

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


