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


@pytest.fixture
def auth_user():
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "sync_nd_user").first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username="sync_nd_user",
                full_name="Sync ND",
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


def _seed_two_sets(auth_user):
    res = client.post("/api/sync/data", json={
        "sets": [
            {"id": "nd-set-1", "title": "Bộ A", "description": "", "cards": [{"term": "a", "definition": "á"}]},
            {"id": "nd-set-2", "title": "Bộ B", "description": "", "cards": [{"term": "b", "definition": "bé"}]},
        ],
        "folders": [],
    }, headers=_headers(auth_user))
    assert res.status_code == 200, res.text


def test_missing_set_without_deleted_ids_survives(auth_user):
    """Payload thiếu bộ KHÔNG được tự suy diễn là xóa (bug L5: 2 tab xóa nhau)."""
    _seed_two_sets(auth_user)

    res = client.post("/api/sync/data", json={
        "sets": [{"id": "nd-set-2", "title": "Bộ B mới", "description": "", "cards": []}],
        "folders": [],
    }, headers=_headers(auth_user))
    assert res.status_code == 200, res.text

    db = SessionLocal()
    try:
        surviving = db.query(models.StudySet).filter(
            models.StudySet.user_id == auth_user["user_id"],
            models.StudySet.id == "nd-set-1",
        ).first()
        assert surviving is not None, "Bộ thiếu trong payload phải sống sót khi không có deleted_set_ids"
    finally:
        db.close()


def test_explicit_deleted_set_ids_are_removed(auth_user):
    """Client khai báo tường minh deleted_set_ids -> server xóa đúng các id đó."""
    _seed_two_sets(auth_user)

    res = client.post("/api/sync/data", json={
        "sets": [{"id": "nd-set-2", "title": "Bộ B", "description": "", "cards": []}],
        "folders": [],
        "deleted_set_ids": ["nd-set-1"],
    }, headers=_headers(auth_user))
    assert res.status_code == 200, res.text
    assert res.json()["deleted_sets_count"] == 1

    db = SessionLocal()
    try:
        gone = db.query(models.StudySet).filter(
            models.StudySet.user_id == auth_user["user_id"],
            models.StudySet.id == "nd-set-1",
        ).first()
        assert gone is None, "Bộ khai báo xóa phải bị xóa thật"
        kept = db.query(models.StudySet).filter(
            models.StudySet.user_id == auth_user["user_id"],
            models.StudySet.id == "nd-set-2",
        ).first()
        assert kept is not None
    finally:
        db.close()


def test_old_client_payload_without_new_fields_deletes_nothing(auth_user):
    """Client cũ gửi payload không có deleted_*_ids (mặc định []) -> không mất dữ liệu."""
    _seed_two_sets(auth_user)

    res = client.post("/api/sync/data", json={
        "sets": [],
        "folders": [],
    }, headers=_headers(auth_user))
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["deleted_sets_count"] == 0
    assert data["deleted_folders_count"] == 0

    db = SessionLocal()
    try:
        count = db.query(models.StudySet).filter(models.StudySet.user_id == auth_user["user_id"]).count()
        assert count == 2
    finally:
        db.close()


def test_explicit_deleted_folder_ids_are_removed(auth_user):
    _seed_two_sets(auth_user)
    res1 = client.post("/api/sync/data", json={
        "sets": [],
        "folders": [
            {"id": "nd-folder-1", "name": "Thư mục A", "color": "#4255ff", "setIds": []},
            {"id": "nd-folder-2", "name": "Thư mục B", "color": "#ff5555", "setIds": []},
        ],
    }, headers=_headers(auth_user))
    assert res1.status_code == 200

    res2 = client.post("/api/sync/data", json={
        "sets": [],
        "folders": [{"id": "nd-folder-2", "name": "Thư mục B", "color": "#ff5555", "setIds": []}],
        "deleted_folder_ids": ["nd-folder-1"],
    }, headers=_headers(auth_user))
    assert res2.status_code == 200
    assert res2.json()["deleted_folders_count"] == 1

    db = SessionLocal()
    try:
        gone = db.query(models.Folder).filter(
            models.Folder.user_id == auth_user["user_id"],
            models.Folder.id == "nd-folder-1",
        ).first()
        assert gone is None
    finally:
        db.close()
