import os
import secrets
import asyncio
from datetime import datetime, timezone, timedelta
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
                if not config.is_production:
                    print(
                        "🔐 [Seed] Biến ADMIN_INITIAL_PASSWORD chưa được đặt — đã tạo mật khẩu ngẫu nhiên cho admin. "
                        f"Mật khẩu khởi tạo (in ra 1 lần, hãy lưu lại và đăng nhập đổi ngay): {initial_password}"
                    )
                else:
                    logger.warning(
                        "⚠️ [Seed] ADMIN_INITIAL_PASSWORD chưa được đặt trên production! "
                        "Tài khoản admin đã được tạo với mật khẩu ngẫu nhiên bảo mật (không in ra log)."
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
            if not config.is_production:
                print("👑 [Seed] Tài khoản Quản trị viên 'admin' đã được khởi tạo thành công.")
            else:
                logger.info("👑 [Seed] Tài khoản Quản trị viên 'admin' đã được khởi tạo thành công.")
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

MAX_TOTAL_DAILY_REMINDERS = 6

def _has_sent_slot_today(user: User, today_str: str, hhmm: str) -> bool:
    """Kiểm tra xem khung giờ hhmm hôm nay đã được gửi thông báo cho user chưa (tối đa 6 lần/ngày: 3 cố định + 3 tùy chỉnh)."""
    raw_slots = getattr(user, "last_reminder_sent_slots", None)
    if raw_slots and isinstance(raw_slots, str) and raw_slots.startswith(f"{today_str}|"):
        sent_list = [s.strip() for s in raw_slots.split("|", 1)[1].split(",") if s.strip()]
        if len(sent_list) >= MAX_TOTAL_DAILY_REMINDERS or hhmm in sent_list:
            return True
        return False
    if user.last_reminder_sent_date == today_str and not raw_slots:
        return True
    return False


def _record_sent_slot_today(user: User, today_str: str, hhmm: str) -> None:
    """Ghi nhận khung giờ hhmm đã được gửi thành công trong ngày today_str (tối đa 6 lần)."""
    user.last_reminder_sent_date = today_str
    raw_slots = getattr(user, "last_reminder_sent_slots", None)
    sent_list = []
    if raw_slots and isinstance(raw_slots, str) and raw_slots.startswith(f"{today_str}|"):
        sent_list = [s.strip() for s in raw_slots.split("|", 1)[1].split(",") if s.strip()]
    if hhmm not in sent_list:
        sent_list.append(hhmm)
    sent_list = sorted(sent_list)[:MAX_TOTAL_DAILY_REMINDERS]
    user.last_reminder_sent_slots = f"{today_str}|{','.join(sent_list)}"


def _due_reminder_tick_sync(now=None):
    """
    Một lượt quét nhắc ôn tập (sync, blocking) — CHỈ được gọi qua asyncio.to_thread.
    Quét user có reminder_time / reminder_times trùng phút hiện tại (UTC+7) hoặc đúng khung giờ cố định hệ thống,
    gom truy vấn StudySet & PushSubscription theo batch (WHERE user_id IN (...)) chống N+1 query.
    Hỗ trợ 3 khung giờ cố định của hệ thống + tối đa 3 khung giờ riêng của user (tổng cộng tối đa 6 lần/ngày).
    """
    from collections import defaultdict
    from database import SessionLocal
    from models import User, StudySet, PushSubscription, UserActivityLog
    from routes.push_routes import (
        send_web_push,
        build_daily_due_notification_payload,
        select_reminder_candidates,
    )

    vn_now = now or datetime.now(timezone(timedelta(hours=7)))
    now_time_str = vn_now.strftime("%H:%M")
    today_str = vn_now.strftime("%Y-%m-%d")
    vn_hour = vn_now.hour

    db = SessionLocal()
    try:
        users = select_reminder_candidates(db, now_time_str)
        if not users:
            return

        user_ids = [u.id for u in users]
        sets_by_user = defaultdict(list)
        for uid, s_title, cards_raw in db.query(StudySet.user_id, StudySet.title, StudySet.cards).filter(StudySet.user_id.in_(user_ids)).all():
            sets_by_user[uid].append((s_title, cards_raw))

        studied_today_by_user = defaultdict(int)
        for uid, c_studied, rev_cnt in (
            db.query(UserActivityLog.user_id, UserActivityLog.cards_studied, UserActivityLog.reviews_count)
            .filter(UserActivityLog.user_id.in_(user_ids), UserActivityLog.activity_date == today_str)
            .all()
        ):
            studied_today_by_user[uid] += int(c_studied or rev_cnt or 0)

        subs_by_user = defaultdict(list)
        for sub in db.query(PushSubscription).filter(PushSubscription.user_id.in_(user_ids)).all():
            subs_by_user[sub.user_id].append(sub)

        expired_sub_ids = []

        for u in users:
            try:
                if _has_sent_slot_today(u, today_str, now_time_str):
                    continue

                user_subs = subs_by_user.get(u.id, [])
                if not user_subs:
                    continue

                raw_slots = getattr(u, "last_reminder_sent_slots", None)
                sent_slots = []
                if raw_slots and isinstance(raw_slots, str) and raw_slots.startswith(f"{today_str}|"):
                    sent_slots = [s.strip() for s in raw_slots.split("|", 1)[1].split(",") if s.strip()]
                slot_order = len(sent_slots) + 1

                payload = build_daily_due_notification_payload(
                    sets_by_user.get(u.id, []),
                    today_str=today_str,
                    vn_hour=vn_hour,
                    user_id=u.id,
                    studied_today_extra=studied_today_by_user.get(u.id, 0),
                    now_time_str=now_time_str,
                    slot_order=slot_order,
                )

                if payload is not None:
                    user_sent = False
                    for s in user_subs:
                        sub_info = {
                            "endpoint": s.endpoint,
                            "keys": {
                                "p256dh": s.p256dh,
                                "auth": s.auth,
                            }
                        }
                        status = send_web_push(sub_info, payload)
                        if status == "ok" or status is True:
                            user_sent = True
                        elif status == "expired":
                            expired_sub_ids.append(s.id)

                    if user_sent:
                        _record_sent_slot_today(u, today_str, now_time_str)
                        db.commit()
            except Exception as err:
                db.rollback()
                logger.exception(f"Lỗi gửi nhắc học cho user {u.id}: {err}")

        if expired_sub_ids:
            try:
                db.query(PushSubscription).filter(PushSubscription.id.in_(expired_sub_ids)).delete(synchronize_session=False)
                db.commit()
            except Exception as e:
                logger.warning(f"Lỗi dọn dẹp subscription hết hạn: {e}")
    finally:
        db.close()


async def run_due_reminder_tick(now=None) -> None:
    """Chạy một lượt quét trong threadpool — DB sync + HTTP push không được chặn event loop."""
    await asyncio.to_thread(_due_reminder_tick_sync, now)


async def periodic_due_reminders_worker():
    """
    Background worker: căn nhịp giây 0 của phút kế tiếp, gọi run_due_reminder_tick.
    Chống trôi giây, chống nhảy cóc phút, và ghi nhớ last_minute tránh quét trùng.
    """
    last_minute = None
    while True:
        try:
            now = datetime.now(timezone(timedelta(hours=7)))
            # Tính thời gian ngủ tới giây :00 của phút kế tiếp
            nxt = (now + timedelta(minutes=1)).replace(second=0, microsecond=0)
            sleep_secs = max(1.0, (nxt - now).total_seconds())
            await asyncio.sleep(sleep_secs)

            now = datetime.now(timezone(timedelta(hours=7)))
            minute_key = now.strftime("%Y-%m-%d %H:%M")
            if minute_key == last_minute:
                continue
            last_minute = minute_key

            await run_due_reminder_tick(now)
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.exception(f"Lỗi trong vòng lặp periodic_due_reminders_worker: {e}")
            await asyncio.sleep(5)

def wipe_google_test_accounts():
    """
    Dọn dẹp toàn bộ dữ liệu học phần và các tài khoản Google test trên database.
    - Chạy 1 lần duy nhất khi deploy bản fix này (được đánh dấu qua bảng system_migrations).
    - Tài khoản Admin (calonnuotcabe1010@gmail.com): Giữ nguyên User record và quyền admin,
      nhưng xóa sạch StudySet, Folder, DeletedSet, DeletedFolder, UserActivityLog
      để tài khoản trở về trạng thái trống (0 decks) cho kiểm thử đồng bộ.
    - Các tài khoản Google test khác (role != 'admin'):
      Xóa toàn bộ StudySet, Folder, DeletedSet, DeletedFolder, UserActivityLog,
      PushSubscription, Feedback và xóa luôn User record để tài khoản hoàn toàn mới.
    """
    from database import SessionLocal
    from models import (
        User, StudySet, Folder, DeletedSet, DeletedFolder,
        UserActivityLog, PushSubscription, Feedback, UsedApprovalToken
    )
    from sqlalchemy import text
    db = SessionLocal()
    try:
        db.execute(text("""
            CREATE TABLE IF NOT EXISTS system_migrations (
                name VARCHAR(100) PRIMARY KEY,
                applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """))
        db.commit()

        res = db.execute(text("SELECT name FROM system_migrations WHERE name = 'wipe_google_test_20261107'")).first()
        if res:
            return

        google_users = db.query(User).filter(
            (User.auth_provider == "google") |
            (User.google_sub.isnot(None)) |
            (User.email.like("%@gmail.com"))
        ).all()

        cleaned_count = 0
        deleted_user_count = 0

        for u in google_users:
            db.query(StudySet).filter(StudySet.user_id == u.id).delete(synchronize_session=False)
            db.query(Folder).filter(Folder.user_id == u.id).delete(synchronize_session=False)
            db.query(DeletedSet).filter(DeletedSet.user_id == u.id).delete(synchronize_session=False)
            db.query(DeletedFolder).filter(DeletedFolder.user_id == u.id).delete(synchronize_session=False)
            db.query(UserActivityLog).filter(UserActivityLog.user_id == u.id).delete(synchronize_session=False)
            db.query(PushSubscription).filter(PushSubscription.user_id == u.id).delete(synchronize_session=False)
            db.query(Feedback).filter(Feedback.user_id == u.id).delete(synchronize_session=False)
            db.query(UsedApprovalToken).filter(UsedApprovalToken.user_id == u.id).delete(synchronize_session=False)
            cleaned_count += 1

            is_admin = u.role == "admin" or (u.email or "").lower() == "calonnuotcabe1010@gmail.com"
            if not is_admin:
                db.delete(u)
                deleted_user_count += 1

        db.execute(text("INSERT INTO system_migrations (name) VALUES ('wipe_google_test_20261107')"))
        db.commit()
        info = f"🧹 [Cleanup] Đã dọn dẹp dữ liệu {cleaned_count} tài khoản Google (đã xóa trắng {deleted_user_count} tài khoản test phụ)."
        logger.info(info)
        print(info)
    except Exception as e:
        db.rollback()
        logger.warning(f"⚠️ [Cleanup] Lỗi khi dọn dẹp Google test accounts: {e}")
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    from database import ensure_durable_storage
    ensure_durable_storage()
    check_audio_cache_telemetry()
    Base.metadata.create_all(bind=engine)
    try:
        from database import ensure_composite_pk, apply_schema_migrations
        ensure_composite_pk()
        apply_schema_migrations()
    except Exception as e:
        logger.warning(f"Lỗi khi chạy migration lúc khởi động: {e}")
    seed_admin_user()
    try:
        wipe_google_test_accounts()
    except Exception as e:
        logger.warning(f"Lỗi khi chạy wipe_google_test_accounts: {e}")
    try:
        from services.quizlet_scraper import normalize_all_cached_and_saved_sets
        normalize_all_cached_and_saved_sets()
    except Exception as e:
        print(f"Lỗi chuẩn hóa dữ liệu khi khởi động: {e}")
    reminders_task = asyncio.create_task(periodic_due_reminders_worker())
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
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

@app.middleware("http")
async def limit_payload_size(request: Request, call_next):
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

@app.middleware("http")
async def add_security_and_isolation_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
    response.headers["Cross-Origin-Embedder-Policy"] = "credentialless"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response

@app.get("/api/health")
async def health():
    return {
        "status": "healthy",
        "azure_configured": bool(config.SPEECH_KEY),
        "opencode_zen_configured": bool(config.OPENCODE_API_KEY),
    }

@app.get("/api/config")
async def get_config():
    # M4: chỉ trả boolean flags, KHÔNG lộ URL/region (giảm reconnaissance surface).
    return {
        "azure_key_set": bool(config.SPEECH_KEY),
        "opencode_key_set": bool(config.OPENCODE_API_KEY),
    }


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
        return RedirectResponse(url="/", status_code=301)

    @app.get("/home")
    @app.get("/app")
    async def serve_spa_root():
        return FileResponse(os.path.join(frontend_dist, "index.html"), media_type="text/html")

    @app.get("/home/{full_path:path}")
    async def serve_spa_fallback(full_path: str):
        candidate = os.path.normpath(os.path.join(frontend_dist, full_path))
        abs_dist = os.path.abspath(frontend_dist)
        abs_cand = os.path.abspath(candidate)
        if full_path and os.path.commonpath([abs_dist, abs_cand]) == abs_dist and os.path.isfile(abs_cand):
            return FileResponse(abs_cand)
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
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="static")
