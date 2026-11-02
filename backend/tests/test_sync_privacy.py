import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

from main import app
from tests.conftest import SHARED_SET_ID

client = TestClient(app)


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


def test_shared_set_private_returns_403(privacy_users):
    from database import SessionLocal
    import models

    db = SessionLocal()
    private_set_id = "set-private-privacy-test"
    db.query(models.StudySet).filter(models.StudySet.id == private_set_id).delete()
    user = db.query(models.User).filter(models.User.username == "privacy_learner").first()
    db.add(models.StudySet(
        id=private_set_id,
        user_id=user.id,
        title="Bộ riêng tư",
        description="",
        cards='[{"term": "secret", "definition": "bí mật"}]',
        is_shared=False,
    ))
    db.commit()
    db.close()

    try:
        # Guest gets 403
        res = client.get(f"/api/sync/shared-set/{private_set_id}")
        assert res.status_code == 403
        assert "riêng tư" in res.json()["detail"]

        # Other user (admin) gets 403
        res_admin = client.get(f"/api/sync/shared-set/{private_set_id}", headers={"Authorization": f"Bearer {privacy_users['admin_token']}"})
        assert res_admin.status_code == 403

        # Owner gets 200
        res_owner = client.get(f"/api/sync/shared-set/{private_set_id}", headers={"Authorization": f"Bearer {privacy_users['user_token']}"})
        assert res_owner.status_code == 200
        assert res_owner.json()["set"]["id"] == private_set_id
    finally:
        db = SessionLocal()
        db.query(models.StudySet).filter(models.StudySet.id == private_set_id).delete()
        db.commit()
        db.close()

