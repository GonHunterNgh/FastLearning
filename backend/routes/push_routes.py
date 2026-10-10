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
    """Gửi push nền + tự xóa sub đã chết (404/410/lệch VAPID) để bảng không phình.
    Chạy trong BackgroundTasks với session riêng (không dùng session của request)."""
    from database import SessionLocal
    status = send_web_push(subscription_info, payload_data)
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

    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    vn_hour = (datetime.now(timezone.utc).hour + 7) % 24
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

    users = db.query(User).filter(User.role != "admin").all()
    notified_count = 0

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

        # If user has 0 cards due today (already finished or none due), skip sending!
        if due_cards_count > 0:
            user_subs = db.query(PushSubscription).filter(PushSubscription.user_id == u.id).all()
            if not user_subs:
                continue

            title = random.choice(CUTE_TITLES[daypart])
            if due_sets_count == 1 and due_cards_count == 1:
                body = "Còn đúng 1 từ thui là xong hôm nay rùi, vào lướt 10 giây nè! ⚡"
            elif due_sets_count == 1:
                body = f"Hôm nay bạn có 1 bộ từ ({due_cards_count} từ vựng) đang đợi bạn nè. Vào lướt xíu là xong ngay thui hà! 🥰"
            else:
                body = random.choice(CUTE_BODIES).format(count=due_cards_count)

            payload = {
                "title": title,
                "body": body,
                "url": "/",
                "tag": f"due-reminder-{today_str}",
                "icon": "/logo-192.png",
                "badge": "/logo-192.png",
            }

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
