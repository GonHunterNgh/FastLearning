import pytest
import os
import importlib
import warnings
from pathlib import Path
import sys

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from database import SessionLocal, Base, engine
import models
from auth import create_access_token, hash_password

client = TestClient(app)

@pytest.fixture
def auth_user():
    """Create or reset an approved user for sync testing."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "sync_test_learner").first()
        if user:
            # Clean up prior test data
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.query(models.DeletedSet).filter(models.DeletedSet.user_id == user.id).delete()
            db.query(models.DeletedFolder).filter(models.DeletedFolder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username="sync_test_learner",
                full_name="Sync Test Learner",
                hashed_password=hash_password("testpass123"),
                role="user",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)

        token = create_access_token({"sub": str(user.id), "username": user.username})
        return {"user_id": user.id, "username": user.username, "token": token}
    finally:
        db.close()


def test_sync_delete_study_sets(auth_user):
    """
    Tạo 2 bộ từ, sau đó sync chỉ còn 1 bộ từ ->
    Kiểm tra trong DB chỉ còn đúng 1 bộ từ (bộ từ bị xóa trên client phải bị xóa thật sự trong DB).
    """
    token = auth_user["token"]
    user_id = auth_user["user_id"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Sync 2 study sets
    payload_two_sets = {
        "sets": [
            {
                "id": "test-set-01",
                "title": "Set 01 - Business English",
                "description": "Financial & Marketing terms",
                "cards": [{"term": "revenue", "definition": "doanh thu"}],
            },
            {
                "id": "test-set-02",
                "title": "Set 02 - Daily Conversation",
                "description": "Common daily idioms",
                "cards": [{"term": "break a leg", "definition": "chúc may mắn"}],
            },
        ],
        "folders": [],
    }

    res = client.post("/api/sync/data", json=payload_two_sets, headers=headers)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["success"] is True
    assert data["sets_count"] == 2

    # Verify both sets exist in DB
    db = SessionLocal()
    try:
        db_sets = db.query(models.StudySet).filter(models.StudySet.user_id == user_id).all()
        db_set_ids = {s.id for s in db_sets}
        assert "test-set-01" in db_set_ids
        assert "test-set-02" in db_set_ids
        assert len(db_sets) == 2
    finally:
        db.close()

    # 2. Sync again with ONLY test-set-02 (test-set-01 was deleted by the user)
    payload_one_set = {
        "sets": [
            {
                "id": "test-set-02",
                "title": "Set 02 - Daily Conversation Updated",
                "description": "Common daily idioms updated",
                "cards": [
                    {"term": "break a leg", "definition": "chúc may mắn"},
                    {"term": "piece of cake", "definition": "dễ như ăn bánh"},
                ],
            }
        ],
        "folders": [],
        "deleted_set_ids": ["test-set-01"],
    }

    res2 = client.post("/api/sync/data", json=payload_one_set, headers=headers)
    assert res2.status_code == 200, res2.text
    data2 = res2.json()
    assert data2["success"] is True
    assert data2["sets_count"] == 1

    # Verify in DB: test-set-01 has been permanently deleted, only test-set-02 exists
    db = SessionLocal()
    try:
        db_sets_after = db.query(models.StudySet).filter(models.StudySet.user_id == user_id).all()
        assert len(db_sets_after) == 1
        assert db_sets_after[0].id == "test-set-02"
        assert db_sets_after[0].title == "Set 02 - Daily Conversation Updated"

        deleted_set = db.query(models.StudySet).filter(
            models.StudySet.id == "test-set-01",
            models.StudySet.user_id == user_id,
        ).first()
        assert deleted_set is None, "Bộ từ 'test-set-01' đáng lẽ phải bị xóa khỏi Database"
    finally:
        db.close()

    # N8 test: Khách gửi full sync /data chứa lại test-set-01 (đã có tombstone trong DeletedSet)
    # Backend PHẢI chặn, không cho test-set-01 hồi sinh!
    res_stale = client.post("/api/sync/data", json={
        "sets": [
            {
                "id": "test-set-01",
                "title": "Stale Resurrection Attempt",
                "description": "",
                "cards": [{"term": "ghost", "definition": "ma"}],
            },
            {
                "id": "test-set-02",
                "title": "Set 02 - Daily Conversation Updated",
                "description": "Financial & Marketing terms",
                "cards": [{"term": "revenue", "definition": "doanh thu"}],
            }
        ],
        "folders": []
    }, headers=headers)
    assert res_stale.status_code == 200
    db = SessionLocal()
    try:
        assert db.query(models.StudySet).filter(models.StudySet.id == "test-set-01", models.StudySet.user_id == user_id).first() is None, \
            "N8: Bộ từ có tombstone không được phép hồi sinh qua POST /api/sync/data!"
    finally:
        db.close()


def test_sync_delete_folders(auth_user):
    """
    Tạo 2 thư mục, sau đó sync chỉ còn 1 thư mục ->
    Kiểm tra trong DB thư mục bị bỏ đi đã bị xóa thật sự.
    """
    token = auth_user["token"]
    user_id = auth_user["user_id"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Sync 2 folders
    payload = {
        "sets": [],
        "folders": [
            {"id": "folder-01", "name": "Thư mục A", "color": "#4255ff", "setIds": []},
            {"id": "folder-02", "name": "Thư mục B", "color": "#ff5555", "setIds": []},
        ],
    }
    res = client.post("/api/sync/data", json=payload, headers=headers)
    assert res.status_code == 200
    assert res.json()["folders_count"] == 2

    # Verify both folders in DB
    db = SessionLocal()
    try:
        db_folders = db.query(models.Folder).filter(models.Folder.user_id == user_id).all()
        folder_ids = {f.id for f in db_folders}
        assert "folder-01" in folder_ids and "folder-02" in folder_ids
    finally:
        db.close()

    # 2. Sync with only folder-02
    res2 = client.post("/api/sync/data", json={
        "sets": [],
        "folders": [
            {"id": "folder-02", "name": "Thư mục B", "color": "#ff5555", "setIds": []}
        ],
        "deleted_folder_ids": ["folder-01"],
    }, headers=headers)
    assert res2.status_code == 200

    # Verify folder-01 is deleted
    db = SessionLocal()
    try:
        db_folders_after = db.query(models.Folder).filter(models.Folder.user_id == user_id).all()
        assert len(db_folders_after) == 1
        assert db_folders_after[0].id == "folder-02"
        f1 = db.query(models.Folder).filter(
            models.Folder.id == "folder-01",
            models.Folder.user_id == user_id,
        ).first()
        assert f1 is None
    finally:
        db.close()


def test_leaderboard_endpoints_removed():
    """
    Kiểm tra gọi /api/sync/leaderboard và /api/leaderboard đều trả về 404 Not Found (đã gỡ bỏ).
    """
    # 1. Endpoint /api/sync/leaderboard
    res_sync_leaderboard = client.get("/api/sync/leaderboard")
    assert res_sync_leaderboard.status_code == 404, (
        f"Kỳ vọng 404 Not Found nhưng nhận được {res_sync_leaderboard.status_code}"
    )

    # 2. Endpoint /api/leaderboard
    res_main_leaderboard = client.get("/api/leaderboard")
    assert res_main_leaderboard.status_code == 404, (
        f"Kỳ vọng 404 Not Found nhưng nhận được {res_main_leaderboard.status_code}"
    )


def test_cors_strict_origins():
    """
    Kiểm tra cấu hình CORS:
    - Origin được whitelist (http://localhost:5173) được chấp thuận.
    - Origin không hợp lệ bị từ chối (không trả về header Access-Control-Allow-Origin).
    """
    res_allowed = client.options("/api/health", headers={
        "Origin": "http://localhost:5173",
        "Access-Control-Request-Method": "GET"
    })
    assert res_allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"

    res_blocked = client.options("/api/health", headers={
        "Origin": "https://malicious-site.example.com",
        "Access-Control-Request-Method": "GET"
    })
    assert res_blocked.headers.get("access-control-allow-origin") is None


def test_secret_key_production_warning(monkeypatch):
    """
    auth.py fail-fast (RuntimeError) khi thiếu biến môi trường JWT_SECRET (Task 6).
    """
    import auth
    import dotenv
    saved_secret = auth.SECRET_KEY
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *args, **kwargs: None)
    monkeypatch.delenv("JWT_SECRET", raising=False)

    try:
        with pytest.raises(RuntimeError, match="JWT_SECRET env var is required"):
            importlib.reload(auth)
    finally:
        # Khôi phục module auth cho các test chạy sau về chính xác key ban đầu
        monkeypatch.setenv("JWT_SECRET", saved_secret)
        importlib.reload(auth)


def test_permanent_folder_deletion_preserves_sets_and_records_tombstone(auth_user):
    """
    Test: Xóa folder vĩnh viễn:
    - Xóa khỏi bảng folders.
    - Lưu vào bảng deleted_folders (giữ nguyên dữ liệu trên DB).
    - Bộ từ (study_sets) KHÔNG bị xóa khỏi DB.
    - Không thể hồi sinh lại folder đó khi sync lại folder cũ.
    - GET /api/sync/data trả về deleted_folder_ids.
    """
    token = auth_user["token"]
    user_id = auth_user["user_id"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Tạo 1 set và 2 folder
    payload = {
        "sets": [
            {
                "id": "set-preserve-1",
                "title": "Set Must Be Preserved",
                "description": "Important vocabulary",
                "cards": [{"term": "persist", "definition": "duy trì"}],
            }
        ],
        "folders": [
            {"id": "folder-to-delete", "name": "Thư mục cần xóa", "color": "#112233", "setIds": ["set-preserve-1"]},
            {"id": "folder-keep", "name": "Thư mục giữ lại", "color": "#445566", "setIds": []},
        ],
    }
    res = client.post("/api/sync/data", json=payload, headers=headers)
    assert res.status_code == 200

    # 2. Xóa 'folder-to-delete'
    res_delete = client.post("/api/sync/data", json={
        "sets": payload["sets"],
        "folders": [{"id": "folder-keep", "name": "Thư mục giữ lại", "color": "#445566", "setIds": ["set-preserve-1"]}],
        "deleted_folder_ids": ["folder-to-delete"],
    }, headers=headers)
    assert res_delete.status_code == 200

    db = SessionLocal()
    try:
        # Kiểm tra bảng folders: folder-to-delete đã biến mất
        f_active = db.query(models.Folder).filter(models.Folder.id == "folder-to-delete", models.Folder.user_id == user_id).first()
        assert f_active is None, "Folder không được còn trong bảng folders"

        # Kiểm tra bảng study_sets: set-preserve-1 VẪN CÒN TRÊN DATABASE!
        s_db = db.query(models.StudySet).filter(models.StudySet.id == "set-preserve-1", models.StudySet.user_id == user_id).first()
        assert s_db is not None, "StudySet vẫn phải được lưu trên DB!"
        assert s_db.title == "Set Must Be Preserved"

        # Kiểm tra bảng deleted_folders: thông tin folder-to-delete vẫn được lưu lại
        f_tombstone = db.query(models.DeletedFolder).filter(models.DeletedFolder.folder_id == "folder-to-delete", models.DeletedFolder.user_id == user_id).first()
        assert f_tombstone is not None, "Folder đã xóa phải được lưu trong deleted_folders"
        assert f_tombstone.name == "Thư mục cần xóa"
    finally:
        db.close()

    # 3. Thử hồi sinh bằng cách sync lại folder cũ -> backend phải chặn (chống hồi sinh)
    res_resurrect = client.post("/api/sync/data", json={
        "sets": payload["sets"],
        "folders": [
            {"id": "folder-to-delete", "name": "Hồi sinh", "color": "#999999", "setIds": []},
            {"id": "folder-keep", "name": "Thư mục giữ lại", "color": "#445566", "setIds": ["set-preserve-1"]},
        ],
    }, headers=headers)
    assert res_resurrect.status_code == 200

    db = SessionLocal()
    try:
        f_resurrected = db.query(models.Folder).filter(models.Folder.id == "folder-to-delete", models.Folder.user_id == user_id).first()
        assert f_resurrected is None, "Folder đã xóa vĩnh viễn không được hồi sinh!"
    finally:
        db.close()

    # 4. GET /api/sync/data trả về deleted_folder_ids
    res_get = client.get("/api/sync/data", headers=headers)
    assert res_get.status_code == 200
    data = res_get.json()
    assert "folder-to-delete" in data.get("deleted_folder_ids", [])

    # 5. B1 test: Hoàn tác (Undo) với restored_folder_ids gỡ tombstone và khôi phục folder
    res_restore = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [
            {"id": "folder-to-delete", "name": "Thư mục khôi phục", "color": "#4255ff", "setIds": ["set-preserve-1"]}
        ],
        "restored_folder_ids": ["folder-to-delete"]
    }, headers=headers)
    assert res_restore.status_code == 200

    db = SessionLocal()
    try:
        f_restored = db.query(models.Folder).filter(models.Folder.id == "folder-to-delete", models.Folder.user_id == user_id).first()
        assert f_restored is not None, "Folder phải được khôi phục sau khi truyền restored_folder_ids!"
        assert f_restored.name == "Thư mục khôi phục"

        tombstone_after = db.query(models.DeletedFolder).filter(models.DeletedFolder.folder_id == "folder-to-delete", models.DeletedFolder.user_id == user_id).first()
        assert tombstone_after is None, "Tombstone phải bị xóa khỏi deleted_folders khi hoàn tác!"
    finally:
        db.close()

    # GET /api/sync/data sau khi F5: folder vẫn còn và không nằm trong deleted_folder_ids
    res_get_after = client.get("/api/sync/data", headers=headers)
    assert res_get_after.status_code == 200
    data_after = res_get_after.json()
    assert "folder-to-delete" not in data_after.get("deleted_folder_ids", [])
    assert any(f["id"] == "folder-to-delete" for f in data_after.get("folders", []))


def test_default_folder_resurrection_after_deletion(auth_user):
    """
    Kiểm tra tôn trọng quyết định xóa thư mục mặc định (Mục 5 - Phương án 2):
    Khi người dùng đã xóa folder-default:
    - Backend lưu tombstone và KHÔNG được tự ý hồi sinh folder-default nếu không có restored_folder_ids.
    - Chỉ khi người dùng bấm Hoàn tác (gửi restored_folder_ids) thì mới gỡ tombstone và khôi phục.
    """
    headers = {"Authorization": f"Bearer {auth_user['token']}"}
    user_id = auth_user["user_id"]

    # 1. Xóa folder-default
    res_del = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [],
        "deleted_folder_ids": ["folder-default"]
    }, headers=headers)
    assert res_del.status_code == 200

    # 2. Đồng bộ gửi lại folder-default khi chưa có restored_folder_ids -> Backend phải bỏ qua (không hồi sinh)
    res_recreate = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [
            {"id": "folder-default", "name": "Thư mục mặc định", "color": "#4255ff", "setIds": ["set-preserve-1"]}
        ],
    }, headers=headers)
    assert res_recreate.status_code == 200

    db = SessionLocal()
    try:
        f = db.query(models.Folder).filter(
            models.Folder.user_id == user_id,
            models.Folder.id == "folder-default"
        ).first()
        assert f is None, "Thư mục mặc định đã bị xóa không được phép hồi sinh nếu không có restored_folder_ids!"
        tombstone = db.query(models.DeletedFolder).filter(
            models.DeletedFolder.user_id == user_id,
            models.DeletedFolder.folder_id == "folder-default"
        ).first()
        assert tombstone is not None, "Tombstone folder-default phải được giữ nguyên khi user đã xóa!"
    finally:
        db.close()

    # 3. Khi client gửi restored_folder_ids (User bấm Hoàn tác) -> Backend gỡ tombstone và phục hồi
    res_restore = client.post("/api/sync/delta", json={
        "sets": [],
        "folders": [
            {"id": "folder-default", "name": "Thư mục mặc định", "color": "#4255ff", "setIds": ["set-preserve-1"]}
        ],
        "restored_folder_ids": ["folder-default"],
    }, headers=headers)
    assert res_restore.status_code == 200

    db = SessionLocal()
    try:
        f = db.query(models.Folder).filter(
            models.Folder.user_id == user_id,
            models.Folder.id == "folder-default"
        ).first()
        assert f is not None, "Thư mục mặc định phải được phục hồi khi có restored_folder_ids!"
        tombstone = db.query(models.DeletedFolder).filter(
            models.DeletedFolder.user_id == user_id,
            models.DeletedFolder.folder_id == "folder-default"
        ).first()
        assert tombstone is None, "Tombstone folder-default phải được xóa khi có restored_folder_ids!"
    finally:
        db.close()

