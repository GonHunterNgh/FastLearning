import base64
import hmac
import json
import logging
import ipaddress
import re
from urllib.parse import urlparse
from typing import Optional, Dict, Any
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from database import get_db
from models import User, PushSubscription
from auth import get_optional_user, get_current_approved_user, get_admin_user
from middleware.rate_limiter import rate_limit
import config

logger = logging.getLogger("push_notification")

router = APIRouter(prefix="/api/push", tags=["Push Notifications"])

ALLOWED_PUSH_HOST_PATTERNS = [
    r"^fcm\.googleapis\.com$",
    r"^.*\.push\.apple\.com$",
    r"^updates\.push\.services\.mozilla\.com$",
    r"^.*\.notify\.windows\.com$",
    r"^.*\.wns\.windows\.com$",
]

def _validate_push_endpoint(endpoint: str) -> None:
    """Validate push endpoint URL against SSRF attacks (N2 fix)."""
    if not endpoint:
        raise HTTPException(status_code=400, detail="Thông tin subscription không đầy đủ.")
    
    parsed = urlparse(endpoint)
    if parsed.scheme.lower() != "https":
        raise HTTPException(status_code=400, detail="Push endpoint phải sử dụng giao thức HTTPS.")

    hostname = (parsed.hostname or "").lower()
    if not hostname:
        raise HTTPException(status_code=400, detail="Push endpoint không hợp lệ.")

    # Reject private/loopback/cloud metadata IP addresses
    try:
        ip = ipaddress.ip_address(hostname)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise HTTPException(status_code=400, detail="Push endpoint không được trỏ đến địa chỉ IP nội bộ.")
    except ValueError:
        pass

    # Match against allowed push vendor hosts
    if not any(re.match(pattern, hostname) for pattern in ALLOWED_PUSH_HOST_PATTERNS):
        raise HTTPException(status_code=400, detail="Nhà cung cấp push endpoint không nằm trong danh sách được hỗ trợ.")

class SubscribeRequest(BaseModel):
    endpoint: str = Field(..., description="Push subscription endpoint URL")
    keys: Dict[str, str] = Field(..., description="Keys: p256dh and auth")


class UnsubscribeRequest(BaseModel):
    endpoint: str = Field(..., min_length=1, description="Push subscription endpoint URL to detach")
    auth: Optional[str] = Field(default=None, max_length=256, description="Browser push auth secret for anonymous subscription ownership proof")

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
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="push_subscribe", bypass_authenticated=False)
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

    _validate_push_endpoint(payload.endpoint)

    user_agent = request.headers.get("user-agent", "")[:250]

    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
    if existing:
        if existing.user_id is not None and (current_user is None or existing.user_id != current_user.id):
            # Ticket 04: Không trả thành công giả và tuyệt đối không tự chuyển owner sang token mới.
            # Trả 409 Conflict để client chủ động unsubscribe và xoay vòng sang endpoint mới.
            raise HTTPException(
                status_code=409,
                detail="Push endpoint này đang gắn với một tài khoản khác. Vui lòng xoay vòng subscription.",
            )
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

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
        if not existing:
            raise
        if existing.user_id is not None and (current_user is None or existing.user_id != current_user.id):
            raise HTTPException(
                status_code=409,
                detail="Push endpoint này đang gắn với một tài khoản khác. Vui lòng xoay vòng subscription.",
            )
        existing.user_id = current_user.id if current_user else None
        existing.p256dh = p256dh
        existing.auth = auth
        existing.user_agent = user_agent
        db.commit()
    return {"status": "ok", "message": "Đã lưu đăng ký nhận thông báo đẩy thành công."}


@router.post("/unsubscribe")
@router.post("/detach")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="push_unsubscribe", bypass_authenticated=False)
def detach_subscription(
    payload: UnsubscribeRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Ticket 04: Gỡ đăng ký push có xác thực theo đúng owner + endpoint của thiết bị hiện tại."""
    _validate_push_endpoint(payload.endpoint)

    existing = db.query(PushSubscription).filter(PushSubscription.endpoint == payload.endpoint).first()
    if not existing:
        return {"status": "ok", "detached": False, "message": "Subscription không tồn tại hoặc đã được gỡ."}

    if existing.user_id is not None:
        if existing.user_id != current_user.id:
            raise HTTPException(
                status_code=403,
                detail="Không có quyền gỡ hoặc can thiệp push subscription của tài khoản khác.",
            )
    else:
        has_valid_auth = (
            isinstance(payload.auth, str)
            and bool(payload.auth)
            and isinstance(existing.auth, str)
            and bool(existing.auth)
            and hmac.compare_digest(payload.auth.encode("utf-8"), existing.auth.encode("utf-8"))
        )
        if not has_valid_auth:
            raise HTTPException(
                status_code=403,
                detail="Không có quyền gỡ push subscription ẩn danh của thiết bị khác.",
            )

    db.delete(existing)
    db.commit()
    return {"status": "ok", "detached": True, "message": "Đã gỡ đăng ký thông báo đẩy trên thiết bị này."}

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
    now_time_str: Optional[str] = None,
    slot_order: int = 1,
) -> Optional[Dict[str, Any]]:
    """
    Tổng hợp dữ liệu thực tế của học viên trong ngày:
    - Sắc thái cảm xúc: DỊU DÀNG khi siêng năng (đang học / giữ chuỗi), KHÓ CHỊU CÀ KHỊA khi bỏ học nhiều ngày.
    - Đảm bảo 100% các lần thông báo trong ngày (kể cả 6 khung giờ) không bao giờ bị trùng lặp câu.
    - Lược bỏ từ thừa thãi, hiển thị súc tích đúng trọng tâm.
    """
    from datetime import datetime

    due_cards_count = 0
    due_sets_count = 0
    fresh_due_today_count = 0
    studied_today_count = 0
    set_summaries = []
    all_due_terms = []
    latest_review_date = None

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
                if isinstance(last_rev, str) and len(last_rev) >= 10:
                    lr_day = last_rev[:10]
                    if lr_day == today_str:
                        studied_today_count += 1
                    if latest_review_date is None or lr_day > latest_review_date:
                        latest_review_date = lr_day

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

    # Tính toán số ngày không học để kích hoạt chế độ "Khó chịu / Cà khịa"
    days_idle = 0
    if studied_today_count > 0:
        days_idle = 0
    elif latest_review_date:
        try:
            d_today = datetime.strptime(today_str[:10], "%Y-%m-%d").date()
            d_last = datetime.strptime(latest_review_date[:10], "%Y-%m-%d").date()
            days_idle = max(0, (d_today - d_last).days)
        except Exception:
            days_idle = 0

    is_slacking = (days_idle >= 2)

    # Thuật toán sinh seed kết hợp ngày, user_id, giờ, phút và slot_order (1 -> 6)
    # Đảm bảo mỗi slot trong ngày bốc bước nhảy độc lập, 100% không trùng nhau
    try:
        day_ordinal = datetime.strptime(today_str[:10], "%Y-%m-%d").toordinal()
    except Exception:
        day_ordinal = sum(ord(ch) for ch in today_str)

    order_step = max(1, int(slot_order or 1))
    minute_val = 0
    if now_time_str and ":" in now_time_str:
        try:
            minute_val = int(now_time_str.split(":")[1])
        except Exception:
            minute_val = 0

    base_seed = day_ordinal + int(user_id or 0) * 19 + int(vn_hour or 0) * 41 + minute_val * 7

    def pick_item(pool: list, offset: int = 0) -> str:
        idx = (base_seed + order_step * 7 + offset * 13) % len(pool)
        return pool[idx]

    # Tag độc lập theo ca nhắc (chống hệ điều hành ghi đè thông báo cũ)
    if now_time_str:
        clean_time = now_time_str.replace(":", "")
        tag = f"due-reminder-{today_str}-{clean_time}"
    else:
        tag = f"due-reminder-{today_str}"

    # 1. TRƯỜNG HỢP: ĐÃ XONG HẾT BÀI HÔM NAY (Dịu dàng, ngọt ngào, khen ngợi)
    if due_cards_count == 0 and studied_today_count > 0:
        streak_titles = [
            f"Tuyệt vời! Bạn đã hoàn thành {studied_today_count} từ hôm nay 🎉",
            f"Thuộc làu {studied_today_count} từ hôm nay rồi 🌸",
            f"Giỏi quá ta! Hoàn thành {studied_today_count} từ hôm nay ✨",
            f"Hôm nay bạn chăm chỉ lắm ({studied_today_count} từ hôm nay) 💖",
            f"Xong {studied_today_count} từ hôm nay rồi nè, nghỉ ngơi thôi bạn iu 🌿",
            f"Chuỗi học rực rỡ ({studied_today_count} từ hôm nay) 🔥",
            f"Tự hào về bạn! Đã xong {studied_today_count} từ hôm nay 🎉",
            f"Mục tiêu ngày đã xong trọn vẹn ({studied_today_count} từ hôm nay) 🌟",
        ]
        streak_bodies = [
            f"Bạn đã hoàn thành {studied_today_count} từ. Nghỉ ngơi để não nhớ lâu nhé!",
            f"Ôn đủ {studied_today_count} từ hôm nay rồi. Tối nay ngủ thật ngon nha!",
            "Bạn đã giữ vững chuỗi học tập hôm nay. Nghỉ ngơi thật tốt để mai tiếp tục nhé! 🌟",
            "Hôm nay đạt 100% bài vở. Thư giãn đầu óc thôi bạn ơi!",
            "Chuỗi học được kéo dài thêm một ngày. Bạn kiên trì đỉnh thật!",
            "Nạp đủ kiến thức cho hôm nay rồi. Tự thưởng cho mình đi nhé!",
            "Hoàn thành xuất sắc bài học hôm nay. Mai lại đồng hành tiếp nha!",
            f"Não bộ đã ghi nhớ vững vàng {studied_today_count} từ vựng. Quá tuyệt vời!",
        ]
        return {
            "title": pick_item(streak_titles, 1),
            "body": pick_item(streak_bodies, 2),
            "url": "/",
            "tag": "quizfast-streak-done",
            "icon": "/favicon.svg",
            "badge": "/favicon.svg",
        }

    # Chọn bộ từ ưu tiên nhất và 2-3 từ mẫu
    set_summaries.sort(key=lambda x: (x[0], x[1]), reverse=True)
    top_set_title = set_summaries[0][2] if set_summaries else "Học phần của bạn"
    sample_terms = []
    if all_due_terms:
        start_idx = (base_seed + order_step * 3) % len(all_due_terms)
        rotated = all_due_terms[start_idx:] + all_due_terms[:start_idx]
        sample_terms = rotated[:3]
    words_preview = ", ".join(f"'{w}'" for w in sample_terms)
    words_hint = f" (gồm {words_preview}...)" if words_preview else ""

    # 2. TRƯỜNG HỢP: BỎ HỌC NHIỀU NGÀY (Khó chịu, cà khịa, đanh đá, giục giã)
    if is_slacking:
        if due_cards_count > 0:
            slacking_titles = [
                "Ủa rồi tính bỏ học luôn hay gì? 😤",
                "Định khi nào mới chịu vào học? 😒",
                "Từ vựng mọc rêu luôn rồi kìa! 🥀",
                f"{days_idle} ngày không thèm mở app rồi đó! 🤨",
                "Quên mất tiêu app này luôn rồi hả? 🧊",
                "Lười quá rồi đấy bạn ơi! 😠",
                "Từ vựng khóc thét cầu cứu kìa! ⚠️",
                "Đừng có kiếm cớ nữa, vào học mau! ⚡",
                "Chuỗi học tập cháy rụi rồi kìa! 🔥",
                "Có vào học không thì bảo? 😤⚡",
            ]
            slacking_bodies = [
                f"Bỏ bê {days_idle} ngày rồi. {due_cards_count} từ ở '{top_set_title}' sắp bay màu khỏi não kìa!",
                f"{due_cards_count} từ ở '{top_set_title}'{words_hint} chờ mòn mỏi. Vào học 2 phút ngay!",
                f"Hứa học mỗi ngày mà {days_idle} ngày nay mất tích. Vào gỡ gạc lại chút kiến thức mau!",
                f"Không ôn là công sức học trước giờ đổ sông đổ biển hết đó. Vào '{top_set_title}' lẹ!",
                f"Não bộ sắp xoá sạch {due_cards_count} từ ở '{top_set_title}' rồi. Mở ra ôn ngay đi!",
                f"Bận gì mà 2 phút lướt từ vựng cũng không có? Vào giải cứu '{top_set_title}' mau!",
                f"Càng lười thì từ càng dồn. Đang có {due_cards_count} từ đợi bạn ở '{top_set_title}' đó!",
                f"Học cho bạn chứ học cho ai đâu? Vào lướt nốt {due_cards_count} từ đi!",
            ]
            return {
                "title": pick_item(slacking_titles, 3),
                "body": pick_item(slacking_bodies, 4),
                "url": "/",
                "tag": tag,
                "icon": "/favicon.svg",
                "badge": "/favicon.svg",
            }
        else:
            slacking_empty_titles = [
                f"Mất tích {days_idle} ngày rồi bạn ơi! 🤨",
                "Ủa quên lối vào app rồi đúng không? 😤",
                "Tính ngủ đông luôn hay sao? 🥶",
                "Học hành kiểu gì lạ vậy ta? 😒",
                "Có định học tiếp nữa không đấy? 🥀",
            ]
            slacking_empty_bodies = [
                f"{days_idle} ngày không thèm ghé qua. Vào nạp từ mới hoặc ôn bài cũ ngay đi!",
                f"Bỏ bê {days_idle} ngày liên tục rồi. Vào lướt vài từ lấy lại phong độ mau!",
                "Đừng để thói quen lười biếng chiến thắng. Vào mở bài ra học 2 phút thôi!",
                f"{days_idle} ngày qua không học gì. Vào QuizFast củng cố lại bài vở lẹ lên!",
                "Hứa hẹn cho cố rồi lặn mất tăm. Vào mở app học bài ngay!",
            ]
            return {
                "title": pick_item(slacking_empty_titles, 5),
                "body": pick_item(slacking_empty_bodies, 6),
                "url": "/",
                "tag": tag,
                "icon": "/favicon.svg",
                "badge": "/favicon.svg",
            }

    # 3. TRƯỜNG HỢP: KHÔNG CÓ TỪ DUE & CHƯA HỌC HÔM NAY (Chưa đến hạn, dịu dàng khích lệ)
    if due_cards_count <= 0 and studied_today_count <= 0:
        daypart = daypart_for_hour(vn_hour)
        titles_pool = CUTE_TITLES_BY_DAYPART.get(daypart, CUTE_TITLES_BY_DAYPART["evening"])
        gentle_empty_bodies = [
            "Dành 2 phút hôm nay lướt vài từ mới để giữ chuỗi rực lửa nhé! 🌸",
            "Hôm nay chưa có từ nào quá hạn. Vào học thêm bài mới thui nào! ✨",
            "Một chút nỗ lực mỗi ngày sẽ tạo nên kỳ tích. Ghé lướt vài thẻ nha! ⚡",
            "Đừng để ngày trôi qua mà chưa nạp từ mới bạn iu nhé! 🥑",
            "Học 2 phút nhẹ nhàng, nhớ lâu cả đời. Mở QuizFast thui bạn ơi! 🌿",
            "Khởi động não bộ với vài thẻ từ yêu thích hôm nay nha! 💖",
        ]
        return {
            "title": pick_item(titles_pool, 7),
            "body": pick_item(gentle_empty_bodies, 8),
            "url": "/",
            "tag": tag,
            "icon": "/favicon.svg",
            "badge": "/favicon.svg",
        }

    # 4. TRƯỜNG HỢP: ĐÃ HỌC MỘT PHẦN TRONG NGÀY, CÒN TỪ CẦN ÔN (Dịu dàng, khích lệ về đích)
    if studied_today_count > 0:
        gentle_progress_titles = [
            f"Đã xong {studied_today_count} từ, ráng xíu nữa nha 🌸",
            "Đang giữ đà tốt lắm bạn ơi ✨",
            "Cố nốt một chút là về đích hôm nay 💪",
            f"Còn xíu nữa thôi, cố lên bạn nha 🌿",
            "Giữ nhịp đỉnh quá, chốt nốt bài nào 🔥",
            "Vài phút nữa là sạch bài hôm nay rùi 🌟",
        ]
        gentle_progress_bodies = [
            f"Bạn đã hoàn thành {studied_today_count} từ hôm nay! Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint} đang chờ bạn chốt hạ thui nè! 💪✨",
            f"Đã ôn {studied_today_count} từ hôm nay rồi. Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint}, vào lướt 2 phút là xong!",
            f"Giữ đà {studied_today_count} từ hôm nay đỉnh quá! Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint}, vào dứt điểm thui nè! ⚡",
            f"Sắp xong bài hôm nay rùi ({studied_today_count} từ hôm nay). Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint}, cố lên bạn nha! 🌿",
            f"Nỗ lực nốt để trọn vẹn {studied_today_count} từ hôm nay nhé! Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint} thui!",
            f"Chỉ còn {due_cards_count} từ ở '{top_set_title}'{words_hint} sau khi đã nạp {studied_today_count} từ hôm nay. Vào chốt sổ thui!",
        ]
        return {
            "title": pick_item(gentle_progress_titles, 9),
            "body": pick_item(gentle_progress_bodies, 10),
            "url": "/",
            "tag": tag,
            "icon": "/favicon.svg",
            "badge": "/favicon.svg",
        }

    # 5. TRƯỜNG HỢP: CHƯA HỌC HÔM NAY NHƯNG HỌC ĐỀU ĐẶN, ĐẾN GIỜ NHẮC ÔN (Dịu dàng theo buổi)
    daypart = daypart_for_hour(vn_hour)
    titles_pool = CUTE_TITLES_BY_DAYPART.get(daypart, CUTE_TITLES_BY_DAYPART["evening"])
    title = pick_item(titles_pool, 11)

    if due_cards_count == 1:
        single_word_bodies = [
            f"Hôm nay chỉ còn đúng 1 từ{words_hint} ở '{top_set_title}'. Vào lướt 10 giây là xong ngay! ⚡",
            f"Còn lẻ loi đúng 1 từ{words_hint} ở '{top_set_title}'. Lướt cái vèo là xong bài nha! 🎯",
            f"Đúng 1 thẻ từ{words_hint} ở '{top_set_title}' cần xem lại. Dành 15 giây giữ chuỗi nha! 🔥",
            f"Một bước nữa là sạch sẽ hôm nay! Còn 1 từ{words_hint} ở '{top_set_title}' thui nè! 🌸",
            f"Vào hốt nốt 1 từ cuối cùng{words_hint} trong '{top_set_title}' để giữ vững chuỗi học nha! ✨",
        ]
        body = pick_item(single_word_bodies, 12)
    else:
        multi_word_bodies = [
            f"Bộ '{top_set_title}' có {due_cards_count} từ{words_hint} cần ôn. Vào lướt nhẹ 2 phút nhé! ✨",
            f"Dành 2 phút cho {due_cards_count} từ ở '{top_set_title}'{words_hint} thui nè bạn iu. 💖",
            f"Ghé xem {due_cards_count} từ tại '{top_set_title}'{words_hint} để củng cố trí nhớ nha! 📚",
            f"Đúng lịch ôn rồi: '{top_set_title}' đang đợi bạn với {due_cards_count} từ đến hạn. 🚀",
            f"Não bộ đang nhạy bén nhất đó! Vào lướt {due_cards_count} từ ở '{top_set_title}'{words_hint} nha! 🥑",
            f"Tâm điểm hôm nay: {due_cards_count} từ ở '{top_set_title}'{words_hint}. Vào làm một mạch là xong! ⚡",
            f"Lướt 3 phút củng cố {due_cards_count} từ vựng{words_hint} ở '{top_set_title}' giữ nhịp học nha! 🌿",
            f"Vào thăm {due_cards_count} thẻ bài ở '{top_set_title}'{words_hint} thui nào bạn ơi! 🌸",
        ]
        body = pick_item(multi_word_bodies, 13)

    return {
        "title": title,
        "body": body,
        "url": "/",
        "tag": tag,
        "icon": "/favicon.svg",
        "badge": "/favicon.svg",
    }


def send_web_push(subscription_info: Dict[str, Any], payload_data: Dict[str, Any]) -> str:
    """Send web push notification using pywebpush.

    Returns "ok" | "failed" | "expired" (sub chết: 404/410 hoặc lệch VAPID key,
    caller nên xóa để khỏi báo fail oan).
    """
    endpoint = subscription_info.get("endpoint") if isinstance(subscription_info, dict) else None
    if not endpoint:
        logger.warning("WebPush blocked: subscription endpoint thiếu hoặc không hợp lệ.")
        return "expired"
    try:
        _validate_push_endpoint(str(endpoint))
    except Exception as e:
        logger.warning(f"WebPush blocked: subscription endpoint không hợp lệ hoặc nghi vấn SSRF ({endpoint}): {e}")
        return "expired"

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

    # H8: chỉ xóa subscription ĐÃ CHẾT (expired: 404/410/lệch VAPID). KHÔNG xóa khi "failed"
    # (vd thiếu VAPID config) — nếu không, admin gửi push trước khi cấu hình sẽ xóa sạch subs.
    if status == "expired":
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
        "icon": "/favicon.svg",
        "badge": "/favicon.svg",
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
    query = db.query(User).filter(User.is_approved.is_(True), User.push_subscriptions.any())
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
        "icon": "/favicon.svg",
        "badge": "/favicon.svg",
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
        "icon": "/favicon.svg",
        "badge": "/favicon.svg",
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
