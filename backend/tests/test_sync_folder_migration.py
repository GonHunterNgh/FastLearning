import json
import pytest
from pathlib import Path
import sys

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from database import SessionLocal
import models
from auth import create_access_token, hash_password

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

    # Phải tự động tạo/cập nhật "Thư mục mặc định" chứa set-orphan-123
    default_f = next((f for f in folders if f["name"] == "Thư mục mặc định"), None)
    assert default_f is not None, "Thư mục mặc định must be created"
    assert "set-orphan-123" in default_f["setIds"]

    # Phải tự động tạo/cập nhật "Thư mục Demo" chứa set-guest-trial
    demo_f = next((f for f in folders if "demo" in f["name"].lower()), None)
    assert demo_f is not None, "Thư mục Demo must be created"
    assert "set-guest-trial" in demo_f["setIds"]

    # 3. Kiểm tra DB: Các folder mới / cập nhật phải được lưu vào database
    db = SessionLocal()
    try:
        db_folders = db.query(models.Folder).filter(models.Folder.user_id == user_id).all()
        db_folder_map = {f.name: json.loads(f.set_ids) for f in db_folders}

        assert "Thư mục mặc định" in db_folder_map
        assert "set-orphan-123" in db_folder_map["Thư mục mặc định"]

        demo_folder_names = [name for name in db_folder_map.keys() if "demo" in name.lower()]
        assert len(demo_folder_names) > 0
        assert "set-guest-trial" in db_folder_map[demo_folder_names[0]]
    finally:
        db.close()


def test_get_user_data_appends_to_existing_default_and_demo_folder(auth_user):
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
    assert "set-old-default" in default_f["setIds"]
    assert "set-new-orphan" in default_f["setIds"]

    # Đảm bảo không tạo 2 Thư mục mặc định
    default_folders = [f for f in folders if f["name"] == "Thư mục mặc định"]
    assert len(default_folders) == 1
