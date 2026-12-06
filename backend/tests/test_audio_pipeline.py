import os
import sys
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import config
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
import models
from main import app
from services.audio_serve import disk_path
from services.render_queue import cache_key_for, lookup_db, save_audio
from services.voice_slots import DEFAULT_VOICE, AZURE_FALLBACK_VOICE
from services.tts_service import atomic_write_bytes

Base.metadata.create_all(bind=engine)
client = TestClient(app)


def _db():
    return SessionLocal()


@pytest.fixture
def auth_user():
    db = _db()
    try:
        user = db.query(models.User).filter(models.User.username == "audio_pipeline_user").first()
        if not user:
            user = models.User(
                username="audio_pipeline_user",
                full_name="Audio User",
                hashed_password=hash_password("userpass123"),
                role="user",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        token = create_access_token({"sub": str(user.id), "username": user.username, "role": "user"})
        return {"user_id": user.id, "token": token}
    finally:
        db.close()


def _admin_headers():
    db = _db()
    try:
        admin = db.query(models.User).filter(models.User.role == "admin", models.User.is_approved == True).first()
        if not admin:
            admin = models.User(
                username="audio_pipeline_admin",
                full_name="Audio Admin",
                hashed_password=hash_password("adminpass123"),
                role="admin",
                is_approved=True,
            )
            db.add(admin)
            db.commit()
            db.refresh(admin)
        token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0})
        return {"Authorization": f"Bearer {token}"}
    finally:
        db.close()


def test_audio_pipeline_disk_cache_hit(tmp_path, monkeypatch):
    """Tầng 1: Disk Cache hit -> Trả FileResponse với header X-Audio-Cached: true"""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "diskcachetestword"
    voice = DEFAULT_VOICE
    rate = "0%"
    pitch = "0%"

    key = cache_key_for(word, voice, rate, pitch)
    disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)
    disk_file.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_bytes(disk_file, b"\xff\xf3mockdiskcontent")

    resp = client.post("/api/tts", json={"text": word, "voice": voice, "rate": rate, "pitch": pitch}, headers=_admin_headers())
    assert resp.status_code == 200
    assert resp.headers.get("X-Audio-Cached") == "true"
    assert resp.content == b"\xff\xf3mockdiskcontent"


def test_audio_pipeline_db_cache_hit(tmp_path, monkeypatch):
    """Tầng 2: Database Cache hit -> Ghi ra disk và trả Response với X-Audio-Cached: true"""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "dbcachetestword"
    voice = DEFAULT_VOICE
    rate = "0%"
    pitch = "0%"

    key = cache_key_for(word, voice, rate, pitch)
    disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)

    db = _db()
    try:
        save_audio(db, key, word, voice, rate, pitch, b"\xff\xf3mockdbcontent", origin="local")
    finally:
        db.close()

    try:
        resp = client.post("/api/tts", json={"text": word, "voice": voice, "rate": rate, "pitch": pitch}, headers=_admin_headers())
        assert resp.status_code == 200
        assert resp.headers.get("X-Audio-Cached") == "true"
        assert resp.content == b"\xff\xf3mockdbcontent"
        # Đã được ghi ra disk để lần sau hit tầng 1
        assert disk_file.exists()
        assert disk_file.read_bytes() == b"\xff\xf3mockdbcontent"
    finally:
        db = _db()
        try:
            db.query(models.AudioCache).filter(models.AudioCache.cache_key == key).delete()
            db.commit()
        finally:
            db.close()


def test_audio_pipeline_local_voice_cache_miss_enqueues_and_azure_fallback(tmp_path, monkeypatch):
    """Tầng 3: Cache Miss với local voice -> Enqueue RenderJob và fallback Azure tức thì"""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "fallbacktestword"
    voice = DEFAULT_VOICE
    rate = "0%"
    pitch = "0%"

    key = cache_key_for(word, voice, rate, pitch)

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == key).delete()
        db.query(models.AudioCache).filter(models.AudioCache.cache_key == key).delete()
        db.commit()
    finally:
        db.close()

    # Mock synthesize_speech trên instance tts_service (tránh lệch nếu reload)
    async def mock_synthesize(text, voice=AZURE_FALLBACK_VOICE, rate="0%", pitch="0%", **_kwargs):
        assert voice == AZURE_FALLBACK_VOICE
        return b"\xff\xf3mockazurefallback", False

    monkeypatch.setattr(tts_routes.tts_service, "synthesize_speech", mock_synthesize)

    try:
        resp = client.post("/api/tts", json={"text": word, "voice": voice, "rate": rate, "pitch": pitch}, headers=_admin_headers())
        assert resp.status_code == 200
        assert resp.headers.get("X-Voice-Fallback") == "true"
        assert resp.headers.get("X-Audio-Cached") == "false"
        assert resp.content == b"\xff\xf3mockazurefallback"

        # Kiểm tra RenderJob đã được tự động enqueue trong DB
        db = _db()
        try:
            job = db.get(models.RenderJob, key)
            assert job is not None
            assert job.text == word
            assert job.voice == voice
            assert job.status == "pending"
        finally:
            db.close()
    finally:
        db = _db()
        try:
            db.query(models.RenderJob).filter(models.RenderJob.cache_key == key).delete()
            db.commit()
        finally:
            db.close()


def test_local_voice_miss_with_cached_azure_fallback_still_enqueues_and_sets_fallback_header(tmp_path, monkeypatch):
    """Admin yêu cầu local voice khi local miss nhưng Azure fallback đã có trên disk -> VẪN enqueue RenderJob và trả X-Voice-Fallback: true."""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "azure_on_disk_local_miss"
    voice = DEFAULT_VOICE
    local_key = cache_key_for(word, voice, "0%", "0%")
    azure_key = cache_key_for(word, AZURE_FALLBACK_VOICE, "0%", "0%")

    azure_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
    atomic_write_bytes(azure_disk_file, b"\xff\xf3mock_cached_azure")

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == local_key).delete()
        db.commit()

        resp = client.post("/api/tts", json={"text": word, "voice": voice}, headers=_admin_headers())
        assert resp.status_code == 200
        assert resp.content == b"\xff\xf3mock_cached_azure"
        assert resp.headers.get("X-Audio-Cached") == "true"
        assert resp.headers.get("X-Voice-Fallback") == "true"

        job = db.get(models.RenderJob, local_key)
        assert job is not None
        assert job.voice == voice
        assert job.status == "pending"
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == local_key).delete()
        db.commit()
        db.close()


def test_sync_data_auto_enqueues_set_words(auth_user):
    """Khi ADMIN đồng bộ, các từ vựng mới tự động được enqueue vào RenderJob.
    User thường sync thì KHÔNG enqueue (giọng local tạm chỉ phục vụ admin)."""
    admin_headers = _admin_headers()
    user_headers = {"Authorization": f"Bearer {auth_user['token']}"}

    term1 = "synctestword1 (v)"
    term2 = "synctestword2"
    clean_term1 = "synctestword1"

    key1 = cache_key_for(clean_term1, DEFAULT_VOICE, "0%", "0%")
    key2 = cache_key_for(term2, DEFAULT_VOICE, "0%", "0%")

    db = _db()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([key1, key2])).delete()
        db.commit()
    finally:
        db.close()

    payload = {
        "sets": [
            {
                "id": "set_sync_audio_test",
                "title": "Audio Sync Test Set",
                "cards": [
                    {"term": term1, "definition": "Test def 1"},
                    {"term": term2, "definition": "Test def 2"},
                ],
            }
        ],
        "folders": [],
    }

    # Test POST /api/sync/data (admin -> enqueue)
    resp = client.post("/api/sync/data", json=payload, headers=admin_headers)
    assert resp.status_code == 200

    db = _db()
    try:
        job1 = db.get(models.RenderJob, key1)
        job2 = db.get(models.RenderJob, key2)
        assert job1 is not None
        assert job1.text == clean_term1  # Đã được làm sạch POS
        assert job2 is not None
        assert job2.text == term2
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([key1, key2])).delete()
        db.query(models.StudySet).filter(models.StudySet.id == "set_sync_audio_test").delete()
        db.commit()
        db.close()

    # Test POST /api/sync/delta
    term_delta = "syncdeltatestword (n)"
    clean_term_delta = "syncdeltatestword"
    key_delta = cache_key_for(clean_term_delta, DEFAULT_VOICE, "0%", "0%")

    payload_delta = {
        "sets": [
            {
                "id": "set_sync_delta_audio_test",
                "title": "Audio Delta Test Set",
                "cards": [
                    {"term": term_delta, "definition": "Delta def"},
                ],
            }
        ],
        "folders": [],
    }

    resp = client.post("/api/sync/delta", json=payload_delta, headers=admin_headers)
    assert resp.status_code == 200

    db = _db()
    try:
        job_delta = db.get(models.RenderJob, key_delta)
        assert job_delta is not None
        assert job_delta.text == clean_term_delta
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == key_delta).delete()
        db.query(models.StudySet).filter(models.StudySet.id == "set_sync_delta_audio_test").delete()
        db.commit()
        db.close()


def test_existing_azure_audio_is_reused_and_not_enqueued(tmp_path, monkeypatch):
    """Từ đã có sẵn audio Azure -> tái sử dụng luôn, không enqueue RenderJob"""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "alreadyazureword"
    voice = DEFAULT_VOICE  # local-nu-anh-nhe
    azure_voice = AZURE_FALLBACK_VOICE  # en-GB-SoniaNeural

    azure_key = cache_key_for(word, azure_voice, "0%", "0%")
    local_key = cache_key_for(word, voice, "0%", "0%")

    azure_disk_file = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
    atomic_write_bytes(azure_disk_file, b"\xff\xf3mockazurecontent")

    db = _db()
    try:
        # Xóa job nếu có từ trước
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([local_key, azure_key])).delete()
        db.commit()

        # Gọi API TTS với local voice (khách -> bị ép về Sonia)
        resp = client.post("/api/tts", json={"text": word, "voice": voice})
        assert resp.status_code == 200
        # Trả về audio Azure đã có sẵn mà không cần gọi network hay render lại
        assert resp.content == b"\xff\xf3mockazurecontent"
        assert resp.headers.get("X-Audio-Cached") == "true"

        # Kiểm tra tuyệt đối KHÔNG bị enqueue vào RenderJob
        assert db.get(models.RenderJob, local_key) is None
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key.in_([local_key, azure_key])).delete()
        db.commit()
        db.close()



def test_non_admin_forced_to_azure_voice(auth_user, tmp_path, monkeypatch):
    """User thường xin giọng local -> bị ép về Azure Sonia; admin vẫn nghe local.
    Sync của user thường cũng không enqueue job local."""
    from routes import tts_routes
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    word = "admingateword"
    local_key = cache_key_for(word, DEFAULT_VOICE, "0%", "0%")
    azure_key = cache_key_for(word, AZURE_FALLBACK_VOICE, "0%", "0%")
    local_file = disk_path(Path(config.AUDIO_CACHE_DIR), local_key)
    azure_file = disk_path(Path(config.AUDIO_CACHE_DIR), azure_key)
    atomic_write_bytes(local_file, b"\xff\xf3mocklocalonly")
    atomic_write_bytes(azure_file, b"\xff\xf3mockazureonly")
    user_headers = {"Authorization": f"Bearer {auth_user['token']}"}
    r_user = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=user_headers)
    assert r_user.status_code == 200
    assert r_user.content == b"\xff\xf3mockazureonly"
    r_admin = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=_admin_headers())
    assert r_admin.status_code == 200
    assert r_admin.content == b"\xff\xf3mocklocalonly"

    from routes.sync_routes import _enqueue_set_words
    db = _db()
    try:
        n = _enqueue_set_words(db, [{"cards": [{"term": "gateusersyncword"}]}], is_admin=False)
        assert db.get(models.RenderJob, cache_key_for("gateusersyncword", DEFAULT_VOICE, "0%", "0%")) is None
    finally:
        db.query(models.RenderJob).filter(models.RenderJob.text == "gateusersyncword").delete()
        db.commit()
        db.close()
