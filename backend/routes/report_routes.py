import io
import csv
import json
import calendar
from datetime import datetime, date, timedelta, timezone
from typing import Optional, List, Dict, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Header, Response, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from database import get_db
from models import User, StudySet, UserActivityLog, PushSubscription
from auth import get_admin_user, decode_access_token, security
from services.activity_service import get_user_activity_summary, calculate_user_streak

router = APIRouter(prefix="/api/admin/reports", tags=["Admin Reports"])


def get_admin_user_from_param_or_auth(
    token: Optional[str] = Query(None),
    auth: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    """Xác thực Admin từ Authorization header HOẶC query param token (dùng khi click link tải CSV)."""
    raw_token = token
    if not raw_token and auth and auth.credentials:
        raw_token = auth.credentials

    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chưa đăng nhập. Vui lòng cung cấp access token hợp lệ.",
        )

    payload = decode_access_token(raw_token)
    if not payload or "sub" not in payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
        )

    user_id = payload.get("sub")
    user = db.query(User).filter(User.id == int(user_id)).first()
    if not user or not user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản không tồn tại hoặc chưa được phê duyệt.",
        )

    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ Quản trị viên mới có quyền truy cập chức năng này.",
        )

    return user


def compute_date_range(
    period: str,
    date_param: Optional[str] = None,
    month_param: Optional[str] = None,
    year_param: Optional[str] = None,
):
    """Tính toán start_date, end_date (YYYY-MM-DD) và today_str theo chu kỳ thời gian."""
    vn_now = datetime.now(timezone(timedelta(hours=7)))
    today_str = vn_now.strftime("%Y-%m-%d")

    if date_param:
        try:
            base_date = datetime.strptime(date_param[:10], "%Y-%m-%d").date()
        except Exception:
            base_date = vn_now.date()
    else:
        base_date = vn_now.date()

    period_lower = (period or "today").lower()

    if period_lower == "today":
        start_date = base_date.strftime("%Y-%m-%d")
        end_date = base_date.strftime("%Y-%m-%d")
    elif period_lower == "week":
        start_date = (base_date - timedelta(days=6)).strftime("%Y-%m-%d")
        end_date = base_date.strftime("%Y-%m-%d")
    elif period_lower == "month":
        y, m = base_date.year, base_date.month
        if month_param and len(month_param.strip()) >= 7:
            try:
                parts = month_param.strip()[:7].split("-")
                cand_y, cand_m = int(parts[0]), int(parts[1])
                if 1 <= cand_m <= 12 and 2000 <= cand_y <= 2100:
                    y, m = cand_y, cand_m
            except Exception:
                pass
        try:
            _, last_day = calendar.monthrange(y, m)
        except Exception:
            y, m = base_date.year, base_date.month
            _, last_day = calendar.monthrange(y, m)
        start_date = f"{y:04d}-{m:02d}-01"
        end_date = f"{y:04d}-{m:02d}-{last_day:02d}"
    elif period_lower == "year":
        if year_param and len(year_param) >= 4:
            try:
                y = int(year_param[:4])
            except Exception:
                y = base_date.year
        else:
            y = base_date.year
        start_date = f"{y:04d}-01-01"
        end_date = f"{y:04d}-12-31"
    elif period_lower == "all":
        start_date = None
        end_date = None
    else:
        start_date = base_date.strftime("%Y-%m-%d")
        end_date = base_date.strftime("%Y-%m-%d")

    return start_date, end_date, today_str


def aggregate_student_reports(
    db: Session,
    period: str = "today",
    date_param: Optional[str] = None,
    month_param: Optional[str] = None,
    year_param: Optional[str] = None,
    class_name: Optional[str] = "all",
    search: Optional[str] = "",
    sort_by: Optional[str] = "cards_studied",
    sort_order: Optional[str] = "desc",
):
    """
    Thuật toán tổng hợp 2 tầng (UserActivityLog + StudySet.cards SRS):
    Thống kê tiến độ học tập, tiêu thụ tài nguyên và xếp hạng học viên.
    """
    start_date, end_date, today_str = compute_date_range(period, date_param, month_param, year_param)

    # 1. Truy vấn danh sách người dùng (bao gồm học viên và admin)
    query = db.query(User)
    if class_name and class_name != "all":
        query = query.filter(User.class_name == class_name)
    users = query.all()

    student_records = []

    for u in users:
        # A. Tầng 1: Nhật ký học tập UserActivityLog
        act_summary = get_user_activity_summary(db, u.id, start_date=start_date, end_date=end_date)

        # B. Tầng 2: Phân tích StudySet.cards SRS
        sets = db.query(StudySet).filter(StudySet.user_id == u.id).all()
        sets_count = len(sets)
        total_cards = 0
        mastered = 0
        learning = 0
        new_cards = 0
        due_cards = 0
        storage_bytes = 0
        cards_reviewed_in_period = 0
        fallback_reviews_in_period = 0
        latest_reviewed_date = None

        for s in sets:
            if not s.cards:
                continue
            cards_str = s.cards if isinstance(s.cards, str) else json.dumps(s.cards)
            storage_bytes += len(cards_str.encode("utf-8"))

            try:
                cards = json.loads(s.cards) if isinstance(s.cards, str) else s.cards
                if isinstance(cards, list):
                    for c in cards:
                        if not isinstance(c, dict):
                            continue
                        total_cards += 1
                        srs = c.get("srs", {})
                        if not isinstance(srs, dict):
                            srs = {}
                        stage = srs.get("stage", 0)
                        if stage >= 3:
                            mastered += 1
                        elif stage in (1, 2):
                            learning += 1
                        else:
                            new_cards += 1

                        due_date = srs.get("dueDate", "")
                        if due_date and due_date <= today_str:
                            due_cards += 1

                        last_reviewed = srs.get("lastReviewedDate", "")
                        if last_reviewed and isinstance(last_reviewed, str):
                            if not latest_reviewed_date or last_reviewed > latest_reviewed_date:
                                latest_reviewed_date = last_reviewed

                            # Kiểm tra xem có nằm trong chu kỳ đang lọc không
                            in_period = True
                            if start_date and last_reviewed < start_date:
                                in_period = False
                            if end_date and last_reviewed > end_date:
                                in_period = False
                            if in_period:
                                cards_reviewed_in_period += 1
                                fallback_reviews_in_period += srs.get("totalReviews", 1)
            except Exception as e:
                import logging
                logging.getLogger("quizfast.reports").warning(f"Error parsing cards JSON for set {s.id}: {e}")

        # C. Kế thừa fallback thông minh: Lấy giá trị lớn nhất giữa UserActivityLog và thẻ StudySet
        cards_studied = max(act_summary["cards_studied"], cards_reviewed_in_period)
        reviews_count = max(act_summary["reviews_count"], fallback_reviews_in_period)

        # D. Tài nguyên Azure TTS, AI và DB
        tts_count = act_summary["tts_count"]
        tts_characters = tts_count * 15 # Ước tính 15 ký tự/từ vựng phát âm
        ai_count = act_summary["ai_count"]
        storage_kb = round(storage_bytes / 1024, 2)

        # E. Streak & Trạng thái chuyên cần
        streak = calculate_user_streak(db, u.id, today_str)

        # Xác định ngày hoạt động gần nhất
        last_log = db.query(UserActivityLog.activity_date).filter(
            UserActivityLog.user_id == u.id
        ).order_by(UserActivityLog.activity_date.desc()).first()
        if last_log and last_log[0]:
            if not latest_reviewed_date or last_log[0] > latest_reviewed_date:
                latest_reviewed_date = last_log[0]

        status_val = "inactive"
        if latest_reviewed_date:
            try:
                latest_dt = datetime.strptime(latest_reviewed_date[:10], "%Y-%m-%d").date()
                today_dt = datetime.strptime(today_str[:10], "%Y-%m-%d").date()
                days_diff = (today_dt - latest_dt).days
                if days_diff <= 3:
                    status_val = "active"
                elif days_diff <= 7:
                    status_val = "warning"
                else:
                    status_val = "inactive"
            except Exception:
                status_val = "inactive"

        # F. Tỷ lệ nhớ/thuộc bài
        total_answers = act_summary["correct_count"] + act_summary["incorrect_count"]
        if total_answers > 0:
            retention_rate = round((act_summary["correct_count"] / total_answers) * 100, 1)
        elif total_cards > 0:
            retention_rate = round((mastered / total_cards) * 100, 1)
        else:
            retention_rate = 0.0

        # Kiểm tra thiết bị nhận thông báo đẩy Web Push
        push_devices = db.query(PushSubscription).filter(PushSubscription.user_id == u.id).count()
        has_push = bool(push_devices > 0)

        student_records.append({
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name or u.username,
            "role": u.role or "user",
            "class_name": getattr(u, "class_name", None) or ("Quản trị viên" if u.role == "admin" else "Lớp A"),
            "is_approved": u.is_approved,
            "has_push": has_push,
            "push_devices": push_devices,
            "cards_studied": cards_studied,
            "reviews_count": reviews_count,
            "correct_count": act_summary["correct_count"],
            "incorrect_count": act_summary["incorrect_count"],
            "study_seconds": act_summary["study_seconds"],
            "active_days": act_summary["active_days"],
            "mastered": mastered,
            "learning": learning,
            "new_cards": new_cards,
            "due_cards": due_cards,
            "sets_count": sets_count,
            "total_cards": total_cards,
            "streak": streak,
            "retention_rate": retention_rate,
            "tts_count": tts_count,
            "tts_characters": tts_characters,
            "ai_count": ai_count,
            "storage_bytes": storage_bytes,
            "storage_kb": storage_kb,
            "status": status_val,
            "last_active": latest_reviewed_date or "",
        })

    # 2. Tìm kiếm theo tên / username
    if search and search.strip():
        term = search.strip().lower()
        student_records = [
            s for s in student_records
            if term in s["username"].lower() or term in s["full_name"].lower()
        ]

    # 3. Sắp xếp đa tiêu chí
    sort_field = sort_by or "cards_studied"
    is_desc = (sort_order or "desc").lower() != "asc"
    valid_sort_keys = [
        "cards_studied", "mastered", "sets_count", "total_cards",
        "tts_count", "ai_count", "streak", "retention_rate", "storage_kb"
    ]
    if sort_field not in valid_sort_keys:
        sort_field = "cards_studied"

    student_records.sort(key=lambda x: x.get(sort_field, 0), reverse=is_desc)

    # 4. Gán thứ hạng Rank (1, 2, 3...)
    for rank_idx, record in enumerate(student_records, 1):
        record["rank"] = rank_idx

    # 5. Leaderboard Top 3
    leaderboard = student_records[:3]

    # 6. Summary toàn hệ thống
    total_students = len(student_records)
    total_cards_studied = sum(s["cards_studied"] for s in student_records)
    total_mastered = sum(s["mastered"] for s in student_records)
    total_sets = sum(s["sets_count"] for s in student_records)
    total_tts = sum(s["tts_count"] for s in student_records)
    total_ai = sum(s["ai_count"] for s in student_records)
    total_storage_kb = round(sum(s["storage_kb"] for s in student_records), 2)
    top_learner = student_records[0] if student_records else None

    summary = {
        "period": period,
        "start_date": start_date,
        "end_date": end_date,
        "total_students": total_students,
        "total_cards_studied": total_cards_studied,
        "total_mastered": total_mastered,
        "total_sets": total_sets,
        "total_tts": total_tts,
        "total_ai": total_ai,
        "total_storage_kb": total_storage_kb,
        "top_learner": top_learner,
    }

    return {
        "summary": summary,
        "leaderboard": leaderboard,
        "students": student_records,
    }


@router.get("/learning")
def get_learning_reports(
    period: str = Query("today", pattern=r"^(today|week|month|year|all)$"),
    date: Optional[str] = Query(None),
    month: Optional[str] = Query(None),
    year: Optional[str] = Query(None),
    class_name: Optional[str] = Query("all"),
    search: Optional[str] = Query(""),
    sort_by: Optional[str] = Query("cards_studied"),
    sort_order: Optional[str] = Query("desc"),
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    """
    Báo cáo tiến độ học tập & tiêu thụ tài nguyên của học viên dành cho Quản trị viên.
    Bảo vệ 100% bằng role == 'admin'.
    """
    return aggregate_student_reports(
        db=db,
        period=period,
        date_param=date,
        month_param=month,
        year_param=year,
        class_name=class_name,
        search=search,
        sort_by=sort_by,
        sort_order=sort_order,
    )


@router.get("/export-csv")
def export_reports_csv(
    period: str = Query("today", pattern=r"^(today|week|month|year|all)$"),
    date: Optional[str] = Query(None),
    month: Optional[str] = Query(None),
    year: Optional[str] = Query(None),
    class_name: Optional[str] = Query("all"),
    search: Optional[str] = Query(""),
    sort_by: Optional[str] = Query("cards_studied"),
    sort_order: Optional[str] = Query("desc"),
    admin: User = Depends(get_admin_user_from_param_or_auth),
    db: Session = Depends(get_db),
):
    """
    Xuất báo cáo tiến độ học tập sang file CSV UTF-8 with BOM (đọc font tiếng Việt chuẩn trong Excel).
    Hỗ trợ xác thực qua token query parameter hoặc Authorization header.
    """
    report_data = aggregate_student_reports(
        db=db,
        period=period,
        date_param=date,
        month_param=month,
        year_param=year,
        class_name=class_name,
        search=search,
        sort_by=sort_by,
        sort_order=sort_order,
    )

    students = report_data.get("students", [])
    summary = report_data.get("summary", {})
    start_d = summary.get("start_date") or "all"

    output = io.StringIO()
    writer = csv.writer(output)

    writer.writerow([
        "Hạng",
        "Họ và tên",
        "Tên đăng nhập",
        "Vai trò",
        "Lớp",
        "Số từ học trong kỳ",
        "Số lượt ôn",
        "Từ đã thuộc (Mastered)",
        "Đang học",
        "Từ mới",
        "Từ cần ôn",
        "Tổng từ sở hữu",
        "Số bộ từ",
        "Streak (ngày)",
        "Tỷ lệ nhớ (%)",
        "Lượt nghe TTS",
        "Ký tự TTS",
        "Lượt AI",
        "Dung lượng (KB)",
        "Trạng thái",
        "Ngày học gần nhất",
    ])

    for s in students:
        writer.writerow([
            s["rank"],
            s["full_name"],
            s["username"],
            "Quản trị viên" if s.get("role") == "admin" else "Học viên",
            s["class_name"],
            s["cards_studied"],
            s["reviews_count"],
            s["mastered"],
            s["learning"],
            s["new_cards"],
            s["due_cards"],
            s["total_cards"],
            s["sets_count"],
            s["streak"],
            f"{s['retention_rate']}%",
            s["tts_count"],
            s["tts_characters"],
            s["ai_count"],
            s["storage_kb"],
            s["status"],
            s["last_active"],
        ])

    csv_bytes = output.getvalue().encode("utf-8-sig")

    filename = f"bao-cao-hoc-tap-{period}-{start_d}.csv"
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8-sig",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Type": "text/csv; charset=utf-8-sig",
        },
    )
