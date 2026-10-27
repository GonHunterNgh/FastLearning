import os
import tempfile
import pytest
from fastapi.testclient import TestClient

# Dùng DB tạm thời, giống hệt convention của test_ddos_and_rate_limit.py
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

from database import Base, engine
import models
from main import app, tts_service
from middleware.rate_limiter import limiter
from auth import create_access_token

Base.metadata.create_all(bind=engine)

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def fake_azure(monkeypatch, tmp_path):
    """Không bao giờ chạm Azure thật trong test, dùng isolated cache dir."""
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    async def _fake_prefetch(words, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        return {"total": len(words), "cached": len(words), "synthesized": 0, "errors": 0}

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        return b"fake_mp3_audio", False

    monkeypatch.setattr(tts_service, "prefetch_words", _fake_prefetch)
    monkeypatch.setattr(tts_service, "synthesize_speech", _fake_synthesize)


def test_prefetch_requires_login():
    """Sprint 2.2: Prefetch bắt buộc phải đăng nhập user đã duyệt."""
    # 1. Khách -> 401
    res_guest = client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"], "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "198.51.100.21"},
    )
    assert res_guest.status_code == 401

    # 2. User đã duyệt -> 200
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res_auth = client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"], "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.21"},
    )
    assert res_auth.status_code == 200
    assert res_auth.json()["word_count"] == 1


def test_prefetch_từ_quá_300_ký_tự_bị_từ_chối():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["a" * 301], "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.22"},
    )
    assert res.status_code == 400
    assert "300" in res.json()["detail"]


def test_prefetch_quá_30_phần_tử_bị_từ_chối():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["w"] * 31, "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.23"},
    )
    assert res.status_code == 422


def test_prefetch_rate_limit_áp_dụng_cho_tất_cả():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "198.51.100.44",
    }
    for i in range(20):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"w{i}"], "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res.status_code == 200, f"Request {i + 1} không được chặn: {res.status_code}"

    blocked = client.post(
        "/api/tts/prefetch",
        json={"words": ["overflow"], "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert blocked.status_code == 429


def test_prefetch_user_đăng_nhập_bị_rate_limit():
    """L9 (updated): user đã đăng nhập cũng bị rate-limit khi prefetch (45 từ/phút)."""
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "198.51.100.55",
    }
    for i in range(20):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"authword{i}"], "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res.status_code == 200, f"Request {i + 1} unexpected: {res.status_code}"
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["overflow"], "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert res.status_code == 429


def test_tts_429_copy_regression(tmp_path, monkeypatch):
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    # Guest spam 5 từ chưa có trong cache -> lần 6 phải 429 và có chữ "5 từ/phút" và "45 từ/phút"
    for i in range(5):
        client.post("/api/tts", json={"text": f"uncached_word_{i}"}, headers={"X-Forwarded-For": "203.0.113.99"})
    r = client.post("/api/tts", json={"text": "uncached_word_overflow"}, headers={"X-Forwarded-For": "203.0.113.99"})
    assert r.status_code == 429
    assert "5 từ/phút" in r.json()["detail"]
    assert "45 từ/phút" in r.json()["detail"]
    assert r.headers.get("Retry-After") == "60"

    # User spam 45 từ chưa có trong cache -> lần 46 phải 429 và có chữ "30 giây"
    from database import SessionLocal
    from models import User
    db = SessionLocal()
    u = db.query(User).filter(User.username == "user_copy_test").first()
    if not u:
        u = User(username="user_copy_test", hashed_password="pw", is_approved=True, token_version=0)
        db.add(u)
        db.commit()
        db.refresh(u)
    token = create_access_token({"sub": str(u.id), "username": "user_copy_test", "role": "user", "tv": 0})
    db.close()
    auth_headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "203.0.113.100"}
    for i in range(45):
        client.post("/api/tts", json={"text": f"user_uncached_{i}"}, headers=auth_headers)
    r2 = client.post("/api/tts", json={"text": "user_uncached_overflow"}, headers=auth_headers)
    assert r2.status_code == 429
    assert "30 giây" in r2.json()["detail"]
    assert r2.headers.get("Retry-After") == "30"


def test_cached_audio_hit_not_blocked_by_guest_synthesis_rate_limit(tmp_path, monkeypatch):
    import config
    from services.render_queue import cache_key_for
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    # Tạo sẵn file mp3 trên đĩa
    key = cache_key_for("hello", "en-GB-SoniaNeural")
    (tmp_path / f"{key}.mp3").write_bytes(b"hello audio")

    # Giả lập khách nghe 15 lần liên tục (vượt quá 10 req/phút của quota Azure)
    for i in range(15):
        resp = client.post(
            "/api/tts",
            json={"text": "hello", "voice": "en-GB-SoniaNeural"},
            headers={"X-Forwarded-For": "203.0.113.205"},
        )
        assert resp.status_code == 200, f"Request {i+1} bị chặn {resp.status_code}: {resp.text}"
        assert resp.headers.get("X-Audio-Cached") == "true"

