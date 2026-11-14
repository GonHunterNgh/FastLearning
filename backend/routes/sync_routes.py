import hashlib
import json
import re
from typing import List, Dict, Any, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session, joinedload
from database import get_db
from models import User, StudySet, Folder, QuizletCache, DeletedSet, DeletedFolder
from auth import get_current_approved_user, get_admin_user, get_optional_user
from services.render_queue import enqueue_words
from services.voice_slots import DEFAULT_VOICE
from services.default_library import ensure_default_library, lock_library_user, DEMO_IDS, DEFAULT_SETS, read_list
from services.sync_revision import guard_revisions, library_revisions

router = APIRouter(prefix="/api/sync", tags=["Sync"])


def _enqueue_set_words(db: Session, sets_data: List[Dict[str, Any]], is_admin: bool = False) -> None:
    """Tự động enqueue các từ vựng mới khi lưu bộ từ vựng vào render queue.
    Tam thoi chi enqueue cho admin (test giong local), user thuong nghe Azure."""
    if not is_admin:
        return
    try:
        words = []
        for s in sets_data:
            cards = s.get("cards", [])
            for c in cards:
                if isinstance(c, dict):
                    term = c.get("term", "").strip()
                    if term:
                        words.append(term)
        if words:
            enqueue_words(db, words, DEFAULT_VOICE, "0%", "0%")
    except Exception as e:
        # Non-fatal để không làm vỡ tiến trình sync
        print(f"Non-fatal error in _enqueue_set_words: {e}")

class SyncDataRequest(BaseModel):
    sets: List[Dict[str, Any]] = Field(default_factory=list)
    folders: List[Dict[str, Any]] = Field(default_factory=list)
    deleted_set_ids: List[str] = Field(default_factory=list)
    deleted_folder_ids: List[str] = Field(default_factory=list)
    restored_folder_ids: List[str] = Field(default_factory=list)
    expectedSetRevisions: Dict[str, Optional[str]] = Field(default_factory=dict)
    expectedFolderRevisions: Dict[str, Optional[str]] = Field(default_factory=dict)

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

    formatted_sets = []
    for s in db_sets:
        try:
            cards = json.loads(s.cards) if s.cards else []
        except Exception:
            cards = []
        formatted_sets.append({
            "id": s.id,
            "title": s.title,
            "description": s.description or "",
            "createdAt": s.created_at.isoformat() if s.created_at else "",
            "cards": cards,
            "isShared": bool(getattr(s, "is_shared", False)),
            "is_shared": bool(getattr(s, "is_shared", False)),
        })

    formatted_folders = []
    for f in db_folders:
        try:
            set_ids = json.loads(f.set_ids) if f.set_ids else []
        except Exception:
            set_ids = []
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
        **library_revisions(db, current_user.id),
    }

    # ETag theo nội dung payload: client lưu ETag kèm dữ liệu và gửi lại
    # If-None-Match ở lần tải sau — dữ liệu chưa đổi thì trả 304 rỗng thay vì
    # toàn bộ payload (vài trăm KB), client giữ nguyên snapshot local.
    body = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    etag = f'"{hashlib.sha256(body).hexdigest()}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if request.headers.get("if-none-match") == etag:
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
    tombstone_set_ids = {d.set_id for d in db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id).all()}
    target_deleted_set_ids = {str(x) for x in payload.deleted_set_ids}
    payload_set_ids = set()

    for s_data in payload.sets:
        s_id = str(s_data.get("id"))
        if not s_id or s_id in target_deleted_set_ids or s_id in tombstone_set_ids:
            continue
        payload_set_ids.add(s_id)
        cards_json = json.dumps(s_data.get("cards", []), ensure_ascii=False)
        is_shared_flag = bool(s_data.get("is_shared", s_data.get("isShared", False)))

        if s_id in existing_sets:
            # Update
            db_set = existing_sets[s_id]
            db_set.title = s_data.get("title", db_set.title)
            db_set.description = s_data.get("description", db_set.description)
            db_set.cards = cards_json
            if "is_shared" in s_data or "isShared" in s_data:
                db_set.is_shared = is_shared_flag
        else:
            # Insert
            new_set = StudySet(
                id=s_id,
                user_id=current_user.id,
                title=s_data.get("title", "Bộ từ mới"),
                description=s_data.get("description", ""),
                cards=cards_json,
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
    target_deleted_folder_ids = {str(x) for x in payload.deleted_folder_ids}
    restored_folder_ids = {str(x) for x in payload.restored_folder_ids}

    # B1 fix: gỡ tombstone khi Undo hoặc phục hồi thư mục
    if restored_folder_ids:
        db.query(DeletedFolder).filter(
            DeletedFolder.user_id == current_user.id,
            DeletedFolder.folder_id.in_(restored_folder_ids)
        ).delete(synchronize_session=False)

    tombstone_folder_ids = {d.folder_id for d in db.query(DeletedFolder).filter(DeletedFolder.user_id == current_user.id).all()} - restored_folder_ids

    payload_folder_ids = set()
    for f_data in payload.folders:
        f_id = str(f_data.get("id"))
        if not f_id or f_id in target_deleted_folder_ids:
            continue
        if f_id in tombstone_folder_ids:
            continue
        payload_folder_ids.add(f_id)
        set_ids_json = json.dumps(f_data.get("setIds", []), ensure_ascii=False)

        if f_id in existing_folders:
            db_folder = existing_folders[f_id]
            db_folder.name = f_data.get("name", db_folder.name)
            db_folder.color = f_data.get("color", db_folder.color)
            db_folder.set_ids = set_ids_json
        else:
            new_folder = Folder(
                id=f_id,
                user_id=current_user.id,
                name=f_data.get("name", "Thư mục"),
                color=f_data.get("color", "#4255ff"),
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

    # Auto-register any set originating from Quizlet into QuizletCache
    for s_data in payload.sets:
        qid = s_data.get("quizlet_id")
        desc = s_data.get("description", "")
        if not qid and desc:
            m = re.search(r"\[quizlet:(\d+)\]", desc)
            if m:
                qid = m.group(1)
        if qid:
            try:
                cached_entry = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
                cards_list = s_data.get("cards", [])
                terms_clean = [
                    {"term": c.get("term", ""), "definition": c.get("definition", ""), "ipa": c.get("ipa", "")}
                    for c in cards_list if c.get("term") and c.get("definition")
                ]
                if terms_clean:
                    if cached_entry:
                        old_terms_count = 0
                        try:
                            old_terms_count = len(json.loads(cached_entry.terms)) if cached_entry.terms else 0
                        except Exception:
                            pass
                        # Never downgrade a 1000-term cache with a 100-term set
                        if len(terms_clean) >= old_terms_count:
                            cached_entry.title = s_data.get("title", cached_entry.title)
                            cached_entry.terms = json.dumps(terms_clean, ensure_ascii=False)
                    else:
                        new_cache = QuizletCache(
                            quizlet_id=qid,
                            title=s_data.get("title", "Bộ từ Quizlet"),
                            terms=json.dumps(terms_clean, ensure_ascii=False),
                        )
                        db.add(new_cache)
                    db.commit()
            except Exception as e:
                print(f"Error registering QuizletCache: {e}")

    # Tự động enqueue các từ vựng mới vào hang doi render Mac
    _enqueue_set_words(db, payload.sets, is_admin=(current_user.role == "admin"))

    return {
        "success": True,
        **library_revisions(db, current_user.id),
        "sets_count": len(payload.sets),
        "folders_count": len(payload.folders),
        "deleted_sets_count": deleted_sets_count,
        "deleted_folders_count": deleted_folders_count,
    }

class SyncDeltaRequest(BaseModel):
    sets: List[Dict[str, Any]] = Field(default_factory=list)
    folders: List[Dict[str, Any]] = Field(default_factory=list)
    # Id là chuỗi (như POST /data): client phát 'set-' + Date.now(), PK String(100)
    deleted_set_ids: List[str] = Field(default_factory=list)
    deleted_folder_ids: List[str] = Field(default_factory=list)
    restored_folder_ids: List[str] = Field(default_factory=list)
    expectedSetRevisions: Dict[str, Optional[str]] = Field(default_factory=dict)
    expectedFolderRevisions: Dict[str, Optional[str]] = Field(default_factory=dict)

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
    Đúng 1 lần db.commit() duy nhất (khác POST /data vốn commit thêm cho QuizletCache);
    có exception giữa chừng → get_db.close() rollback, không để lại nửa transaction.
    """
    lock_library_user(db, current_user.id)
    guard_revisions(db, current_user.id, payload)
    # Id có trong danh sách xóa → BỎ QUA khi upsert (delete-wins).
    # Nhờ vậy không bao giờ đưa object pending vào bản đồ rồi db.delete() nó
    # (InvalidRequestError "Instance is not persisted" → 500).
    target_deleted_set_ids = set(payload.deleted_set_ids) - {""}
    target_deleted_folder_ids = set(payload.deleted_folder_ids) - {""}

    # Id trùng giữa 2 user là HỢP LỆ (composite PK (id, user_id) của StudySet/Folder):
    # delta luôn upsert row CỦA CALLER — không query id thuộc user khác, không bỏ lặng.
    # Bỏ lặng từng khiến share-link / set-quizlet-<qid> / admin all-system-sets
    # bị "đã sync" ở client nhưng server không có → fetchUserData full-replace xóa mất.
    # Quyền sở hữu vẫn được đảm bảo: mọi UPDATE/DELETE đều scoped theo user_id bên dưới.

    restored_folder_ids = {str(x) for x in payload.restored_folder_ids}
    if restored_folder_ids:
        db.query(DeletedFolder).filter(
            DeletedFolder.user_id == current_user.id,
            DeletedFolder.folder_id.in_(restored_folder_ids)
        ).delete(synchronize_session=False)

    sets_count = 0
    existing_sets = {s.id: s for s in db.query(StudySet).filter(StudySet.user_id == current_user.id).all()}
    tombstone_ids = {d.set_id for d in db.query(DeletedSet).filter(DeletedSet.user_id == current_user.id).all()}
    for s_data in payload.sets:
        s_id = str(s_data.get("id"))
        if not s_id or s_id in target_deleted_set_ids:
            continue
        if s_id in tombstone_ids:
            continue
        sets_count += 1
        cards_json = json.dumps(s_data.get("cards", []), ensure_ascii=False)
        is_shared_flag = bool(s_data.get("is_shared", s_data.get("isShared", False)))

        if s_id in existing_sets:
            db_set = existing_sets[s_id]
            db_set.title = s_data.get("title", db_set.title)
            db_set.description = s_data.get("description", db_set.description)
            db_set.cards = cards_json
            if "is_shared" in s_data or "isShared" in s_data:
                db_set.is_shared = is_shared_flag
        else:
            new_set = StudySet(
                id=s_id,
                user_id=current_user.id,
                title=s_data.get("title", "Bộ từ mới"),
                description=s_data.get("description", ""),
                cards=cards_json,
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
        f_id = str(f_data.get("id"))
        if not f_id or f_id in target_deleted_folder_ids:
            continue
        if f_id in tombstone_folder_ids:
            continue
        folders_count += 1
        set_ids_json = json.dumps(f_data.get("setIds", []), ensure_ascii=False)

        if f_id in existing_folders:
            db_folder = existing_folders[f_id]
            db_folder.name = f_data.get("name", db_folder.name)
            db_folder.color = f_data.get("color", db_folder.color)
            db_folder.set_ids = set_ids_json
        else:
            new_folder = Folder(
                id=f_id,
                user_id=current_user.id,
                name=f_data.get("name", "Thư mục"),
                color=f_data.get("color", "#4255ff"),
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

    # Đăng ký QuizletCache cho set trong delta — GIỮ hành vi của POST /data nhưng
    # KHÔNG commit ở đây để bảo đảm đúng 1 commit cho cả request
    seen_qids = set()
    for s_data in payload.sets:
        qid = s_data.get("quizlet_id")
        desc = s_data.get("description", "")
        if not qid and desc:
            m = re.search(r"\[quizlet:(\d+)\]", desc)
            if m:
                qid = m.group(1)
        if qid:
            if qid in seen_qids:
                continue
            seen_qids.add(qid)
            try:
                cached_entry = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
                cards_list = s_data.get("cards", [])
                terms_clean = [
                    {"term": c.get("term", ""), "definition": c.get("definition", ""), "ipa": c.get("ipa", "")}
                    for c in cards_list if c.get("term") and c.get("definition")
                ]
                if terms_clean:
                    if cached_entry:
                        old_terms_count = 0
                        try:
                            old_terms_count = len(json.loads(cached_entry.terms)) if cached_entry.terms else 0
                        except Exception:
                            pass
                        if len(terms_clean) >= old_terms_count:
                            cached_entry.title = s_data.get("title", cached_entry.title)
                            cached_entry.terms = json.dumps(terms_clean, ensure_ascii=False)
                    else:
                        db.add(QuizletCache(
                            quizlet_id=qid,
                            title=s_data.get("title", "Bộ từ Quizlet"),
                            terms=json.dumps(terms_clean, ensure_ascii=False),
                        ))
            except Exception as e:
                print(f"Error registering QuizletCache in delta: {e}")

    db.commit()

    # Tự động enqueue các từ vựng mới vào hang doi render Mac
    _enqueue_set_words(db, payload.sets, is_admin=(current_user.role == "admin"))

    return {
        "success": True,
        # Đếm số item ĐÃ XỬ LÝ (bỏ id rỗng, id nằm trong danh sách xóa;
        # id trùng user khác VẪN được tạo row riêng cho caller) — không phải len(payload) như POST /data
        **library_revisions(db, current_user.id),
        "sets_count": sets_count,
        "folders_count": folders_count,
        "deleted_count": deleted_count,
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


@router.get("/shared-set/{set_id}")
def get_shared_set(set_id: str, db: Session = Depends(get_db), current_user: Optional[User] = Depends(get_optional_user)):
    """
    (CÔNG KHAI) Trả về đúng MỘT bộ từ theo id — dùng cho link chia sẻ ?share_set=.
    Khách chưa đăng nhập vẫn mở được link, nhưng không thể liệt kê library người khác.
    """
    rows = db.query(StudySet).filter(StudySet.id == set_id).all()
    s = next((r for r in rows if current_user and r.user_id == current_user.id), None) \
        or next((r for r in rows if getattr(r, "is_shared", False)), None)
    if s is None and rows:
        raise HTTPException(status_code=403, detail="Học phần này ở chế độ riêng tư.")
    if s is not None:
        try:
            cards = json.loads(s.cards) if s.cards else []
        except Exception:
            cards = []
        author_name = s.owner.full_name if s.owner and s.owner.full_name else (s.owner.username if s.owner else "Thành viên hệ thống")
        return {
            "success": True,
            "set": {
                "id": s.id,
                "title": s.title,
                "description": s.description or "",
                "createdAt": s.created_at.isoformat() if s.created_at else "",
                "cards": cards,
                "author": author_name,
            },
        }

    # Học phần import từ Quizlet có id dạng set-quizlet-<qid>
    if set_id.startswith("set-quizlet-"):
        quizlet_id = set_id[len("set-quizlet-"):]
        cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == quizlet_id).first()
        if cached is not None:
            try:
                terms = json.loads(cached.terms) if cached.terms else []
            except Exception:
                terms = []
            cards = [
                {
                    "id": f"c-qcache-{quizlet_id}-{idx}",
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
            if cards:
                return {
                    "success": True,
                    "set": {
                        "id": set_id,
                        "title": cached.title,
                        "description": f"Đồng bộ từ Quizlet ID {quizlet_id}",
                        "createdAt": cached.created_at.isoformat() if cached.created_at else "",
                        "cards": cards,
                        "author": "Cộng đồng Quizlet",
                    },
                }

    raise HTTPException(status_code=404, detail="Không tìm thấy học phần được chia sẻ.")


class ActivitySyncPayload(BaseModel):
    date: Optional[str] = None  # Defaults to UTC+7 today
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
    from datetime import datetime, timezone, timedelta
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

