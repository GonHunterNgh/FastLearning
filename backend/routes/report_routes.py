import io
import csv
import json
import calendar
from collections import defaultdict
from datetime import datetime, date, timedelta, timezone
from typing import Optional, List, Dict, Any, Set

from fastapi import APIRouter, Depends, HTTPException, Query, Header, Response, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import func
from sqlalchemy.orm import Session

from database import get_db
from models import User, StudySet, UserActivityLog, PushSubscription
from auth import get_admin_user, decode_access_token, security
from services.activity_service import (
    get_user_activity_summary,
    calculate_user_streak,
    compute_streak_from_dates,
    parse_ref_date,
)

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
    Gom toàn bộ dữ liệu bằng truy vấn batch (WHERE user_id IN (...)) chống N+1 query.
    Đồng bộ ngưỡng Mastered: stage >= 5 (khớp 100% với Frontend srsEngine.js).
    """
    start_date, end_date, today_str = compute_date_range(period, date_param, month_param, year_param)
    ref_dt = parse_ref_date(today_str)

    # 1. Truy vấn danh sách người dùng (bao gồm học viên và admin)
    query = db.query(User)
    if class_name and class_name != "all":
        query = query.filter(User.class_name == class_name)
    users = query.all()
    user_ids = [u.id for u in users]

    # 2. Batch query toàn bộ StudySet, UserActivityLog và PushSubscription (3 câu query thay vì 4*N)
    sets_by_user: Dict[int, List[StudySet]] = defaultdict(list)
    logs_by_user: Dict[int, List[UserActivityLog]] = defaultdict(list)
    push_counts_by_user: Dict[int, int] = {}

    if user_ids:
        all_sets = db.query(StudySet).filter(StudySet.user_id.in_(user_ids)).all()
        for s in all_sets:
            sets_by_user[s.user_id].append(s)

        all_logs = db.query(UserActivityLog).filter(UserActivityLog.user_id.in_(user_ids)).all()
        for lg in all_logs:
            logs_by_user[lg.user_id].append(lg)

        push_counts_by_user = dict(
            db.query(PushSubscription.user_id, func.count(PushSubscription.id))
            .filter(PushSubscription.user_id.in_(user_ids))
            .group_by(PushSubscription.user_id)
            .all()
        )

    student_records = []

    for u in users:
        user_logs = logs_by_user.get(u.id, [])
        # A. Tầng 1: Nhật ký học tập UserActivityLog (lọc trong RAM từ batch)
        act_cards = 0
        act_reviews = 0
        act_correct = 0
        act_incorrect = 0
        act_tts = 0
        act_ai = 0
        act_seconds = 0
        act_days = 0
        active_date_objs: Set[date] = set()
        latest_reviewed_date = None

        for lg in user_logs:
            d_str = lg.activity_date or ""
            if d_str:
                if not latest_reviewed_date or d_str > latest_reviewed_date:
                    latest_reviewed_date = d_str
                has_any = any(
                    (val or 0) > 0
                    for val in (lg.cards_studied, lg.reviews_count, lg.study_seconds, lg.tts_count, lg.ai_count)
                )
                if has_any:
                    try:
                        dt_obj = datetime.strptime(d_str[:10], "%Y-%m-%d").date()
                        if dt_obj <= ref_dt:
                            active_date_objs.add(dt_obj)
                    except Exception:
                        pass

            in_period = True
            if start_date and d_str < start_date:
                in_period = False
            if end_date and d_str > end_date:
                in_period = False
            if in_period:
                act_cards += int(lg.cards_studied or 0)
                act_reviews += int(lg.reviews_count or 0)
                act_correct += int(lg.correct_count or 0)
                act_incorrect += int(lg.incorrect_count or 0)
                act_tts += int(lg.tts_count or 0)
                act_ai += int(lg.ai_count or 0)
                act_seconds += int(lg.study_seconds or 0)
                act_days += 1

        # B. Tầng 2: Phân tích StudySet.cards SRS
        sets = sets_by_user.get(u.id, [])
        sets_count = len(sets)
        total_cards = 0
        mastered = 0
        learning = 0
        new_cards = 0
        due_cards = 0
        storage_bytes = 0
        cards_reviewed_in_period = 0
        fallback_reviews_in_period = 0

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
                        # Đồng bộ chuẩn Thành thạo (Mastered) với Frontend: stage >= 5
                        if stage >= 5:
                            mastered += 1
                        elif 1 <= stage < 5:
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
                            try:
                                dt_obj = datetime.strptime(last_reviewed[:10], "%Y-%m-%d").date()
                                if dt_obj <= ref_dt:
                                    active_date_objs.add(dt_obj)
                            except Exception:
                                pass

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
        cards_studied = max(act_cards, cards_reviewed_in_period)
        reviews_count = max(act_reviews, fallback_reviews_in_period)

        # D. Tài nguyên Azure TTS, AI và DB
        tts_count = act_tts
        tts_characters = tts_count * 15
        ai_count = act_ai
        storage_kb = round(storage_bytes / 1024, 2)

        # E. Streak & Trạng thái chuyên cần (tính trong RAM từ active_date_objs)
        streak = compute_streak_from_dates(active_date_objs, ref_dt)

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
        total_answers = act_correct + act_incorrect
        if total_answers > 0:
            retention_rate = round((act_correct / total_answers) * 100, 1)
        elif total_cards > 0:
            retention_rate = round((mastered / total_cards) * 100, 1)
        else:
            retention_rate = 0.0

        push_devices = int(push_counts_by_user.get(u.id, 0))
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
            "correct_count": act_correct,
            "incorrect_count": act_incorrect,
            "study_seconds": act_seconds,
            "active_days": act_days,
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

    # 3. Tìm kiếm theo tên / username
    if search and search.strip():
        term = search.strip().lower()
        student_records = [
            s for s in student_records
            if term in s["username"].lower() or term in s["full_name"].lower()
        ]

    # 4. Sắp xếp đa tiêu chí
    sort_field = sort_by or "cards_studied"
    is_desc = (sort_order or "desc").lower() != "asc"
    valid_sort_keys = [
        "cards_studied", "mastered", "sets_count", "total_cards",
        "tts_count", "ai_count", "streak", "retention_rate", "storage_kb"
    ]
    if sort_field not in valid_sort_keys:
        sort_field = "cards_studied"

    student_records.sort(key=lambda x: x.get(sort_field, 0), reverse=is_desc)

    # 5. Gán thứ hạng Rank (1, 2, 3...)
    for rank_idx, record in enumerate(student_records, 1):
        record["rank"] = rank_idx

    # 6. Leaderboard Top 3
    leaderboard = student_records[:3]

    # 7. Summary toàn hệ thống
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
