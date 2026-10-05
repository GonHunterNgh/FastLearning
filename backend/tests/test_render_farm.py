import os
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.NamedTemporaryFile(suffix='.db', delete=False).name}"

from fastapi.testclient import TestClient

from database import Base, engine, SessionLocal
import models
from main import app

Base.metadata.create_all(bind=engine)

client = TestClient(app)


def _db():
    return SessionLocal()


def test_audio_cache_crud():
    db = _db()
    try:
        db.query(models.AudioCache).filter(models.AudioCache.cache_key == "abc").delete()
        db.commit()
        row = models.AudioCache(cache_key="abc", voice="en-GB-SoniaNeural", text="hi",
                                rate="0%", pitch="0%", mp3=b"\xff\xf3fake", origin="azure")
        db.add(row)
        db.commit()
        assert db.get(models.AudioCache, "abc").mp3 == b"\xff\xf3fake"
    finally:
        db.close()


def test_render_job_defaults():
    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == "k1").delete()
        db.commit()
        j = models.RenderJob(cache_key="k1", text="hello", voice="en-GB-SoniaNeural",
                             rate="0%", pitch="0%")
        db.add(j)
        db.commit()
        assert db.get(models.RenderJob, "k1").status == "pending"
    finally:
        db.close()


def test_serve_falls_back_to_db():
    from models import AudioCache
    from services.tts_service import get_audio_cache_key
    db = _db()
    try:
        db.query(AudioCache).filter(AudioCache.text == "fallbackword xyz").delete()
        db.commit()
        key = get_audio_cache_key("fallbackword xyz_0%_0%", "en-GB-SoniaNeural")
        db.add(AudioCache(cache_key=key, voice="en-GB-SoniaNeural", text="fallbackword xyz",
                          rate="0%", pitch="0%", mp3=b"\xff\xf3fake", origin="azure"))
        db.commit()
    finally:
        db.close()
    r = client.post("/api/tts", json={"text": "fallbackword xyz", "voice": "en-GB-SoniaNeural"})
    assert r.status_code == 200 and r.content == b"\xff\xf3fake"


def test_free_only_voice_falls_back_to_voice1():
    from models import AudioCache
    from services.tts_service import get_audio_cache_key
    from services.voice_slots import DEFAULT_VOICE
    db = _db()
    try:
        db.query(AudioCache).filter(AudioCache.text == "freefallback xyz").delete()
        db.commit()
        key = get_audio_cache_key("freefallback xyz_0%_0%", DEFAULT_VOICE)
        db.add(AudioCache(cache_key=key, voice=DEFAULT_VOICE, text="freefallback xyz",
                          rate="0%", pitch="0%", mp3=b"\xff\xf3voice1", origin="azure"))
        db.commit()
    finally:
        db.close()
    r = client.post("/api/tts", json={"text": "freefallback xyz", "voice": "local-nu-anh-nhe"})
    assert r.status_code == 200 and r.content == b"\xff\xf3voice1"
    assert r.headers.get("X-Voice-Fallback") == "true"


def test_enqueue_texts_dedups():
    from models import RenderJob
    from services.render_queue import enqueue_texts
    db = _db()
    try:
        db.query(RenderJob).filter(RenderJob.text == "dedupword xyz").delete()
        db.commit()
        n1 = enqueue_texts(db, ["dedupword xyz"], "en-GB-SoniaNeural", "0%", "0%")
        n2 = enqueue_texts(db, ["dedupword xyz"], "en-GB-SoniaNeural", "0%", "0%")
        assert (n1, n2) == (1, 0)
    finally:
        db.close()


def _admin_token():
    from auth import create_access_token
    return create_access_token({"sub": "1", "username": "admin", "role": "admin"})


def test_enqueue_and_upload_roundtrip():
    import base64
    from models import RenderJob
    db = _db()
    try:
        db.query(RenderJob).filter(RenderJob.text == "hellojob xyz").delete()
        db.commit()
    finally:
        db.close()
    h = {"Authorization": f"Bearer {_admin_token()}"}
    r = client.post("/api/render/enqueue", json={"words": ["hellojob xyz"], "voice": "en-GB-SoniaNeural"}, headers=h)
    assert r.status_code == 200 and r.json()["queued"] == 1
    p = client.get("/api/render/pending?limit=50", headers=h)
    assert p.status_code == 200
    mine = [j for j in p.json() if j["text"] == "hellojob xyz"]
    assert len(mine) == 1
    key = mine[0]["cache_key"]
    fake_mp3 = b"\xff\xf3fake" + b"\x00" * 200
    u = client.post("/api/render/upload", json={"cache_key": key, "mp3_base64": base64.b64encode(fake_mp3).decode()}, headers=h)
    assert u.status_code == 200 and u.json()["ok"] is True
    s = client.get("/api/render/status")
    assert s.status_code == 200 and "mac_online" in s.json()


def test_render_endpoints_require_admin(auth_user):
    h = {"Authorization": f"Bearer {auth_user['token']}"}
    assert client.get("/api/render/pending", headers=h).status_code == 403
    assert client.post("/api/render/upload", json={"cache_key": "x", "mp3_base64": "eA=="}, headers=h).status_code == 403


def test_clean_for_tts_key_parity():
    from services.render_queue import clean_for_tts
    assert clean_for_tts("abandon (v)") == "abandon"
    assert clean_for_tts("explore (v)") == "explore"
    assert clean_for_tts("chill out (v)") == "chill out"
    assert clean_for_tts("knowledge (n)") == "knowledge"
    assert clean_for_tts("hello world") == "hello world"
    assert clean_for_tts("resilient (adj)") == "resilient"


def test_new_set_enqueues_missing_words(auth_user):
    from models import RenderJob
    h = {"Authorization": f"Bearer {auth_user['token']}"}
    payload = {"sets": [{"id": "set-enq-xyz", "title": "T", "description": "", "cards": [
        {"term": "enqueueword xyz (v)", "definition": "d"}]}], "folders": [],
        "deleted_set_ids": [], "deleted_folder_ids": []}
    r = client.post("/api/sync/data", json=payload, headers=h)
    assert r.status_code == 200
    db = _db()
    try:
        n = db.query(RenderJob).filter(RenderJob.text == "enqueueword xyz").count()
    finally:
        db.close()
    assert n >= 1
