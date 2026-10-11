import os
from pathlib import Path
from dotenv import load_dotenv
import bcrypt
import jwt
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from database import get_db
from models import User

import logging

logger = logging.getLogger("auth_security")

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")
SECRET_KEY = os.getenv("JWT_SECRET", "quizfast-secret-key-2026-super-secure-production")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 30

DEFAULT_SECRET_KEY = "quizfast-secret-key-2026-super-secure-production"
if SECRET_KEY == DEFAULT_SECRET_KEY and (os.getenv("RENDER") or os.getenv("ENVIRONMENT") == "production"):
    raise RuntimeError(
        "JWT_SECRET chưa được cấu hình trên môi trường production. "
        "Chạy với SECRET_KEY mặc định cho phép giả mạo session admin — "
        "hãy đặt biến môi trường JWT_SECRET rồi khởi động lại. "
        "(Local dev không có RENDER/ENVIRONMENT=production vẫn chạy bình thường.)"
    )

if len(SECRET_KEY.encode("utf-8")) < 32:
    raise ValueError(
        f"JWT_SECRET phải có độ dài tối thiểu 32 bytes (256 bits) cho thuật toán {ALGORITHM}. "
        f"Độ dài hiện tại: {len(SECRET_KEY.encode('utf-8'))} bytes."
    )

security = HTTPBearer(auto_error=False)

def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    hashed = bcrypt.hashpw(password.encode("utf-8"), salt)
    return hashed.decode("utf-8")

def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False

def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (expires_delta or timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS))
    to_encode.update({"exp": expire})
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt

def decode_access_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except Exception:
        return None

def create_approval_token(user_id: int, username: str, expires_hours: int = 48) -> str:
    payload = {
        "sub": str(user_id),
        "username": username,
        "purpose": "approve_user",
        "exp": datetime.now(timezone.utc) + timedelta(hours=expires_hours),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def decode_approval_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("purpose") != "approve_user":
            return None
        return payload
    except Exception:
        return None

async def get_current_user(
    auth: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    if not auth or not auth.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Chưa đăng nhập. Vui lòng đăng nhập để tiếp tục.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    payload = decode_access_token(auth.credentials)
    if not payload or "sub" not in payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    user_id = payload.get("sub")
    user = db.query(User).filter(User.id == int(user_id)).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Người dùng không tồn tại.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user

async def get_current_approved_user(
    current_user: User = Depends(get_current_user),
) -> User:
    if not current_user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn đang chờ Quản trị viên phê duyệt.",
        )
    return current_user

async def get_admin_user(
    current_user: User = Depends(get_current_approved_user),
) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền quản trị viên (Admin).",
        )
    return current_user

async def get_optional_user(
    auth: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not auth or not auth.credentials:
        return None
    try:
        payload = decode_access_token(auth.credentials)
        if not payload or "sub" not in payload:
            return None
        user_id = payload.get("sub")
        return db.query(User).filter(User.id == int(user_id)).first()
    except Exception:
        return None
