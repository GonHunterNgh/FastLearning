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
    auth.py fail-fast (RuntimeError) khi dùng default SECRET_KEY trong môi trường production.
    """
    import auth
    monkeypatch.setenv("JWT_SECRET", "quizfast-secret-key-2026-super-secure-production")
    monkeypatch.setenv("RENDER", "true")

    with pytest.raises(RuntimeError, match="JWT_SECRET chưa được cấu hình"):
        importlib.reload(auth)

    # Khôi phục module auth cho các test chạy sau (reload dở để lại module hỏng)
    monkeypatch.setenv("JWT_SECRET", "test-restore-secret-key-32bytes-entropy-secure-2026")
    monkeypatch.setenv("RENDER", "")
    monkeypatch.setenv("ENVIRONMENT", "")
    importlib.reload(auth)
