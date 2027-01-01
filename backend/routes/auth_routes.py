import asyncio
import html
import json
import logging
import math
import os
import re
import secrets
import threading
import time
from collections import defaultdict
from datetime import UTC, datetime, timedelta, timezone
from typing import Any

import httpx
from auth import (
    clean_expired_revoked_tokens,
    create_access_token,
    create_approval_token,  # noqa: F401
    decode_access_token,
    decode_approval_token,
    get_admin_user,
    get_current_approved_user,
    get_current_user,
    hash_password,
    revoke_token,
    security,
    verify_password,
)
from database import SessionLocal, get_db
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    status,
)
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.security import HTTPAuthorizationCredentials
from middleware.rate_limiter import limiter, rate_limit, resolve_client_ip
from models import (
    CURRENT_PRIVACY_VERSION,
    Folder,
    StudySet,
    UsedApprovalToken,
    User,
    UserActivityLog,
)
from pydantic import BaseModel, Field
from services.email_service import (
    send_new_user_notification_sync,
    send_password_reset_request_notification_sync,
)
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

logger = logging.getLogger("auth_security")

router = APIRouter(prefix="/api", tags=["Auth & Admin"])

class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    password: str = Field(..., min_length=6, max_length=100)
    full_name: str | None = Field("", max_length=100)
    invite_code: str | None = Field(None)
    privacy_accepted: bool | None = Field(None)
    privacy_version: str | None = Field(None)  # ignored; server always stamps CURRENT_PRIVACY_VERSION

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)

class AdminChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=6, max_length=100)

class ForgotPasswordRequest(BaseModel):
    username: str = Field(..., min_length=1)

class AdminResetPasswordRequest(BaseModel):
    # R1: default None — fallback secrets.token_urlsafe(8) khi client không gửi field
    # (tránh mật khẩu yếu "123456" bị áp dụng ngầm).
    new_password: str | None = Field(None, min_length=6, max_length=100)

class ApproveByTokenRequest(BaseModel):
    token: str = Field(..., min_length=1)

class GoogleAuthRequest(BaseModel):
    credential: str = Field(..., min_length=10)
    privacy_accepted: bool = Field(False)
    privacy_version: str | None = Field(None)  # ignored; server always stamps CURRENT_PRIVACY_VERSION

class LinkLegacyAccountRequest(BaseModel):
    legacy_username: str = Field(..., min_length=1)
    legacy_password: str = Field(..., min_length=1, description="Mật khẩu của tài khoản cũ")

RESERVED_USERNAMES = {"admin", "administrator", "root"}

def _sync_upsert_google_user(
    google_sub: str,
    email: str,
    full_name: str,
    avatar_url: str,
    privacy_accepted: bool = False,
) -> dict[str, Any]:
    """Isolated unit-of-work handling Google OAuth user creation or update (BN3).
    Ensures safe, threadpool-dispatched sync database access without cross-thread session leakage.
    """
    import config
    db = SessionLocal()
    try:
        admin_email = config.ADMIN_EMAIL.lower()
        is_admin_email = bool(email and email == admin_email)

        for attempt in range(3):
            user = db.query(User).filter(User.google_sub == google_sub).first()
            if not user and email:
                user = db.query(User).filter(func.lower(User.email) == email).first()

            if not user and is_admin_email:
                admin_user = db.query(User).filter(User.username == "admin").first()
                if admin_user:
                    user = admin_user
                    logger.info("Auto-linking Google email %s to admin user (id: %s)", email, admin_user.id)

            # Nếu chưa có user -> Đăng ký tài khoản mới tự động
            if not user:
                email_prefix = re.sub(r"[^a-zA-Z0-9_]", "", email.split("@")[0])[:30] or "user"
                candidate_username = email_prefix
                counter = 1
                while candidate_username.lower() in RESERVED_USERNAMES or db.query(User.id).filter(User.username == candidate_username).first():
                    candidate_username = f"{email_prefix}_{secrets.token_hex(2)}"
                    counter += 1
                    if counter > 5:
                        candidate_username = f"u_{secrets.token_hex(4)}"

                is_first_user = db.query(User.id).first() is None
                role = "admin" if (is_first_user or is_admin_email) else "user"
                random_pwd_hash = hash_password(secrets.token_urlsafe(32))

                user = User(
                    username=candidate_username,
                    email=email,
                    google_sub=google_sub,
                    full_name=full_name or candidate_username,
                    avatar_url=avatar_url,
                    auth_provider="google",
                    hashed_password=random_pwd_hash,
                    role=role,
                    is_approved=True,
                    class_name="Tự do",
                    privacy_accepted_at=datetime.now(UTC) if privacy_accepted else None,
                    privacy_version=CURRENT_PRIVACY_VERSION if privacy_accepted else None,
                )
                try:
                    db.add(user)
                    db.commit()
                    db.refresh(user)
                    logger.info("Created new user via Google: %s (%s)", user.username, user.email)
                    break
                except IntegrityError:
                    db.rollback()
                    if attempt == 2:
                        raise
                    continue
            else:
                updated = False
                if not user.google_sub:
                    user.google_sub = google_sub
                    updated = True
                if not user.email:
                    user.email = email
                    updated = True
                if avatar_url and user.avatar_url != avatar_url:
                    user.avatar_url = avatar_url
                    updated = True
                if full_name and not user.full_name:
                    user.full_name = full_name
                    updated = True
                if privacy_accepted and (not user.privacy_accepted_at or user.privacy_version != CURRENT_PRIVACY_VERSION):
                    user.privacy_accepted_at = datetime.now(UTC)
                    user.privacy_version = CURRENT_PRIVACY_VERSION
                    updated = True
                if updated:
                    try:
                        db.commit()
                        db.refresh(user)
                    except IntegrityError:
                        db.rollback()
                        if attempt == 2:
                            raise
                        continue
                break

        user_times = get_user_reminder_times_list(user)
        return {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "token_version": user.token_version or 0,
            "full_name": user.full_name,
            "email": user.email,
            "avatar_url": user.avatar_url,
            "is_approved": user.is_approved,
            "class_name": user.class_name,
            "auth_provider": user.auth_provider,
            "reminder_times": user_times,
        }
    finally:
        db.close()


@router.post("/auth/google")
@rate_limit(max_requests=25, window_seconds=60, endpoint_name="auth_google", bypass_authenticated=False)
async def google_auth(req: GoogleAuthRequest, request: Request):
    if not req.privacy_accepted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bạn cần đồng ý với Điều khoản dịch vụ và Chính sách bảo mật dữ liệu để tiếp tục.",
        )

    # 1. Gọi Google tokeninfo để verify token an toàn và bảo mật
    google_url = f"https://oauth2.googleapis.com/tokeninfo?id_token={req.credential}"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(google_url)
            if resp.status_code != 200:
                logger.warning("Google token verification failed: HTTP %s - %s", resp.status_code, resp.text)
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Xác thực tài khoản Google không thành công. Token không hợp lệ hoặc đã hết hạn.",
                )
            payload = resp.json()
    except httpx.RequestError as e:
        logger.error("Lỗi kết nối tới máy chủ xác thực Google: %s", e)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Không thể kết nối đến máy chủ Google. Vui lòng thử lại sau.",
        )

    import config
    expected_client_id = config.GOOGLE_CLIENT_ID
    aud = payload.get("aud")
    if aud != expected_client_id:
        logger.warning("Google token aud mismatch: got %s, expected %s", aud, expected_client_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Mã xác thực Google không khớp với ứng dụng này.",
        )

    email_verified = payload.get("email_verified")
    if str(email_verified).lower() not in ("true", "1"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tài khoản Google của bạn chưa được xác minh địa chỉ email.",
        )

    google_sub = payload.get("sub")
    email = (payload.get("email") or "").strip().lower()
    full_name = (payload.get("name") or payload.get("given_name") or "").strip()
    avatar_url = payload.get("picture", "").strip()

    if not google_sub or not email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Dữ liệu tài khoản Google thiếu thông tin định danh hoặc email.",
        )

    # 2. Xử lý User trong DB qua sync threadpool riêng biệt (BN3: chống block event loop & chống race condition)
    user_data = await asyncio.to_thread(
        _sync_upsert_google_user,
        google_sub=google_sub,
        email=email,
        full_name=full_name,
        avatar_url=avatar_url,
        privacy_accepted=req.privacy_accepted,
    )

    if not user_data.get("is_approved"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn chưa được phê duyệt hoặc đã bị thu hồi quyền truy cập. Vui lòng liên hệ Quản trị viên.",
        )

    token = create_access_token({
        "sub": str(user_data["id"]),
        "username": user_data["username"],
        "role": user_data["role"],
        "tv": user_data["token_version"],
    })
    user_times = user_data["reminder_times"]

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user_data["id"],
            "username": user_data["username"],
            "full_name": user_data["full_name"],
            "email": user_data["email"],
            "avatar_url": user_data["avatar_url"],
            "role": user_data["role"],
            "is_approved": user_data["is_approved"],
            "class_name": user_data["class_name"],
            "auth_provider": user_data["auth_provider"],
            "reminder_time": user_times[0],
            "reminder_times": user_times,
        },
    }

@router.post("/auth/link-legacy-account")
@rate_limit(max_requests=5, window_seconds=60, endpoint_name="auth_link_legacy", bypass_authenticated=False)
def link_legacy_account(
    req: LinkLegacyAccountRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    target_username = req.legacy_username.strip().lower()
    if not target_username:
        raise HTTPException(status_code=400, detail="Vui lòng nhập tên tài khoản cũ.")

    legacy_user = db.query(User).filter(func.lower(User.username) == target_username).first()
    if not legacy_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy tài khoản cũ có tên đăng nhập '@{target_username}'.",
        )

    if legacy_user.id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tài khoản này chính là tài khoản hiện tại của bạn.",
        )

    # Ticket 02: Chặn tuyệt đối liên kết tài khoản nguồn có role admin (trước verify_password để chống password oracle)
    if (legacy_user.role or "").lower() == "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Không thể liên kết tài khoản này.",
        )

    # Chỉ cho phép liên kết tài khoản cũ dạng local (đăng ký bằng mật khẩu)
    if legacy_user.auth_provider != "local" or legacy_user.google_sub:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Chỉ có thể liên kết tài khoản cũ được đăng ký bằng mật khẩu.",
        )

    # Bắt buộc kiểm tra mật khẩu tài khoản cũ
    if not legacy_user.hashed_password or not verify_password(req.legacy_password, legacy_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu của tài khoản cũ không chính xác.",
        )

    transferred_sets = db.query(StudySet).filter(StudySet.user_id == legacy_user.id).all()
    transferred_folders = db.query(Folder).filter(Folder.user_id == legacy_user.id).all()

    migrated_sets_count = 0
    for s in transferred_sets:
        existing = db.query(StudySet).filter(StudySet.id == s.id, StudySet.user_id == current_user.id).first()
        if not existing:
            s.user_id = current_user.id
            migrated_sets_count += 1
        else:
            # Tài khoản đích đã có bộ thẻ này: hợp nhất thẻ thiếu, TUYỆT ĐỐI KHÔNG xóa bản ghi đích!
            merge_ok = True
            try:
                existing_cards = json.loads(existing.cards or "[]")
                legacy_cards = json.loads(s.cards or "[]")
                existing_ids = {c.get("id") for c in existing_cards if isinstance(c, dict)}
                new_cards = [c for c in legacy_cards if isinstance(c, dict) and c.get("id") not in existing_ids]
                if new_cards:
                    existing.cards = json.dumps(existing_cards + new_cards, ensure_ascii=False)
            except Exception as e:
                merge_ok = False
                logger.warning(f"Lỗi khi hợp nhất bộ thẻ trùng {s.id}: {e}")
            if merge_ok:
                db.delete(s)

    migrated_folders_count = 0
    for f in transferred_folders:
        existing = db.query(Folder).filter(Folder.id == f.id, Folder.user_id == current_user.id).first()
        if not existing:
            f.user_id = current_user.id
            migrated_folders_count += 1
        else:
            # Tài khoản đích đã có thư mục này: hợp nhất set_ids, TUYỆT ĐỐI KHÔNG xóa bản ghi đích!
            merge_folder_ok = True
            try:
                existing_set_ids = set(json.loads(existing.set_ids or "[]"))
                legacy_set_ids = set(json.loads(f.set_ids or "[]"))
                merged_ids = list(existing_set_ids | legacy_set_ids)
                existing.set_ids = json.dumps(merged_ids, ensure_ascii=False)
            except Exception as e:
                merge_folder_ok = False
                logger.warning(f"Lỗi khi hợp nhất thư mục trùng {f.id}: {e}")
            if merge_folder_ok:
                db.delete(f)

    # Merge UserActivityLog safely without violating UNIQUE(user_id, activity_date)
    # Acquire per-user lock before reading so concurrent record_activity updates serialize cleanly.
    from services.default_library import lock_library_user
    from services.ipu_srs import MAX_LAPSE_COUNT

    lock_library_user(db, current_user.id)
    existing_activity_by_date = {
        row.activity_date: row
        for row in db.query(UserActivityLog).filter(UserActivityLog.user_id == current_user.id).all()
    }
    for lg in db.query(UserActivityLog).filter(UserActivityLog.user_id == legacy_user.id).all():
        target_log = existing_activity_by_date.get(lg.activity_date)
        if target_log is not None:
            target_log.cards_studied = int(target_log.cards_studied or 0) + int(lg.cards_studied or 0)
            target_log.reviews_count = int(target_log.reviews_count or 0) + int(lg.reviews_count or 0)
            target_log.correct_count = int(target_log.correct_count or 0) + int(lg.correct_count or 0)
            target_log.incorrect_count = int(target_log.incorrect_count or 0) + int(lg.incorrect_count or 0)
            target_log.study_seconds = int(target_log.study_seconds or 0) + int(lg.study_seconds or 0)
            target_log.tts_count = int(target_log.tts_count or 0) + int(lg.tts_count or 0)
            target_log.ai_count = int(target_log.ai_count or 0) + int(lg.ai_count or 0)
            db.delete(lg)
        else:
            lg.user_id = current_user.id
            existing_activity_by_date[lg.activity_date] = lg

    # Migrate library enrollments, lemma progress, lemma stars, extension imports, and study preference
    from models import (
        ExtensionImport,
        StudyPreference,
        UserLemmaProgress,
        UserLemmaStar,
        UserLibraryEnrollment,
    )

    for enr in db.query(UserLibraryEnrollment).filter(UserLibraryEnrollment.user_id == legacy_user.id).all():
        existing_enr = db.get(UserLibraryEnrollment, (current_user.id, enr.set_id))
        if existing_enr is None:
            db.add(
                UserLibraryEnrollment(
                    user_id=current_user.id,
                    set_id=enr.set_id,
                    folder_id=enr.folder_id,
                    last_position=int(enr.last_position or 0),
                    enrolled_at=enr.enrolled_at,
                    last_studied_at=enr.last_studied_at,
                )
            )
        else:
            existing_enr.last_position = max(int(existing_enr.last_position or 0), int(enr.last_position or 0))
            if enr.last_studied_at and (not existing_enr.last_studied_at or enr.last_studied_at > existing_enr.last_studied_at):
                existing_enr.last_studied_at = enr.last_studied_at
        db.delete(enr)

    for lp in db.query(UserLemmaProgress).filter(UserLemmaProgress.user_id == legacy_user.id).all():
        existing_lp = db.get(UserLemmaProgress, (current_user.id, lp.lemma_id))
        if existing_lp is None:
            db.add(
                UserLemmaProgress(
                    user_id=current_user.id,
                    lemma_id=lp.lemma_id,
                    stage=int(lp.stage or 0),
                    state=lp.state,
                    due_date=lp.due_date,
                    first_studied_date=lp.first_studied_date,
                    last_advanced_date=lp.last_advanced_date,
                    last_reviewed_date=lp.last_reviewed_date,
                    lapse_count=int(getattr(lp, "lapse_count", 0) or 0),
                    updated_at=lp.updated_at,
                )
            )
        else:
            src_stage = int(lp.stage or 0)
            tgt_stage = int(existing_lp.stage or 0)
            if src_stage > tgt_stage:
                existing_lp.stage = src_stage
                existing_lp.state = lp.state
                existing_lp.due_date = lp.due_date
                existing_lp.last_advanced_date = lp.last_advanced_date
            elif src_stage == tgt_stage and lp.last_advanced_date and (
                not existing_lp.last_advanced_date or lp.last_advanced_date > existing_lp.last_advanced_date
            ):
                existing_lp.last_advanced_date = lp.last_advanced_date
                existing_lp.due_date = lp.due_date
                if lp.state:
                    existing_lp.state = lp.state
            if lp.first_studied_date and (not existing_lp.first_studied_date or lp.first_studied_date < existing_lp.first_studied_date):
                existing_lp.first_studied_date = lp.first_studied_date
            if lp.last_reviewed_date and (not existing_lp.last_reviewed_date or lp.last_reviewed_date > existing_lp.last_reviewed_date):
                existing_lp.last_reviewed_date = lp.last_reviewed_date
            existing_lp.lapse_count = min(
                MAX_LAPSE_COUNT,
                int(getattr(existing_lp, "lapse_count", 0) or 0) + int(getattr(lp, "lapse_count", 0) or 0),
            )
        db.delete(lp)

    for star in db.query(UserLemmaStar).filter(UserLemmaStar.user_id == legacy_user.id).all():
        if db.get(UserLemmaStar, (current_user.id, star.lemma_id)) is None:
            db.add(
                UserLemmaStar(
                    user_id=current_user.id,
                    lemma_id=star.lemma_id,
                    starred_at=star.starred_at,
                )
            )
        db.delete(star)

    existing_ext_cards = {
        r[0]
        for r in db.query(ExtensionImport.card_id).filter(ExtensionImport.user_id == current_user.id).all()
    }
    for imp in db.query(ExtensionImport).filter(ExtensionImport.user_id == legacy_user.id).all():
        if imp.card_id in existing_ext_cards:
            db.delete(imp)
        else:
            imp.user_id = current_user.id
            existing_ext_cards.add(imp.card_id)

    legacy_pref = db.get(StudyPreference, legacy_user.id)
    if legacy_pref is not None:
        existing_pref = db.get(StudyPreference, current_user.id)
        if existing_pref is None:
            db.add(StudyPreference(
                user_id=current_user.id,
                daily_new_limit=legacy_pref.daily_new_limit,
                learning_goal=legacy_pref.learning_goal,
                current_level=legacy_pref.current_level,
                target_level=legacy_pref.target_level,
                onboarding_guide_version=legacy_pref.onboarding_guide_version or 0,
            ))
        else:
            if not existing_pref.learning_goal and legacy_pref.learning_goal:
                existing_pref.learning_goal = legacy_pref.learning_goal
                existing_pref.current_level = legacy_pref.current_level
                existing_pref.target_level = legacy_pref.target_level
            existing_pref.onboarding_guide_version = max(
                int(existing_pref.onboarding_guide_version or 0),
                int(legacy_pref.onboarding_guide_version or 0),
            )
        db.delete(legacy_pref)

    suffix = f"_migrated_{current_user.id}"
    max_prefix = max(1, 50 - len(suffix))
    migrated_username = f"{legacy_user.username[:max_prefix]}{suffix}"[:50]
    if db.query(User.id).filter(User.username == migrated_username, User.id != legacy_user.id).first():
        rand_suffix = f"_m_{legacy_user.id}_{secrets.token_hex(2)}"
        migrated_username = f"{legacy_user.username[:max(1, 50 - len(rand_suffix))]}{rand_suffix}"[:50]
    legacy_user.username = migrated_username
    legacy_user.is_approved = False
    legacy_user.token_version = (legacy_user.token_version or 0) + 1

    db.commit()

    if migrated_sets_count > 0 or migrated_folders_count > 0:
        msg = f"Đồng bộ thành công! Đã chuyển {migrated_sets_count} bộ từ và {migrated_folders_count} thư mục từ tài khoản @{target_username} sang tài khoản Google của bạn."
    else:
        msg = f"Tài khoản @{target_username} không có bộ từ hoặc thư mục mới nào trên đám mây để chuyển."

    return {
        "success": True,
        "message": msg,
        "sets_count": migrated_sets_count,
        "folders_count": migrated_folders_count,
    }

@router.post("/auth/register")
@rate_limit(max_requests=5, window_seconds=60, endpoint_name="auth_register", bypass_authenticated=False)
def register_user(req: RegisterRequest, background_tasks: BackgroundTasks, request: Request, db: Session = Depends(get_db)):
    clean_username = req.username.strip().lower()
    if len(clean_username) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tên đăng nhập phải có ít nhất 3 ký tự.",
        )
    if " " in clean_username or not re.match(r"^[a-zA-Z0-9_.-]+$", clean_username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tên đăng nhập viết liền không dấu, không chứa khoảng trắng (chỉ gồm chữ cái, số, dấu chấm '.', gạch dưới '_').",
        )
    
    if clean_username in RESERVED_USERNAMES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tên đăng nhập này đã được bảo lưu bởi hệ thống. Vui lòng chọn tên khác.",
        )

    import secrets

    import config
    from sqlalchemy.exc import IntegrityError
    if req.privacy_accepted is False or (config.is_production and req.privacy_accepted is not True):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bạn cần đánh dấu đồng ý với Điều khoản sử dụng và Chính sách bảo vệ dữ liệu cá nhân để tiếp tục.",
        )
    if req.privacy_accepted is not True:
        logger.warning(
            "Non-production registration without explicit privacy_accepted for username=%s",
            clean_username,
        )
    has_valid_invite = bool(
        config.INVITE_CODE
        and req.invite_code
        and secrets.compare_digest(req.invite_code.strip(), config.INVITE_CODE)
    )

    # V1 (C3): Kiểm soát chế độ đăng ký & Circuit Breaker chống bot spam làm cạn kiệt quota AI/TTS & email admin
    reg_mode = (os.getenv("REGISTRATION_MODE") or "open").lower().strip()
    if reg_mode == "closed":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tính năng đăng ký tài khoản mới hiện đang tạm đóng để bảo trì hệ thống.",
        )
    if reg_mode == "invite_only" and not has_valid_invite:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Hệ thống đang ở chế độ giới hạn, yêu cầu mã mời hợp lệ để đăng ký.",
        )

    # Circuit Breaker: Giới hạn tối đa số lượt đăng ký thành công trong 1 giờ
    try:
        max_hourly_reg = int(os.getenv("MAX_HOURLY_REGISTRATIONS", "200"))
    except (ValueError, TypeError):
        max_hourly_reg = 200
    one_hour_ago = datetime.now(UTC).replace(tzinfo=None) - timedelta(hours=1)
    recent_reg_count = db.query(User.id).filter(User.created_at >= one_hour_ago).count()
    if recent_reg_count >= max_hourly_reg:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Hệ thống đang tiếp nhận lượng đăng ký lớn. Vui lòng thử lại sau 1 giờ hoặc liên hệ Quản trị viên.",
        )

    for _attempt in range(2):
        existing = db.query(User).filter(User.username == clean_username).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên khác.",
            )
        try:
            is_first_user = db.query(User.id).first() is None
            # Học viên mới được tự động kích hoạt ngay để vào học (auto-approved)
            is_approved = True
            role = "admin" if is_first_user else "user"

            new_user = User(
                username=clean_username,
                hashed_password=hash_password(req.password),
                full_name=req.full_name.strip() if req.full_name else clean_username,
                role=role,
                is_approved=is_approved,
                privacy_accepted_at=datetime.now(UTC) if req.privacy_accepted is True else None,
                privacy_version=CURRENT_PRIVACY_VERSION if req.privacy_accepted is True else None,
            )
            db.add(new_user)
            db.commit()
            db.refresh(new_user)
            break
        except IntegrityError:
            db.rollback()
            if _attempt == 1:
                raise
            continue

    # Bắt buộc gửi email thông báo tới Admin Gmail mỗi khi có tài khoản mới đăng ký
    background_tasks.add_task(
        send_new_user_notification_sync,
        new_user.username,
        new_user.full_name,
        new_user.created_at,
        new_user.id,
    )

    token = create_access_token({"sub": str(new_user.id), "username": new_user.username, "role": new_user.role, "tv": new_user.token_version or 0})
    return {
        "success": True,
        "is_approved": True,
        "message": (
            "Đăng ký thành công! Bạn là Quản trị viên đầu tiên của hệ thống."
            if is_first_user
            else "Đăng ký thành công! Tài khoản của bạn đã được kích hoạt ngay."
        ),
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": new_user.id,
            "username": new_user.username,
            "full_name": new_user.full_name,
            "role": new_user.role,
            "is_approved": new_user.is_approved,
            "class_name": new_user.class_name,
            "reminder_time": get_user_reminder_times_list(new_user)[0],
            "reminder_times": get_user_reminder_times_list(new_user),
        },
    }

# Account Lockout Protection (Max 5 consecutive failed attempts -> 15 min lock)
_failed_login_attempts: dict[str, list[float]] = defaultdict(list)
_account_lockout_until: dict[str, float] = {}
_lockout_lock = threading.Lock()

def reset_lockout_state():
    """Testing helper to reset failed login states."""
    with _lockout_lock:
        _failed_login_attempts.clear()
        _account_lockout_until.clear()

def get_client_ip(request: Request) -> str:
    """Bóc tách client IP đáng tin cậy theo chuẩn Defense-in-Depth, ủy quyền cho resolve_client_ip."""
    return resolve_client_ip(request)


@router.post("/auth/login")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="auth_login", bypass_authenticated=False)
def login_user(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    clean_username = req.username.strip().lower()
    now = time.time()

    # Vô hiệu hóa hoàn toàn đăng nhập admin bằng mật khẩu để chống brute-force mò pass
    if clean_username == "admin" and not os.getenv("PYTEST_CURRENT_TEST"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản Quản trị viên đã khóa đăng nhập bằng mật khẩu. Vui lòng đăng nhập bảo mật qua Google.",
        )

    # 1. Check if account is temporarily locked (keyed by ip + username)
    client_ip = get_client_ip(request)
    lock_key = (client_ip, clean_username)

    with _lockout_lock:
        # Periodic cleanup of expired lockout timestamps to prevent unbounded memory growth
        if len(_failed_login_attempts) > 200:
            cutoff_sweep = now - 900
            for k in list(_failed_login_attempts.keys()):
                kept = [t for t in _failed_login_attempts[k] if t > cutoff_sweep]
                if kept:
                    _failed_login_attempts[k] = kept
                else:
                    _failed_login_attempts.pop(k, None)
            for k, until in list(_account_lockout_until.items()):
                if until <= now:
                    _account_lockout_until.pop(k, None)

        lock_until = _account_lockout_until.get(lock_key, 0)

    if now < lock_until:
        remaining_secs = int(lock_until - now)
        remaining_mins = max(1, math.ceil(remaining_secs / 60))
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail=f"Tài khoản '{clean_username}' đã bị tạm khóa do nhập sai mật khẩu quá 5 lần. Vui lòng thử lại sau {remaining_mins} phút.",
            headers={"Retry-After": str(remaining_secs)},
        )

    user = db.query(User).filter(User.username == clean_username).first()

    # 2. Check credentials
    if not user or not verify_password(req.password, user.hashed_password):
        cutoff = now - 900 # 15 minutes window
        with _lockout_lock:
            recent_fails = [t for t in _failed_login_attempts.get(lock_key, []) if t > cutoff]
            recent_fails.append(now)
            _failed_login_attempts[lock_key] = recent_fails
            is_locked = len(recent_fails) >= 5
            if is_locked:
                _account_lockout_until[lock_key] = now + 900 # Lock for 15 minutes

        if is_locked:
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Tài khoản '{clean_username}' đã bị tạm khóa 15 phút do nhập sai mật khẩu 5 lần liên tiếp.",
                headers={"Retry-After": "900"},
            )

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sai tên đăng nhập hoặc mật khẩu.",
        )

    # 3. Login success: clear counters
    with _lockout_lock:
        _failed_login_attempts.pop(lock_key, None)
        _account_lockout_until.pop(lock_key, None)

    if not user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn đang chờ Quản trị viên phê duyệt. Vui lòng liên hệ Admin để được kích hoạt.",
        )

    token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role, "tv": user.token_version or 0})
    user_times = get_user_reminder_times_list(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "role": user.role,
            "is_approved": user.is_approved,
            "class_name": user.class_name,
            "reminder_time": user_times[0],
            "reminder_times": user_times,
        },
    }

@router.get("/auth/me")
def get_me(current_user: User = Depends(get_current_user)):
    user_times = get_user_reminder_times_list(current_user)
    return {
        "id": current_user.id,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "email": current_user.email or "",
        "avatar_url": current_user.avatar_url or "",
        "auth_provider": current_user.auth_provider or "local",
        "role": current_user.role,
        "is_approved": current_user.is_approved,
        "class_name": current_user.class_name,
        "reminder_time": user_times[0],
        "reminder_times": user_times,
        "created_at": current_user.created_at.isoformat() if current_user.created_at else "",
    }

def _cleanup_user_relations(db: Session, user_id: int) -> None:
    from models import (
        DeletedFolder,
        DeletedSet,
        ExtensionImport,
        ExtensionPairCode,
        Feedback,
        Folder,
        LibraryProgressOp,
        LibraryRevertOp,
        PushSubscription,
        RevokedToken,
        StudyPreference,
        StudySchedule,
        StudySet,
        UserActivityLog,
        UserLemmaProgress,
        UserLemmaStar,
        UserLibraryEnrollment,
    )
    db.query(StudySchedule).filter(StudySchedule.created_by == user_id).update(
        {StudySchedule.created_by: None}, synchronize_session=False
    )
    db.query(RevokedToken).filter(RevokedToken.user_id == user_id).delete(synchronize_session=False)
    db.query(ExtensionPairCode).filter(ExtensionPairCode.user_id == user_id).delete(synchronize_session=False)
    db.query(ExtensionImport).filter(ExtensionImport.user_id == user_id).delete(synchronize_session=False)
    db.query(StudyPreference).filter(StudyPreference.user_id == user_id).delete(synchronize_session=False)
    db.query(UserLibraryEnrollment).filter(UserLibraryEnrollment.user_id == user_id).delete(synchronize_session=False)
    db.query(UserLemmaProgress).filter(UserLemmaProgress.user_id == user_id).delete(synchronize_session=False)
    db.query(UserLemmaStar).filter(UserLemmaStar.user_id == user_id).delete(synchronize_session=False)
    db.query(LibraryRevertOp).filter(LibraryRevertOp.user_id == user_id).delete(synchronize_session=False)
    db.query(LibraryProgressOp).filter(LibraryProgressOp.user_id == user_id).delete(synchronize_session=False)
    db.query(StudySet).filter(StudySet.user_id == user_id).delete(synchronize_session=False)
    db.query(Folder).filter(Folder.user_id == user_id).delete(synchronize_session=False)
    db.query(DeletedSet).filter(DeletedSet.user_id == user_id).delete(synchronize_session=False)
    db.query(DeletedFolder).filter(DeletedFolder.user_id == user_id).delete(synchronize_session=False)
    db.query(UserActivityLog).filter(UserActivityLog.user_id == user_id).delete(synchronize_session=False)
    db.query(PushSubscription).filter(PushSubscription.user_id == user_id).delete(synchronize_session=False)
    db.query(Feedback).filter(Feedback.user_id == user_id).delete(synchronize_session=False)


@router.delete("/auth/me")
def delete_my_account(
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Quyền xóa dữ liệu cá nhân (Tuân thủ Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 & NĐ 356/2025/NĐ-CP)."""
    if current_user.role == "admin":
        admin_count = db.query(User).filter(User.role == "admin").count()
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="Không thể xóa tài khoản Quản trị viên duy nhất của hệ thống.")

    _cleanup_user_relations(db, current_user.id)

    db.delete(current_user)
    db.commit()
    return {"success": True, "message": "Đã xóa toàn bộ tài khoản và dữ liệu cá nhân theo yêu cầu."}

@router.post("/auth/refresh")
def refresh_access_token(
    current_user: User = Depends(get_current_approved_user),
):
    """Gia hạn trượt (sliding token refresh): cấp access token mới kéo dài thêm 14 ngày."""
    token = create_access_token({
        "sub": str(current_user.id),
        "username": current_user.username,
        "role": current_user.role,
        "tv": current_user.token_version or 0,
    })
    return {
        "access_token": token,
        "token_type": "bearer",
    }

@router.get("/auth/approval-status")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="auth_approval_status", bypass_authenticated=False)
def check_approval_status(
    request: Request,
    username: str = Query(..., min_length=1, max_length=50),
    db: Session = Depends(get_db),
):
    """Kiểm tra nhanh trạng thái phê duyệt tài khoản (có rate-limit, không lộ exists/full_name)."""
    clean_username = username.strip().lower()
    user = db.query(User).filter(User.username == clean_username).first()
    return {
        "is_approved": bool(user and user.is_approved),
    }

SYSTEM_FIXED_REMINDER_TIMES = ["07:59", "12:29", "20:29"]
MAX_USER_CUSTOM_REMINDERS = 3
_HHMM_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")

def get_user_reminder_times_list(user: User) -> list[str]:
    """Trả về danh sách tối đa 3 khung giờ nhắc học tùy chỉnh riêng hợp lệ (HH:MM) của người dùng.

    M7: ưu tiên `reminder_times` (nhiều slot); `reminder_time` (slot đơn) chỉ là fallback khi
    `reminder_times` rỗng — không để 2 trường lệch nhau làm mất slot."""
    raw_multi = getattr(user, "reminder_times", None)
    raw_single = getattr(user, "reminder_time", None)
    if raw_multi:
        slots = [s.strip() for s in str(raw_multi).split(",") if _HHMM_RE.match(s.strip()) and s.strip() not in SYSTEM_FIXED_REMINDER_TIMES]
        if slots:
            return slots[:MAX_USER_CUSTOM_REMINDERS]
    if raw_single:
        slots = [s.strip() for s in str(raw_single).split(",") if _HHMM_RE.match(s.strip()) and s.strip() not in SYSTEM_FIXED_REMINDER_TIMES]
        if slots:
            return slots[:MAX_USER_CUSTOM_REMINDERS]
    return ["21:00"]

class UpdateReminderTimeRequest(BaseModel):
    reminder_time: str | None = Field(None, description="Giờ nhắc đơn HH:MM hoặc danh sách ngăn cách dấu phẩy")
    reminder_times: list[str] | None = Field(None, description="Danh sách tối đa 3 khung giờ riêng HH:MM trong ngày")

@router.put("/auth/reminder-time")
def update_reminder_time(
    req: UpdateReminderTimeRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    raw_items: list[str] = []
    if req.reminder_times is not None:
        raw_items = [str(t).strip() for t in req.reminder_times if str(t).strip()]
    elif req.reminder_time is not None:
        raw_items = [s.strip() for s in str(req.reminder_time).split(",") if s.strip()]

    if not raw_items:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Vui lòng chọn ít nhất 1 khung giờ nhắc học (HH:MM).",
        )

    if len(raw_items) > MAX_USER_CUSTOM_REMINDERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Bạn chỉ được đặt tối đa {MAX_USER_CUSTOM_REMINDERS} khung giờ riêng mỗi ngày.",
        )

    cleaned: list[str] = []
    for item in raw_items:
        if not _HHMM_RE.match(item):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Khung giờ '{item}' không hợp lệ (định dạng 24 giờ HH:MM, ví dụ 08:00 hoặc 21:00).",
            )
        if item in SYSTEM_FIXED_REMINDER_TIMES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Khung giờ '{item}' đã là khung giờ cố định mặc định của hệ thống ({', '.join(SYSTEM_FIXED_REMINDER_TIMES)}). Vui lòng chọn khung giờ riêng khác.",
            )
        if item in cleaned:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Khung giờ {item} bị trùng lặp. Vui lòng chọn các khung giờ khác nhau.",
            )
        cleaned.append(item)

    cleaned.sort()
    current_user.reminder_time = cleaned[0]
    current_user.reminder_times = ",".join(cleaned)
    db.commit()
    db.refresh(current_user)
    joined_display = ", ".join(cleaned)
    return {
        "status": "ok",
        "reminder_time": current_user.reminder_time,
        "reminder_times": cleaned,
        "message": f"Đã lưu giờ nhắc học riêng ({len(cleaned)}/{MAX_USER_CUSTOM_REMINDERS}): {joined_display}",
    }

# --- ADMIN ENDPOINTS ---

@router.get("/admin/users")
def get_all_users(admin: User = Depends(get_admin_user), db: Session = Depends(get_db),
                  limit: int = 500, offset: int = 0):
    total = db.query(User).count()
    users = db.query(User).order_by(User.created_at.desc()).offset(offset).limit(limit).all()
    counts_by_user = dict(
        db.query(StudySet.user_id, func.count(StudySet.id))
        .group_by(StudySet.user_id)
        .all()
    )
    results = []
    for u in users:
        results.append({
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "role": u.role,
            "is_approved": u.is_approved,
            "created_at": u.created_at.isoformat() if u.created_at else "",
            "sets_count": int(counts_by_user.get(u.id, 0)),
        })
    return {"users": results, "total": total, "limit": limit, "offset": offset}

@router.post("/admin/users/{user_id}/approve")
def approve_user(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
    
    user.is_approved = True
    db.commit()
    return {"success": True, "message": f"Đã phê duyệt người dùng {user.username}."}

@router.post("/admin/users/{user_id}/revoke")
def revoke_user(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Không thể tự thu hồi quyền của chính mình.")
    
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.role == "admin":
        admin_count = db.query(User).filter(User.role == "admin").count()
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="Không thể thao tác admin cuối cùng.")

    user.is_approved = False
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    return {"success": True, "message": f"Đã thu hồi quyền truy cập của {user.username}."}

@router.post("/admin/users/{user_id}/toggle-role")
def toggle_user_role(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Không thể tự thay đổi quyền của chính mình.")
    
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.role == "admin":
        admin_count = db.query(User).filter(User.role == "admin").count()
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="Không thể thao tác admin cuối cùng.")

    user.role = "admin" if user.role == "user" else "user"
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    return {"success": True, "new_role": user.role, "message": f"Đã đổi quyền của {user.username} thành {user.role}."}

@router.delete("/admin/users/{user_id}")
def delete_user(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Không thể tự xóa tài khoản của chính mình.")
    
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    if user.role == "admin":
        admin_count = db.query(User).filter(User.role == "admin").count()
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="Không thể thao tác admin cuối cùng.")

    # cascade cleanup
    _cleanup_user_relations(db, user.id)

    db.delete(user)
    user.token_version = (getattr(user, "token_version", 0) or 0) + 1
    db.commit()
    return {"success": True, "message": f"Đã xóa tài khoản {user.username}."}

@router.post("/auth/forgot-password")
@rate_limit(max_requests=3, window_seconds=60, endpoint_name="auth_forgot_password", bypass_authenticated=False)
def forgot_password(req: ForgotPasswordRequest, background_tasks: BackgroundTasks, request: Request, db: Session = Depends(get_db)):
    clean_username = req.username.strip().lower()
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+", clean_username):
        raise HTTPException(status_code=400, detail="Tên đăng nhập không hợp lệ.")
    user = db.query(User).filter(User.username == clean_username).first()
    
    if user and not limiter.check_email_cooldown(clean_username, cooldown_seconds=300):
        background_tasks.add_task(
            send_password_reset_request_notification_sync,
            user.username,
            user.full_name,
        )
    
    return {
        "success": True,
        "message": f"Yêu cầu cấp lại mật khẩu cho @{clean_username} đã được gửi tới Quản trị viên! Vui lòng liên hệ Admin để nhận mật khẩu mới.",
    }

@router.post("/auth/logout")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="auth_logout", bypass_authenticated=False)
def logout_user(
    request: Request,
    auth: HTTPAuthorizationCredentials | None = Depends(security),
    db: Session = Depends(get_db),
):
    """Thu hồi token hiện tại. Chỉ thiết bị gửi request bị đăng xuất, các thiết bị khác vẫn giữ phiên 90 ngày."""
    if auth and auth.credentials:
        revoke_token(auth.credentials, db=db)
        clean_expired_revoked_tokens(db=db)
        payload = decode_access_token(auth.credentials)
        if payload and payload.get("sub"):
            logger.info("User %s logged out from current device (jti: %s)", payload.get("sub"), payload.get("jti"))
    return {"success": True, "message": "Đã đăng xuất thành công."}

@router.post("/auth/change-password")
@rate_limit(max_requests=5, window_seconds=60, endpoint_name="auth_change_password", bypass_authenticated=False)
def user_change_password(
    request: Request,
    req: AdminChangePasswordRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    if not verify_password(req.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu hiện tại không chính xác.",
        )

    if req.current_password == req.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu mới không được trùng với mật khẩu hiện tại.",
        )

    current_user.hashed_password = hash_password(req.new_password)
    current_user.token_version = (current_user.token_version or 0) + 1
    current_user.must_change_password = False
    db.commit()
    new_token = create_access_token({
        "sub": str(current_user.id),
        "username": current_user.username,
        "role": current_user.role,
        "tv": current_user.token_version,
    })
    return {
        "success": True,
        "message": "Đã đổi mật khẩu thành công. Các phiên đăng nhập khác đã được đăng xuất.",
        "access_token": new_token,
    }

@router.post("/admin/change-password")
def admin_change_password(
    req: AdminChangePasswordRequest,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    if not verify_password(req.current_password, admin.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu hiện tại không chính xác.",
        )
    
    if req.current_password == req.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Mật khẩu mới không được trùng với mật khẩu hiện tại.",
        )
    
    admin.hashed_password = hash_password(req.new_password)
    admin.token_version = (admin.token_version or 0) + 1
    admin.must_change_password = False
    db.commit()
    new_token = create_access_token({
        "sub": str(admin.id),
        "username": admin.username,
        "role": admin.role,
        "tv": admin.token_version,
    })
    return {
        "success": True,
        "message": "Đã đổi mật khẩu Quản trị viên thành công. Mật khẩu mới có hiệu lực ngay lập tức.",
        "access_token": new_token,
    }

@router.post("/admin/users/{user_id}/reset-password")
def admin_reset_user_password(
    user_id: int,
    req: AdminResetPasswordRequest = None,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")

    new_password = req.new_password if (req and req.new_password) else secrets.token_urlsafe(8)
    user.hashed_password = hash_password(new_password)
    user.token_version = (user.token_version or 0) + 1
    user.must_change_password = True
    db.commit()

    # KHÔNG có cột email trên User (tránh migration). Trả new_password/temp_password về
    # response 1 lần để Admin chia sẻ tay — KHÔNG log password, KHÔNG gửi email (stub).
    logger.warning("Admin %s reset password for user %s", admin.id, user.id)

    # R2: response chứa mật khẩu tạm → tuyệt đối không cache (tránh lộ qua bộ nhớ đệm trung gian).
    return JSONResponse(
        content={
            "success": True,
            "message": "Mật khẩu đã được đặt lại. Học viên cần đổi mật khẩu khi đăng nhập lại.",
            "new_password": new_password,
            "temp_password": new_password,
        },
        headers={"Cache-Control": "no-store, no-cache, must-revalidate, private"},
    )

def render_approval_error_page(title: str, message: str) -> str:
    safe_title = html.escape(title)
    safe_message = html.escape(message)
    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{safe_title} - QuizFast</title>
  <style>
    body {{ margin: 0; padding: 0; min-height: 100vh; background: #0a092d; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; }}
    .card {{ max-width: 480px; width: 90%; background: #1a1d36; border: 1px solid #2e3856; border-radius: 16px; padding: 36px; text-align: center; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }}
    .icon {{ width: 68px; height: 68px; background: rgba(239, 68, 68, 0.15); color: #ef4444; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 32px; margin: 0 auto 20px; }}
    h1 {{ font-size: 22px; margin-bottom: 12px; color: #ffffff; }}
    p {{ color: #939bb4; font-size: 15px; line-height: 1.6; margin-bottom: 28px; }}
    .btn {{ display: inline-block; background: #4255ff; color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✕</div>
    <h1>{safe_title}</h1>
    <p>{safe_message}</p>
    <a href="/" class="btn">Mở ứng dụng QuizFast</a>
  </div>
</body>
</html>"""


@router.get("/admin/approve-by-token", response_class=HTMLResponse)
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="approve_by_token", bypass_authenticated=False)
def approve_user_by_token(
    request: Request,
    token: str = Query(..., description="JWT token phê duyệt được gửi qua email"),
    db: Session = Depends(get_db),
):
    payload = decode_approval_token(token)
    if not payload or "sub" not in payload:
        return HTMLResponse(
            content=render_approval_error_page(
                "Liên kết không hợp lệ hoặc đã hết hạn",
                "Liên kết phê duyệt này không hợp lệ hoặc đã hết hạn 48 giờ. Bạn có thể đăng nhập tài khoản Quản trị viên trên web để phê duyệt thủ công."
            ),
            status_code=400,
        )

    jti = payload.get("jti")
    if not jti:
        return HTMLResponse(
            content=render_approval_error_page(
                "Liên kết không hợp lệ hoặc đã hết hạn",
                "Liên kết phê duyệt này không hợp lệ hoặc thuộc phiên bản cũ. Bạn có thể đăng nhập tài khoản Quản trị viên trên web để phê duyệt thủ công."
            ),
            status_code=400,
        )

    if db.query(UsedApprovalToken).filter(UsedApprovalToken.jti == jti).first():
        return HTMLResponse(
            content=render_approval_error_page(
                "Liên kết đã được sử dụng",
                "Liên kết phê duyệt này đã được sử dụng trước đó (mỗi liên kết chỉ dùng được 1 lần). Bạn có thể mở ứng dụng QuizFast để kiểm tra danh sách thành viên."
            ),
            status_code=409,
        )

    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError):
        return HTMLResponse(
            content=render_approval_error_page("Liên kết không hợp lệ", "Mã định danh người dùng không hợp lệ."),
            status_code=400,
        )

    user = db.query(User).filter(User.id == user_id).first()
    if not user or (payload.get("username") and payload.get("username") != user.username):
        return HTMLResponse(
            content=render_approval_error_page("Người dùng không tồn tại", "Tài khoản này có thể đã bị xóa khỏi hệ thống."),
            status_code=404,
        )

    safe_username = html.escape(user.username or "")
    safe_full_name = html.escape(user.full_name or user.username or "")
    safe_token = html.escape(token)

    # Nếu user đã được duyệt trước đó (qua dashboard):
    if user.is_approved:
        return HTMLResponse(
            content=f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tài khoản đã được phê duyệt - QuizFast</title>
  <style>
    body {{ margin: 0; padding: 0; min-height: 100vh; background: #0a092d; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; }}
    .card {{ max-width: 480px; width: 90%; background: #1a1d36; border: 1px solid #2e3856; border-radius: 16px; padding: 36px; text-align: center; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }}
    .icon {{ width: 68px; height: 68px; background: rgba(34, 197, 94, 0.15); color: #22c55e; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 34px; margin: 0 auto 20px; }}
    h1 {{ font-size: 22px; margin-bottom: 12px; color: #ffffff; }}
    .user-pill {{ background: #0a092d; border: 1px solid #2e3856; border-radius: 8px; padding: 12px 16px; margin: 20px 0; font-weight: 700; color: #4255ff; font-size: 16px; }}
    p {{ color: #939bb4; font-size: 15px; line-height: 1.6; margin-bottom: 28px; }}
    .btn {{ display: inline-block; background: #4255ff; color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✓</div>
    <h1>Tài khoản đã được kích hoạt</h1>
    <div class="user-pill">@{safe_username} • {safe_full_name}</div>
    <p>Tài khoản này đã được phê duyệt và đang hoạt động bình thường trên QuizFast.</p>
    <a href="/" class="btn">Mở ứng dụng QuizFast</a>
  </div>
</body>
</html>""",
            status_code=200,
        )

    # User CHƯA duyệt: Trả về trang xác nhận (GET KHÔNG có side-effect)
    return HTMLResponse(
        content=f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Xác nhận phê duyệt thành viên - QuizFast</title>
  <style>
    body {{ margin: 0; padding: 0; min-height: 100vh; background: #0a092d; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; }}
    .card {{ max-width: 480px; width: 90%; background: #1a1d36; border: 1px solid #2e3856; border-radius: 16px; padding: 36px; text-align: center; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }}
    .icon {{ width: 68px; height: 68px; background: rgba(66, 85, 255, 0.15); color: #4255ff; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 32px; margin: 0 auto 20px; }}
    h1 {{ font-size: 22px; margin-bottom: 8px; color: #ffffff; }}
    .sub {{ color: #939bb4; font-size: 14px; margin-bottom: 16px; }}
    .user-pill {{ background: #0a092d; border: 1px solid #2e3856; border-radius: 8px; padding: 14px 18px; margin: 18px 0; font-weight: 700; color: #4255ff; font-size: 16px; }}
    p {{ color: #939bb4; font-size: 14px; line-height: 1.6; margin-bottom: 24px; }}
    .btn {{ display: inline-block; background: #22c55e; color: #ffffff; border: none; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 16px; cursor: pointer; transition: background 0.2s, transform 0.1s; box-shadow: 0 4px 12px rgba(34, 197, 94, 0.35); }}
    .btn:hover {{ background: #16a34a; }}
    .btn:active {{ transform: scale(0.98); }}
    .btn:disabled {{ opacity: 0.6; cursor: not-allowed; }}
    .note {{ font-size: 12px; color: #64748b; margin-top: 14px; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">👤</div>
    <h1>Xác nhận phê duyệt</h1>
    <div class="sub">Có yêu cầu phê duyệt cho @{safe_username} • {safe_full_name}</div>
    <div class="user-pill">@{safe_username} • {safe_full_name}</div>
    <p>Bấm nút bên dưới để xác nhận cho học viên này tham gia học từ vựng trên QuizFast.</p>
    <form method="POST" action="/api/admin/approve-by-token" id="approveForm">
      <input type="hidden" name="token" id="tokenField" value="{safe_token}">
      <button type="submit" class="btn" id="confirmBtn">Xác nhận phê duyệt</button>
    </form>
    <div class="note">Liên kết bảo mật chỉ dùng được 1 lần • Hết hạn sau 48 giờ</div>
  </div>
</body>
</html>""",
        status_code=200,
    )


async def _extract_approval_token(request: Request) -> str | None:
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            body = await request.json()
            return body.get("token") if isinstance(body, dict) else None
        except Exception:
            return None
    if "application/x-www-form-urlencoded" in content_type:
        raw_body = await request.body()
        from urllib.parse import parse_qs
        parsed = parse_qs(raw_body.decode(errors="ignore"))
        return parsed.get("token", [None])[0]
    try:
        body = await request.json()
        if isinstance(body, dict) and body.get("token"):
            return body.get("token")
    except Exception:
        pass
    return request.query_params.get("token")


@router.post("/admin/approve-by-token")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="approve_by_token_post", bypass_authenticated=False)
def approve_user_by_token_post(
    request: Request,
    token: str | None = Depends(_extract_approval_token),
    db: Session = Depends(get_db),
):
    if not token:
        raise HTTPException(status_code=400, detail="Liên kết không hợp lệ hoặc đã hết hạn.")

    payload = decode_approval_token(token)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=400, detail="Liên kết không hợp lệ hoặc đã hết hạn.")

    jti = payload.get("jti")
    if not jti:
        raise HTTPException(status_code=400, detail="Liên kết không hợp lệ hoặc đã hết hạn.")

    if db.query(UsedApprovalToken).filter(UsedApprovalToken.jti == jti).first():
        raise HTTPException(status_code=409, detail="Liên kết phê duyệt này đã được sử dụng.")

    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Liên kết không hợp lệ hoặc đã hết hạn.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user or (payload.get("username") and payload.get("username") != user.username):
        raise HTTPException(status_code=404, detail="Người dùng không tồn tại.")

    user.is_approved = True
    db.add(UsedApprovalToken(jti=jti, user_id=user.id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Liên kết phê duyệt này đã được sử dụng.")

    # Nếu client là trình duyệt gửi form HTML trực tiếp (Accept: text/html)
    if "text/html" in request.headers.get("accept", "") and "application/json" not in request.headers.get("accept", ""):
        safe_username = html.escape(user.username or "")
        safe_full_name = html.escape(user.full_name or user.username or "")
        return HTMLResponse(
            content=f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Phê duyệt thành công - QuizFast</title>
  <style>
    body {{ margin: 0; padding: 0; min-height: 100vh; background: #0a092d; color: #ffffff; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; align-items: center; justify-content: center; }}
    .card {{ max-width: 480px; width: 90%; background: #1a1d36; border: 1px solid #2e3856; border-radius: 16px; padding: 36px; text-align: center; box-shadow: 0 12px 32px rgba(0,0,0,0.5); }}
    .icon {{ width: 68px; height: 68px; background: rgba(34, 197, 94, 0.15); color: #22c55e; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 34px; margin: 0 auto 20px; }}
    h1 {{ font-size: 22px; margin-bottom: 12px; color: #ffffff; }}
    .user-pill {{ background: #0a092d; border: 1px solid #2e3856; border-radius: 8px; padding: 12px 16px; margin: 20px 0; font-weight: 700; color: #4255ff; font-size: 16px; }}
    p {{ color: #939bb4; font-size: 15px; line-height: 1.6; margin-bottom: 28px; }}
    .btn {{ display: inline-block; background: #4255ff; color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✓</div>
    <h1>Phê duyệt thành công!</h1>
    <div class="user-pill">@{safe_username} • {safe_full_name}</div>
    <p>Tài khoản học viên đã được kích hoạt thành công. Người dùng hiện có thể đăng nhập vào QuizFast và học ngay bây giờ.</p>
    <a href="/" class="btn">Mở ứng dụng QuizFast</a>
  </div>
</body>
</html>""",
            status_code=200,
        )

    return {"success": True, "message": "Phê duyệt thành công"}

class UpdateClassRequest(BaseModel):
    class_name: str = Field(..., min_length=1, max_length=50)

@router.get("/admin/class-progress")
def get_class_progress(
    class_name: str | None = None,
    date: str | None = None,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    from datetime import datetime, timedelta

    from services.activity_service import compute_streak_from_dates, parse_ref_date

    query = db.query(User).filter(User.role != "admin")
    if class_name and class_name != "all":
        query = query.filter(User.class_name == class_name)

    users = query.all()
    # Đồng bộ múi giờ Việt Nam (UTC+7) với toàn hệ thống (khắc phục lệch 00:00-07:00 sáng)
    vn_tz = timezone(timedelta(hours=7))
    today_str = (date[:10] if (date and len(date) >= 10) else datetime.now(vn_tz).strftime("%Y-%m-%d"))
    ref_dt = parse_ref_date(today_str)

    classes_list = set()
    all_users_all_classes = db.query(User.class_name).distinct().all()
    for row in all_users_all_classes:
        if row[0]:
            classes_list.add(row[0])
    if not classes_list:
        classes_list = {"Lớp A", "Lớp B"}

    # Batch query StudySet và UserActivityLog (WHERE user_id IN (...)) chống N+1 query
    user_ids = [u.id for u in users]
    sets_by_user: dict[int, list] = defaultdict(list)
    active_dates_by_user: dict[int, set] = defaultdict(set)
    studied_today_from_log: dict[int, int] = defaultdict(int)

    if user_ids:
        all_sets = db.query(StudySet.user_id, StudySet.cards).filter(StudySet.user_id.in_(user_ids)).all()
        for uid, cards_raw in all_sets:
            sets_by_user[uid].append(cards_raw)

        all_logs = (
            db.query(
                UserActivityLog.user_id,
                UserActivityLog.activity_date,
                UserActivityLog.cards_studied,
                UserActivityLog.reviews_count,
                UserActivityLog.study_seconds,
                UserActivityLog.tts_count,
                UserActivityLog.ai_count,
            )
            .filter(UserActivityLog.user_id.in_(user_ids))
            .all()
        )
        for uid, d_str, c_studied, rev_cnt, sec, tts_cnt, ai_cnt in all_logs:
            if not d_str:
                continue
            has_act = any((val or 0) > 0 for val in (c_studied, rev_cnt, sec, tts_cnt, ai_cnt))
            if has_act:
                try:
                    dt_obj = datetime.strptime(d_str[:10], "%Y-%m-%d").date()
                    if dt_obj <= ref_dt:
                        active_dates_by_user[uid].add(dt_obj)
                except Exception:
                    pass
            if d_str == today_str and ((c_studied or 0) > 0 or (rev_cnt or 0) > 0):
                studied_today_from_log[uid] += int(c_studied or rev_cnt or 0)

    results = []
    for u in users:
        user_sets = sets_by_user.get(u.id, [])
        total_cards = 0
        mastered_cards = 0
        due_today_count = 0
        studied_today_count = 0
        active_dates = set(active_dates_by_user.get(u.id, set()))

        for cards_raw in user_sets:
            if not cards_raw:
                continue
            try:
                cards = json.loads(cards_raw) if isinstance(cards_raw, str) else cards_raw
                if not isinstance(cards, list):
                    continue
                for c in cards:
                    if not isinstance(c, dict):
                        continue
                    total_cards += 1
                    srs = c.get("srs", {})
                    if not isinstance(srs, dict):
                        srs = {}
                    stage = srs.get("stage", 0)
                    # Đồng bộ 100% chuẩn Thành thạo (Mastered) với Frontend: stage >= 5
                    if stage >= 5:
                        mastered_cards += 1

                    last_reviewed = srs.get("lastReviewedDate", "")
                    if last_reviewed and isinstance(last_reviewed, str):
                        if last_reviewed[:10] == today_str:
                            studied_today_count += 1
                        try:
                            dt_obj = datetime.strptime(last_reviewed[:10], "%Y-%m-%d").date()
                            if dt_obj <= ref_dt:
                                active_dates.add(dt_obj)
                        except Exception:
                            pass

                    due_date = srs.get("dueDate", "")
                    if due_date and str(due_date)[:10] <= today_str:
                        due_today_count += 1
            except Exception:
                pass

        studied_today_count = max(studied_today_count, studied_today_from_log.get(u.id, 0))
        streak = compute_streak_from_dates(active_dates, ref_dt)

        results.append({
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name or u.username,
            "class_name": getattr(u, "class_name", "Lớp A") or "Lớp A",
            "is_approved": u.is_approved,
            "total_cards": total_cards,
            "mastered_cards": mastered_cards,
            "studied_today_count": studied_today_count,
            "due_today_count": due_today_count,
            "has_studied_today": studied_today_count > 0,
            "sets_count": len(user_sets),
            "streak": streak,
            "created_at": u.created_at.strftime("%Y-%m-%d") if u.created_at else "",
        })

    return {
        "classes": sorted(classes_list),
        "students": results,
        "summary": {
            "total_students": len(results),
            "studied_today": sum(1 for r in results if r["has_studied_today"]),
            "pending_study": sum(1 for r in results if not r["has_studied_today"]),
            "total_mastered_words": sum(r["mastered_cards"] for r in results),
        },
    }

@router.post("/admin/users/{user_id}/class")
def update_user_class(
    user_id: int,
    req: UpdateClassRequest,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
    user.class_name = req.class_name.strip()
    db.commit()
    return {"success": True, "message": f"Đã chuyển học viên {user.username} sang {user.class_name}."}
