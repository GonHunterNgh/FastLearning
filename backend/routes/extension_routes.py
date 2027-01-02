"""Extension routes: nhận thẻ từ vựng từ extension trình duyệt QuizFast.

POST /api/extension/cards — thêm 1 thẻ vào bộ của chính user đang đăng nhập
(bộ đích tìm theo tiêu đề, mặc định "Từ vựng từ web"; chưa có thì tạo mới).
Bắt buộc JWT của tài khoản đã được duyệt (get_current_approved_user).
Payload bị giới hạn kích thước bằng pydantic; user_id luôn lấy từ token,
không bao giờ nhận từ client. Thẻ ghi đúng format createEmptyCard của frontend.
"""
import asyncio
import hashlib
import json
import logging
import secrets
import threading
import time
from typing import Any
from urllib.parse import urlparse

from auth import (
    create_extension_token,
    decode_extension_token,
    get_current_approved_user,
    get_current_user,
    is_token_revoked,
)
from database import get_db
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from middleware.rate_limiter import (
    get_authenticated_user_payload,
    limiter,
    rate_limit,
    resolve_client_ip,
)
from models import ExtensionImport, ExtensionPairCode, Folder, StudySet, User
from pydantic import BaseModel, Field, field_validator
from routes.sync_routes import _enqueue_set_words
from services.context_lookup_service import clean_lookup_term, lookup_word_with_context
from services.default_library import (
    DEFAULT_EXT_FOLDER_NAME,
    DEFAULT_EXT_SET_TITLE,
    _target_id,
    default_import_target,
    ensure_default_library,
    import_stats,
    lock_library_user,
    read_list,
)
from services.phonetics_service import get_word_ipa
from services.quizlet_scraper import create_parsed_term
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/extension", tags=["Extension"])
logger = logging.getLogger(__name__)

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
_claim_fails: dict[int, list[int]] = {}
_claim_fails_lock = threading.RLock()


def _sha(s: str) -> str:
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def get_extension_user(
    auth: HTTPAuthorizationCredentials | None = Depends(security),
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
        user = get_current_user(auth, db)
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
    device_label: str | None = Field(default=None, max_length=100)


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
    set_title: str | None = Field(default=None, max_length=255)
    set_id: str | None = Field(default=None, max_length=100)


def build_card(payload: ExtensionCardRequest, ts_ms: int) -> dict[str, Any]:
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


def find_duplicate(cards: list[Any], term: str) -> bool:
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
    if not payload.term.strip() or not payload.definition.strip():
        raise HTTPException(400, 'Nhập từ và nghĩa trước khi lưu.')
    lock_library_user(db, current_user.id)
    folder = None
    if payload.set_id:
        study_set = db.get(StudySet, (payload.set_id, current_user.id))
        if study_set is None:
            raise HTTPException(404, 'Bộ từ đích đã bị xoá. Chọn lại nơi lưu hoặc dùng bộ import.')
        folder = next((f for f in db.query(Folder).filter_by(user_id=current_user.id)
                       if study_set.id in read_list(f.set_ids)), None)
    else:
        study_set, folder = default_import_target(db, current_user.id, create=True)
    cards = read_list(study_set.cards)
    existing = next((c for c in cards if isinstance(c, dict)
                     and str(c.get('term', '')).strip().lower() == payload.term.strip().lower()), None)
    duplicate = existing is not None
    if not duplicate:
        if len(cards) >= MAX_CARDS_PER_SET:
            raise HTTPException(429, 'Bộ từ đã đạt giới hạn 5000 thẻ. Chọn bộ khác để lưu.')
        card = build_card(payload, int(time.time() * 1000))
        cards.append(card)
        study_set.cards = json.dumps(cards, ensure_ascii=False)
        db.add(ExtensionImport(user_id=current_user.id, card_id=card['id'], set_id=study_set.id))
    else:
        card = existing
    db.flush()
    set_id = study_set.id
    set_title = study_set.title
    result = {'ok': True, 'duplicate': duplicate, 'setId': set_id,
              'setTitle': set_title, 'folderId': folder.id if folder else None,
              'cardId': card.get('id'), 'setCardCount': len(cards),
              'stats': import_stats(
                  db,
                  current_user.id,
                  preloaded_cards_by_set={set_id: cards},
                  commit_backfill=False,
              )}
    db.commit()
    if not duplicate:
        _enqueue_set_words(db, [{'id': set_id, 'title': set_title, 'cards': [card]}],
                           is_admin=(getattr(current_user, 'role', '') == 'admin'))
    return result


# ---------- Bo tu & thu muc cho extension (v1.3.0) ----------
class ExtensionSetCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    folder_id: str | None = Field(default=None, max_length=100)


class ExtensionImportCard(BaseModel):
    term: str = Field(..., min_length=1, max_length=500)
    definition: str = Field(..., min_length=1, max_length=2000)
    example: str | None = Field(None, max_length=1000)
    example_vi: str | None = Field(None, max_length=1000)
    pos: str | None = Field(None, max_length=40)
    ipa: str | None = Field(None, max_length=120)


class ExtensionSetImportRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    cards: list[ExtensionImportCard] = Field(..., min_length=1, max_length=2000)
    folder_id: str | None = None
    source_url: str | None = Field(None, max_length=500)

    @field_validator("source_url")
    @classmethod
    def validate_source_url(cls, value: str | None) -> str | None:
        if not value:
            return None
        raw = value.strip()
        if not raw:
            return None
        parsed = urlparse(raw)
        host = (parsed.hostname or "").lower()
        if parsed.scheme == "https" and (host == "quizlet.com" or host.endswith(".quizlet.com")):
            return raw
        return None


@router.get("/sets")
def list_extension_sets(
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    folders = db.query(Folder).filter(Folder.user_id == current_user.id).all()
    set_to_folders: dict[str, list[str]] = {}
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
    target_set, target_folder = default_import_target(db, current_user.id)
    default_target = {
        "setId": target_set.id if target_set else None,
        "setTitle": target_set.title if target_set else DEFAULT_EXT_SET_TITLE,
        "folderId": target_folder.id if target_folder else None,
        "folderName": target_folder.name if target_folder else DEFAULT_EXT_FOLDER_NAME,
    }
    cards_by_set: dict[str, list[Any]] = {}
    set_out = []
    for s in sets:
        try:
            parsed = json.loads(s.cards) if s.cards else []
        except Exception:
            parsed = None
        if isinstance(parsed, list):
            cards_by_set[s.id] = parsed
            card_count = len(parsed)
        else:
            card_count = 0
        set_out.append({
            "id": s.id,
            "title": s.title,
            "cards": card_count,
            "folderIds": set_to_folders.get(str(s.id), []),
        })
    return {
        "ok": True,
        "userId": str(current_user.id),
        "defaultTarget": default_target,
        "stats": import_stats(
            db,
            current_user.id,
            preloaded_sets=sets,
            preloaded_cards_by_set=cards_by_set,
        ),
        "sets": set_out,
        "folders": folder_out,
    }


@router.post('/bootstrap')
def bootstrap_extension(current_user: User = Depends(get_extension_user), db: Session = Depends(get_db)):
    lock_library_user(db, current_user.id)
    ensure_default_library(db, current_user)
    db.commit()
    return list_extension_sets(current_user, db)


@router.post("/sets")
def create_extension_set(
    payload: ExtensionSetCreate,
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    lock_library_user(db, current_user.id)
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
    if folder is None:
        folder_id, folder = _target_id(db, current_user.id, 'folder')
        if folder is None:
            folder = Folder(id=folder_id, user_id=current_user.id, name=DEFAULT_EXT_FOLDER_NAME, color='#c0392b', set_ids='[]')
            db.add(folder)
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
        ids = read_list(folder.set_ids)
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


@router.post("/import-set")
def import_extension_set(
    payload: ExtensionSetImportRequest,
    current_user: User = Depends(get_extension_user),
    db: Session = Depends(get_db),
):
    lock_library_user(db, current_user.id)
    base_title = payload.title.strip()
    if not base_title:
        raise HTTPException(status_code=400, detail="Tên bộ từ đang trống.")

    folder = None
    if payload.folder_id:
        folder = (
            db.query(Folder)
            .filter(Folder.user_id == current_user.id, Folder.id == payload.folder_id)
            .first()
        )
        if folder is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy thư mục.")
    else:
        folder_id, folder = _target_id(db, current_user.id, "folder")
        if folder is None:
            folder = Folder(
                id=folder_id,
                user_id=current_user.id,
                name=DEFAULT_EXT_FOLDER_NAME,
                color="#c0392b",
                set_ids="[]",
            )
            db.add(folder)

    existing_titles = {
        row[0]
        for row in db.query(StudySet.title).filter(StudySet.user_id == current_user.id).all()
    }
    max_title_len = 255
    unique_title = base_title[:max_title_len]
    if unique_title in existing_titles:
        n = 2
        while True:
            suffix = f" ({n})"
            candidate = f"{base_title[: max_title_len - len(suffix)].rstrip()}{suffix}"
            if candidate not in existing_titles:
                unique_title = candidate
                break
            n += 1

    ts_ms = int(time.time() * 1000)
    parsed_cards: list[dict[str, Any]] = []
    for idx, c in enumerate(payload.cards):
        term_obj = create_parsed_term(c.term, c.definition)
        if not term_obj:
            continue
        if c.example and c.example.strip():
            term_obj["example"] = c.example.strip()
        if c.example_vi and c.example_vi.strip():
            term_obj["example_vi"] = c.example_vi.strip()
        if c.pos and c.pos.strip():
            term_obj["pos"] = c.pos.strip()
        if c.ipa and c.ipa.strip():
            term_obj["ipa"] = c.ipa.strip()
        if not term_obj.get("ipa"):
            term_obj["ipa"] = get_word_ipa(term_obj["term"])
        term_obj["id"] = f"c-ext-{ts_ms}-{idx}"
        parsed_cards.append(term_obj)

    if not parsed_cards:
        raise HTTPException(status_code=400, detail="Không có thẻ hợp lệ nào để nhập.")

    new_set = StudySet(
        id=f"set-ext-{ts_ms}-{secrets.token_hex(4)}",
        user_id=current_user.id,
        title=unique_title,
        description="Nhập từ Quizlet qua Extension QuizFast",
        cards=json.dumps(parsed_cards, ensure_ascii=False),
        is_shared=False,
    )
    db.add(new_set)
    db.flush()
    if folder is not None:
        ids = read_list(folder.set_ids)
        if new_set.id not in ids:
            ids.append(new_set.id)
            folder.set_ids = json.dumps(ids, ensure_ascii=False)
    db.commit()
    if payload.source_url:
        try:
            from services.quizlet_scraper import (
                QuizletScrapeResult,
                extract_quizlet_id,
                save_cached_quizlet_set,
                validate_quizlet_url,
            )
            safe_source = validate_quizlet_url(payload.source_url)
            qid = extract_quizlet_id(safe_source)
            if qid:
                save_cached_quizlet_set(
                    qid,
                    QuizletScrapeResult(title=base_title, terms=parsed_cards),
                    only_if_missing=True,
                )
        except Exception:
            logger.warning(
                "Failed to populate QuizletCache from extension import for source_url=%r",
                payload.source_url,
                exc_info=True,
            )
    return {
        "ok": True,
        "set": {
            "id": new_set.id,
            "title": new_set.title,
            "cards": len(parsed_cards),
            "folderIds": [folder.id] if folder is not None else [],
        },
        "url": f"/home?set={new_set.id}",
    }


@router.post("/pair/start")
def pair_start(
    request: Request,
    payload: PairStartRequest | None = None,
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


def _purge_claim_fails(now: int):
    with _claim_fails_lock:
        stale = [uid for uid, times in list(_claim_fails.items()) if not times or all(now - t >= 900 for t in times)]
        for uid in stale:
            _claim_fails.pop(uid, None)


@router.post("/pair/claim")
def pair_claim(
    payload: PairClaimRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    now = int(time.time())
    with _claim_fails_lock:
        _purge_claim_fails(now)
        fails = [t for t in _claim_fails.get(current_user.id, []) if now - t < 900]
        if len(fails) >= PAIR_MAX_CLAIM_FAILS:
            raise HTTPException(status_code=429, detail="Bạn đã nhập sai quá nhiều lần. Chờ 15 phút rồi thử lại.")
    code_hash = _sha(_norm_code(payload.code))
    row = db.query(ExtensionPairCode).filter_by(code_hash=code_hash).first()
    if row is None or row.consumed_at is not None or row.expires_at < now:
        with _claim_fails_lock:
            cur_fails = [t for t in _claim_fails.get(current_user.id, []) if now - t < 900]
            cur_fails.append(now)
            _claim_fails[current_user.id] = cur_fails
        raise HTTPException(status_code=404, detail="Mã không đúng hoặc đã hết hạn. Tạo mã mới trong extension nhé.")
    if row.user_id is not None and row.user_id != current_user.id:
        raise HTTPException(status_code=409, detail="Mã này đã được ghép với một tài khoản khác.")

    updated = (
        db.query(ExtensionPairCode)
        .filter(
            ExtensionPairCode.id == row.id,
            ExtensionPairCode.consumed_at.is_(None),
            ExtensionPairCode.expires_at >= now,
            (ExtensionPairCode.user_id.is_(None) | (ExtensionPairCode.user_id == current_user.id)),
        )
        .update({"user_id": current_user.id, "claimed_at": now})
    )
    db.commit()
    if not updated:
        curr = db.query(ExtensionPairCode).filter_by(id=row.id).first()
        if curr and curr.user_id is not None and curr.user_id != current_user.id:
            raise HTTPException(status_code=409, detail="Mã này đã được ghép với một tài khoản khác.")
        with _claim_fails_lock:
            cur_fails = [t for t in _claim_fails.get(current_user.id, []) if now - t < 900]
            cur_fails.append(now)
            _claim_fails[current_user.id] = cur_fails
        raise HTTPException(status_code=404, detail="Mã không đúng hoặc đã hết hạn. Tạo mã mới trong extension nhé.")

    with _claim_fails_lock:
        _claim_fails.pop(current_user.id, None)
    return {"ok": True, "username": current_user.username}


@router.post("/pair/poll")
@rate_limit(max_requests=60, window_seconds=60, endpoint_name="ext_pair_poll", bypass_authenticated=False)
def pair_poll(
    payload: PairPollRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    now = int(time.time())
    code_hash = _sha(_norm_code(payload.code))
    row = db.query(ExtensionPairCode).filter_by(code_hash=code_hash).first()
    if row is None or row.consumed_at is not None or row.expires_at < now:
        return {"ok": True, "status": "expired"}
    if not secrets.compare_digest(row.secret_hash, _sha(payload.pair_secret)):
        raise HTTPException(status_code=403, detail="pair_secret không khớp.")
    if row.user_id is None:
        return {"ok": True, "status": "pending"}
    user = db.query(User).filter(User.id == row.user_id).first()
    if not user or not user.is_approved:
        return {"ok": True, "status": "expired"}

    updated = (
        db.query(ExtensionPairCode)
        .filter(
            ExtensionPairCode.id == row.id,
            ExtensionPairCode.consumed_at.is_(None),
            ExtensionPairCode.expires_at >= now,
            ExtensionPairCode.user_id == user.id,
        )
        .update({"consumed_at": now})
    )
    db.commit()
    if updated != 1:
        return {"ok": True, "status": "expired"}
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


class ExtensionLookupContextRequest(BaseModel):
    term: str = Field(..., min_length=1, max_length=200)
    context: str | None = Field(default="", max_length=1000)


def _check_lookup_context_rate_limit(request: Request) -> None:
    payload = get_authenticated_user_payload(request, allow_extension_token=True)
    if isinstance(payload, dict) and payload.get("sub"):
        if limiter.is_rate_limited(f"user:{payload['sub']}:ext_lookup_ctx", 90, 60):
            raise HTTPException(
                status_code=429,
                detail="Bạn tra từ quá nhanh. Vui lòng thử lại sau ít phút.",
                headers={"Retry-After": "60"},
            )
        return
    ip = resolve_client_ip(request)
    if limiter.is_rate_limited(f"guest:{ip}:ext_lookup_ctx", 30, 60):
        raise HTTPException(
            status_code=429,
            detail="Bạn tra từ quá nhanh. Vui lòng thử lại sau ít phút.",
            headers={"Retry-After": "60"},
        )


@router.post("/lookup-context")
async def lookup_word_context(
    payload: ExtensionLookupContextRequest,
    request: Request,
):
    """Tra từ nhận diện loại từ theo ngữ cảnh + đa nguồn miễn phí + fallback 404 offline CMUDict."""
    await asyncio.to_thread(_check_lookup_context_rate_limit, request)
    if not clean_lookup_term(payload.term):
        raise HTTPException(status_code=400, detail="Từ cần tra đang trống.")
    return await lookup_word_with_context(payload.term, payload.context or "")

