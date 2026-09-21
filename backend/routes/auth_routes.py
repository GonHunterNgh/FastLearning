import re
import json
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, status, BackgroundTasks
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from database import get_db
from models import User, StudySet, Folder
from services.email_service import send_new_user_notification_sync
from auth import (
    hash_password,
    verify_password,
    create_access_token,
    get_current_user,
    get_current_approved_user,
    get_admin_user,
)

router = APIRouter(prefix="/api", tags=["Auth & Admin"])

class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=50)
    password: str = Field(..., min_length=6, max_length=100)
    full_name: Optional[str] = Field("", max_length=100)

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)

@router.post("/auth/register")
def register_user(req: RegisterRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    clean_username = req.username.strip().lower()
    if not re.match(r"^[a-zA-Z0-9_.-]+$", clean_username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tên đăng nhập chỉ được chứa chữ cái, số, dấu chấm, gạch dưới.",
        )
    
    existing = db.query(User).filter(User.username == clean_username).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên khác.",
        )

    # First registered user automatically becomes Admin and is auto-approved
    user_count = db.query(User).count()
    is_first_user = (user_count == 0)
    role = "admin" if is_first_user else "user"
    is_approved = True if is_first_user else False

    new_user = User(
        username=clean_username,
        hashed_password=hash_password(req.password),
        full_name=req.full_name.strip() if req.full_name else clean_username,
        role=role,
        is_approved=is_approved,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    if is_approved:
        # First user can immediately get token
        token = create_access_token({"sub": str(new_user.id), "username": new_user.username, "role": new_user.role})
        return {
            "success": True,
            "is_approved": True,
            "message": "Đăng ký thành công! Bạn là Quản trị viên đầu tiên của hệ thống.",
            "access_token": token,
            "token_type": "bearer",
            "user": {
                "id": new_user.id,
                "username": new_user.username,
                "full_name": new_user.full_name,
                "role": new_user.role,
                "is_approved": new_user.is_approved,
            },
        }
    else:
        background_tasks.add_task(
            send_new_user_notification_sync,
            new_user.username,
            new_user.full_name,
            new_user.created_at,
        )
        return {
            "success": True,
            "is_approved": False,
            "message": "Đăng ký thành công! Tài khoản của bạn đang chờ Quản trị viên phê duyệt.",
            "user": {
                "id": new_user.id,
                "username": new_user.username,
                "full_name": new_user.full_name,
                "role": new_user.role,
                "is_approved": new_user.is_approved,
            },
        }

@router.post("/auth/login")
def login_user(req: LoginRequest, db: Session = Depends(get_db)):
    clean_username = req.username.strip().lower()
    user = db.query(User).filter(User.username == clean_username).first()

    if not user or not verify_password(req.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tên đăng nhập hoặc mật khẩu không chính xác.",
        )

    if not user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn đang chờ Quản trị viên phê duyệt. Vui lòng liên hệ Admin để được kích hoạt.",
        )

    token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role})
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "username": user.username,
            "full_name": user.full_name,
            "role": user.role,
            "is_approved": user.is_approved,
        },
    }

@router.get("/auth/me")
def get_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "username": current_user.username,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "is_approved": current_user.is_approved,
        "created_at": current_user.created_at.isoformat() if current_user.created_at else "",
    }

# --- ADMIN ENDPOINTS ---

@router.get("/admin/users")
def get_all_users(admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.created_at.desc()).all()
    results = []
    for u in users:
        sets_count = db.query(StudySet).filter(StudySet.user_id == u.id).count()
        results.append({
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "role": u.role,
            "is_approved": u.is_approved,
            "created_at": u.created_at.isoformat() if u.created_at else "",
            "sets_count": sets_count,
        })
    return {"users": results}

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
    
    user.is_approved = False
    db.commit()
    return {"success": True, "message": f"Đã thu hồi quyền truy cập của {user.username}."}

@router.post("/admin/users/{user_id}/toggle-role")
def toggle_user_role(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Không thể tự thay đổi quyền của chính mình.")
    
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
    
    user.role = "admin" if user.role == "user" else "user"
    db.commit()
    return {"success": True, "new_role": user.role, "message": f"Đã đổi quyền của {user.username} thành {user.role}."}

@router.delete("/admin/users/{user_id}")
def delete_user(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Không thể tự xóa tài khoản của chính mình.")
    
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
    
    db.delete(user)
    db.commit()
    return {"success": True, "message": f"Đã xóa tài khoản {user.username}."}
