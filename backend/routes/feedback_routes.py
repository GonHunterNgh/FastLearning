import html
import json
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, Depends, HTTPException, status, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import User, Feedback
from auth import get_admin_user, decode_access_token
from middleware.rate_limiter import rate_limit

router = APIRouter(prefix="/api", tags=["Feedback"])

class CreateFeedbackRequest(BaseModel):
    feedback_type: str = Field("card_error", max_length=50) # "pronunciation" | "definition" | "system_error" | "general"
    card_id: Optional[str] = Field(None, max_length=100)
    card_term: Optional[str] = Field(None, max_length=255)
    set_title: Optional[str] = Field(None, max_length=255)
    message: str = Field(..., min_length=1, max_length=2000)
    context_info: Optional[Dict[str, Any]] = Field(default_factory=dict)

class UpdateFeedbackStatusRequest(BaseModel):
    status: str = Field("resolved", max_length=20) # "open" | "resolved"

def extract_optional_user_id(request: Request) -> Optional[int]:
    """Helper to detect user_id from Bearer token if present, otherwise returns None."""
    auth_header = request.headers.get("authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        payload = decode_access_token(token)
        if payload and "sub" in payload:
            try:
                return int(payload["sub"])
            except (ValueError, TypeError):
                pass
    return None

@router.post("/feedback")
@rate_limit(max_requests=5, window_seconds=60, endpoint_name="feedback_submit", bypass_authenticated=False)
def submit_feedback(
    req: CreateFeedbackRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    raw_message = req.message.strip()
    if not raw_message:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Nội dung phản hồi không được để trống.",
        )

    clean_message = html.escape(raw_message)
    clean_term = html.escape(req.card_term.strip()) if req.card_term else None
    clean_title = html.escape(req.set_title.strip()) if req.set_title else None

    user_id = extract_optional_user_id(request)
    
    # Store client info
    context_dict = req.context_info or {}
    context_dict["user_agent"] = request.headers.get("user-agent", "")
    
    fb = Feedback(
        user_id=user_id,
        feedback_type=req.feedback_type.strip(),
        card_id=req.card_id,
        card_term=clean_term,
        set_title=clean_title,
        message=clean_message,
        context_info=json.dumps(context_dict, ensure_ascii=False),
        status="open",
    )
    db.add(fb)
    db.commit()
    db.refresh(fb)

    return {
        "success": True,
        "id": fb.id,
        "message": "Cảm ơn bạn đã gửi phản hồi! Quản trị viên sẽ sớm kiểm tra và cập nhật.",
    }

@router.get("/admin/feedbacks")
def get_all_feedbacks(
    status_filter: Optional[str] = None, # 'open' | 'resolved' | None (all)
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    query = db.query(Feedback)
    if status_filter and status_filter in ("open", "resolved"):
        query = query.filter(Feedback.status == status_filter)
    
    feedbacks = query.order_by(Feedback.created_at.desc()).all()
    open_count = db.query(Feedback).filter(Feedback.status == "open").count()

    results = []
    for item in feedbacks:
        user_info = None
        if item.user:
            user_info = {
                "id": item.user.id,
                "username": item.user.username,
                "full_name": item.user.full_name,
                "class_name": item.user.class_name or "Chưa phân lớp",
            }

        ctx = {}
        if item.context_info:
            try:
                ctx = json.loads(item.context_info)
            except Exception:
                ctx = {}

        results.append({
            "id": item.id,
            "user": user_info,
            "feedback_type": item.feedback_type,
            "card_id": item.card_id,
            "card_term": item.card_term,
            "set_title": item.set_title,
            "message": item.message,
            "context_info": ctx,
            "status": item.status,
            "created_at": item.created_at.isoformat() if item.created_at else "",
        })

    return {
        "feedbacks": results,
        "unread_count": open_count,
        "total_count": len(results),
    }

@router.post("/admin/feedbacks/{feedback_id}/status")
def update_feedback_status(
    feedback_id: int,
    req: UpdateFeedbackStatusRequest,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    fb = db.query(Feedback).filter(Feedback.id == feedback_id).first()
    if not fb:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phản hồi này.",
        )
    
    fb.status = req.status.strip().lower()
    db.commit()
    db.refresh(fb)

    return {
        "success": True,
        "id": fb.id,
        "status": fb.status,
    }

@router.delete("/admin/feedbacks/{feedback_id}")
def delete_feedback(
    feedback_id: int,
    admin: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    fb = db.query(Feedback).filter(Feedback.id == feedback_id).first()
    if not fb:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Không tìm thấy phản hồi này.",
        )
    
    db.delete(fb)
    db.commit()

    return {"success": True, "message": "Đã xóa phản hồi thành công."}
