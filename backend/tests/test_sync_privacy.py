import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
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


@pytest.mark.parametrize("identity", [None, "user_token", "admin_token"])
def test_formerly_shared_set_is_unavailable(privacy_users, identity):
    headers = {"Authorization": f"Bearer {privacy_users[identity]}"} if identity else {}
    res = client.get(f"/api/sync/shared-set/{SHARED_SET_ID}", headers=headers)
    assert res.status_code == 404
    assert "text/html" not in res.headers.get("content-type", "")
    assert "Bộ chia sẻ thử" not in res.text


def test_shared_set_unknown_returns_404(privacy_users):
    res = client.get("/api/sync/shared-set/set-khong-ton-tai-xyz")
    assert res.status_code == 404
    assert "text/html" not in res.headers.get("content-type", "")


def test_unknown_api_route_is_not_spa_html():
    res = client.get("/api/does-not-exist-q4b")
    assert res.status_code == 404
    assert "text/html" not in res.headers.get("content-type", "")


def test_private_set_is_unavailable_to_everyone(privacy_users):
    import models
    from database import SessionLocal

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
        # The removed route is unavailable even to the owner.
        res = client.get(f"/api/sync/shared-set/{private_set_id}")
        assert res.status_code == 404

        # Other user (admin) gets 403
        res_admin = client.get(f"/api/sync/shared-set/{private_set_id}", headers={"Authorization": f"Bearer {privacy_users['admin_token']}"})
        assert res_admin.status_code == 404

        # Owner gets 200
        res_owner = client.get(f"/api/sync/shared-set/{private_set_id}", headers={"Authorization": f"Bearer {privacy_users['user_token']}"})
        assert res_owner.status_code == 404
        for response in (res, res_admin, res_owner):
            assert "secret" not in response.text
            assert "text/html" not in response.headers.get("content-type", "")
    finally:
        db = SessionLocal()
        db.query(models.StudySet).filter(models.StudySet.id == private_set_id).delete()
        db.commit()
        db.close()


def test_sync_data_endpoint_defaults_to_private(privacy_users):
    """Bảo mật N1: Sync bộ mới qua POST /api/sync/data không gửi is_shared
    phải mặc định là riêng tư (is_shared=False), khách không thể mở qua shared-set."""
    user_headers = {"Authorization": f"Bearer {privacy_users['user_token']}"}
    sync_set_id = "set-sync-auto-private-test"

    try:
        # 1. Sync payload thiếu is_shared
        payload = {
            "sets": [{
                "id": sync_set_id,
                "title": "Bộ từ đồng bộ riêng tư",
                "cards": [{"term": "confidential", "definition": "bí mật"}]
            }],
            "folders": []
        }
        res_post = client.post("/api/sync/data", json=payload, headers=user_headers)
        assert res_post.status_code == 200

        # 2. GET /api/sync/data round-trip phải có is_shared = False
        res_get = client.get("/api/sync/data", headers=user_headers)
        assert res_get.status_code == 200
        synced_sets = res_get.json()["sets"]
        target = next((s for s in synced_sets if s["id"] == sync_set_id), None)
        assert target is not None
        assert target["is_shared"] is False
        assert target["isShared"] is False

        # 3. The sharing route is removed.
        res_guest = client.get(f"/api/sync/shared-set/{sync_set_id}")
        assert res_guest.status_code == 404

        # 4. Khi cập nhật tường minh isShared = True qua delta sync
        delta_payload = {
            "sets": [{
                "id": sync_set_id,
                "title": "Bộ từ đồng bộ riêng tư (đã chia sẻ)",
                "cards": [{"term": "confidential", "definition": "bí mật"}],
                "isShared": True
            }],
            "folders": [],
            "deleted_set_ids": [],
            "deleted_folder_ids": []
        }
        res_delta = client.post("/api/sync/delta", json=delta_payload, headers=user_headers)
        assert res_delta.status_code == 200

        # 5. A legacy sharing flag cannot restore public access.
        res_guest_after = client.get(f"/api/sync/shared-set/{sync_set_id}")
        assert res_guest_after.status_code == 404
    finally:
        import models
        from database import SessionLocal
        db = SessionLocal()
        db.query(models.StudySet).filter(models.StudySet.id == sync_set_id).delete()
        db.commit()
        db.close()

