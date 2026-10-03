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

SHARED_SET_ID = "set-shared-privacy-test"


@pytest.fixture
def privacy_users():
    """Tạo admin + user thường + 1 bộ từ công khai, dọn sạch dữ liệu cũ trước."""
    db = SessionLocal()
    try:
        db.query(models.StudySet).filter(models.StudySet.id == SHARED_SET_ID).delete()
        db.query(models.User).filter(models.User.username.in_(["privacy_admin", "privacy_learner"])).delete()
        db.commit()

        admin = models.User(
            username="privacy_admin",
            full_name="Privacy Admin",
            hashed_password=hash_password("testpass123"),
            role="admin",
            is_approved=True,
        )
        learner = models.User(
            username="privacy_learner",
            full_name="Privacy Learner",
            hashed_password=hash_password("testpass123"),
            role="user",
            is_approved=True,
        )
        db.add_all([admin, learner])
        db.commit()
        db.refresh(admin)
        db.refresh(learner)

        db.add(models.StudySet(
            id=SHARED_SET_ID,
            user_id=learner.id,
            title="Bộ chia sẻ thử",
            description="Dữ liệu test privacy",
            cards='[{"term": "shared", "definition": "chia sẻ"}]',
        ))
        db.commit()

        return {
            "admin_token": create_access_token({"sub": str(admin.id), "username": admin.username}),
            "user_token": create_access_token({"sub": str(learner.id), "username": learner.username}),
        }
    finally:
        db.close()


def test_all_system_sets_requires_auth(privacy_users):
    res = client.get("/api/sync/all-system-sets")
    assert res.status_code == 401
    assert "đăng nhập" in res.json()["detail"].lower()


def test_all_system_sets_forbidden_for_normal_user(privacy_users):
    res = client.get("/api/sync/all-system-sets", headers={"Authorization": f"Bearer {privacy_users['user_token']}"})
    assert res.status_code == 403
    assert "quản trị viên" in res.json()["detail"].lower()


def test_all_system_sets_admin_ok_and_paginated(privacy_users):
    headers = {"Authorization": f"Bearer {privacy_users['admin_token']}"}
    res = client.get("/api/sync/all-system-sets", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert isinstance(data["sets"], list)
    assert data["total"] >= len(data["sets"])
    assert any(s["id"] == SHARED_SET_ID for s in data["sets"])

    res_limited = client.get("/api/sync/all-system-sets?limit=1&offset=0", headers=headers)
    assert res_limited.status_code == 200
    limited = res_limited.json()
    assert len(limited["sets"]) <= 1
    assert limited["total"] >= len(limited["sets"])


def test_shared_set_public_single(privacy_users):
    """Khách (không token) mở link chia sẻ vẫn đọc được ĐÚNG 1 bộ."""
    res = client.get(f"/api/sync/shared-set/{SHARED_SET_ID}")
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert data["set"]["id"] == SHARED_SET_ID
    assert data["set"]["title"] == "Bộ chia sẻ thử"
    assert isinstance(data["set"]["cards"], list)
    assert len(data["set"]["cards"]) == 1


def test_shared_set_unknown_returns_404(privacy_users):
    res = client.get("/api/sync/shared-set/set-khong-ton-tai-xyz")
    assert res.status_code == 404
    assert "Không tìm thấy học phần" in res.json()["detail"]
