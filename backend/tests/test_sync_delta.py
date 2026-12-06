import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import models
from auth import hash_password
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)
# Client không ném exception server-side → dùng để nhìn đúng status 500 khi reproducelỗi
client_lenient = TestClient(app, raise_server_exceptions=False)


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
    Ép exception SAU khi đã có ghi (upsert set + query Folder autoflush)
    và TRƯỚC commit → endpoint 500 nhưng DB phải giữ nguyên trạng thái gốc (rollback).
    """
    from routes import sync_routes

    headers = _headers(auth_user)
    _seed_sets(headers, [_set("d-set-atomic", "Tiêu đề gốc", [{"term": "x", "definition": "y"}])])

    delta = {
        "sets": [{
            "id": "d-set-atomic",
            "title": "Tiêu đề sửa nửa chừng",
            "description": "mô tả bình thường",
            "cards": [],
        }],
        "folders": [{"id": "d-fold-atomic", "name": "Thư mục tạo dở", "color": "#4255ff", "setIds": []}],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }

    orig_safe_str = sync_routes._safe_str

    def _boom_safe_str(val, *args, **kwargs):
        if val == "Thư mục tạo dở":
            raise RuntimeError("giả lập lỗi giữa transaction")
        return orig_safe_str(val, *args, **kwargs)

    monkeypatch.setattr(sync_routes, "_safe_str", _boom_safe_str)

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


def test_delta_duplicate_qid_does_not_crash(auth_user):
    """Multiple sets with the same quizlet_id within one delta request sync cleanly without touching QuizletCache."""
    headers = _headers(auth_user)
    delta = {
        "sets": [
            {
                "id": "set-q-clone-1",
                "title": "Clone 1",
                "description": "Tải từ Quizlet [quizlet:888999]",
                "cards": [{"term": "cat", "definition": "con mèo"}],
            },
            {
                "id": "set-q-clone-2",
                "title": "Clone 2",
                "description": "Tải từ Quizlet [quizlet:888999]",
                "cards": [{"term": "dog", "definition": "con chó"}],
            },
        ],
        "folders": [],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
    body = res.json()
    assert body["success"] is True
    assert body["sets_count"] == 2

    db = SessionLocal()
    try:
        assert db.query(models.QuizletCache).filter(models.QuizletCache.quizlet_id == "888999").first() is None
    finally:
        db.close()


def test_get_sync_data_etag_and_304(auth_user):
    """GET /api/sync/data must return ETag and respond 304 if client sends matching If-None-Match."""
    headers = _headers(auth_user)
    _seed_sets(headers, [_set("set-etag-1", "Bộ ETag 1", [{"term": "sun", "definition": "mặt trời"}])])

    # 1. First fetch: should return 200 with ETag header
    res1 = client.get("/api/sync/data", headers=headers)
    assert res1.status_code == 200
    etag = res1.headers.get("etag")
    assert etag is not None and len(etag) > 0
    assert res1.json()["sets"][0]["id"] == "set-etag-1"

    # 2. Second fetch with matching If-None-Match: should return 304 Not Modified
    headers_with_etag = {**headers, "If-None-Match": etag}
    res2 = client.get("/api/sync/data", headers=headers_with_etag)
    assert res2.status_code == 304
    assert res2.headers.get("etag") == etag

    # 3. Third fetch after modifying data: should return 200 with a new ETag
    _seed_sets(headers, [_set("set-etag-1", "Bộ ETag 1 (Sửa)", [{"term": "sun", "definition": "mặt trời"}])])
    res3 = client.get("/api/sync/data", headers=headers_with_etag)
    assert res3.status_code == 200
    new_etag = res3.headers.get("etag")
    assert new_etag != etag


def test_sync_handles_malformed_sets_cards_and_null_ids_without_500_or_ghost_none(auth_user):
    """#5: Malformed cards/desc/qid or id=None/title=None must not 500 or create ghost id='None' rows."""
    import json
    headers = _headers(auth_user)
    payload = {
        "sets": [
            {"id": None, "title": "Should be skipped", "cards": [{"term": "a", "definition": "b"}]},
            {"id": False, "title": "Bool id skipped", "cards": []},
            {
                "id": "set-malformed-1",
                "title": None,
                "description": 12345,
                "quizlet_id": ["unhashable"],
                "cards": None,
            },
            {
                "id": "set-malformed-2",
                "title": "Valid set with mixed cards",
                "description": "[quizlet:991122]",
                "cards": ["not-a-dict", {"term": "hello", "definition": "xin chào", "ipa": 999}],
            },
        ],
        "folders": [
            {"id": None, "name": "Ghost folder"},
            {"id": "fold-malformed-1", "name": None, "color": None, "setIds": [None, "set-malformed-2"]},
        ],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }

    res_delta = client.post("/api/sync/delta", json=payload, headers=headers)
    assert res_delta.status_code == 200, res_delta.text
    res_data = client.post("/api/sync/data", json=payload, headers=headers)
    assert res_data.status_code == 200, res_data.text

    db = SessionLocal()
    try:
        assert db.query(models.StudySet).filter(models.StudySet.id == "None", models.StudySet.user_id == auth_user["user_id"]).first() is None
        assert db.query(models.Folder).filter(models.Folder.id == "None", models.Folder.user_id == auth_user["user_id"]).first() is None
        s1 = db.query(models.StudySet).filter(models.StudySet.id == "set-malformed-1", models.StudySet.user_id == auth_user["user_id"]).first()
        assert s1 is not None and s1.title == "Bộ từ mới" and s1.cards == "[]"
        f1 = db.query(models.Folder).filter(models.Folder.id == "fold-malformed-1", models.Folder.user_id == auth_user["user_id"]).first()
        assert f1 is not None and f1.name == "Thư mục" and json.loads(f1.set_ids) == ["set-malformed-2"]
    finally:
        db.close()


def test_sync_update_preserves_existing_cards_and_set_ids_when_null_or_malformed(auth_user):
    """Update path on /api/sync/delta and /api/sync/data must NOT wipe existing cards/setIds when payload sends null/invalid/missing."""
    import json
    headers = _headers(auth_user)
    initial_cards = [{"id": "c1", "term": "resilient", "definition": "kiên cường"}]
    seed = {
        "sets": [{"id": "set-keep-1", "title": "Good Set", "cards": initial_cards}],
        "folders": [{"id": "fold-keep-1", "name": "Good Folder", "setIds": ["set-keep-1"]}],
    }
    res_seed = client.post("/api/sync/data", json=seed, headers=headers)
    assert res_seed.status_code == 200, res_seed.text

    for endpoint in ("/api/sync/delta", "/api/sync/data"):
        for bad_cards, bad_set_ids in [(None, None), ("not-a-list", 12345)]:
            res = client.post(
                endpoint,
                json={
                    "sets": [{"id": "set-keep-1", "title": "Good Set Updated", "cards": bad_cards}],
                    "folders": [{"id": "fold-keep-1", "name": "Good Folder Updated", "setIds": bad_set_ids}],
                },
                headers=headers,
            )
            assert res.status_code == 200, f"{endpoint}: {res.text}"

        # Omitted cards / setIds must also preserve existing data
        res_omit = client.post(
            endpoint,
            json={
                "sets": [{"id": "set-keep-1", "title": "Good Set Omitted"}],
                "folders": [{"id": "fold-keep-1", "name": "Good Folder Omitted"}],
            },
            headers=headers,
        )
        assert res_omit.status_code == 200, f"{endpoint} omit: {res_omit.text}"

        db = SessionLocal()
        try:
            s = db.query(models.StudySet).filter(models.StudySet.id == "set-keep-1", models.StudySet.user_id == auth_user["user_id"]).first()
            f = db.query(models.Folder).filter(models.Folder.id == "fold-keep-1", models.Folder.user_id == auth_user["user_id"]).first()
            assert s is not None and json.loads(s.cards) == initial_cards, f"{endpoint} wiped cards: {s.cards if s else None}"
            assert f is not None and json.loads(f.set_ids) == ["set-keep-1"], f"{endpoint} wiped set_ids: {f.set_ids if f else None}"
        finally:
            db.close()

