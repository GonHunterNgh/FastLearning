import base64
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from fastapi.testclient import TestClient

import config
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
import models
from main import app
from services.audio_serve import disk_path
from services.render_queue import clean_for_tts, extract_tts_texts, parse_card_term, enqueue_texts, enqueue_words, cache_key_for

Base.metadata.create_all(bind=engine)
client = TestClient(app)


def _db():
    return SessionLocal()


@pytest.fixture
def admin_user():
    db = _db()
    try:
        user = db.query(models.User).filter(models.User.username == "farm_admin").first()
        if not user:
            user = models.User(
                username="farm_admin",
                full_name="Farm Admin",
                hashed_password=hash_password("adminpass123"),
                role="admin",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        token = create_access_token({"sub": str(user.id), "username": user.username, "role": "admin"})
        return {"user_id": user.id, "token": token}
    finally:
        db.close()


def test_audio_cache_crud():
    db = _db()
    try:
        db.query(models.AudioCache).filter(models.AudioCache.cache_key == "test_key_crud").delete()
        db.commit()
        row = models.AudioCache(
            cache_key="test_key_crud",
            voice="local-nu-anh-nhe",
            text="hello test",
            rate="0%",
            pitch="0%",
            mp3=b"\xff\xf3fakemp3content",
            origin="local",
        )
        db.add(row)
        db.commit()
        fetched = db.get(models.AudioCache, "test_key_crud")
        assert fetched is not None
        assert fetched.mp3 == b"\xff\xf3fakemp3content"
        assert fetched.origin == "local"
    finally:
        db.close()


def test_render_job_defaults():
    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == "test_job_defaults").delete()
        db.commit()
        job = models.RenderJob(
            cache_key="test_job_defaults",
            text="job test",
            voice="local-nu-anh-nhe",
            rate="0%",
            pitch="0%",
        )
        db.add(job)
        db.commit()
        fetched = db.get(models.RenderJob, "test_job_defaults")
        assert fetched is not None
        assert fetched.status == "pending"
        assert fetched.attempts == 0
        assert fetched.created_at is not None
        assert fetched.updated_at is not None
    finally:
        db.close()


def test_clean_for_tts():
    assert clean_for_tts("abandon (v)") == "abandon"
    assert clean_for_tts("acquisition (n)") == "acquisition"
    assert clean_for_tts("resilient (adj)") == "resilient"
    assert clean_for_tts("rapidly (adv)") == "rapidly"
    assert clean_for_tts("take care of (phr v)") == "take care of"
    # Parity voi frontend cleanTextForTTS: chi lay dong dau, vi du render rieng
    assert clean_for_tts("underwater (Adj)\nThe scuba diver explored the sea.") == "underwater"
    assert clean_for_tts("bizarre (adj) The man was wearing a bizarre outfit.") == "bizarre"
    assert clean_for_tts("at present At present, we don't have rooms.") == "at present"
    assert clean_for_tts("rear adj., n.") == "rear adj."
    assert clean_for_tts("cue n.") == "cue n."


def test_extract_tts_texts_splits_word_and_example():
    assert extract_tts_texts("bizarre (adj) The man was wearing a bizarre outfit.") == [
        "bizarre", "The man was wearing a bizarre outfit."]
    assert extract_tts_texts("underwater (Adj)\nThe scuba diver explored the sea.") == [
        "underwater", "The scuba diver explored the sea."]
    assert extract_tts_texts("altogether") == ["altogether"]
    assert extract_tts_texts("") == []
    # example field rieng duoc uu tien hon dong dinh kem
    assert extract_tts_texts("niche n.", "She found her niche.") == ["niche n.", "She found her niche."]


def test_enqueue_words_and_texts():
    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.text.in_(["enqword1", "enqword2"])).delete()
        db.commit()
        q1 = enqueue_words(db, ["enqword1 (v)", "enqword2 (n)"], "local-nu-anh-nhe")
        assert q1 == 2
        # Idempotent
        q2 = enqueue_words(db, ["enqword1 (v)"], "local-nu-anh-nhe")
        assert q2 == 0
    finally:
        db.close()


def test_heartbeat_and_status(admin_user):
    h = {"Authorization": f"Bearer {admin_user['token']}"}
    r = client.post("/api/render/heartbeat", headers=h)
    assert r.status_code == 200
    assert r.json() == {"ok": True}

    s = client.get("/api/render/status")
    assert s.status_code == 200
    data = s.json()
    assert data["mac_online"] is True
    assert "pending_jobs" in data


def test_enqueue_pending_upload_flow(admin_user):
    flow_key = cache_key_for("renderflowword", "local-nu-anh-nhe")
    disk_f = disk_path(Path(config.AUDIO_CACHE_DIR), flow_key)
    if disk_f.exists():
        disk_f.unlink()

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.text == "renderflowword").delete()
        db.query(models.AudioCache).filter(models.AudioCache.text == "renderflowword").delete()
        db.commit()
    finally:
        db.close()

    h = {"Authorization": f"Bearer {admin_user['token']}"}
    # 1. Enqueue
    r = client.post("/api/render/enqueue", json={"words": ["renderflowword"], "voice": "local-nu-anh-nhe"}, headers=h)
    assert r.status_code == 200
    assert r.json()["queued"] >= 1

    # 2. Get Pending (limit 50 để bắt trúng job vừa enqueue kể cả khi DB có các job test khác)
    p = client.get("/api/render/pending?limit=50", headers=h)
    assert p.status_code == 200
    items = [j for j in p.json() if j["text"] == "renderflowword"]
    assert len(items) == 1
    key = items[0]["cache_key"]

    # 3. Upload rendered MP3
    fake_mp3 = b"\xff\xf3fake" + b"\x00" * 150
    mp3_b64 = base64.b64encode(fake_mp3).decode("utf-8")
    u = client.post("/api/render/upload", json={"cache_key": key, "mp3_base64": mp3_b64}, headers=h)
    assert u.status_code == 200
    assert u.json()["ok"] is True

    # 4. Verify in DB
    db = _db()
    try:
        job = db.get(models.RenderJob, key)
        assert job.status == "done"
        cache = db.get(models.AudioCache, key)
        assert cache is not None
        assert cache.mp3 == fake_mp3
        assert cache.origin == "local"
    finally:
        db.close()


def test_render_endpoints_auth_guard(auth_user):
    user_header = {"Authorization": f"Bearer {auth_user['token']}"}
    assert client.get("/api/render/pending", headers=user_header).status_code == 403
    assert client.post("/api/render/upload", json={"cache_key": "x" * 32, "mp3_base64": "eA==" * 30}, headers=user_header).status_code == 403
    assert client.post("/api/render/heartbeat", headers=user_header).status_code == 403

    assert client.get("/api/render/pending").status_code in (401, 403)
    assert client.post("/api/render/upload", json={"cache_key": "x" * 32, "mp3_base64": "eA==" * 30}).status_code in (401, 403)
