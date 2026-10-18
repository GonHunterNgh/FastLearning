import base64
import json
import logging
from typing import Optional, Dict, Any
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import User, PushSubscription
from auth import get_optional_user, get_current_approved_user, get_admin_user
import config

logger = logging.getLogger("push_notification")

router = APIRouter(prefix="/api/push", tags=["Push Notifications"])

class SubscribeRequest(BaseModel):
    endpoint: str = Field(..., description="Push subscription endpoint URL")
    keys: Dict[str, str] = Field(..., description="Keys: p256dh and auth")

class PushMessageRequest(BaseModel):
    title: str = Field(..., description="Notification title")
    body: str = Field(..., description="Notification body")
    url: Optional[str] = Field("/", description="Target URL when clicked")
    tag: Optional[str] = Field("quizfast-general", description="Notification tag/id")
    target_class: Optional[str] = Field(None, description="Optional class filter e.g. Lớp A or all")

@router.get("/public-key")
def get_public_key():
    """Return the VAPID Public Key for client PushManager subscription."""
    return {"publicKey": config.VAPID_PUBLIC_KEY}

@router.post("/subscribe")
def register_subscription(
    payload: SubscribeRequest,
    request: Request,
    current_user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Save or update push subscription for the logged-in user."""
    p256dh = payload.keys.get("p256dh", "")
    auth = payload.keys.get("auth", "")

    if not payload.endpoint or not p256dh or not auth:
        raise HTTPException(status_code=400, detail="Thông tin subscription không đầy đủ.")

    user_agent = request.headers.get("user-agent", "")[:250]

    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
    if existing:
        existing.user_id = current_user.id if current_user else None
        existing.p256dh = p256dh
        existing.auth = auth
        existing.user_agent = user_agent
    else:
        new_sub = PushSubscription(
            user_id=current_user.id if current_user else None,
            endpoint=payload.endpoint,
            p256dh=p256dh,
            auth=auth,
            user_agent=user_agent,
        )
        db.add(new_sub)

    db.commit()
    return {"status": "ok", "message": "Đã lưu đăng ký nhận thông báo đẩy thành công."}

def daypart_for_hour(vn_hour: int) -> str:
    """Buổi trong ngày theo giờ VN (0-23) để chọn câu nhắc cho hợp cảnh."""
    if vn_hour < 11:
        return "morning"
    if vn_hour < 14:
        return "noon"
    if vn_hour < 18:
        return "afternoon"
    return "evening"


CUTE_TITLES_BY_DAYPART = {
    "morning": [
        "Chào buổi sáng, nạp từ mới thui! ☀️",
        "Sáng học 3 phút, nhớ sâu cả ngày ✨",
        "Khởi động não buổi sáng cùng QuizFast nè! 🌸",
        "Bình minh ơi, lướt nhẹ vài thẻ từ nha! 🌅",
        "Cà phê sáng + 5 phút ôn từ = Đỉnh chóp! ☕📚",
    ],
    "noon": [
        "Nghỉ trưa lướt vài từ cho vui nè! 🍱",
        "Giờ nghỉ trưa ôn nhẹ 2 phút thui 💖",
        "Trưa rảnh tay, nạp từ rảnh não 🌤️",
        "Giải lao buổi trưa, ghé thăm từ vựng xíu nha! 🥗✨",
        "Nạp năng lượng buổi trưa với vài thẻ từ nào! ⚡",
    ],
    "afternoon": [
        "Chiều rùi, ôn bài giữ nhịp thui! 🚀",
        "Chớp mắt cái tới giờ ôn từ buổi chiều nè! 🌟",
        "Chiều học nhẹ nhàng, tối nhớ siêu lâu 📚",
        "Trà chiều đã có, vào lướt từ vựng thui! 🧋✨",
        "Dành 3 phút buổi chiều củng cố trí nhớ nha! 🎯",
    ],
    "evening": [
        "Tối nay ôn từ xong ngủ siêu ngon 🌙",
        "Học xíu buổi tối, mai giỏi hơn hôm nay! 🥺✨",
        "Giữ chuỗi Streak rực lửa trước khi ngủ nè! 🔥",
        "Khép lại ngày mới bằng vài thẻ từ quen thuộc nha! 💫",
        "Tối rảnh rỗi, vào gặt trọn bộ từ đến hạn thui! 🦉📚",
    ],
}


def _clean_headword(raw_term: str) -> str:
    """Lấy từ vựng gốc ngắn gọn (bỏ phần từ loại '(n)', câu ví dụ xuống dòng) để đưa vào thông báo."""
    if not raw_term or not isinstance(raw_term, str):
        return ""
    first_line = raw_term.strip().splitlines()[0].strip()
    if " (" in first_line:
        first_line = first_line.split(" (", 1)[0].strip()
    return first_line[:28]


def is_card_due(srs: Any, today_str: str) -> bool:
    if not srs or not isinstance(srs, dict):
        return True
    due = srs.get("dueDate")
    if not due:
        return True
    return str(due)[:10] <= today_str


def build_daily_due_notification_payload(
    user_sets: list,
    today_str: str,
    vn_hour: int,
    user_id: int = 0,
    studied_today_extra: int = 0,
) -> Optional[Dict[str, Any]]:
    """
    Tổng hợp dữ liệu thực tế của học viên trong ngày (số từ đến hạn, số từ mới chạm mốc hôm nay,
    tên bộ từ ưu tiên, 2-3 từ vựng mẫu xoay vòng theo ngày, số từ đã học hôm nay)
    để sinh thông báo đẩy khác biệt mỗi ngày.
    """
    from datetime import datetime

    due_cards_count = 0
    due_sets_count = 0
    fresh_due_today_count = 0
    studied_today_count = 0
    set_summaries = []
    all_due_terms = []

    for item in user_sets:
        if isinstance(item, tuple) and len(item) >= 2:
            set_title, cards_raw = item[0] or "Học phần", item[1]
        elif isinstance(item, dict):
            set_title, cards_raw = item.get("title") or "Học phần", item.get("cards")
        else:
            set_title = getattr(item, "title", None) or "Học phần"
            cards_raw = getattr(item, "cards", None)

        if not cards_raw:
            continue
        try:
            cards = json.loads(cards_raw) if isinstance(cards_raw, str) else cards_raw
            if not isinstance(cards, list):
                continue
        except Exception:
            continue

        set_due = 0
        set_fresh_today = 0
        set_terms = []
        for c in cards:
            if not isinstance(c, dict):
                continue
            srs = c.get("srs")
            if isinstance(srs, dict):
                last_rev = srs.get("lastReviewedDate", "")
                if isinstance(last_rev, str) and last_rev[:10] == today_str:
                    studied_today_count += 1

            if is_card_due(srs, today_str):
                due_cards_count += 1
                set_due += 1
                due_date = srs.get("dueDate") if isinstance(srs, dict) else None
                if due_date and str(due_date)[:10] == today_str:
                    fresh_due_today_count += 1
                    set_fresh_today += 1
                hw = _clean_headword(c.get("term", ""))
                if hw and hw not in all_due_terms:
                    all_due_terms.append(hw)
                    set_terms.append(hw)

        if set_due > 0:
            due_sets_count += 1
            set_summaries.append((set_fresh_today, set_due, set_title, set_terms))

    studied_today_count = max(studied_today_count, int(studied_today_extra or 0))

    # Tạo seed xoay vòng theo ngày thực tế + user_id + vn_hour để mỗi ca nhắc tự động đổi mẫu câu
    try:
        day_ordinal = datetime.strptime(today_str[:10], "%Y-%m-%d").toordinal()
    except Exception:
        day_ordinal = sum(ord(ch) for ch in today_str)
    day_seed = day_ordinal + int(user_id or 0) * 7 + int(vn_hour or 0) * 31

    if due_cards_count == 0 and studied_today_count > 0:
        return {
            "title": f"Tuyệt vời! Bạn đã hoàn thành {studied_today_count} từ hôm nay 🎉",
            "body": "Bạn đã giữ vững chuỗi học tập hôm nay. Nghỉ ngơi thật tốt để mai tiếp tục nhé! 🌟",
            "url": "/",
            "tag": "quizfast-streak-done",
            "icon": "/logo192.png",
            "badge": "/logo192.png",
        }

    if due_cards_count <= 0 and studied_today_count <= 0:
        daypart = daypart_for_hour(vn_hour)
        titles_pool = CUTE_TITLES_BY_DAYPART.get(daypart, CUTE_TITLES_BY_DAYPART["evening"])
        title = titles_pool[day_seed % len(titles_pool)]
        motivational_bodies = [
            "Dành 3 phút hôm nay lướt vài từ vựng để giữ chuỗi học tập rực lửa nhé! 🔥📚",
            "Hôm nay bạn chưa có từ nào bị quá hạn! Vào học thêm từ mới hoặc củng cố bài cũ nha! 🌟",
            "Một chút nỗ lực mỗi ngày sẽ tạo nên kết quả bất ngờ. Vào làm vài thẻ bài thui nào! ⚡🥰",
            "Đừng để ngày trôi qua mà chưa nạp chút kiến thức mới nha bạn iu! Ghé QuizFast xíu nè! 🥑✨",
            "Học 3 phút nhẹ nhàng, kiến thức nhớ lâu cả đời! Mở QuizFast ngay bạn ei! 🌸📖",
        ]
        body = motivational_bodies[day_seed % len(motivational_bodies)]
        return {
            "title": title,
            "body": body,
            "url": "/",
            "tag": f"due-reminder-{today_str}",
            "icon": "/logo-192.png",
            "badge": "/logo-192.png",
        }

    # Chọn bộ từ ưu tiên nhất hôm nay (ưu tiên bộ có từ vừa chạm mốc dueDate == today_str, sau đó tới số từ due nhiều nhất)
    set_summaries.sort(key=lambda x: (x[0], x[1]), reverse=True)
    top_set_title = set_summaries[0][2] if set_summaries else "Học phần của bạn"

    # Chọn tối đa 3 từ vựng đến hạn xoay vòng theo ngày để người học thấy ngay từ cần ôn hôm nay
    sample_terms = []
    if all_due_terms:
        start_idx = day_seed % len(all_due_terms)
        rotated_terms = all_due_terms[start_idx:] + all_due_terms[:start_idx]
        sample_terms = rotated_terms[:3]
    words_preview = ", ".join(f"'{w}'" for w in sample_terms)
    words_hint = f" (gồm {words_preview}...)" if words_preview else ""

    daypart = daypart_for_hour(vn_hour)
    titles_pool = CUTE_TITLES_BY_DAYPART.get(daypart, CUTE_TITLES_BY_DAYPART["evening"])

    if studied_today_count > 0:
        progress_titles = [
            f"Hôm nay bạn đã thuộc {studied_today_count} từ rùi, cố nốt xíu nè! 🔥",
            f"Giữ đà đỉnh quá ({studied_today_count} từ đã xong hôm nay)! ⚡",
            f"Sắp về đích ngày {today_str[8:10]}/{today_str[5:7]} rùi ({studied_today_count} từ đã ôn)! 🌟",
        ]
        title = progress_titles[day_seed % len(progress_titles)]
        body = (
            f"Bạn đã hoàn thành {studied_today_count} từ hôm nay! "
            f"Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint} đang chờ bạn chốt hạ thui nè! 💪✨"
        )
    else:
        title = titles_pool[day_seed % len(titles_pool)]
        if due_sets_count == 1 and due_cards_count == 1:
            body = f"Hôm nay bộ '{top_set_title}' chỉ còn đúng 1 từ{words_hint} cần ôn thui, vào lướt 10 giây là xong ngay! ⚡"
        elif due_sets_count == 1:
            single_set_bodies = [
                f"Bộ '{top_set_title}' có {due_cards_count} từ vựng{words_hint} đến lịch ôn hôm nay. Vào lướt 2 phút là thuộc làu nè! 🥰",
                f"Đừng quên {due_cards_count} từ trong bộ '{top_set_title}'{words_hint} đang đợi bạn củng cố trí nhớ hôm nay nha! 📚✨",
                f"Điểm danh ngày mới cùng bộ '{top_set_title}': {due_cards_count} từ{words_hint} đã sẵn sàng để bạn chinh phục! 🚀",
            ]
            body = single_set_bodies[day_seed % len(single_set_bodies)]
        else:
            fresh_note = (
                f" (trong đó {fresh_due_today_count} từ vừa chạm mốc ôn mới hôm nay)"
                if fresh_due_today_count > 0 and fresh_due_today_count < due_cards_count
                else ""
            )
            multi_set_bodies = [
                f"Tâm điểm hôm nay: bộ '{top_set_title}' và {due_sets_count - 1} bộ khác có {due_cards_count} từ cần ôn{fresh_note}{words_hint}. Vào ôn gộp 1 phiên là gọn sạch! ⚡",
                f"Có {due_cards_count} từ vựng{words_hint} tại '{top_set_title}' (+{due_sets_count - 1} bộ) đang xếp hàng đợi bạn nè{fresh_note}. Lướt 3 phút giữ chuỗi nha! 🔥",
                f"Não bộ đang độ nhạy nhất đó! Ghé xử lý {due_cards_count} từ đến hạn ở '{top_set_title}' & {due_sets_count - 1} bộ khác{words_hint} thui bạn iu! 🥑📚",
                f"Nhắc nhẹ ngày {today_str[8:10]}/{today_str[5:7]}: '{top_set_title}' cùng {due_sets_count - 1} bộ có {due_cards_count} từ đến kỳ lặp lại ngắt quãng{words_hint}! 🌟",
            ]
            body = multi_set_bodies[day_seed % len(multi_set_bodies)]

    return {
        "title": title,
        "body": body,
        "url": "/",
        "tag": f"due-reminder-{today_str}",
        "icon": "/logo-192.png",
        "badge": "/logo-192.png",
    }


def send_web_push(subscription_info: Dict[str, Any], payload_data: Dict[str, Any]) -> str:
    """Send web push notification using pywebpush.

    Returns "ok" | "failed" | "expired" (sub chết: 404/410 hoặc lệch VAPID key,
    caller nên xóa để khỏi báo fail oan).
    """
    if not config.VAPID_PRIVATE_KEY_B64:
        logger.warning("WebPush disabled: VAPID_PRIVATE_KEY_B64 chưa cấu hình, bỏ qua gửi push.")
        return "failed"
    try:
        from pywebpush import webpush, WebPushException
        from py_vapid import Vapid

        private_key_pem = base64.b64decode(config.VAPID_PRIVATE_KEY_B64.strip())
        vapid = Vapid.from_pem(private_key_pem)

        webpush(
            subscription_info=subscription_info,
            data=json.dumps(payload_data, ensure_ascii=False),
            vapid_private_key=vapid,
            vapid_claims={"sub": config.VAPID_CLAIMS_SUB},
            timeout=10,
        )
        return "ok"
    except Exception as e:
        resp = getattr(e, "response", None)
        status = getattr(resp, "status_code", None)
        try:
            body = (resp.text or "") if resp is not None else ""
        except Exception:
            body = ""
        if status in (404, 410) or "VapidPkHashMismatch" in body or "expired" in body.lower():
            logger.warning(f"WebPush subscription hết hạn ({status}), caller nên xóa: {e}")
            return "expired"
        logger.warning(f"WebPush delivery failed: {e}")
        return "failed"

def _send_and_prune(sub_id: int, subscription_info: Dict[str, Any], payload_data: Dict[str, Any]) -> str:
    """Gửi push nền + tự xóa sub đã chết (404/410/lệch VAPID/lỗi không gửi được) để bảng không phình.
    Chạy trong BackgroundTasks với session riêng (không dùng session của request)."""
    from database import SessionLocal
    try:
        status = send_web_push(subscription_info, payload_data)
    except Exception as e:
        logger.warning(f"WebPush unexpected error in _send_and_prune: {e}")
        status = "failed"

    if status != "ok":
        db = SessionLocal()
        try:
            row = db.query(PushSubscription).filter(PushSubscription.id == sub_id).first()
            if row is not None:
                db.delete(row)
                db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()
    return status

@router.post("/broadcast")
def broadcast_notification(
    payload: PushMessageRequest,
    background: BackgroundTasks,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Admin broadcasts a push notification to users."""
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Chỉ Quản trị viên mới có quyền gửi thông báo đẩy.")

    query = db.query(PushSubscription).join(User, PushSubscription.user_id == User.id, isouter=True)
    if payload.target_class and payload.target_class != "all":
        query = query.filter(User.class_name == payload.target_class)

    subs = query.all()

    notification_payload = {
        "title": payload.title,
        "body": payload.body,
        "url": payload.url or "/",
        "tag": payload.tag or "quizfast-notif",
        "icon": "/logo-192.png",
        "badge": "/logo-192.png",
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

    # Delivery is background-queued (BackgroundTasks); counts below are QUEUED, not delivered.
    return {
        "status": "ok",
        "total_targets": len(subs),
        "queued": len(subs),
    }

SYSTEM_FIXED_REMINDER_TIMES = ["07:59", "12:29", "20:29"]
MAX_USER_CUSTOM_REMINDERS = 3
MAX_TOTAL_DAILY_REMINDERS = 6


def get_user_custom_reminder_times(user: User) -> list[str]:
    """Lấy danh sách tối đa 3 khung giờ nhắc tùy chỉnh riêng của người dùng."""
    raw_multi = getattr(user, "reminder_times", None)
    raw_single = getattr(user, "reminder_time", None)
    slots = []
    if raw_multi:
        slots = [s.strip() for s in str(raw_multi).split(",") if s.strip()]
    elif raw_single:
        slots = [s.strip() for s in str(raw_single).split(",") if s.strip()]
    # Loại trừ các khung giờ trùng với giờ cố định của hệ thống
    slots = [s for s in slots if s not in SYSTEM_FIXED_REMINDER_TIMES]
    return slots[:MAX_USER_CUSTOM_REMINDERS]


def get_user_reminder_times(user: User) -> list[str]:
    """
    Lấy toàn bộ danh sách khung giờ nhắc học hiệu lực của người dùng
    (3 khung giờ cố định hệ thống + tối đa 3 khung giờ riêng = tối đa 6 lần/ngày).
    """
    custom = get_user_custom_reminder_times(user)
    merged = sorted(list(set(SYSTEM_FIXED_REMINDER_TIMES + custom)))
    return merged[:MAX_TOTAL_DAILY_REMINDERS]


def select_reminder_candidates(db: Session, hhmm: Optional[str] = None) -> list[User]:
    """
    Truy vấn người học có khung giờ nhắc khớp hhmm và có ít nhất 1 thiết bị đăng ký nhận push:
    - Nếu hhmm là một trong các giờ cố định của hệ thống (07:59, 12:29, 20:29):
      TẤT CẢ người dùng đã bật push đều là ứng viên nhận thông báo (không phụ thuộc vào tiến độ học).
    - Nếu hhmm là khung giờ tùy chỉnh khác:
      Chỉ chọn các user có cài đặt hhmm trong danh sách khung giờ riêng của họ.
    - Không loại trừ theo role (admin cũng là người học).
    """
    query = db.query(User).filter(User.push_subscriptions.any())
    if hhmm is None:
        return query.all()

    if hhmm in SYSTEM_FIXED_REMINDER_TIMES:
        return query.all()

    from sqlalchemy import or_
    candidates = query.filter(
        or_(
            User.reminder_time == hhmm,
            User.reminder_times.contains(hhmm),
        )
    ).all()
    return [u for u in candidates if hhmm in get_user_custom_reminder_times(u)]

@router.post("/send-due-reminders")
def send_due_reminders(
    background: BackgroundTasks,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """
    Quét danh sách học viên có từ vựng đến hạn hôm nay và gửi thông báo nhắc học với văn phong đáng yêu.
    """
    from datetime import datetime, timezone
    import random
    from models import StudySet

    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Chỉ Quản trị viên mới có quyền kích hoạt gửi nhắc học hàng loạt.")

    from datetime import timedelta
    vn_now = datetime.now(timezone(timedelta(hours=7)))
    today_str = vn_now.strftime("%Y-%m-%d")
    vn_hour = vn_now.hour
    daypart = daypart_for_hour(vn_hour)

    CUTE_TITLES = {
        "morning": [
            "Chào buổi sáng, học xíu nè! ☀️",
            "Nạp từ mới buổi sáng thui! 🌸",
            "Sáng học 3 phút, nhớ cả ngày ✨",
        ],
        "noon": [
            "Nghỉ trưa lướt vài từ nè! 🍱",
            "Giờ nghỉ ôn xíu cho vui 💖",
            "Trưa rảnh tay, học rảnh não 🌤️",
        ],
        "afternoon": [
            "Chiều rùi, ôn bài thui! 🚀",
            "Chớp mắt cái là đến giờ ôn bài nè! 🌟",
            "Chiều học nhẹ, tối nhớ lâu 📚",
        ],
        "evening": [
            "Tối nay ôn từ rồi ngủ ngon 🌙",
            "Học đi bạn ei, mai giỏi hơn! 🥺✨",
            "Giữ chuỗi học trước khi ngủ nè! 🔥",
        ],
    }

    CUTE_BODIES = [
        "Có {count} từ vựng đang xếp hàng đợi bạn ghé thăm nè. Vào lướt xíu là xong ngay thui hà! 🥰",
        "Đừng để mấy từ vựng cô đơn nha! Hôm nay có {count} từ cần bạn ôn lại đó, cố lên nè! 💪✨",
        "Vào làm bài 3 phút thui bạn ei, giữ vững phong độ đỉnh nóc kịch trần nào! 🌟",
        "Não bộ đang sẵn sàng nạp năng lượng rùi á! Ôn ngay {count} từ hôm nay nha bạn iu! 🥑📚",
        "Từ vựng nhớ bạn lắm rùi đó! Ghé ôn {count} từ cho tụi nó vui nè! 💌",
        "Hôm nay chưa học là mai quên đó nha! Còn {count} từ đang đợi bạn! ⏰",
        "Ôn {count} từ thui là giữ được chuỗi học rùi, dễ ẹc hà! 🎯",
        "Bạn iu ơi, {count} từ hôm nay xong là ngủ ngon lắm á! 🌙✨",
    ]

    users = select_reminder_candidates(db)
    notified_count = 0

    from collections import defaultdict
    user_ids = [u.id for u in users]
    sets_by_user = defaultdict(list)
    subs_by_user = defaultdict(list)
    if user_ids:
        for uid, s_title, cards_raw in db.query(StudySet.user_id, StudySet.title, StudySet.cards).filter(StudySet.user_id.in_(user_ids)).all():
            sets_by_user[uid].append((s_title, cards_raw))
        for sub in db.query(PushSubscription).filter(PushSubscription.user_id.in_(user_ids)).all():
            subs_by_user[sub.user_id].append(sub)

    for u in users:
        user_subs = subs_by_user.get(u.id, [])
        if not user_subs:
            continue
        payload = build_daily_due_notification_payload(
            sets_by_user.get(u.id, []),
            today_str=today_str,
            vn_hour=vn_hour,
            user_id=u.id,
        )
        if payload is not None:

            for s in user_subs:
                sub_info = {
                    "endpoint": s.endpoint,
                    "keys": {
                        "p256dh": s.p256dh,
                        "auth": s.auth,
                    }
                }
                background.add_task(_send_and_prune, s.id, sub_info, payload)
                notified_count += 1

    # Background-queued nên đây là số đã xếp hàng, không phải đã gửi tới tay.
    return {
        "status": "ok",
        "message": f"Đã xếp hàng gửi nhắc nhở siêu dễ thương tới {notified_count} thiết bị của học viên!",
        "queued_devices": notified_count,
    }


class StudentReminderRequest(BaseModel):
    user_id: int = Field(..., description="Target student user ID")
    title: Optional[str] = Field(None, description="Custom title, or default if empty")
    body: Optional[str] = Field(None, description="Custom message, or default if empty")
    url: Optional[str] = Field("/", description="Target URL")


class BroadcastReminderRequest(BaseModel):
    title: Optional[str] = Field(None, description="Tiêu đề thông báo")
    body: Optional[str] = Field(None, description="Nội dung nhắc nhở")
    target_class: Optional[str] = Field("all", description="Lớp mục tiêu hoặc all")
    url: Optional[str] = Field("/", description="Đường dẫn")


@router.post("/send-student-reminder")
def send_student_reminder(
    payload: StudentReminderRequest,
    background: BackgroundTasks,
    current_user: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    """Admin gửi thông báo đẩy nhắc nhở riêng cho 1 học viên cụ thể."""
    target_user = db.query(User).filter(User.id == payload.user_id).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="Không tìm thấy học viên này.")

    subs = db.query(PushSubscription).filter(PushSubscription.user_id == target_user.id).all()

    default_title = f"Học xíu nè {target_user.full_name or target_user.username}! 🌟"
    default_body = "Đừng quên dành 3 phút ôn bài hôm nay để giữ vững chuỗi học tập nhé! 🔥📚"

    notification_payload = {
        "title": payload.title.strip() if (payload.title and payload.title.strip()) else default_title,
        "body": payload.body.strip() if (payload.body and payload.body.strip()) else default_body,
        "url": payload.url or "/",
        "tag": f"student-remind-{target_user.id}",
        "icon": "/logo-192.png",
        "badge": "/logo-192.png",
    }

    queued_count = 0
    for s in subs:
        sub_info = {
            "endpoint": s.endpoint,
            "keys": {
                "p256dh": s.p256dh,
                "auth": s.auth,
            }
        }
        background.add_task(_send_and_prune, s.id, sub_info, notification_payload)
        queued_count += 1

    return {
        "status": "ok",
        "user_id": target_user.id,
        "username": target_user.username,
        "full_name": target_user.full_name,
        "has_subscription": len(subs) > 0,
        "queued_devices": queued_count,
        "message": (
            f"Đã gửi nhắc nhở tới {queued_count} thiết bị của {target_user.full_name or target_user.username}!"
            if queued_count > 0
            else f"Học viên {target_user.full_name or target_user.username} chưa đăng ký nhận thông báo đẩy trên thiết bị trình duyệt."
        )
    }


@router.post("/send-broadcast-reminder")
def send_broadcast_reminder(
    payload: BroadcastReminderRequest,
    background: BackgroundTasks,
    current_user: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    """Admin gửi thông báo nhắc học đến toàn bộ học viên (hoặc theo lớp)."""
    query = db.query(PushSubscription).join(User, PushSubscription.user_id == User.id)
    if payload.target_class and payload.target_class != "all":
        query = query.filter(User.class_name == payload.target_class)
    else:
        query = query.filter(User.role != "admin")

    subs = query.all()

    default_title = "Nhắc nhở học tập: Ôn bài thôi bạn ơi! 🔥"
    default_body = "Hôm nay bạn đã ôn từ vựng chưa? Dành 3 phút lướt bài để giữ vững chuỗi phong độ nhé! ✨📚"

    notification_payload = {
        "title": payload.title.strip() if (payload.title and payload.title.strip()) else default_title,
        "body": payload.body.strip() if (payload.body and payload.body.strip()) else default_body,
        "url": payload.url or "/",
        "tag": "broadcast-study-reminder",
        "icon": "/logo192.png",
        "badge": "/logo192.png",
    }

    queued_count = 0
    for s in subs:
        sub_info = {
            "endpoint": s.endpoint,
            "keys": {
                "p256dh": s.p256dh,
                "auth": s.auth,
            }
        }
        background.add_task(_send_and_prune, s.id, sub_info, notification_payload)
        queued_count += 1

    total_students = db.query(User).filter(User.role != "admin").count()

    return {
        "status": "ok",
        "total_students": total_students,
        "queued_devices": queued_count,
        "message": (
            f"Đã xếp hàng gửi thông báo nhắc học đến {queued_count} thiết bị của học viên!"
            if queued_count > 0
            else "Hiện chưa có thiết bị học viên nào bật thông báo đẩy trên trình duyệt."
        )
    }
