import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import models
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from main import app

Base.metadata.create_all(bind=engine)
client = TestClient(app)


def _user_and_headers(username: str):
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == username).first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.query(models.DeletedSet).filter(models.DeletedSet.user_id == user.id).delete()
            db.query(models.DeletedFolder).filter(models.DeletedFolder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username=username,
                full_name=username,
                hashed_password=hash_password("testpass123"),
                role="user",
                is_approved=True,
                token_version=0,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        tok = create_access_token({"sub": str(user.id), "role": user.role, "tv": user.token_version or 0})
        return user.id, {"Authorization": f"Bearer {tok}"}
    finally:
        db.close()


def test_delta_tombstone_blocks_ordinary_upsert_and_restored_set_ids_recovers():
    uid, headers = _user_and_headers("tomb_restore_delta_u1")
    s1 = {"id": "set-re-1", "title": "Vocab 1", "description": "", "cards": [{"id": "c1", "term": "hello", "definition": "xin chao"}]}

    # 1. Create via /delta
    r1 = client.post("/api/sync/delta", json={"sets": [s1]}, headers=headers)
    assert r1.status_code == 200
    assert r1.json()["sets_count"] == 1

    # 2. Explicit delete via /delta
    r2 = client.post("/api/sync/delta", json={"deleted_set_ids": ["set-re-1"]}, headers=headers)
    assert r2.status_code == 200

    # 3. Stale ordinary upsert WITHOUT restored_set_ids must be blocked and reported in skipped_tombstoned_set_ids
    r3 = client.post("/api/sync/delta", json={"sets": [s1]}, headers=headers)
    assert r3.status_code == 200
    d3 = r3.json()
    assert d3["sets_count"] == 0
    assert d3["skipped_tombstoned_set_ids"] == ["set-re-1"]

    # 4. Bare restored_set_ids WITHOUT valid set payload must NOT clear tombstone protection
    r4 = client.post("/api/sync/delta", json={"restored_set_ids": ["set-re-1"]}, headers=headers)
    assert r4.status_code == 200
    db = SessionLocal()
    try:
        assert db.query(models.DeletedSet).filter_by(user_id=uid, set_id="set-re-1").first() is not None
    finally:
        db.close()

    # 5. Delete-wins when same ID is in both deleted_set_ids and restored_set_ids
    r5 = client.post(
        "/api/sync/delta",
        json={"sets": [s1], "restored_set_ids": ["set-re-1"], "deleted_set_ids": ["set-re-1"]},
        headers=headers,
    )
    assert r5.status_code == 200
    assert r5.json()["sets_count"] == 0

    # 6. Explicit restore WITH valid set payload removes tombstone and recreates StudySet atomically
    r6 = client.post(
        "/api/sync/delta",
        json={"sets": [s1], "restored_set_ids": ["set-re-1"]},
        headers=headers,
    )
    assert r6.status_code == 200
    d6 = r6.json()
    assert d6["sets_count"] == 1
    assert d6["skipped_tombstoned_set_ids"] == []
    assert "set-re-1" in d6["setRevisions"]

    db = SessionLocal()
    try:
        assert db.query(models.DeletedSet).filter_by(user_id=uid, set_id="set-re-1").first() is None
        assert db.query(models.StudySet).filter_by(user_id=uid, id="set-re-1").first() is not None
    finally:
        db.close()


def test_full_data_and_owner_isolation_for_restored_set_ids():
    uid1, h1 = _user_and_headers("tomb_restore_owner_1")
    uid2, h2 = _user_and_headers("tomb_restore_owner_2")
    s1 = {"id": "shared-id-1", "title": "Owner 1", "cards": [{"id": "c1", "term": "a", "definition": "b"}]}
    s2 = {"id": "shared-id-1", "title": "Owner 2", "cards": [{"id": "c2", "term": "x", "definition": "y"}]}

    assert client.post("/api/sync/data", json={"sets": [s1]}, headers=h1).status_code == 200
    assert client.post("/api/sync/data", json={"sets": [s2]}, headers=h2).status_code == 200

    # Owner 1 deletes shared-id-1; Owner 2 is completely unaffected
    assert client.post("/api/sync/data", json={"deleted_set_ids": ["shared-id-1"]}, headers=h1).status_code == 200

    # Owner 1 stale /data upsert blocked
    r_blocked = client.post("/api/sync/data", json={"sets": [s1]}, headers=h1)
    assert r_blocked.status_code == 200
    assert r_blocked.json()["sets_count"] == 0
    assert r_blocked.json()["skipped_tombstoned_set_ids"] == ["shared-id-1"]

    # Owner 1 explicit restore via /data succeeds
    r_restored = client.post(
        "/api/sync/data",
        json={"sets": [s1], "restored_set_ids": ["shared-id-1"]},
        headers=h1,
    )
    assert r_restored.status_code == 200
    assert r_restored.json()["sets_count"] == 1
    assert r_restored.json()["skipped_tombstoned_set_ids"] == []
