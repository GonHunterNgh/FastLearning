"""Extension routes: nhận thẻ từ vựng từ extension trình duyệt QuizFast.

POST /api/extension/cards — thêm 1 thẻ vào bộ của chính user đang đăng nhập
(bộ đích tìm theo tiêu đề, mặc định "Từ vựng từ web"; chưa có thì tạo mới).
Bắt buộc JWT của tài khoản đã được duyệt (get_current_approved_user).
Payload bị giới hạn kích thước bằng pydantic; user_id luôn lấy từ token,
không bao giờ nhận từ client. Thẻ ghi đúng format createEmptyCard của frontend.
"""
import hashlib
import json
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import get_db
from models import ExtensionPairCode, Folder, StudySet, User
from auth import (
    create_extension_token,
    decode_extension_token,
    get_current_approved_user,
    get_current_user,
    is_token_revoked,
)
from middleware.rate_limiter import resolve_client_ip
from routes.sync_routes import _enqueue_set_words

router = APIRouter(prefix="/api/extension", tags=["Extension"])

DEFAULT_SET_TITLE = "Từ vựng từ web"
MAX_CARDS_PER_SET = 5000
ALLOWED_POS = {"n", "v", "adj", "adv", "prep", "idiom", "phrase", "other"}


# ---------- Ghep doi bang ma (extension v1.1) ----------
# Van de: tai khoan dang nhap bang Google khong co mat khau nen khong dang nhap
# thang vao extension duoc. Luong ghep doi: extension goi /pair/start lay ma
# 8 ky tu (PAIR_CODE_ALPHABET) + pair_secret -> user nhap ma o trang web /extension/pair/ khi dang dang
# nhap -> extension hoi /pair/poll bang pair_secret de nhan token rieng. Ma song 60 giay.
# Ma chi la "so thu tu cong khai"; pair_secret (kho doan) moi la chiu khoa nhan
# token, nen do ma chi gan extension vao nham tai khoan cua ke do (trang ghep
# doi hien ro username + options cua extension hien tai khoan da ghep).
security = HTTPBearer(auto_error=False)

PAIR_TTL_SECONDS = 60
PAIR_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # bo I, L, O, 0, 1 cho khoi nham


def _norm_code(raw: str) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())
PAIR_MAX_ACTIVE_PER_IP = 5
PAIR_MAX_CLAIM_FAILS = 10
_claim_fails: Dict[int, List[int]] = {}


def _sha(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


async def get_extension_user(
    auth: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    """Chap nhan ca 2 loai token: access token web thuong (qua get_current_user)
    va token extension (purpose='extension', kiem tra thu cong cung cac dieu
    kien: revoked, user ton tai + da duyet, token_version khop)."""
    if not auth or not auth.credentials:
        raise HTTPException(status_code=401, detail="Chưa đăng nhập. Vui lòng đăng nhập để tiếp tục.")
    token = auth.credentials
    payload = decode_extension_token(token)
    if payload is None:
        user = await get_current_user(auth, db)
        if not user.is_approved:
            raise HTTPException(status_code=403, detail="Tài khoản của bạn đang chờ Quản trị viên phê duyệt.")
        return user
    if is_token_revoked(token, db=db):
        raise HTTPException(status_code=401, detail="Phiên đăng nhập đã hết hạn.")
    try:
        uid = int(payload.get("sub"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.")
    user = db.query(User).filter(User.id == uid).first()
    if not user or not user.is_approved:
        raise HTTPException(status_code=401, detail="Người dùng không tồn tại hoặc chưa được phê duyệt.")
    if payload.get("tv", 0) != (user.token_version or 0):
        raise HTTPException(status_code=401, detail="Token revoked")
    return user


class PairStartRequest(BaseModel):
    device_label: Optional[str] = Field(default=None, max_length=100)


class PairClaimRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=12)


class PairPollRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=12)
    pair_secret: str = Field(..., min_length=10, max_length=200)


class ExtensionCardRequest(BaseModel):
    term: str = Field(..., min_length=1, max_length=200)
    pos: str = Field(default="other", max_length=20)
    ipa: str = Field(default="", max_length=200)
    definition: str = Field(..., min_length=1, max_length=1000)
    example: str = Field(default="", max_length=1000)
    example_vi: str = Field(default="", max_length=1000)
    set_title: Optional[str] = Field(default=None, max_length=255)
    set_id: Optional[str] = Field(default=None, max_length=100)


def build_card(payload: ExtensionCardRequest, ts_ms: int) -> Dict[str, Any]:
    """Dựng thẻ đúng format createEmptyCard của frontend (pos luôn là chuỗi tag)."""
    pos = payload.pos if payload.pos in ALLOWED_POS else "other"
    rand_suffix = secrets.token_hex(4)
    return {
        "id": f"card-{ts_ms}-{rand_suffix}",
        "term": payload.term.strip(),
        "pos": pos,
        "ipa": payload.ipa.strip(),
        "definition": payload.definition.strip(),
        "example": payload.example.strip(),
        "example_vi": payload.example_vi.strip(),
        "isLoadingAi": False,
        "lastSuggestedTerm": "",
        "matchedExamples": [],
        "senses": [],
        "selectedSenseId": "",
        "aiOptions": {"definitions": [], "examples": []},
    }


def find_duplicate(cards: List[Any], term: str) -> bool:
    norm = term.strip().lower()
    if not norm:
        return False
    for c in cards:
        if isinstance(c, dict) and str(c.get("term", "")).strip().lower() == norm:
            return True
    return False


@router.post("/cards")
def add_extension_card(
    payload: ExtensionCardRequest,
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    study_set = None
    if payload.set_id:
        study_set = (
            db.query(StudySet)
            .filter(StudySet.user_id == current_user.id, StudySet.id == payload.set_id)
            .first()
        )
        if study_set is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bộ từ đích. Mở extension và chọn lại bộ nhé.")
    if study_set is None:
        title = (payload.set_title or "").strip() or DEFAULT_SET_TITLE
        study_set = (
            db.query(StudySet)
            .filter(StudySet.user_id == current_user.id, StudySet.title == title)
            .first()
        )
        if study_set is None:
            rand_suffix = secrets.token_hex(4)
            study_set = StudySet(
                id=f"set-ext-{int(time.time() * 1000)}-{rand_suffix}",
                user_id=current_user.id,
                title=title,
                description="Từ vựng lưu từ extension QuizFast",
                cards="[]",
                is_shared=False,
            )
            db.add(study_set)
            db.flush()
    title = study_set.title

    try:
        cards = json.loads(study_set.cards) if study_set.cards else []
    except Exception:
        cards = []
    if not isinstance(cards, list):
        cards = []

    if find_duplicate(cards, payload.term):
        return {"ok": True, "duplicate": True, "setId": study_set.id, "setTitle": title}

    if len(cards) >= MAX_CARDS_PER_SET:
        raise HTTPException(status_code=429, detail="Bộ từ đã đạt giới hạn 5000 thẻ.")

    card = build_card(payload, int(time.time() * 1000))
    cards.append(card)
    study_set.cards = json.dumps(cards, ensure_ascii=False)
    db.commit()

    _enqueue_set_words(
        db,
        [{"id": study_set.id, "title": title, "cards": cards}],
        is_admin=(getattr(current_user, "role", "") == "admin"),
    )
    return {
        "ok": True,
        "duplicate": False,
        "setId": study_set.id,
        "setTitle": title,
        "cardId": card["id"],
    }


# ---------- Bo tu & thu muc cho extension (v1.3.0) ----------
class ExtensionSetCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    folder_id: Optional[str] = Field(default=None, max_length=100)


def _set_card_count(study_set: StudySet) -> int:
    try:
        cards = json.loads(study_set.cards) if study_set.cards else []
        return len(cards) if isinstance(cards, list) else 0
    except Exception:
        return 0


@router.get("/sets")
def list_extension_sets(
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    folders = db.query(Folder).filter(Folder.user_id == current_user.id).all()
    set_to_folders: Dict[str, List[str]] = {}
    folder_out = []
    for f in folders:
        try:
            ids = json.loads(f.set_ids) if f.set_ids else []
        except Exception:
            ids = []
        if not isinstance(ids, list):
            ids = []
        folder_out.append({"id": f.id, "name": f.name, "color": f.color or "", "setIds": [str(x) for x in ids]})
        for sid in ids:
            set_to_folders.setdefault(str(sid), []).append(f.id)
    sets = (
        db.query(StudySet)
        .filter(StudySet.user_id == current_user.id)
        .order_by(StudySet.updated_at.desc(), StudySet.created_at.desc())
        .all()
    )
    if not sets:
        rand_suffix = secrets.token_hex(4)
        default_set = StudySet(
            id=f"set-ext-{int(time.time() * 1000)}-{rand_suffix}",
            user_id=current_user.id,
            title=DEFAULT_SET_TITLE,
            description="Từ vựng lưu từ extension QuizFast",
            cards="[]",
            is_shared=False,
        )
        db.add(default_set)
        db.commit()
        sets = [default_set]

    return {
        "ok": True,
        "sets": [
            {
                "id": s.id,
                "title": s.title,
                "cards": _set_card_count(s),
                "folderIds": set_to_folders.get(str(s.id), []),
            }
            for s in sets
        ],
        "folders": folder_out,
    }


@router.post("/sets")
def create_extension_set(
    payload: ExtensionSetCreate,
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Tên bộ từ đang trống.")
    existing_set = (
        db.query(StudySet)
        .filter(StudySet.user_id == current_user.id, StudySet.title == title)
        .first()
    )
    if existing_set is not None:
        raise HTTPException(status_code=409, detail="Tên bộ từ đã tồn tại.")

    folder = None
    if payload.folder_id:
        folder = (
            db.query(Folder)
            .filter(Folder.user_id == current_user.id, Folder.id == payload.folder_id)
            .first()
        )
        if folder is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy thư mục.")
    rand_suffix = secrets.token_hex(4)
    new_set = StudySet(
        id=f"set-ext-{int(time.time() * 1000)}-{rand_suffix}",
        user_id=current_user.id,
        title=title,
        description="Bộ từ tạo từ extension QuizFast",
        cards="[]",
        is_shared=False,
    )
    db.add(new_set)
    db.flush()
    if folder is not None:
        try:
            ids = json.loads(folder.set_ids) if folder.set_ids else []
        except Exception:
            ids = []
        if not isinstance(ids, list):
            ids = []
        if new_set.id not in ids:
            ids.append(new_set.id)
            folder.set_ids = json.dumps(ids, ensure_ascii=False)
    db.commit()
    return {
        "ok": True,
        "set": {
            "id": new_set.id,
            "title": new_set.title,
            "cards": 0,
            "folderIds": [folder.id] if folder is not None else [],
        },
    }


@router.post("/pair/start")
def pair_start(
    request: Request,
    payload: Optional[PairStartRequest] = None,
    db: Session = Depends(get_db),
):
    now = int(time.time())
    ip = resolve_client_ip(request)
    db.query(ExtensionPairCode).filter(ExtensionPairCode.expires_at < now).delete()
    db.commit()
    active = (
        db.query(ExtensionPairCode)
        .filter(
            ExtensionPairCode.ip == ip,
            ExtensionPairCode.consumed_at.is_(None),
            ExtensionPairCode.expires_at >= now,
        )
        .count()
    )
    if active >= PAIR_MAX_ACTIVE_PER_IP:
        raise HTTPException(status_code=429, detail="Có quá nhiều mã đang chờ. Đợi mã cũ hết hạn rồi thử lại.")
    code = ""
    for _ in range(5):
        cand = "".join(secrets.choice(PAIR_CODE_ALPHABET) for _ in range(8))
        if db.query(ExtensionPairCode).filter_by(code_hash=_sha(cand)).first() is None:
            code = cand
            break
    if not code:
        raise HTTPException(status_code=503, detail="Chưa tạo được mã, thử lại sau giây lát.")
    pair_secret = secrets.token_urlsafe(32)
    db.add(
        ExtensionPairCode(
            code_hash=_sha(code),
            secret_hash=_sha(pair_secret),
            user_id=None,
            ip=ip,
            created_at=now,
            expires_at=now + PAIR_TTL_SECONDS,
        )
    )
    db.commit()
    return {"ok": True, "code": code, "pair_secret": pair_secret, "expires_in": PAIR_TTL_SECONDS}


@router.post("/pair/claim")
def pair_claim(
    payload: PairClaimRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    now = int(time.time())
    fails = [t for t in _claim_fails.get(current_user.id, []) if now - t < 900]
    if len(fails) >= PAIR_MAX_CLAIM_FAILS:
        raise HTTPException(status_code=429, detail="Bạn đã nhập sai quá nhiều lần. Chờ 15 phút rồi thử lại.")
    row = db.query(ExtensionPairCode).filter_by(code_hash=_sha(_norm_code(payload.code))).first()
    if row is None or row.consumed_at is not None or row.expires_at < now:
        fails.append(now)
        _claim_fails[current_user.id] = fails
        raise HTTPException(status_code=404, detail="Mã không đúng hoặc đã hết hạn. Tạo mã mới trong extension nhé.")
    if row.user_id is not None and row.user_id != current_user.id:
        raise HTTPException(status_code=409, detail="Mã này đã được ghép với một tài khoản khác.")
    row.user_id = current_user.id
    row.claimed_at = now
    db.commit()
    return {"ok": True, "username": current_user.username}


@router.post("/pair/poll")
def pair_poll(
    payload: PairPollRequest,
    db: Session = Depends(get_db),
):
    now = int(time.time())
    row = db.query(ExtensionPairCode).filter_by(code_hash=_sha(_norm_code(payload.code))).first()
    if row is None or row.consumed_at is not None or row.expires_at < now:
        return {"ok": True, "status": "expired"}
    if not secrets.compare_digest(row.secret_hash, _sha(payload.pair_secret)):
        raise HTTPException(status_code=403, detail="pair_secret không khớp.")
    if row.user_id is None:
        return {"ok": True, "status": "pending"}
    user = db.query(User).filter(User.id == row.user_id).first()
    if not user:
        return {"ok": True, "status": "expired"}
    row.consumed_at = now
    db.commit()
    return {
        "ok": True,
        "status": "ok",
        "access_token": create_extension_token(user),
        "username": user.username,
    }


@router.post("/pair/quick-token")
def pair_quick_token(
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Cấp extension token trực tiếp khi đã có access token web hợp lệ.
    Cho phép extension kết nối tự động trong popup (cái ô nhỏ) mà không cần mở tab mới."""
    return {
        "ok": True,
        "status": "ok",
        "access_token": create_extension_token(current_user),
        "username": current_user.username,
    }

