import asyncio
import logging
import os
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import config
from auth import hash_password
from database import SessionLocal
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from middleware.payload_limiter import PayloadSizeLimitMiddleware
from models import User
from routes import (
    admin_disk,
    ai_routes,
    auth_routes,
    dictionary_routes,
    extension_routes,
    feedback_routes,
    import_routes,
    library_routes,
    pronunciation_routes,
    push_routes,
    render_routes,
    report_routes,
    schedule_routes,
    sync_routes,
    tts_routes,
)
from routes.ai_routes import ai_service  # noqa: F401
from routes.tts_routes import tts_service  # noqa: F401
from services.content_security_policy import get_content_security_policy
from services.tts_service import aclose_shared_http_client
from starlette.datastructures import MutableHeaders

logger = logging.getLogger("quizfast.startup")

_startup_health_state: dict[str, Any] = {
    "seed_status": "pending",
    "seed_error": None,
}

def check_audio_cache_telemetry(target_dir: str | Path | None = None) -> dict[str, Any]:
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
    """Tự động tạo tài khoản Admin mặc định nếu chưa có quản trị viên nào và không bị trùng username 'admin'.
    Tuyệt đối không thay đổi quyền (role) hoặc trạng thái phê duyệt (is_approved) của bất kỳ tài khoản nào đã tồn tại.
    """
    db = SessionLocal()
    try:
        # 1. Kiểm tra xem hệ thống đã có tài khoản Quản trị viên nào chưa
        has_existing_admin = db.query(User.id).filter(User.role == "admin").first() is not None
        if has_existing_admin:
            return

        # 2. Kiểm tra xem có tài khoản nào đã chiếm username 'admin' chưa (collision)
        has_username_collision = db.query(User.id).filter(User.username == "admin").first() is not None
        if has_username_collision:
            logger.warning("⚠️ [Seed] Username 'admin' đã tồn tại nhưng không có quyền admin; giữ nguyên và không nâng quyền.")
            return

        # 3. Chỉ khởi tạo bootstrap admin khi hệ thống chưa có admin và không bị trùng username 'admin'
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
    from models import PushSubscription, StudySet, UserActivityLog
    from routes.push_routes import (
        build_daily_due_notification_payload,
        select_reminder_candidates,
        send_web_push,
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

        # Include enrolled built-in Library sets deduplicated by lemma_id per user
        # Tie-break representative set: enrolled_at DESC, set_id ASC
        try:
            from models import (
                LibrarySet,
                LibrarySetItem,
                UserLemmaProgress,
                UserLibraryEnrollment,
                WordBankLemma,
            )
            lib_rows = (
                db.query(
                    UserLibraryEnrollment.user_id,
                    LibrarySet.id,
                    LibrarySet.title,
                    WordBankLemma.lemma_id,
                    WordBankLemma.word,
                    WordBankLemma.pos,
                    UserLemmaProgress.stage,
                    UserLemmaProgress.state,
                    UserLemmaProgress.due_date,
                    UserLemmaProgress.last_reviewed_date,
                )
                .join(LibrarySet, LibrarySet.id == UserLibraryEnrollment.set_id)
                .join(LibrarySetItem, LibrarySetItem.set_id == LibrarySet.id)
                .join(WordBankLemma, WordBankLemma.lemma_id == LibrarySetItem.lemma_id)
                .outerjoin(
                    UserLemmaProgress,
                    (UserLemmaProgress.user_id == UserLibraryEnrollment.user_id)
                    & (UserLemmaProgress.lemma_id == WordBankLemma.lemma_id),
                )
                .filter(
                    UserLibraryEnrollment.user_id.in_(user_ids),
                    LibrarySet.is_published == True,
                    WordBankLemma.status == "published",
                )
                .order_by(
                    UserLibraryEnrollment.user_id.asc(),
                    UserLibraryEnrollment.enrolled_at.desc(),
                    LibrarySet.id.asc(),
                    LibrarySetItem.position.asc(),
                )
                .all()
            )
            seen_lemmas_by_user = defaultdict(set)
            lib_cards_by_user_set = defaultdict(lambda: defaultdict(list))
            for uid, _sid, stitle, lid, word, pos, stage, state, due_date, last_rev in lib_rows:
                if lid in seen_lemmas_by_user[uid]:
                    continue
                seen_lemmas_by_user[uid].add(lid)
                lib_cards_by_user_set[uid][stitle].append({
                    "term": f"{word} ({pos})" if pos else word,
                    "srs": {
                        "stage": int(stage or 0),
                        "state": state or ("new" if not stage else ("mastered" if stage >= 5 else "learning")),
                        "dueDate": due_date,
                        "lastReviewedDate": last_rev,
                    },
                })
            for uid, title_map in lib_cards_by_user_set.items():
                for stitle, synth_cards in title_map.items():
                    sets_by_user[uid].append((stitle, synth_cards))
        except Exception as lib_err:
            logger.warning("Non-fatal library due reminder query error: %s", lib_err)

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
                db.rollback()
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

async def _run_startup_normalization() -> None:
    try:
        from services.quizlet_scraper import normalize_all_cached_and_saved_sets
        await asyncio.to_thread(normalize_all_cached_and_saved_sets)
    except asyncio.CancelledError:
        pass
    except Exception as e:
        print(f"Lỗi chuẩn hóa dữ liệu khi khởi động: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    from database import ensure_durable_storage
    ensure_durable_storage()
    check_audio_cache_telemetry()
    from database import initialize_database
    initialize_database()
    seed_admin_user()
    try:
        from database import engine, schema_initialization_lock
        from tools.vocab_pipeline.seed_library import seed_library_if_needed
        with schema_initialization_lock(engine):
            _seed_db = SessionLocal()
            try:
                seed_res = seed_library_if_needed(_seed_db)
                _startup_health_state["seed_status"] = "skipped" if seed_res is None else "ok"
                _startup_health_state["seed_error"] = None
            finally:
                _seed_db.close()
    except Exception as _seed_err:
        _startup_health_state["seed_status"] = "error"
        _startup_health_state["seed_error"] = type(_seed_err).__name__
        logger.warning("Non-fatal library seed check error: %s", _seed_err)
    from services.quizlet_scraper import _normalize_stop_event
    _normalize_stop_event.clear()
    normalize_task = asyncio.create_task(_run_startup_normalization())
    reminders_task = asyncio.create_task(periodic_due_reminders_worker())
    from services.import_queue import import_queue_manager
    import_queue_manager.start_worker()
    yield
    # Signal cooperative exit first and give the worker thread up to 2s to finish
    # its current short transaction BEFORE cancelling the asyncio wrapper.
    # (A thread blocked on external I/O past 2s cannot be forcibly killed by Python.)
    _normalize_stop_event.set()
    _, pending_norm = await asyncio.wait({normalize_task}, timeout=2.0)
    if pending_norm:
        normalize_task.cancel()
        await asyncio.gather(normalize_task, return_exceptions=True)
    reminders_task.cancel()
    await asyncio.gather(reminders_task, return_exceptions=True)
    await import_queue_manager.stop_worker()
    await aclose_shared_http_client()

def create_fastapi_app(is_production: bool | None = None) -> FastAPI:
    prod_flag = config.is_production if is_production is None else bool(is_production)
    return FastAPI(
        title="QuizFast Spaced Repetition API",
        lifespan=lifespan,
        docs_url=None if prod_flag else "/docs",
        redoc_url=None if prod_flag else "/redoc",
        openapi_url=None if prod_flag else "/openapi.json",
    )


app = create_fastapi_app()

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
app.include_router(extension_routes.router)
app.include_router(library_routes.router)
app.include_router(dictionary_routes.router)
app.include_router(pronunciation_routes.router)

cors_origins_env = os.getenv("CORS_ORIGINS", "").strip()
allowed_origins = [o.strip() for o in cors_origins_env.split(",") if o.strip()] if cors_origins_env else [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
]

class SecurityAndIsolationHeadersMiddleware:
    """Pure ASGI middleware injecting security & cross-origin isolation headers."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        forwarded_proto = ""
        for name, value in scope.get("headers", ()):
            if name.lower() == b"x-forwarded-proto":
                forwarded_proto = value.decode("latin1").split(",", 1)[0].strip().lower()
                break
        is_https = scope.get("scheme") == "https" or forwarded_proto == "https"

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if is_https:
                    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
                headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
                headers["Cross-Origin-Embedder-Policy"] = "credentialless"
                headers["X-Frame-Options"] = "SAMEORIGIN"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                headers["Content-Security-Policy"] = get_content_security_policy()
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.add_middleware(SecurityAndIsolationHeadersMiddleware)

# Registered last so PayloadSizeLimitMiddleware is outermost.
# This ensures early 413 rejections and premature disconnects do not pass into
# inner middleware or route handlers.
app.add_middleware(PayloadSizeLimitMiddleware, max_bytes=2 * 1024 * 1024)

@app.get("/api/health")
async def health(deep: bool = False):
    if not deep:
        return {
            "status": "healthy",
        }

    def _probe_deep():
        from models import LibrarySet, WordBankLemma
        from sqlalchemy import func, text

        db = SessionLocal()
        try:
            db.execute(text("SELECT 1")).scalar()
            lemma_count = int(db.query(func.count(WordBankLemma.lemma_id)).scalar() or 0)
            set_count = int(db.query(func.count(LibrarySet.id)).scalar() or 0)
            return True, lemma_count, set_count, None
        except Exception as exc:
            return False, 0, 0, type(exc).__name__
        finally:
            db.close()

    db_ok, lemma_count, set_count, db_err = await asyncio.to_thread(_probe_deep)
    seed_status = _startup_health_state["seed_status"]
    seed_ok = seed_status != "error"
    payload: dict[str, Any] = {
        "status": "healthy" if (db_ok and seed_ok) else "degraded",
        "db": {"ok": db_ok, **({"error": db_err} if db_err else {})},
        "library_seed": {
            "status": seed_status,
            "ok": seed_ok,
            "lemmas": lemma_count,
            "sets": set_count,
            **({"error": _startup_health_state["seed_error"]} if _startup_health_state["seed_error"] else {}),
        },
    }
    if not db_ok:
        return JSONResponse(content=payload, status_code=503)
    return payload

@app.get("/api/config")
async def get_config():
    # M4: chỉ trả boolean flags, KHÔNG lộ URL/region (giảm reconnaissance surface).
    return {
        "azure_key_set": bool(config.SPEECH_KEY),
        "opencode_key_set": bool(config.OPENCODE_API_KEY),
        "library_enabled": bool(config.LIBRARY_ENABLED),
    }


frontend_dist = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "dist")
frontend_public = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "public")

@app.get("/sitemap.xml")
async def serve_sitemap():
    path = os.path.join(frontend_dist, "sitemap.xml") if os.path.isdir(frontend_dist) else None
    if not path or not os.path.isfile(path):
        path = os.path.join(frontend_public, "sitemap.xml")
    if os.path.isfile(path):
        return FileResponse(path, media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"})
    return Response(status_code=404)

@app.get("/robots.txt")
async def serve_robots():
    path = os.path.join(frontend_dist, "robots.txt") if os.path.isdir(frontend_dist) else None
    if not path or not os.path.isfile(path):
        path = os.path.join(frontend_public, "robots.txt")
    if os.path.isfile(path):
        return FileResponse(path, media_type="text/plain", headers={"Cache-Control": "public, max-age=3600"})
    return Response(status_code=404)

@app.get("/.well-known/security.txt")
async def serve_security_txt():
    path = os.path.join(frontend_dist, ".well-known", "security.txt") if os.path.isdir(frontend_dist) else None
    if not path or not os.path.isfile(path):
        path = os.path.join(frontend_public, ".well-known", "security.txt")
    if os.path.isfile(path):
        return FileResponse(path, media_type="text/plain; charset=utf-8", headers={"Cache-Control": "public, max-age=3600"})
    return Response(status_code=404)

def _resolve_legal_html(filename: str) -> str | None:
    for base in (frontend_public, frontend_dist):
        if base and os.path.isdir(base):
            candidate = os.path.join(base, filename)
            if os.path.isfile(candidate):
                return candidate
    return None

@app.get("/privacy")
@app.get("/privacy.html")
@app.get("/chinh-sach-bao-mat")
async def serve_privacy_policy():
    path = _resolve_legal_html("privacy.html")
    if path:
        return FileResponse(path, media_type="text/html; charset=utf-8", headers={"Cache-Control": "public, max-age=300"})
    return Response(status_code=404)

@app.get("/terms")
@app.get("/terms.html")
@app.get("/dieu-khoan-su-dung")
async def serve_terms_of_service():
    path = _resolve_legal_html("terms.html")
    if path:
        return FileResponse(path, media_type="text/html; charset=utf-8", headers={"Cache-Control": "public, max-age=300"})
    return Response(status_code=404)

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
    @app.get("/tu-dien")
    async def serve_spa_root():
        return FileResponse(os.path.join(frontend_dist, "index.html"), media_type="text/html")

    @app.get("/home/{full_path:path}")
    @app.get("/tu-dien/{full_path:path}")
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
        svg_path = os.path.join(frontend_dist, "favicon.svg")
        if not os.path.isfile(svg_path):
            svg_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "public", "favicon.svg")
        if os.path.isfile(svg_path):
            return FileResponse(svg_path, media_type="image/svg+xml", headers={"Cache-Control": "public, max-age=86400"})
        return Response(status_code=404)

    app.mount("/home", StaticFiles(directory=frontend_dist, html=True), name="home")
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="static")
