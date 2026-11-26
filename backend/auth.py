import os
import secrets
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
SECRET_KEY = os.getenv("JWT_SECRET")
if not SECRET_KEY:
    raise RuntimeError("JWT_SECRET env var is required")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 14

if len(SECRET_KEY.encode("utf-8")) < 32:
    raise ValueError(
        f"JWT_SECRET phải có độ dài tối thiểu 32 bytes (256 bits) cho thuật toán {ALGORITHM}. "
        f"Độ dài hiện tại: {len(SECRET_KEY.encode('utf-8'))} bytes."
    )

security = HTTPBearer(auto_error=False)

# In-memory token revocation set + expiry trackers for raw JTIs and malformed tokens
_revoked_tokens: set = set()
_revoked_jti_exp: dict[str, datetime] = {}
_revoked_raw_fallback_exp: dict[str, datetime] = {}


def _to_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def revoke_token(token: str, db: Optional[Session] = None) -> None:
    """Add a token to the revocation list and persist to database."""
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except Exception:
        # Keep the previous best-effort behavior for malformed/expired tokens:
        # there is no durable JTI to persist, but this process must still stop
        # accepting the exact token string.
        _revoked_tokens.add(token)
        if "." not in token:
            _revoked_raw_fallback_exp[token] = datetime.now(timezone.utc) + timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)
        return

    jti = payload.get("jti")
    sub = payload.get("sub")
    exp = payload.get("exp")
    if jti and sub and exp:
        from database import SessionLocal
        from models import RevokedToken
        close_db = False
        target_db = db
        try:
            if target_db is None:
                target_db = SessionLocal()
                close_db = True
            try:
                exp_dt = datetime.fromtimestamp(exp, tz=timezone.utc)
                revoked_record = RevokedToken(
                    jti=jti,
                    user_id=int(sub),
                    expires_at=exp_dt,
                )
                target_db.merge(revoked_record)
                target_db.commit()
            except Exception:
                target_db.rollback()
                raise
        except Exception as e:
            logger.warning("Failed to persist revoked token to db: %s", type(e).__name__)
            raise HTTPException(
                status_code=503,
                detail="Unable to persist token revocation. Please try again.",
            ) from None
        finally:
            if close_db:
                target_db.close()

        # Publish in-memory state only after durable persistence succeeds. A
        # failed logout therefore leaves every worker consistent with the DB.
        _revoked_tokens.add(token)
        _revoked_tokens.add(jti)
        _revoked_jti_exp[jti] = exp_dt
        return

    _revoked_tokens.add(token)
    if "." not in token:
        _revoked_raw_fallback_exp[token] = datetime.now(timezone.utc) + timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)

def is_token_revoked(token: str, db: Optional[Session] = None) -> bool:
    """Check if a token has been revoked in-memory or in database.
    Fails closed on database error to prevent unauthorized access.
    """
    if token in _revoked_tokens:
        return True
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except Exception:
        return False

    jti = payload.get("jti")
    if not jti:
        return False
    if jti in _revoked_tokens:
        return True

    if db is not None:
        try:
            from models import RevokedToken
            exists = db.query(RevokedToken).filter(RevokedToken.jti == jti).first()
            if exists:
                _revoked_tokens.add(jti)
                exp_dt = getattr(exists, "expires_at", None)
                if isinstance(exp_dt, datetime):
                    _revoked_jti_exp[jti] = _to_utc(exp_dt)
                elif payload.get("exp"):
                    _revoked_jti_exp[jti] = datetime.fromtimestamp(payload["exp"], tz=timezone.utc)
                return True
        except Exception as e:
            logger.warning("Database error checking token revocation: %s", type(e).__name__)
            return True

    return False

def clean_expired_revoked_tokens(db: Optional[Session] = None) -> None:
    """Remove expired tokens from the revocation list and database."""
    now = datetime.now(timezone.utc)
    # Sync tracking dicts if callers cleared _revoked_tokens directly
    for k in list(_revoked_jti_exp.keys()):
        if k not in _revoked_tokens:
            _revoked_jti_exp.pop(k, None)
    for k in list(_revoked_raw_fallback_exp.keys()):
        if k not in _revoked_tokens:
            _revoked_raw_fallback_exp.pop(k, None)

    to_remove = []
    for token in list(_revoked_tokens):
        if "." not in token:
            exp_dt = _revoked_jti_exp.get(token) or _revoked_raw_fallback_exp.get(token)
            if exp_dt is not None and _to_utc(exp_dt) <= now:
                to_remove.append(token)
            continue
        try:
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            exp = payload.get("exp")
            if exp:
                exp_dt = datetime.fromtimestamp(exp, tz=timezone.utc)
                if exp_dt <= now:
                    to_remove.append(token)
        except Exception:
            to_remove.append(token)
    for token in to_remove:
        _revoked_tokens.discard(token)
        _revoked_jti_exp.pop(token, None)
        _revoked_raw_fallback_exp.pop(token, None)

    if db is not None:
        try:
            from sqlalchemy.orm import Session as OrmSession
            from models import RevokedToken
            if isinstance(db, OrmSession):
                expired_rows = db.query(RevokedToken.jti).filter(RevokedToken.expires_at <= now).all()
                for row in expired_rows:
                    if row and isinstance(row[0], str):
                        _revoked_tokens.discard(row[0])
                        _revoked_jti_exp.pop(row[0], None)
            db.query(RevokedToken).filter(RevokedToken.expires_at <= now).delete(synchronize_session=False)
            db.commit()
        except Exception:
            if db is not None:
                db.rollback()

def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    hashed = bcrypt.hashpw(password.encode("utf-8"), salt)
    return hashed.decode("utf-8")

def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False

def create_access_token(data_or_user_id=None, role: Optional[str] = None, token_version: int = 0, expires_delta: Optional[timedelta] = None, data: Optional[dict] = None) -> str:
    if data is not None:
        data_or_user_id = data
    if isinstance(data_or_user_id, dict):
        data = data_or_user_id
        uid = data.get("sub", data.get("user_id"))
        role = role if role is not None else data.get("role", "user")
        token_version = data.get("tv", data.get("token_version", token_version))
        to_encode = dict(data)
    else:
        uid = data_or_user_id
        to_encode = {}
    to_encode["sub"] = str(uid)
    to_encode["role"] = role if role is not None else "user"
    to_encode["tv"] = token_version if token_version is not None else 0
    # jti duy nhất: hai token cùng payload/exp phải khác chuỗi (tránh logout 1 phiên
    # vô tình vô hiệu token giống hệt của phiên khác, và cho phép định danh token).
    to_encode["jti"] = secrets.token_hex(16)
    to_encode["typ"] = "access"
    expire = datetime.now(timezone.utc) + (expires_delta or timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS))
    to_encode["exp"] = expire
    encoded_jwt = jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)
    return encoded_jwt

def decode_access_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except Exception:
        return None
    # Token chuyên dụng (phê duyệt user, ...) KHÔNG phải access token.
    # Access token do create_access_token() tạo không bao giờ có claim "purpose".
    if payload.get("purpose") is not None:
        return None
    return payload

def create_approval_token(user_id: int, username: str, expires_hours: int = 48) -> str:
    payload = {
        "sub": str(user_id),
        "username": username,
        "purpose": "approve_user",
        "typ": "approval",
        "jti": secrets.token_hex(16),   # dùng cho single-use ở Sprint 1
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

def get_current_user(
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

    if is_token_revoked(auth.credentials, db=db):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập đã hết hạn.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    user_id = payload.get("sub")
    try:
        uid = int(user_id)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = db.query(User).filter(User.id == uid).first()
    if not user or not user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Người dùng không tồn tại hoặc chưa được phê duyệt.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if payload.get("tv", 0) != (user.token_version or 0):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user

def get_current_approved_user(
    current_user: User = Depends(get_current_user),
) -> User:
    if not current_user.is_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản của bạn đang chờ Quản trị viên phê duyệt.",
        )
    return current_user

def get_admin_user(
    current_user: User = Depends(get_current_approved_user),
) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bạn không có quyền quản trị viên (Admin).",
        )
    return current_user

def get_optional_user(
    auth: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not auth or not auth.credentials:
        return None
    try:
        payload = decode_access_token(auth.credentials)
        if not payload or "sub" not in payload:
            return None
        # C3: Revocation check — đồng bộ với get_current_user
        if is_token_revoked(auth.credentials, db=db):
            return None
        user_id = payload.get("sub")
        try:
            uid = int(user_id)
        except (TypeError, ValueError):
            return None
        user = db.query(User).filter(User.id == uid).first()
        if not user or not user.is_approved:
            return None
        if payload.get("tv", 0) != (user.token_version or 0):
            return None
        return user
    except Exception as e:
        # C3b: log lỗi hạ tầng (DB) thay vì im lặng — vẫn fail-closed (trả None).
        logger.warning("get_optional_user error: %s", e)
        return None


# ---------- Token rieng cho extension (ghep doi bang ma) ----------
def create_extension_token(user) -> str:
    """Token dai han (90 ngay) chi dung de extension luu tu sau khi ghep doi.
    Co purpose='extension' nen decode_access_token() tu choi o moi endpoint web;
    chi /api/extension/cards chap nhan qua dependency rieng. Van chiu
    token_version va bang revoked nhu access token thuong."""
    payload = {
        "sub": str(user.id),
        "role": getattr(user, "role", "user") or "user",
        "tv": getattr(user, "token_version", 0) or 0,
        "jti": secrets.token_hex(16),
        "purpose": "extension",
        "exp": datetime.now(timezone.utc) + timedelta(days=90),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_extension_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except Exception:
        return None
    if payload.get("purpose") != "extension":
        return None
    return payload
