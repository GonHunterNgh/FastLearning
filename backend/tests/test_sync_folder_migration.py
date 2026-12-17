import json
import sys
from pathlib import Path

import pytest

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import models
from auth import create_access_token, hash_password
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

DEMO_SET_IDS = ["set-guest-trial", "set-guest-fun-daily"]


@pytest.fixture
def auth_user():
    """Tạo hoặc reset user cho test sync folder migration."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "migration_test_user").first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username="migration_test_user",
                full_name="Migration Test User",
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


def test_get_user_data_auto_migrates_unassigned_sets(auth_user):
    """
    Theo commit 94159cf, GET /api/sync/data KHÔNG tự động gom bộ từ mồ côi
    vào thư mục Demo/mặc định (ngăn hồi sinh thư mục đã xóa).
    Chỉ trả về đúng dữ liệu như đã lưu.
    """
    user_id = auth_user["user_id"]
    token = auth_user["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Chuẩn bị dữ liệu DB:
    # - 1 set đã thuộc folder f-custom
    # - 1 set mồ côi (unassigned)
    # - 1 set demo mồ côi (set-guest-trial)
    db = SessionLocal()
    try:
        set_assigned = models.StudySet(
            id="set-assigned-1",
            user_id=user_id,
            title="Assigned Study Set",
            cards=json.dumps([{"id": "c1", "term": "apple", "definition": "quả táo"}]),
        )
        set_orphan = models.StudySet(
            id="set-orphan-123",
            user_id=user_id,
            title="Unassigned Study Set",
            cards=json.dumps([{"id": "c2", "term": "banana", "definition": "quả chuối"}]),
        )
        set_demo = models.StudySet(
            id="set-guest-trial",
            user_id=user_id,
            title="Demo Set",
            cards=json.dumps([{"id": "c3", "term": "hello", "definition": "xin chào"}]),
        )
        existing_folder = models.Folder(
            id="f-custom",
            user_id=user_id,
            name="Khóa học tiếng Anh",
            color="#10b981",
            set_ids=json.dumps(["set-assigned-1"]),
        )
        db.add_all([set_assigned, set_orphan, set_demo, existing_folder])
        db.commit()
    finally:
        db.close()

    # 2. Gọi GET /api/sync/data
    res = client.get("/api/sync/data", headers=headers)
    assert res.status_code == 200, res.text
    data = res.json()
    folders = data.get("folders", [])

    # Folder tùy chỉnh vẫn phải nguyên vẹn
    custom_f = next((f for f in folders if f["id"] == "f-custom"), None)
    assert custom_f is not None
    assert "set-assigned-1" in custom_f["setIds"]

    # KHÔNG tự động tạo "Thư mục mặc định" hay "Thư mục Demo" (ngăn hồi sinh thư mục đã xóa)
    default_f = next((f for f in folders if f["name"] == "Thư mục mặc định"), None)
    assert default_f is None, "Thư mục mặc định không được tự động tạo lại"

    demo_f = next((f for f in folders if "demo" in f["name"].lower()), None)
    assert demo_f is None, "Thư mục Demo không được tự động tạo lại"


def test_get_user_data_appends_to_existing_default_and_demo_folder(auth_user):
    """
    GET /api/sync/data không tự ý nhồi set mồ côi vào thư mục hiện có.
    """
    user_id = auth_user["user_id"]
    token = auth_user["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Đã có "Thư mục mặc định" với 1 set cũ
    db = SessionLocal()
    try:
        set_old = models.StudySet(
            id="set-old-default",
            user_id=user_id,
            title="Old Default Set",
            cards="[]",
        )
        set_new_orphan = models.StudySet(
            id="set-new-orphan",
            user_id=user_id,
            title="New Orphan Set",
            cards="[]",
        )
        default_folder = models.Folder(
            id=f"folder-default-{user_id}",
            user_id=user_id,
            name="Thư mục mặc định",
            color="#4255ff",
            set_ids=json.dumps(["set-old-default"]),
        )
        db.add_all([set_old, set_new_orphan, default_folder])
        db.commit()
    finally:
        db.close()

    res = client.get("/api/sync/data", headers=headers)
    assert res.status_code == 200, res.text
    data = res.json()
    folders = data.get("folders", [])

    default_f = next((f for f in folders if f["name"] == "Thư mục mặc định"), None)
    assert default_f is not None
    assert default_f["setIds"] == ["set-old-default"], "Không được tự ý nhồi set mồ côi vào folder"
