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


def test_delta_không_gửi_set_của_user_khác(auth_user):
    """Set có id trùng nhưng thuộc user khác KHÔNG được delta chạm vào."""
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
            models.StudySet.id == "d-set-shared-id",
            models.StudySet.user_id == other.id,
        ).delete()
        db.add(
            models.StudySet(
                id="d-set-shared-id",
                user_id=other.id,
                title="Set của người khác",
                cards="[]",
            )
        )
        db.commit()
        other_id = other.id
    finally:
        db.close()

    headers = _headers(auth_user)
    delta = {
        "sets": [_set("d-set-shared-id", "Cố gắn nhãn owner", [{"term": "x", "definition": "y"}])],
        "folders": [],
        "deleted_set_ids": [],
        "deleted_folder_ids": [],
    }
    res = client.post("/api/sync/delta", json=delta, headers=headers)
    assert res.status_code == 200, res.text

    db = SessionLocal()
    try:
        own = db.query(models.StudySet).filter(
            models.StudySet.id == "d-set-shared-id",
            models.StudySet.user_id == auth_user["user_id"],
        ).first()
        assert own is None, "Delta không được tạo set mới bằng id đã thuộc user khác"

        foreign = db.query(models.StudySet).filter(
            models.StudySet.id == "d-set-shared-id",
            models.StudySet.user_id == other_id,
        ).first()
        assert foreign is not None and foreign.title == "Set của người khác"
    finally:
        db.close()
