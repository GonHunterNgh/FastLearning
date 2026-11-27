import base64
import os
import sys
from datetime import datetime, timedelta, timezone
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
from services.render_queue import (
    clean_for_tts,
    extract_tts_texts,
    parse_card_term,
    enqueue_texts,
    enqueue_words,
    cache_key_for,
    recover_stale_jobs,
)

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
    assert extract_tts_texts("niche n.", "She found her niche.") == ["niche n.", "She found her niche."]


def test_enqueue_words_and_texts():
    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.text.in_(["enqword1", "enqword2"])).delete()
        db.commit()
        q1 = enqueue_words(db, ["enqword1 (v)", "enqword2 (n)"], "local-nu-anh-nhe")
        assert q1 == 2
        q2 = enqueue_words(db, ["enqword1 (v)"], "local-nu-anh-nhe")
        assert q2 == 0
    finally:
        db.close()


def test_heartbeat_and_status(admin_user):
    h = {"Authorization": f"Bearer {admin_user['token']}"}
    r = client.post("/api/render/heartbeat", headers=h)
    assert r.status_code == 200
    assert r.json() == {"ok": True}

    s = client.get("/api/render/status", headers=h)
    assert s.status_code == 200
    data = s.json()
    assert data["mac_online"] is True
    assert "pending_jobs" in data
    assert "processing_jobs" in data


def test_enqueue_pending_upload_flow(admin_user):
    for v in ("local-nu-anh-nhe", "en-GB-SoniaNeural"):
        fk = cache_key_for("renderflowword", v)
        df = disk_path(Path(config.AUDIO_CACHE_DIR), fk)
        if df.exists():
            df.unlink()

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.text == "renderflowword").delete()
        db.query(models.AudioCache).filter(models.AudioCache.text == "renderflowword").delete()
        db.commit()
    finally:
        db.close()

    h = {"Authorization": f"Bearer {admin_user['token']}"}
    r = client.post("/api/render/enqueue", json={"words": ["renderflowword"], "voice": "local-nu-anh-nhe"}, headers=h)
    assert r.status_code == 200
    assert r.json()["queued"] >= 1

    p = client.get("/api/render/pending?limit=50", headers=h)
    assert p.status_code == 200
    items = [j for j in p.json() if j["text"] == "renderflowword"]
    assert len(items) == 1
    key = items[0]["cache_key"]

    fake_mp3 = b"\xff\xf3fake" + b"\x00" * 150
    mp3_b64 = base64.b64encode(fake_mp3).decode("utf-8")
    u = client.post("/api/render/upload", json={"cache_key": key, "mp3_base64": mp3_b64}, headers=h)
    assert u.status_code == 200
    assert u.json()["ok"] is True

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


def test_stale_processing_job_recovery_and_fail_endpoint(admin_user):
    """Kiểm tra cơ chế giải cứu job bị kẹt ở processing và endpoint /api/render/fail."""
    h = {"Authorization": f"Bearer {admin_user['token']}"}
    stale_key = "a" * 32
    degen_key = "b" * 32

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([stale_key, degen_key])).delete()
        db.commit()
        old_time = datetime.now(timezone.utc) - timedelta(minutes=10)
        db.add(models.RenderJob(
            cache_key=stale_key,
            text="staleword",
            voice="local-nu-anh-nhe",
            status="processing",
            attempts=1,
            updated_at=old_time,
        ))
        db.add(models.RenderJob(
            cache_key=degen_key,
            text="degenword",
            voice="local-nu-anh-nhe",
            status="processing",
            attempts=1,
            updated_at=datetime.now(timezone.utc),
        ))
        db.commit()

        # 1. Gọi recover_stale_jobs -> job bị kẹt > 5 phút phải được đưa về pending
        recovered = recover_stale_jobs(db, stale_seconds=300)
        assert recovered >= 1
        db.refresh(db.get(models.RenderJob, stale_key))
        assert db.get(models.RenderJob, stale_key).status == "pending"

        # 2. Gọi /api/render/fail với lỗi degenerate -> đánh dấu failed ngay, không kẹt processing
        res_fail = client.post(
            "/api/render/fail",
            json={"cache_key": degen_key, "reason": "audio degenerate (activity=0.12), bo qua upload"},
            headers=h,
        )
        assert res_fail.status_code == 200
        assert res_fail.json()["status"] == "failed"
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([stale_key, degen_key])).delete()
        db.commit()
        db.close()


def test_audio_cache_is_never_evicted_when_saving_a_new_entry(tmp_path, monkeypatch):
    import config
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from services.render_queue import save_audio

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    test_engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=test_engine)
    cache_keys = [f"permanent_{i:04d}" for i in range(500)]
    oldest_key = cache_keys[0]
    oldest_file = tmp_path / f"{oldest_key}.mp3"

    try:
        with Session(test_engine) as db:
            base_time = datetime.now(timezone.utc) - timedelta(days=10)
            db.add_all([
                models.AudioCache(
                    cache_key=key,
                    voice="local-nu-anh-nhe",
                    text=f"word_{index}",
                    rate="0%",
                    pitch="0%",
                    mp3=b"cached-mp3",
                    origin="local",
                    created_at=base_time + timedelta(seconds=index),
                )
                for index, key in enumerate(cache_keys)
            ])
            db.commit()
            oldest_file.write_bytes(b"cached-mp3")

            save_audio(
                db,
                "permanent_new",
                "new word",
                "local-nu-anh-nhe",
                "0%",
                "0%",
                b"new-mp3",
                origin="local",
            )

            assert db.query(models.AudioCache).count() == 501
            assert db.get(models.AudioCache, oldest_key) is not None
            assert oldest_file.read_bytes() == b"cached-mp3"
    finally:
        test_engine.dispose()



def test_render_endpoints_auth_guard(auth_user):
    user_header = {"Authorization": f"Bearer {auth_user['token']}"}
    assert client.get("/api/render/pending", headers=user_header).status_code == 403
    assert client.post("/api/render/upload", json={"cache_key": "x" * 32, "mp3_base64": "eA==" * 30}, headers=user_header).status_code == 403
    assert client.post("/api/render/fail", json={"cache_key": "x" * 32, "reason": "err"}, headers=user_header).status_code == 403
    assert client.post("/api/render/heartbeat", headers=user_header).status_code == 403

    assert client.get("/api/render/pending").status_code in (401, 403)
    assert client.post("/api/render/upload", json={"cache_key": "x" * 32, "mp3_base64": "eA==" * 30}).status_code in (401, 403)


def test_local_voice_job_not_marked_done_when_only_fallback_sonia_exists(admin_user, tmp_path, monkeypatch):
    import config
    from services.render_queue import enqueue_texts, AZURE_FALLBACK_VOICE, cache_key_for
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    db = _db()
    test_word = "apple_render_starvation_test"
    sonia_key = cache_key_for(test_word, AZURE_FALLBACK_VOICE)
    local_key = cache_key_for(test_word, "local-nam-my-teen")

    try:
        # Giả lập đã có file Sonia trên đĩa
        (tmp_path / f"{sonia_key}.mp3").write_bytes(b"sonia audio")

        # Enqueue giọng local
        enqueue_texts(db, [test_word], "local-nam-my-teen")

        # Worker (admin) gọi lấy pending jobs
        h = {"Authorization": f"Bearer {admin_user['token']}"}
        res = client.get("/api/render/pending?limit=10", headers=h)
        assert res.status_code == 200
        jobs = res.json()

        # Job local PHẢI được giao cho worker (status = processing), KHÔNG ĐƯỢC tự đánh dấu done!
        matched = [j for j in jobs if j.get("cache_key") == local_key]
        assert len(matched) == 1
        assert matched[0]["voice"] == "local-nam-my-teen"
        assert matched[0]["text"] == test_word
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == local_key).delete()
        db.commit()
        db.close()

