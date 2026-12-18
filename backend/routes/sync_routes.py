import hashlib
import json
from typing import Any

from auth import get_admin_user, get_current_approved_user
from database import get_db
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from models import (
    DeletedFolder,
    DeletedSet,
    Folder,
    QuizletCache,
    StudySet,
    User,
    UserActivityLog,
    UserLemmaProgress,
)
from pydantic import BaseModel, Field, field_validator
from services.default_library import (
    DEFAULT_SETS,
    DEMO_IDS,
    ensure_default_library,
    lock_library_user,
    read_list,
)
from services.render_queue import enqueue_words
from services.sync_revision import (
    _clean_sync_id,
    _revision_list,
    etag_matches,
    guard_revisions,
    library_revisions,
)
from services.voice_slots import DEFAULT_VOICE
from sqlalchemy.orm import Session, joinedload

router = APIRouter(prefix="/api/sync", tags=["Sync"])


def _safe_str(val: Any, default: str = "", max_len: int | None = None, require_non_empty: bool = False) -> str:
    if not isinstance(val, str):
        return default
    if require_non_empty and not val.strip():
        return default
    return val[:max_len] if max_len else val


def _enqueue_set_words(db: Session, sets_data: list[dict[str, Any]], is_admin: bool = False) -> None:
    """Tự động enqueue các từ vựng mới khi lưu bộ từ vựng vào render queue.
    Tam thoi chi enqueue cho admin (test giong local), user thuong nghe Azure."""
    if not is_admin:
        return
    words = []
    for s in (sets_data or []):
        try:
            if not isinstance(s, dict):
                continue
            cards = s.get("cards", [])
            if not isinstance(cards, list):
                continue
            for c in cards:
                if isinstance(c, dict):
                    raw_term = c.get("term", "")
                    if isinstance(raw_term, str):
                        term = raw_term.strip()
                        if term:
                            words.append(term)
        except Exception as e:
            # Non-fatal per set để không làm vỡ tiến trình sync hoặc chặn các set sau
            print(f"Non-fatal error in _enqueue_set_words: {e}")
    if words:
        try:
            enqueue_words(db, words, DEFAULT_VOICE, "0%", "0%")
        except Exception as e:
            print(f"Non-fatal error enqueueing words in _enqueue_set_words: {e}")

class SyncDataRequest(BaseModel):
    sets: list[dict[str, Any]] = Field(default_factory=list)
    folders: list[dict[str, Any]] = Field(default_factory=list)
    deleted_set_ids: list[str] = Field(default_factory=list)
    deleted_folder_ids: list[str] = Field(default_factory=list)
    restored_set_ids: list[str] = Field(default_factory=list)
    restored_folder_ids: list[str] = Field(default_factory=list)
    expectedSetRevisions: dict[str, str | None] = Field(default_factory=dict)
    expectedFolderRevisions: dict[str, str | None] = Field(default_factory=dict)

    @field_validator("sets")
    @classmethod
    def _limit_sets_size(cls, v):
        import json
        if len(json.dumps(v, ensure_ascii=False)) > 2_000_000:
            raise ValueError("Payload quá lớn (tối đa 2MB).")
        return v

DEFAULT_FOLDER_NAME = "Thư mục mặc định"
DEMO_FOLDER_NAME = "Thư mục Mẫu"
DEMO_SET_IDS = {"set-guest-trial", "set-guest-fun-daily"}


@router.post('/bootstrap')
def bootstrap_library(payload: SyncDataRequest, current_user: User = Depends(get_current_approved_user), db: Session = Depends(get_db)):
    lock_library_user(db, current_user.id)
    for sid in set(payload.deleted_set_ids) & DEMO_IDS:
        if not db.query(DeletedSet).filter_by(user_id=current_user.id, set_id=sid).first():
            db.add(DeletedSet(user_id=current_user.id, set_id=sid))
        existing = db.get(StudySet, (sid, current_user.id))
        if existing:
            db.delete(existing)
    if 'folder-demo' in payload.deleted_folder_ids:
        if not db.query(DeletedFolder).filter_by(user_id=current_user.id, folder_id='folder-demo').first():
            db.add(DeletedFolder(user_id=current_user.id, folder_id='folder-demo', name='Thư mục Mẫu', set_ids='[]'))
        folder = db.get(Folder, ('folder-demo', current_user.id))
        if folder:
            db.delete(folder)
    db.flush()
    deleted = {x.set_id for x in db.query(DeletedSet).filter_by(user_id=current_user.id)}
    for item in payload.sets:
        sid = str(item.get('id', ''))
        if sid in DEMO_IDS and sid not in deleted:
            cards = item.get('cards')
            if not isinstance(cards, list):
                raise HTTPException(400, 'Dữ liệu thẻ mẫu không hợp lệ.')
            existing = db.get(StudySet, (sid, current_user.id))
            template = next(s for s in DEFAULT_SETS if s['id'] == sid)
            untouched = existing and existing.title == template['title'] and read_list(existing.cards) == template['cards']
            if existing is None:
                existing = StudySet(id=sid, user_id=current_user.id, cards='[]')
                db.add(existing)
            elif not untouched:
                continue
            existing.title = str(item.get('title', template['title']))[:255]
            existing.description = str(item.get('description', template.get('description', '')))
            existing.cards = json.dumps(cards, ensure_ascii=False)
    ensure_default_library(db, current_user)
    db.commit()
    return {'ok': True}


@router.get("/data")
def get_user_data(
    request: Request,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    db_sets = db.query(StudySet).filter(StudySet.user_id == current_user.id).order_by(StudySet.created_at.desc()).all()
    db_folders = db.query(Folder).filter(Folder.user_id == current_user.id).all()
    deleted_ids = [d.set_id for d in db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id).all()]
    deleted_folder_ids = [d.folder_id for d in db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id).all()]

    parsed_cards_by_set = {}
    formatted_sets = []
    for s in db_sets:
        parsed_cards = _revision_list(s.cards)
        parsed_cards_by_set[s.id] = parsed_cards
        cards = parsed_cards if isinstance(parsed_cards, list) else []
        formatted_sets.append({
            "id": s.id,
            "title": s.title,
            "description": s.description or "",
            "createdAt": s.created_at.isoformat() if s.created_at else "",
            "cards": cards,
            "isShared": bool(getattr(s, "is_shared", False)),
            "is_shared": bool(getattr(s, "is_shared", False)),
        })

    parsed_set_ids_by_folder = {}
    formatted_folders = []
    for f in db_folders:
        parsed_set_ids = _revision_list(f.set_ids)
        parsed_set_ids_by_folder[f.id] = parsed_set_ids
        set_ids = parsed_set_ids if isinstance(parsed_set_ids, list) else []
        formatted_folders.append({
            "id": f.id,
            "name": f.name,
            "color": f.color or "#4255ff",
            "setIds": set_ids,
        })

    # Không tự động gom bộ từ mồ côi vào thư mục Demo/mặc định (ngăn hồi sinh thư mục đã xóa).
    # Chỉ trả về dữ liệu như đã lưu.
    payload = {
        "sets": formatted_sets,
        "folders": formatted_folders,
        "deleted_set_ids": deleted_ids,
        "deleted_folder_ids": deleted_folder_ids,
        **library_revisions(
            db,
            current_user.id,
            preloaded_sets=db_sets,
            preloaded_folders=db_folders,
            parsed_cards=parsed_cards_by_set,
            parsed_folder_set_ids=parsed_set_ids_by_folder,
        ),
    }

    # ETag theo nội dung payload: client lưu ETag kèm dữ liệu và gửi lại
    # If-None-Match ở lần tải sau — dữ liệu chưa đổi thì trả 304 rỗng thay vì
    # toàn bộ payload (vài trăm KB), client giữ nguyên snapshot local.
    body = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    etag = f'"{hashlib.sha256(body).hexdigest()}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="application/json", headers=headers)


@router.post("/data")
def save_user_data(
    payload: SyncDataRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    lock_library_user(db, current_user.id)
    guard_revisions(db, current_user.id, payload)
    # Upsert sets
    existing_sets = {s.id: s for s in db.query(StudySet).filter(StudySet.user_id == current_user.id).all()}
    target_deleted_set_ids = {cid for x in payload.deleted_set_ids if (cid := _clean_sync_id(x))}
    restored_set_ids = {cid for x in payload.restored_set_ids if (cid := _clean_sync_id(x))} - target_deleted_set_ids
    valid_payload_set_ids = {
        cid for s in payload.sets
        if isinstance(s, dict) and (cid := _clean_sync_id(s.get("id"))) and cid not in target_deleted_set_ids
    }
    effective_restored_set_ids = restored_set_ids & valid_payload_set_ids
    if effective_restored_set_ids:
        db.query(DeletedSet).filter(
            DeletedSet.user_id == current_user.id,
            DeletedSet.set_id.in_(effective_restored_set_ids),
        ).delete(synchronize_session=False)

    tombstone_set_ids = {d.set_id for d in db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id).all()} - effective_restored_set_ids
    payload_set_ids = set()
    upserted_sets = []
    skipped_tombstoned_set_ids = []

    for s_data in payload.sets:
        if not isinstance(s_data, dict):
            continue
        s_id = _clean_sync_id(s_data.get("id"))
        if not s_id or s_id in target_deleted_set_ids:
            continue
        if s_id in tombstone_set_ids:
            skipped_tombstoned_set_ids.append(s_id)
            continue
        payload_set_ids.add(s_id)
        upserted_sets.append(s_data)
        raw_cards = s_data.get("cards")
        has_valid_cards = isinstance(raw_cards, list)
        is_shared_flag = bool(s_data.get("is_shared", s_data.get("isShared", False)))

        if s_id in existing_sets:
            # Update: never overwrite existing cards with [] when payload.cards is null/invalid/missing
            db_set = existing_sets[s_id]
            db_set.title = _safe_str(s_data.get("title"), default=db_set.title, max_len=255, require_non_empty=True)
            if "description" in s_data:
                db_set.description = _safe_str(s_data.get("description"), default=db_set.description or "")
            if has_valid_cards:
                db_set.cards = json.dumps(raw_cards, ensure_ascii=False)
            if "is_shared" in s_data or "isShared" in s_data:
                db_set.is_shared = is_shared_flag
        else:
            # Insert
            new_set = StudySet(
                id=s_id,
                user_id=current_user.id,
                title=_safe_str(s_data.get("title"), default="Bộ từ mới", max_len=255, require_non_empty=True),
                description=_safe_str(s_data.get("description"), default=""),
                cards=json.dumps(raw_cards if has_valid_cards else [], ensure_ascii=False),
                is_shared=is_shared_flag,
            )
            db.add(new_set)

    # Chỉ xóa những bộ client khai báo tường minh đã xóa — KHÔNG suy diễn từ payload thiếu
    # (suy diễn đó từng khiến 2 tab xóa sạch học phần của nhau)
    deleted_sets_count = 0
    for s_id in target_deleted_set_ids:
        s_obj = existing_sets.get(s_id)
        if s_obj is not None:
            db.delete(s_obj)
            deleted_sets_count += 1
        if not db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id, DeletedSet.set_id == s_id).first():
            db.add(DeletedSet(user_id=current_user.id, set_id=s_id))

    # Upsert folders
    existing_folders = {f.id: f for f in db.query(Folder).filter(Folder.user_id == current_user.id).all()}
    target_deleted_folder_ids = {cid for x in payload.deleted_folder_ids if (cid := _clean_sync_id(x))}
    restored_folder_ids = {cid for x in payload.restored_folder_ids if (cid := _clean_sync_id(x))} - target_deleted_folder_ids

    # B1 fix: gỡ tombstone khi Undo hoặc phục hồi thư mục
    if restored_folder_ids:
        db.query(DeletedFolder).filter(
            DeletedFolder.user_id == current_user.id,
            DeletedFolder.folder_id.in_(restored_folder_ids)
        ).delete(synchronize_session=False)

    tombstone_folder_ids = {d.folder_id for d in db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id).all()} - restored_folder_ids

    payload_folder_ids = set()
    for f_data in payload.folders:
        if not isinstance(f_data, dict):
            continue
        f_id = _clean_sync_id(f_data.get("id"))
        if not f_id or f_id in target_deleted_folder_ids:
            continue
        if f_id in tombstone_folder_ids:
            continue
        payload_folder_ids.add(f_id)
        raw_set_ids = f_data.get("setIds")
        has_valid_set_ids = isinstance(raw_set_ids, list)
        set_ids_json = (
            json.dumps([sid for x in raw_set_ids if (sid := _clean_sync_id(x))], ensure_ascii=False)
            if has_valid_set_ids
            else "[]"
        )

        if f_id in existing_folders:
            db_folder = existing_folders[f_id]
            db_folder.name = _safe_str(f_data.get("name"), default=db_folder.name, max_len=100, require_non_empty=True)
            if "color" in f_data:
                db_folder.color = _safe_str(f_data.get("color"), default=db_folder.color or "#4255ff", max_len=30, require_non_empty=True)
            if has_valid_set_ids:
                db_folder.set_ids = set_ids_json
        else:
            new_folder = Folder(
                id=f_id,
                user_id=current_user.id,
                name=_safe_str(f_data.get("name"), default="Thư mục", max_len=100, require_non_empty=True),
                color=_safe_str(f_data.get("color"), default="#4255ff", max_len=30, require_non_empty=True),
                set_ids=set_ids_json,
            )
            db.add(new_folder)

    deleted_folders_count = 0
    for f_id in target_deleted_folder_ids:
        f_obj = existing_folders.get(f_id)
        if f_obj is not None:
            if not db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id, DeletedFolder.folder_id == f_id).first():
                db.add(DeletedFolder(
                    user_id=current_user.id,
                    folder_id=f_id,
                    name=f_obj.name,
                    color=f_obj.color,
                    set_ids=f_obj.set_ids,
                ))
            db.delete(f_obj)
            deleted_folders_count += 1
        else:
            if not db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id, DeletedFolder.folder_id == f_id).first():
                db.add(DeletedFolder(
                    user_id=current_user.id,
                    folder_id=f_id,
                    name="Thư mục đã xóa",
                    set_ids="[]",
                ))

    db.commit()

    # Tự động enqueue các từ vựng mới vào hang doi render Mac
    _enqueue_set_words(db, upserted_sets, is_admin=(current_user.role == "admin"))

    return {
        "success": True,
        **library_revisions(db, current_user.id),
        "sets_count": len(upserted_sets),
        "folders_count": len(payload.folders),
        "deleted_sets_count": deleted_sets_count,
        "deleted_folders_count": deleted_folders_count,
        "skipped_tombstoned_set_ids": sorted(set(skipped_tombstoned_set_ids)),
    }

class SyncDeltaRequest(BaseModel):
    sets: list[dict[str, Any]] = Field(default_factory=list)
    folders: list[dict[str, Any]] = Field(default_factory=list)
    # Id là chuỗi (như POST /data): client phát 'set-' + Date.now(), PK String(100)
    deleted_set_ids: list[str] = Field(default_factory=list)
    deleted_folder_ids: list[str] = Field(default_factory=list)
    restored_set_ids: list[str] = Field(default_factory=list)
    restored_folder_ids: list[str] = Field(default_factory=list)
    expectedSetRevisions: dict[str, str | None] = Field(default_factory=dict)
    expectedFolderRevisions: dict[str, str | None] = Field(default_factory=dict)

    @field_validator("sets")
    @classmethod
    def _limit_sets_size(cls, v):
        import json
        if len(json.dumps(v, ensure_ascii=False)) > 2_000_000:
            raise ValueError("Payload quá lớn (tối đa 2MB).")
        return v

@router.post("/delta")
def save_user_data_delta(
    payload: SyncDeltaRequest,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """
    Đồng bộ giai đoạn (delta): chỉ upsert đúng những gì client báo là thay đổi.
    KHÔNG xóa ngầm — mọi delete phải đến từ deleted_set_ids / deleted_folder_ids tường minh.
    Id xuất hiện ở CẢ 2 phía (upsert + deleted_*_ids) → upsert bị bỏ qua, delete thắng.
    """
    lock_library_user(db, current_user.id)
    guard_revisions(db, current_user.id, payload)
    # Id có trong danh sách xóa → BỎ QUA khi upsert (delete-wins).
    # Nhờ vậy không bao giờ đưa object pending vào bản đồ rồi db.delete() nó
    # (InvalidRequestError "Instance is not persisted" → 500).
    target_deleted_set_ids = {cid for x in payload.deleted_set_ids if (cid := _clean_sync_id(x))}
    target_deleted_folder_ids = {cid for x in payload.deleted_folder_ids if (cid := _clean_sync_id(x))}

    # Id trùng giữa 2 user là HỢP LỆ (composite PK (id, user_id) của StudySet/Folder):
    # delta luôn upsert row CỦA CALLER — không query id thuộc user khác, không bỏ lặng.
    # Bỏ lặng từng khiến share-link / set-quizlet-<qid> / admin all-system-sets
    # bị "đã sync" ở client nhưng server không có → fetchUserData full-replace xóa mất.
    # Quyền sở hữu vẫn được đảm bảo: mọi UPDATE/DELETE đều scoped theo user_id bên dưới.

    restored_set_ids = {cid for x in payload.restored_set_ids if (cid := _clean_sync_id(x))} - target_deleted_set_ids
    valid_payload_set_ids = {
        cid for s in payload.sets
        if isinstance(s, dict) and (cid := _clean_sync_id(s.get("id"))) and cid not in target_deleted_set_ids
    }
    effective_restored_set_ids = restored_set_ids & valid_payload_set_ids
    if effective_restored_set_ids:
        db.query(DeletedSet).filter(
            DeletedSet.user_id == current_user.id,
            DeletedSet.set_id.in_(effective_restored_set_ids),
        ).delete(synchronize_session=False)

    restored_folder_ids = {cid for x in payload.restored_folder_ids if (cid := _clean_sync_id(x))} - target_deleted_folder_ids
    if restored_folder_ids:
        db.query(DeletedFolder).filter(
            DeletedFolder.user_id == current_user.id,
            DeletedFolder.folder_id.in_(restored_folder_ids)
        ).delete(synchronize_session=False)

    sets_count = 0
    upserted_sets = []
    skipped_tombstoned_set_ids = []
    existing_sets = {s.id: s for s in db.query(StudySet).filter(StudySet.user_id == current_user.id).all()}
    tombstone_ids = {d.set_id for d in db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id).all()} - effective_restored_set_ids
    for s_data in payload.sets:
        if not isinstance(s_data, dict):
            continue
        s_id = _clean_sync_id(s_data.get("id"))
        if not s_id or s_id in target_deleted_set_ids:
            continue
        if s_id in tombstone_ids:
            skipped_tombstoned_set_ids.append(s_id)
            continue
        sets_count += 1
        upserted_sets.append(s_data)
        raw_cards = s_data.get("cards")
        has_valid_cards = isinstance(raw_cards, list)
        is_shared_flag = bool(s_data.get("is_shared", s_data.get("isShared", False)))

        if s_id in existing_sets:
            db_set = existing_sets[s_id]
            db_set.title = _safe_str(s_data.get("title"), default=db_set.title, max_len=255, require_non_empty=True)
            if "description" in s_data:
                db_set.description = _safe_str(s_data.get("description"), default=db_set.description or "")
            if has_valid_cards:
                db_set.cards = json.dumps(raw_cards, ensure_ascii=False)
            if "is_shared" in s_data or "isShared" in s_data:
                db_set.is_shared = is_shared_flag
        else:
            new_set = StudySet(
                id=s_id,
                user_id=current_user.id,
                title=_safe_str(s_data.get("title"), default="Bộ từ mới", max_len=255, require_non_empty=True),
                description=_safe_str(s_data.get("description"), default=""),
                cards=json.dumps(raw_cards if has_valid_cards else [], ensure_ascii=False),
                is_shared=is_shared_flag,
            )
            db.add(new_set)
            existing_sets[s_id] = new_set

    deleted_count = 0
    for s_id in target_deleted_set_ids:
        s_obj = existing_sets.get(s_id)
        if s_obj is not None:
            db.delete(s_obj)
            deleted_count += 1
        if not db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id, DeletedSet.set_id == s_id).first():
            db.add(DeletedSet(user_id=current_user.id, set_id=s_id))

    folders_count = 0
    existing_folders = {f.id: f for f in db.query(Folder).filter(Folder.user_id == current_user.id).all()}
    tombstone_folder_ids = {d.folder_id for d in db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id).all()} - restored_folder_ids
    for f_data in payload.folders:
        if not isinstance(f_data, dict):
            continue
        f_id = _clean_sync_id(f_data.get("id"))
        if not f_id or f_id in target_deleted_folder_ids:
            continue
        if f_id in tombstone_folder_ids:
            continue
        folders_count += 1
        raw_set_ids = f_data.get("setIds")
        has_valid_set_ids = isinstance(raw_set_ids, list)
        set_ids_json = (
            json.dumps([sid for x in raw_set_ids if (sid := _clean_sync_id(x))], ensure_ascii=False)
            if has_valid_set_ids
            else "[]"
        )

        if f_id in existing_folders:
            db_folder = existing_folders[f_id]
            db_folder.name = _safe_str(f_data.get("name"), default=db_folder.name, max_len=100, require_non_empty=True)
            if "color" in f_data:
                db_folder.color = _safe_str(f_data.get("color"), default=db_folder.color or "#4255ff", max_len=30, require_non_empty=True)
            if has_valid_set_ids:
                db_folder.set_ids = set_ids_json
        else:
            new_folder = Folder(
                id=f_id,
                user_id=current_user.id,
                name=_safe_str(f_data.get("name"), default="Thư mục", max_len=100, require_non_empty=True),
                color=_safe_str(f_data.get("color"), default="#4255ff", max_len=30, require_non_empty=True),
                set_ids=set_ids_json,
            )
            db.add(new_folder)
            existing_folders[f_id] = new_folder

    for f_id in target_deleted_folder_ids:
        f_obj = existing_folders.get(f_id)
        if f_obj is not None:
            if not db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id, DeletedFolder.folder_id == f_id).first():
                db.add(DeletedFolder(
                    user_id=current_user.id,
                    folder_id=f_id,
                    name=f_obj.name,
                    color=f_obj.color,
                    set_ids=f_obj.set_ids,
                ))
            db.delete(f_obj)
            deleted_count += 1
        else:
            if not db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id, DeletedFolder.folder_id == f_id).first():
                db.add(DeletedFolder(
                    user_id=current_user.id,
                    folder_id=f_id,
                    name="Thư mục đã xóa",
                    set_ids="[]",
                ))

    db.commit()

    # Tự động enqueue các từ vựng mới vào hang doi render Mac
    _enqueue_set_words(db, upserted_sets, is_admin=(current_user.role == "admin"))

    return {
        "success": True,
        # Đếm số item ĐÃ XỬ LÝ (bỏ id rỗng, id nằm trong danh sách xóa;
        # id trùng user khác VẪN được tạo row riêng cho caller) — không phải len(payload) như POST /data
        **library_revisions(db, current_user.id),
        "sets_count": sets_count,
        "folders_count": folders_count,
        "deleted_count": deleted_count,
        "skipped_tombstoned_set_ids": sorted(set(skipped_tombstoned_set_ids)),
    }

# ponytail: chấp nhận lặp ~40 dòng logic với POST /data để tách bạch 2 protocol
# (delta = upsert từng phần + xóa tường minh, /data = full payload) không xung đột thay đổi P0.

@router.get("/all-system-sets")
def get_all_system_sets(
    limit: int = 200,
    offset: int = 0,
    current_user: User = Depends(get_admin_user),
    db: Session = Depends(get_db),
):
    """
    (CHỈ ADMIN) Trả về bộ từ trong toàn hệ thống để chọn lịch nhắc học.
    Có phân trang limit/offset — trước đây endpoint này không auth và trả toàn bộ
    library mọi người cho bất kỳ ai gọi (lỗ hổng L6).
    """
    limit = max(1, min(limit, 500))
    offset = max(0, offset)
    seen_ids = set()
    seen_titles = set()
    results = []

    # 1. Quét tất cả study_sets từ tất cả người dùng trong database (eager-load owner)
    all_db_sets = db.query(StudySet).options(joinedload(StudySet.owner)).order_by(StudySet.created_at.desc()).all()
    for s in all_db_sets:
        if s.id in seen_ids:
            continue
        try:
            cards = json.loads(s.cards) if s.cards else []
        except Exception:
            cards = []
        if not cards:
            continue

        seen_ids.add(s.id)
        seen_titles.add(s.title.strip().lower())
        author_name = s.owner.full_name if s.owner and s.owner.full_name else (s.owner.username if s.owner else "Thành viên hệ thống")
        results.append({
            "id": s.id,
            "title": s.title,
            "description": s.description or "",
            "createdAt": s.created_at.isoformat() if s.created_at else "",
            "cards": cards,
            "author": author_name,
        })

    # 2. Quét tiếp các bộ đã lưu trong quizlet_cache nếu chưa có trong results
    try:
        all_cached = db.query(QuizletCache).order_by(QuizletCache.created_at.desc()).all()
        for c in all_cached:
            if c.title.strip().lower() in seen_titles:
                continue
            cache_set_id = f"set-quizlet-{c.quizlet_id}"
            if cache_set_id in seen_ids:
                continue

            terms = json.loads(c.terms) if c.terms else []
            if not terms:
                continue

            seen_ids.add(cache_set_id)
            seen_titles.add(c.title.strip().lower())
            cards = [
                {
                    "id": f"c-qcache-{c.quizlet_id}-{idx}",
                    "term": t.get("term", ""),
                    "definition": t.get("definition", ""),
                    "ipa": t.get("ipa", ""),
                    "example": "",
                    "example_vi": "",
                    "isStarred": False,
                    "testStatus": "untested",
                }
                for idx, t in enumerate(terms)
            ]
            results.append({
                "id": cache_set_id,
                "title": c.title,
                "description": f"Đồng bộ từ Quizlet ID {c.quizlet_id}",
                "createdAt": c.created_at.isoformat() if c.created_at else "",
                "cards": cards,
                "author": "Cộng đồng Quizlet",
            })
    except Exception as e:
        print(f"Error querying QuizletCache for all-system-sets: {e}")

    total = len(results)
    page = results[offset:offset + limit]
    return {
        "success": True,
        "count": len(page),
        "total": total,
        "sets": page,
    }


class ActivitySyncPayload(BaseModel):
    date: str | None = None  # Defaults to UTC+7 today
    cards_studied: int = Field(0, ge=0, le=2000)
    reviews_count: int = Field(0, ge=0, le=5000)
    correct_count: int = Field(0, ge=0, le=5000)
    incorrect_count: int = Field(0, ge=0, le=5000)
    tts_count: int = Field(0, ge=0, le=2000)
    ai_count: int = Field(0, ge=0, le=500)
    study_seconds: int = Field(0, ge=0, le=86400)


@router.post("/activity")
def sync_user_activity(
    payload: ActivitySyncPayload,
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    from datetime import datetime, timedelta, timezone

    from services.activity_service import record_activity

    date_str = payload.date or datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")
    record_activity(
        db=db,
        user_id=current_user.id,
        date_str=date_str,
        cards_studied=payload.cards_studied,
        reviews_count=payload.reviews_count,
        correct_count=payload.correct_count,
        incorrect_count=payload.incorrect_count,
        tts_count=payload.tts_count,
        ai_count=payload.ai_count,
        study_seconds=payload.study_seconds,
    )
    return {"success": True}


@router.get("/stats/overview")
def get_sync_stats_overview(
    days: int = Query(90, ge=1, le=365, description="Số ngày hiển thị trên biểu đồ nhiệt (1-365)"),
    current_user: User = Depends(get_current_approved_user),
    db: Session = Depends(get_db),
):
    """Tổng hợp heatmap hoạt động, streak hiện tại/dài nhất và tiến độ SRS trên cả StudySet + Library."""
    from collections import defaultdict
    from datetime import date as date_type
    from datetime import datetime, timedelta, timezone

    from models import LibraryProgressOp
    from services.activity_service import (
        compute_longest_streak,
        compute_streak_from_dates,
    )

    def _parse_iso_date(raw_val) -> date_type | None:
        if not raw_val or not isinstance(raw_val, str):
            return None
        token = raw_val.strip().split("T", 1)[0].split(" ", 1)[0]
        try:
            return datetime.strptime(token, "%Y-%m-%d").date()
        except ValueError:
            return None

    def _safe_stage_int(raw_val) -> int | None:
        if raw_val is None or raw_val == "":
            return 0
        if isinstance(raw_val, bool):
            return None
        try:
            return int(raw_val)
        except (ValueError, TypeError):
            return None

    vn_tz = timezone(timedelta(hours=7))
    today_dt = datetime.now(vn_tz).date()
    start_dt = today_dt - timedelta(days=days - 1)

    active_dates: set[date_type] = set()
    log_counts_by_date: dict[str, int] = defaultdict(int)
    op_counts_by_date: dict[str, int] = defaultdict(int)
    lemma_fallback_by_date: dict[str, int] = defaultdict(int)
    personal_fallback_by_date: dict[str, int] = defaultdict(int)

    # 1. UserActivityLog
    activity_rows = (
        db.query(
            UserActivityLog.activity_date,
            UserActivityLog.cards_studied,
            UserActivityLog.reviews_count,
            UserActivityLog.study_seconds,
            UserActivityLog.tts_count,
            UserActivityLog.ai_count,
        )
        .filter(UserActivityLog.user_id == current_user.id)
        .all()
    )
    for act_date, cards_st, rev_cnt, sec, tts_c, ai_c in activity_rows:
        dt_obj = _parse_iso_date(act_date)
        if dt_obj is None or dt_obj > today_dt:
            continue
        day_count = max(int(cards_st or 0), int(rev_cnt or 0))
        has_any_activity = day_count > 0 or int(sec or 0) > 0 or int(tts_c or 0) > 0 or int(ai_c or 0) > 0
        if has_any_activity:
            active_dates.add(dt_obj)
        if start_dt <= dt_obj <= today_dt:
            iso_key = dt_obj.isoformat()
            log_counts_by_date[iso_key] += day_count if day_count > 0 else (1 if has_any_activity else 0)

    # 1b. LibraryProgressOp ledger fallback (preserves historical /progress/delta dates even if same lemma re-reviewed)
    op_rows = (
        db.query(LibraryProgressOp.studied_date)
        .filter(LibraryProgressOp.user_id == current_user.id)
        .all()
    )
    for (op_date_raw,) in op_rows:
        dt_obj = _parse_iso_date(op_date_raw)
        if dt_obj is None or dt_obj > today_dt:
            continue
        active_dates.add(dt_obj)
        if start_dt <= dt_obj <= today_dt:
            op_counts_by_date[dt_obj.isoformat()] += 1

    total_studied = 0
    total_mastered = 0
    due_count = 0

    # 2. UserLemmaProgress (Library SRS)
    lemma_rows = (
        db.query(
            UserLemmaProgress.stage,
            UserLemmaProgress.state,
            UserLemmaProgress.due_date,
            UserLemmaProgress.last_reviewed_date,
        )
        .filter(UserLemmaProgress.user_id == current_user.id)
        .all()
    )
    for stage, state, due_date, last_rev in lemma_rows:
        st_num = _safe_stage_int(stage)
        if st_num is None:
            continue
        is_studied = st_num > 0 or bool(last_rev)
        if is_studied:
            total_studied += 1
        if st_num >= 5 or state == "mastered":
            total_mastered += 1
        due_dt = _parse_iso_date(str(due_date)) if due_date else None
        if is_studied and due_dt is not None and due_dt <= today_dt:
            due_count += 1
        dt_obj = _parse_iso_date(last_rev)
        if dt_obj is not None and dt_obj <= today_dt:
            active_dates.add(dt_obj)
            if start_dt <= dt_obj <= today_dt:
                lemma_fallback_by_date[dt_obj.isoformat()] += 1

    # 3. StudySet (Personal SRS cards)
    set_rows = db.query(StudySet.cards).filter(StudySet.user_id == current_user.id).all()
    for (cards_raw,) in set_rows:
        if not cards_raw:
            continue
        try:
            cards = json.loads(cards_raw) if isinstance(cards_raw, str) else cards_raw
        except Exception:
            continue
        if not isinstance(cards, list):
            continue
        for card in cards:
            if not isinstance(card, dict):
                continue
            srs = card.get("srs")
            if not isinstance(srs, dict):
                continue
            st_num = _safe_stage_int(srs.get("stage", 0))
            if st_num is None:
                continue
            state = srs.get("state") or ""
            lrd_raw = srs.get("lastReviewedDate")
            due_raw = srs.get("dueDate")
            is_studied = st_num > 0 or bool(lrd_raw)
            if is_studied:
                total_studied += 1
            if st_num >= 5 or state == "mastered":
                total_mastered += 1
            due_dt = _parse_iso_date(str(due_raw)) if due_raw else None
            if is_studied and due_dt is not None and due_dt <= today_dt:
                due_count += 1
            dt_obj = _parse_iso_date(lrd_raw)
            if dt_obj is not None and dt_obj <= today_dt:
                active_dates.add(dt_obj)
                if start_dt <= dt_obj <= today_dt:
                    personal_fallback_by_date[dt_obj.isoformat()] += 1

    heatmap = []
    for offset in range(days):
        d_str = (start_dt + timedelta(days=offset)).isoformat()
        lib_fallback = max(op_counts_by_date.get(d_str, 0), lemma_fallback_by_date.get(d_str, 0))
        count = max(log_counts_by_date.get(d_str, 0), lib_fallback + personal_fallback_by_date.get(d_str, 0))
        heatmap.append({"date": d_str, "count": count})

    return {
        "days": days,
        "heatmap": heatmap,
        "currentStreak": compute_streak_from_dates(active_dates, today_dt),
        "longestStreak": compute_longest_streak(active_dates, today_dt),
        "totalStudied": total_studied,
        "totalMastered": total_mastered,
        "dueCount": due_count,
    }
