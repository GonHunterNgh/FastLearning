import json
from datetime import datetime, date, timedelta, timezone
from typing import Optional, Dict, Any, Union, Set
from sqlalchemy.orm import Session
from sqlalchemy import func
from models import UserActivityLog, StudySet

def record_activity(
    db: Session,
    user_id: int,
    date_str: str,
    cards_studied: int = 0,
    reviews_count: int = 0,
    correct_count: int = 0,
    incorrect_count: int = 0,
    tts_count: int = 0,
    ai_count: int = 0,
    study_seconds: int = 0,
) -> UserActivityLog:
    """Ghi nhận hoặc cộng dồn nhật ký học tập & tiêu thụ tài nguyên của user theo ngày."""
    vn_tz = timezone(timedelta(hours=7))
    today_vn = datetime.now(vn_tz).date()
    yesterday_vn = today_vn - timedelta(days=1)
    tomorrow_vn = today_vn + timedelta(days=1)

    if not date_str or not isinstance(date_str, str):
        date_str = today_vn.strftime("%Y-%m-%d")
    else:
        try:
            parsed = datetime.strptime(date_str.strip()[:10], "%Y-%m-%d").date()
            if yesterday_vn <= parsed <= tomorrow_vn:
                date_str = parsed.strftime("%Y-%m-%d")
            else:
                date_str = today_vn.strftime("%Y-%m-%d")
        except Exception:
            date_str = today_vn.strftime("%Y-%m-%d")

    log = db.query(UserActivityLog).filter(
        UserActivityLog.user_id == user_id,
        UserActivityLog.activity_date == date_str
    ).first()

    if not log:
        log = UserActivityLog(
            user_id=user_id,
            activity_date=date_str,
            cards_studied=cards_studied,
            reviews_count=reviews_count,
            correct_count=correct_count,
            incorrect_count=incorrect_count,
            tts_count=tts_count,
            ai_count=ai_count,
            study_seconds=study_seconds,
        )
        db.add(log)
    else:
        log.cards_studied += cards_studied
        log.reviews_count += reviews_count
        log.correct_count += correct_count
        log.incorrect_count += incorrect_count
        log.tts_count += tts_count
        log.ai_count += ai_count
        log.study_seconds += study_seconds

    db.commit()
    db.refresh(log)
    return log


def get_user_activity_summary(
    db: Session,
    user_id: int,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None
) -> Dict[str, Any]:
    """Tính tổng chỉ số học tập & tài nguyên của 1 user trong khoảng ngày."""
    query = db.query(
        func.sum(UserActivityLog.cards_studied).label("total_cards_studied"),
        func.sum(UserActivityLog.reviews_count).label("total_reviews"),
        func.sum(UserActivityLog.correct_count).label("total_correct"),
        func.sum(UserActivityLog.incorrect_count).label("total_incorrect"),
        func.sum(UserActivityLog.tts_count).label("total_tts"),
        func.sum(UserActivityLog.ai_count).label("total_ai"),
        func.sum(UserActivityLog.study_seconds).label("total_seconds"),
        func.count(UserActivityLog.id).label("active_days"),
    ).filter(UserActivityLog.user_id == user_id)

    if start_date:
        query = query.filter(UserActivityLog.activity_date >= start_date)
    if end_date:
        query = query.filter(UserActivityLog.activity_date <= end_date)

    res = query.first()
    return {
        "cards_studied": int(res.total_cards_studied or 0),
        "reviews_count": int(res.total_reviews or 0),
        "correct_count": int(res.total_correct or 0),
        "incorrect_count": int(res.total_incorrect or 0),
        "tts_count": int(res.total_tts or 0),
        "ai_count": int(res.total_ai or 0),
        "study_seconds": int(res.total_seconds or 0),
        "active_days": int(res.active_days or 0),
    }


def parse_ref_date(reference_date: Optional[Union[str, date, datetime]] = None) -> date:
    if reference_date:
        if isinstance(reference_date, str):
            try:
                return datetime.strptime(reference_date[:10], "%Y-%m-%d").date()
            except Exception:
                return datetime.now(timezone(timedelta(hours=7))).date()
        elif isinstance(reference_date, datetime):
            return reference_date.date()
        elif isinstance(reference_date, date):
            return reference_date
    return datetime.now(timezone(timedelta(hours=7))).date()


def compute_streak_from_dates(active_date_objs: Set[date], ref_dt: date) -> int:
    """Tính chuỗi ngày liên tục từ tập hợp các ngày hoạt động (O(streak) trong RAM, 0 query DB)."""
    if not active_date_objs:
        return 0
    filtered = {d for d in active_date_objs if d <= ref_dt}
    if not filtered:
        return 0
    if ref_dt in filtered:
        current = ref_dt
        streak = 0
        while current in filtered:
            streak += 1
            current -= timedelta(days=1)
        return streak
    elif (ref_dt - timedelta(days=1)) in filtered:
        current = ref_dt - timedelta(days=1)
        streak = 0
        while current in filtered:
            streak += 1
            current -= timedelta(days=1)
        return streak
    return 0


def calculate_user_streak(
    db: Session,
    user_id: int,
    reference_date: Optional[Union[str, date, datetime]] = None
) -> int:
    """
    Tính streak (chuỗi ngày học liên tục) dựa trên:
    1. UserActivityLog (có học thẻ, review, nghe loa hoặc học time)
    2. StudySet cards (lastReviewedDate trong SRS cards)
    """
    ref_dt = parse_ref_date(reference_date)
    active_date_objs: Set[date] = set()

    # 1. Đọc từ UserActivityLog
    logs = db.query(UserActivityLog.activity_date).filter(
        UserActivityLog.user_id == user_id,
        (
            (UserActivityLog.cards_studied > 0)
            | (UserActivityLog.reviews_count > 0)
            | (UserActivityLog.study_seconds > 0)
            | (UserActivityLog.tts_count > 0)
            | (UserActivityLog.ai_count > 0)
        )
    ).all()
    for (d_str,) in logs:
        if d_str:
            try:
                dt_obj = datetime.strptime(d_str[:10], "%Y-%m-%d").date()
                if dt_obj <= ref_dt:
                    active_date_objs.add(dt_obj)
            except Exception:
                pass

    # 2. Đọc từ StudySet cards fallback / supplement
    sets = db.query(StudySet.cards).filter(StudySet.user_id == user_id).all()
    for (cards_json,) in sets:
        if not cards_json:
            continue
        try:
            cards = json.loads(cards_json) if isinstance(cards_json, str) else cards_json
            if isinstance(cards, list):
                for card in cards:
                    if isinstance(card, dict):
                        srs = card.get("srs", {})
                        if isinstance(srs, dict):
                            lrd = srs.get("lastReviewedDate")
                            if lrd and isinstance(lrd, str):
                                try:
                                    dt_obj = datetime.strptime(lrd[:10], "%Y-%m-%d").date()
                                    if dt_obj <= ref_dt:
                                        active_date_objs.add(dt_obj)
                                except Exception:
                                    pass
        except Exception:
            pass

    return compute_streak_from_dates(active_date_objs, ref_dt)
