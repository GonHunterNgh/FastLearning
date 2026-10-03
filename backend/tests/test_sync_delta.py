import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from database import SessionLocal
import models
from auth import create_access_token, hash_password

client = TestClient(app)
# Client không ném exception server-side → dùng để nhìn đúng status 500 khi reproducelỗi
client_lenient = TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def auth_user():
    """Tạo/reset user approved cho test delta (cùng convention test_sync_delete.py)."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "delta_sync_learner").first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username="delta_sync_learner",
                full_name="Delta Sync Learner",
                hashed_password=hash_password("testpass123"),
                role="user",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)

        token = create_access_token({"sub": str(user.id), "username": user.username})
        return {"user_id": user.id, "token": token}
    finally:
        db.close()


def _headers(auth_user):
    return {"Authorization": f"Bearer {auth_user['token']}"}


def _set(set_id, title, cards):
    return {"id": set_id, "title": title, "description": "", "cards": cards}


def _seed_sets(headers, sets):
    res = client.post("/api/sync/data", json={"sets": sets, "folders": []}, headers=headers)
    assert res.status_code == 200, res.text


def test_delta_upsert_không_xóa_set_vắng_mặt(auth_user):
    """Delta chỉ đụng set gửi lên — set khác PHẢI sống sót (khác full-replace)."""
    headers = _headers(auth_user)
    _seed_sets(headers, [
        _set("d-set-01", "Bộ 01", [{"term": "hello", "definition": "xin chào"}]),
        _set("d-set-02", "Bộ 02", [{"term": "world", "definition": "thế giới"}]),
    ])

    delta = {
        "sets": [_set("d-set-01", "Bộ 01 đã sửa", [{"term": "hi", "definition": "chào"}])],
        "folders": [],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["success"] is True
    assert body["sets_count"] == 1
    assert body["deleted_count"] == 0

    db = SessionLocal()
    try:
        rows = db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).all()
        by_id = {r.id: r for r in rows}
        assert set(by_id) == {"d-set-01", "d-set-02"}, "Set vắng mặt trong delta KHÔNG được xóa"
        assert by_id["d-set-01"].title == "Bộ 01 đã sửa"
        assert by_id["d-set-02"].title == "Bộ 02"
    finally:
        db.close()


def test_delta_xóa_chỉ_khi_có_deleted_set_ids(auth_user):
    """deleted_set_ids=[] thì không bao giờ xóa; có id tường minh thì xóa đúng id đó."""
    headers = _headers(auth_user)
    _seed_sets(headers, [
        _set("d-set-01", "Bộ 01", [{"term": "hello", "definition": "xin chào"}]),
        _set("d-set-02", "Bộ 02", [{"term": "world", "definition": "thế giới"}]),
    ])

    delta = {
        "sets": [],
        "folders": [],
        "deleted_set_ids": ["d-set-02"],
        "deleted_folder_ids": [],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["deleted_count"] == 1

    db = SessionLocal()
    try:
        remaining = {
            r.id
            for r in db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).all()
        }
        assert "d-set-02" not in remaining
        assert "d-set-01" in remaining
    finally:
        db.close()


def test_delta_folder_upsert_và_xóa_tường_minh(auth_user):
    headers = _headers(auth_user)
    seed = {
        "sets": [],
        "folders": [
            {"id": "d-fold-01", "name": "Thư mục A", "color": "#4255ff", "setIds": ["d-set-01"]},
            {"id": "d-fold-02", "name": "Thư mục B", "color": "#ff5555", "setIds": []},
        ],
    }
    assert client.post("/api/sync/data", json=seed, headers=headers).status_code == 200

    delta = {
        "sets": [],
        "folders": [{"id": "d-fold-01", "name": "Thư mục A đổi tên", "color": "#4255ff", "setIds": []}],
        "deleted_set_ids": [],
        "deleted_folder_ids": ["d-fold-02"],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["folders_count"] == 1

    db = SessionLocal()
    try:
        rows = db.query(models.Folder).filter(models.Folder.user_id == auth_user["user_id"]).all()
        by_id = {r.id: r for r in rows}
        assert set(by_id) == {"d-fold-01"}
        assert by_id["d-fold-01"].name == "Thư mục A đổi tên"
    finally:
        db.close()


def test_delta_không_có_token_bị_từ_chối(auth_user):
    res = client.post(
        "/api/sync/delta",
        json={"sets": [], "folders": [], "deleted_set_ids": [], "deleted_folder_ids": []},
    )
    assert res.status_code in (401, 403)


def _seed_other_owners_set(set_id, title="Set của người khác"):
    """Tạo user khác (nếu cần) và gán cho họ 1 set có id cho trước."""
    db = SessionLocal()
    try:
        other = db.query(models.User).filter(models.User.username == "delta_other_owner").first()
        if other is None:
            other = models.User(
                username="delta_other_owner",
                full_name="Other",
                hashed_password=hash_password("testpass123"),
                role="user",
                is_approved=True,
            )
            db.add(other)
            db.commit()
            db.refresh(other)

        db.query(models.StudySet).filter(
            models.StudySet.id == set_id,
            models.StudySet.user_id == other.id,
        ).delete()
        db.add(models.StudySet(id=set_id, user_id=other.id, title=title, cards="[]"))
        db.commit()
        return other.id
    finally:
        db.close()


def _other_owners_set_title(set_id, other_id):
    db = SessionLocal()
    try:
        row = db.query(models.StudySet).filter(
            models.StudySet.id == set_id,
            models.StudySet.user_id == other_id,
        ).first()
        return None if row is None else row.title
    finally:
        db.close()


def test_delta_id_trùng_user_khác_tạo_row_riêng_của_caller(auth_user):
    """Id trùng giữa 2 user là HỢP LỆ (composite PK (id, user_id)).

    Contract: delta tạo/upsert row của CHÍNH caller — không bỏ lặng (bỏ lặng từng
    khiến client commit snapshot → "đã sync" nhưng server không có → full-replace
    lần sau xóa mất), không đụng row của user khác, delete vẫn scoped theo user.
    """
    other_id = _seed_other_owners_set("d-set-shared-id")
    headers = _headers(auth_user)

    # 1. Upsert id đã thuộc user khác → caller được row RIÊNG của mình
    delta = {
        "sets": [_set("d-set-shared-id", "Bản của tôi", [{"term": "x", "definition": "y"}])],
        "folders": [],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["sets_count"] == 1, "Row mới của caller phải được đếm vào sets_count"

    # 2. Row của caller tồn tại + GET /data thấy bản sao của họ
    get_res = client.get("/api/sync/data", headers=headers)
    assert get_res.status_code == 200, get_res.text
    mine = {s["id"]: s for s in get_res.json()["sets"]}
    assert "d-set-shared-id" in mine, "Caller phải thấy bản sao của chính mình sau delta"
    assert mine["d-set-shared-id"]["title"] == "Bản của tôi"

    # 3. Row của user khác NGUYÊN VẸN (không bị delta ghi đè nhãn owner)
    assert _other_owners_set_title("d-set-shared-id", other_id) == "Set của người khác"

    # 4. DELETE vẫn scoped: caller xóa được row CỦA HỌ, không đụng row user khác
    del_res = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [],
        "deleted_set_ids": ["d-set-shared-id"],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert del_res.status_code == 200, del_res.text
    assert del_res.json()["deleted_count"] == 1
    assert _other_owners_set_title("d-set-shared-id", other_id) == "Set của người khác"

    # 5. Caller không còn row nào → delete id đó nữa KHÔNG được chạm row user khác
    del_again = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [],
        "deleted_set_ids": ["d-set-shared-id"],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert del_again.status_code == 200, del_again.text
    assert del_again.json()["deleted_count"] == 0, "Không có row của caller thì không được delete gì"
    assert _other_owners_set_title("d-set-shared-id", other_id) == "Set của người khác", (
        "Delete KHÔNG được phép đụng row của user khác (bảo mật)"
    )


def test_delta_upsert_và_xóa_cùng_id_set_trả_200(auth_user):
    """Id vừa nằm trong `sets` vừa nằm trong `deleted_set_ids` → 200, không 500, không để lại row."""
    headers = _headers(auth_user)
    _seed_sets(headers, [_set("d-set-ex", "Bộ cũ", [{"term": "a", "definition": "b"}])])

    # Case 1: id MỚI vừa upsert vừa xóa trong cùng request
    res = client_lenient.post("/api/sync/delta", json={
        "sets": [_set("d-set-new", "Sắp xóa", [])],
        "folders": [],
        "deleted_set_ids": ["d-set-new"],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert res.status_code == 200, f"Upsert+delete id mới phải 200 (không 500), nhận {res.status_code}: {res.text}"

    # Case 2: id ĐÃ CÓ upsert + delete → delete thắng, vẫn 200
    res2 = client_lenient.post("/api/sync/delta", json={
        "sets": [_set("d-set-ex", "Sẽ bị xóa", [])],
        "folders": [],
        "deleted_set_ids": ["d-set-ex"],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert res2.status_code == 200, f"Upsert+delete id đã có phải 200, nhận {res2.status_code}: {res2.text}"
    assert res2.json()["deleted_count"] == 1

    db = SessionLocal()
    try:
        ids = {
            r.id
            for r in db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).all()
        }
        assert ids == set(), f"Không được để lại row nào sau khi delete, còn: {ids}"
    finally:
        db.close()


def test_delta_upsert_và_xóa_cùng_id_folder_trả_200(auth_user):
    """Folder id vừa upsert vừa delete → 200, không 500, không để lại row."""
    headers = _headers(auth_user)
    seed = {
        "sets": [],
        "folders": [{"id": "d-fold-ex", "name": "Thư mục cũ", "color": "#4255ff", "setIds": []}],
    }
    assert client.post("/api/sync/data", json=seed, headers=headers).status_code == 200

    res = client_lenient.post("/api/sync/delta", json={
        "sets": [],
        "folders": [{"id": "d-fold-new", "name": "Tạo dở rồi xóa", "color": "#ff5555", "setIds": []}],
        "deleted_set_ids": [],
        "deleted_folder_ids": ["d-fold-new"],
    }, headers=headers)
    assert res.status_code == 200, f"Folder upsert+delete id mới phải 200 (không 500), nhận {res.status_code}: {res.text}"

    res2 = client_lenient.post("/api/sync/delta", json={
        "sets": [],
        "folders": [{"id": "d-fold-ex", "name": "Sửa rồi xóa", "color": "#4255ff", "setIds": []}],
        "deleted_set_ids": [],
        "deleted_folder_ids": ["d-fold-ex"],
    }, headers=headers)
    assert res2.status_code == 200, res2.text
    assert res2.json()["deleted_count"] == 1

    db = SessionLocal()
    try:
        ids = {
            f.id
            for f in db.query(models.Folder).filter(models.Folder.user_id == auth_user["user_id"]).all()
        }
        assert ids == set(), f"Không được để lại folder nào sau khi delete, còn: {ids}"
    finally:
        db.close()


def test_delta_lỗi_giữa_chừng_không_commit_nửa_transaction(auth_user, monkeypatch):
    """
    Ép exception SAU khi đã có ghi (upsert set + query Folder autoflush + add folder)
    và TRƯỚC commit → endpoint 500 nhưng DB phải giữ nguyên trạng thái gốc (rollback).
    """
    from routes import sync_routes

    headers = _headers(auth_user)
    _seed_sets(headers, [_set("d-set-atomic", "Tiêu đề gốc", [{"term": "x", "definition": "y"}])])

    delta = {
        "sets": [{
            "id": "d-set-atomic",
            "title": "Tiêu đề sửa nửa chừng",
            "description": "mô tả kích hoạt nhánh QuizletCache",
            "cards": [],
        }],
        "folders": [{"id": "d-fold-atomic", "name": "Thư mục tạo dở", "color": "#4255ff", "setIds": []}],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }

    class _BoomRe:
        @staticmethod
        def search(*args, **kwargs):
            raise RuntimeError("giả lập lỗi giữa transaction")

    monkeypatch.setattr(sync_routes, "re", _BoomRe)

    res = client_lenient.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 500, f"Kỳ vọng 500 khi exception giữa chừng, nhận {res.status_code}"

    db = SessionLocal()
    try:
        s = db.query(models.StudySet).filter(
            models.StudySet.id == "d-set-atomic",
            models.StudySet.user_id == auth_user["user_id"],
        ).first()
        assert s is not None and s.title == "Tiêu đề gốc", (
            f"Phải rollback về 'Tiêu đề gốc', còn: {s.title if s else None}"
        )
        f = db.query(models.Folder).filter(
            models.Folder.id == "d-fold-atomic",
            models.Folder.user_id == auth_user["user_id"],
        ).first()
        assert f is None, "Folder tạo dở không được commit lại (rollback toàn bộ)"
    finally:
        db.close()


def test_delta_id_số_0_upsert_và_xóa_không_lệ_422(auth_user):
    """
    Id số 0 không bị `str(id or "")` nuốt; deleted_*_ids nhận cả số nguyên (không 422).
    Hai phía phải chuẩn hóa về CÙNG 1 id "0" để không rơi vào bẫy upsert được / delete 422.
    """
    headers = _headers(auth_user)
    res = client.post("/api/sync/delta", json={
        "sets": [{"id": 0, "title": "Bộ id 0", "description": "", "cards": []}],
        "folders": [],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert res.status_code == 200, res.text
    assert res.json()["sets_count"] == 1, "Id 0 phải được đếm là 1 set đã xử lý"

    db = SessionLocal()
    try:
        ids = {
            r.id
            for r in db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).all()
        }
        assert ids == {"0"}, f"Id 0 phải được chuẩn hóa thành row id '0', nhận: {ids}"
    finally:
        db.close()

    res2 = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [],
        "deleted_set_ids": [0],
        "deleted_folder_ids": [],
    }, headers=headers)
    assert res2.status_code == 200, f"deleted_set_ids [0] phải được chấp nhận (không 422), nhận {res2.status_code}: {res2.text}"
    assert res2.json()["deleted_count"] == 1

    db = SessionLocal()
    try:
        ids = {
            r.id
            for r in db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).all()
        }
        assert ids == set(), f"Row id '0' phải bị xóa, còn: {ids}"
    finally:
        db.close()
