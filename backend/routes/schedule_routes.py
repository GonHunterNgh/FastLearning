import re
from datetime import UTC, datetime, timedelta, timezone
from urllib.parse import urlencode

import config
from auth import get_admin_user, get_current_approved_user, get_optional_user
from database import get_db
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from models import StudyPreference, StudySchedule, User
from pydantic import BaseModel, ConfigDict, Field
from services.default_library import lock_library_user
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api", tags=["schedules"])

VN_TZ = timezone(timedelta(hours=7))


ALLOWED_LEARNING_GOALS = {"ielts", "toeic", "general"}
ALLOWED_CURRENT_LEVELS = {
    "ielts": {"ielts_starter", "ielts_4_5", "ielts_6_0"},
    "toeic": {"toeic_starter", "toeic_450", "toeic_650"},
    "general": {"general_a1", "general_b1"},
}
ALLOWED_TARGET_LEVELS = {
    "ielts": {"ielts_6_0", "ielts_7_0", "ielts_8_0"},
    "toeic": {"toeic_600", "toeic_750", "toeic_900"},
    "general": {"general_b1", "general_b2", "general_c1"},
}
MAX_ONBOARDING_GUIDE_VERSION = 2


class StudyPreferenceRequest(BaseModel):
    dailyNewLimit: int | None = Field(default=None, strict=True, ge=0, le=200)
    learningGoal: str | None = Field(default=None, max_length=32)
    currentLevel: str | None = Field(default=None, max_length=32)
    targetLevel: str | None = Field(default=None, max_length=32)
    onboardingGuideVersion: int | None = Field(default=None, strict=True, ge=0, le=MAX_ONBOARDING_GUIDE_VERSION)


def _serialize_study_preference(preference: StudyPreference | None) -> dict:
    return {
        "dailyNewLimit": preference.daily_new_limit if preference else 20,
        "learningGoal": preference.learning_goal if preference else None,
        "currentLevel": preference.current_level if preference else None,
        "targetLevel": preference.target_level if preference else None,
        "onboardingGuideVersion": int(preference.onboarding_guide_version or 0) if preference else 0,
    }


@router.get("/study/preferences")
def get_study_preferences(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_approved_user),
):
    preference = db.get(StudyPreference, current_user.id)
    return _serialize_study_preference(preference)


@router.put("/study/preferences")
def save_study_preferences(
    req: StudyPreferenceRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_approved_user),
):
    fields = req.model_fields_set
    if not fields:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Không có trường cài đặt nào để cập nhật.")
    if "dailyNewLimit" in fields and req.dailyNewLimit is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="dailyNewLimit phải là số nguyên từ 0 đến 200.")
    if "onboardingGuideVersion" in fields and req.onboardingGuideVersion is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="onboardingGuideVersion không hợp lệ.")
    if "learningGoal" in fields and req.learningGoal is not None:
        normalized_goal = req.learningGoal.strip().lower()
        if normalized_goal and normalized_goal not in ALLOWED_LEARNING_GOALS:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="learningGoal chỉ chấp nhận ielts, toeic hoặc general.")
    else:
        normalized_goal = None

    # Lock the existing owner before reading, including concurrent first inserts.
    lock_library_user(db, current_user.id)
    preference = db.get(StudyPreference, current_user.id)

    effective_goal = (
        (normalized_goal or None)
        if "learningGoal" in fields
        else (preference.learning_goal if preference else None)
    )
    normalized_current = (req.currentLevel or "").strip() or None if "currentLevel" in fields else None
    normalized_target = (req.targetLevel or "").strip() or None if "targetLevel" in fields else None

    if "currentLevel" in fields and normalized_current is not None:
        if not effective_goal or normalized_current not in ALLOWED_CURRENT_LEVELS.get(effective_goal, set()):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="currentLevel không khớp với learningGoal.")
    if "targetLevel" in fields and normalized_target is not None:
        if not effective_goal or normalized_target not in ALLOWED_TARGET_LEVELS.get(effective_goal, set()):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="targetLevel không khớp với learningGoal.")

    if preference is None:
        preference = StudyPreference(user_id=current_user.id, daily_new_limit=20, onboarding_guide_version=0)
        db.add(preference)
    if "dailyNewLimit" in fields:
        preference.daily_new_limit = req.dailyNewLimit
    if "learningGoal" in fields:
        next_goal = normalized_goal or None
        if preference.learning_goal != next_goal:
            if "currentLevel" not in fields:
                preference.current_level = None
            if "targetLevel" not in fields:
                preference.target_level = None
        preference.learning_goal = next_goal
        if preference.learning_goal is None:
            preference.current_level = None
            preference.target_level = None
    if "currentLevel" in fields:
        preference.current_level = normalized_current
    if "targetLevel" in fields:
        preference.target_level = normalized_target
    if "onboardingGuideVersion" in fields:
        # Monotonic: never downgrade an already-completed onboarding version
        preference.onboarding_guide_version = max(int(preference.onboarding_guide_version or 0), req.onboardingGuideVersion)
    db.commit()
    return _serialize_study_preference(preference)


class CreateScheduleRequest(BaseModel):
    set_id: str
    set_title: str
    class_name: str = "all"
    scheduled_date: str # YYYY-MM-DD
    note: str | None = ""

class ScheduleResponse(BaseModel):
    id: int
    set_id: str
    set_title: str
    class_name: str
    scheduled_date: str
    note: str | None
    created_at: str

    model_config = ConfigDict(from_attributes=True)

@router.get("/schedules/today")
def get_today_schedules(
    date: str | None = Query(None, description="Simulated date in YYYY-MM-DD format for testing"),
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    """
    Trả về danh sách bộ từ được lên lịch hôm nay (hoặc ngày giả lập date=YYYY-MM-DD)
    phù hợp với lớp của học viên.
    Khách vãng lai (user is None) sẽ nhận danh sách rỗng (khách chỉ xem bộ từ mặc định).
    """
    if not user or not user.is_approved:
        return []

    if date and date.strip():
        try:
            datetime.strptime(date.strip(), "%Y-%m-%d")
        except ValueError:
            raise HTTPException(status_code=400, detail="Ngày không hợp lệ (YYYY-MM-DD).")

    target_date = date.strip() if (date and date.strip()) else datetime.now(VN_TZ).strftime("%Y-%m-%d")
    user_class = user.class_name or "Lớp A"

    query = db.query(StudySchedule).filter(
        StudySchedule.scheduled_date == target_date,
        (StudySchedule.class_name == "all") | (StudySchedule.class_name == user_class),
    )
    schedules = query.order_by(StudySchedule.id.desc()).all()

    return [
        {
            "id": s.id,
            "set_id": s.set_id,
            "set_title": s.set_title,
            "class_name": s.class_name,
            "scheduled_date": s.scheduled_date,
            "note": s.note or "",
            "created_at": s.created_at.isoformat() if s.created_at else "",
        }
        for s in schedules
    ]

@router.get("/admin/schedules")
def get_admin_schedules(
    class_filter: str | None = Query(None),
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    """
    Lấy toàn bộ lịch học đã phân bổ cho Admin quản lý.
    """
    query = db.query(StudySchedule)
    if class_filter and class_filter != "all":
        query = query.filter(StudySchedule.class_name == class_filter)

    schedules = query.order_by(StudySchedule.scheduled_date.asc(), StudySchedule.id.asc()).all()
    return [
        {
            "id": s.id,
            "set_id": s.set_id,
            "set_title": s.set_title,
            "class_name": s.class_name,
            "scheduled_date": s.scheduled_date,
            "note": s.note or "",
            "created_at": s.created_at.isoformat() if s.created_at else "",
        }
        for s in schedules
    ]

@router.post("/admin/schedules")
def create_schedule(
    req: CreateScheduleRequest,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    """
    Admin phân bổ 1 bộ từ vựng vào ngày cụ thể cho lớp học viên.
    """
    if not req.set_id or not req.set_title:
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp mã và tên bộ từ vựng.")
    
    if not req.scheduled_date or not req.scheduled_date.strip():
        raise HTTPException(status_code=400, detail="Vui lòng chọn ngày học.")

    clean_date = req.scheduled_date.strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", clean_date):
        raise HTTPException(status_code=400, detail="Ngày học không hợp lệ (định dạng YYYY-MM-DD).")
    try:
        datetime.strptime(clean_date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Ngày học không hợp lệ (định dạng YYYY-MM-DD).")

    schedule = StudySchedule(
        set_id=req.set_id.strip(),
        set_title=req.set_title.strip(),
        class_name=req.class_name.strip() if req.class_name else "all",
        scheduled_date=clean_date,
        note=req.note.strip() if req.note else "",
        created_by=admin.id,
        created_at=datetime.now(UTC),
    )
    db.add(schedule)
    db.commit()
    db.refresh(schedule)

    # Automatically broadcast Web Push Notification to students
    try:
        from models import PushSubscription
        from routes.push_routes import _send_and_prune

        query = db.query(PushSubscription).join(User, PushSubscription.user_id == User.id, isouter=True)
        if schedule.class_name and schedule.class_name != "all":
            query = query.filter(User.class_name == schedule.class_name)

        subs = query.all()
        notification_payload = {
            "title": "✨ Bạn ơi, giáo viên vừa giao bài mới nè! 💌",
            "body": f"Bộ từ '{schedule.set_title}' đang đợi bạn khám phá á. {schedule.note or 'Vào luyện xíu là thuộc ngay thui nè bạn ei!'} 🥰",
            "url": "/?" + urlencode({"open_set": schedule.set_id}),
            "tag": f"schedule-{schedule.id}",
            "icon": "/logo192.png",
            "badge": "/logo192.png",
        }

        for s in subs:
            sub_info = {
                "endpoint": s.endpoint,
                "keys": {
                    "p256dh": s.p256dh,
                    "auth": s.auth,
                }
            }
            background.add_task(_send_and_prune, s.id, sub_info, notification_payload)
    except Exception:
        # Non-blocking if push service fails
        pass

    return {
        "status": "success",
        "schedule": {
            "id": schedule.id,
            "set_id": schedule.set_id,
            "set_title": schedule.set_title,
            "class_name": schedule.class_name,
            "scheduled_date": schedule.scheduled_date,
            "note": schedule.note,
        },
    }

@router.delete("/admin/schedules/{schedule_id}")
def delete_schedule(
    schedule_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    """
    Admin xóa một lịch học.
    """
    schedule = db.query(StudySchedule).filter(StudySchedule.id == schedule_id).first()
    if not schedule:
        raise HTTPException(status_code=404, detail="Không tìm thấy lịch học này.")
    
    db.delete(schedule)
    db.commit()
    return {"status": "success", "message": "Đã xóa lịch học thành công."}

@router.delete("/admin/schedules-clear-all")
def clear_all_schedules(
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    """
    Xóa sạch toàn bộ lịch học (dùng cho dev/test reset).
    """
    if config.is_production:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tính năng xóa toàn bộ lịch học chỉ khả dụng trong môi trường phát triển (Development)."
        )
    db.query(StudySchedule).delete()
    db.commit()
    return {"status": "success", "message": "Đã xóa sạch toàn bộ lịch học."}

@router.post("/admin/schedules/mock-seed")
def seed_mock_schedules(
    base_date: str | None = Query(None, description="Base date in YYYY-MM-DD. Defaults to today."),
    db: Session = Depends(get_db),
    admin: User = Depends(get_admin_user),
):
    """
    Bộ công cụ sinh lịch học mẫu 7 ngày (Hôm qua, Hôm nay, Ngày mai, 4 ngày tiếp theo)
    để giáo viên / admin kiểm thử tức thì tính năng raise bài học và notification.
    """
    if config.is_production:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tính năng sinh lịch mẫu chỉ khả dụng trong môi trường phát triển (Development)."
        )
    try:
        if base_date:
            now = datetime.strptime(base_date.strip(), "%Y-%m-%d")
        else:
            now = datetime.now(VN_TZ)
    except Exception:
        now = datetime.now(VN_TZ)

    # Dọn sạch các lịch trùng base_date nếu có
    # Hoặc thêm mới một tuần học mẫu
    mock_items = [
        # Hôm qua (-1)
        {
            "offset": -1,
            "set_id": "set-default-1",
            "set_title": "Bộ từ vựng tiếng Anh cơ bản",
            "class_name": "Lớp A",
            "note": "Ôn tập 20 từ vựng nền tảng (Đã qua)",
        },
        # Hôm nay (0) - Cho Lớp A
        {
            "offset": 0,
            "set_id": "set-1789037365856",
            "set_title": "Bộ Từ Vựng BT18 - Giao Tiếp Chuẩn",
            "class_name": "Lớp A",
            "note": "⭐ BÀI HỌC HÔM NAY: Nắm vững 18 từ vựng giao tiếp quan trọng",
        },
        # Hôm nay (0) - Cho Lớp B
        {
            "offset": 0,
            "set_id": "set-guest-trial",
            "set_title": "Bộ từ vựng dùng thử (Trial Set)",
            "class_name": "Lớp B",
            "note": "Nhiệm vụ hôm nay của Lớp B: Hoàn thành 100% trước 22h",
        },
        # Ngày mai (+1) - Cho Lớp A
        {
            "offset": 1,
            "set_id": "set-no-example-demo",
            "set_title": "Từ Vựng Mẫu Không Có Ví Dụ",
            "class_name": "Lớp A",
            "note": "Chuẩn bị từ vựng giao tiếp thương mại cho buổi học ngày mai",
        },
        # Ngày kia (+2) - Cho Toàn Trung Tâm
        {
            "offset": 2,
            "set_id": "set-default-1",
            "set_title": "Bộ từ vựng tiếng Anh cơ bản",
            "class_name": "all",
            "note": "Kiểm tra tổng hợp giữa tuần toàn bộ học viên",
        },
        # 3 ngày tới (+3) - Cho Lớp B
        {
            "offset": 3,
            "set_id": "set-1789037365856",
            "set_title": "Bộ Từ Vựng BT18 - Giao Tiếp Chuẩn",
            "class_name": "Lớp B",
            "note": "Luyện phát âm chuẩn từng âm tiết",
        },
        # 4 ngày tới (+4) - Cho Lớp A
        {
            "offset": 4,
            "set_id": "set-guest-trial",
            "set_title": "Bộ từ vựng dùng thử (Trial Set)",
            "class_name": "Lớp A",
            "note": "Thử thách ghép thẻ nhanh tính giờ cuối tuần",
        },
    ]

    created_schedules = []
    for item in mock_items:
        date_str = (now + timedelta(days=item["offset"])).strftime("%Y-%m-%d")
        # Kiểm tra xem đã có lịch tương tự chưa
        existing = db.query(StudySchedule).filter(
            StudySchedule.set_id == item["set_id"],
            StudySchedule.class_name == item["class_name"],
            StudySchedule.scheduled_date == date_str,
        ).first()

        if not existing:
            sched = StudySchedule(
                set_id=item["set_id"],
                set_title=item["set_title"],
                class_name=item["class_name"],
                scheduled_date=date_str,
                note=item["note"],
                created_by=admin.id,
                created_at=datetime.now(UTC),
            )
            db.add(sched)
            created_schedules.append(sched)

    db.commit()

    return {
        "status": "success",
        "seeded_count": len(created_schedules),
        "message": f"Đã khởi tạo thành công lịch học mẫu 7 ngày ({len(created_schedules)} mục mới) xung quanh ngày {now.strftime('%Y-%m-%d')}!",
    }
