import os
import tempfile

import pytest
from fastapi.testclient import TestClient

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

import models
from auth import create_access_token
from database import Base, engine
from main import app, seed_admin_user
from middleware.rate_limiter import limiter

Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

@pytest.fixture(autouse=True)
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()

from unittest.mock import patch


def test_auth_register_rate_limit_anonymous():
    """Kiểm tra bot/người lạ spam đăng ký bị chặn ở request thứ 6 (max 5/phút)."""
    from database import SessionLocal
    cleanup_db = SessionLocal()
    try:
        cleanup_db.query(models.User).filter(models.User.username.like("spamuser_%")).delete(synchronize_session=False)
        cleanup_db.commit()
    finally:
        cleanup_db.close()

    with patch("routes.auth_routes.send_new_user_notification_sync"):
        for i in range(5):
            res = client.post(
                "/api/auth/register",
                json={"username": f"spamuser_{i}", "password": "password123"},
                headers={"X-Forwarded-For": "198.51.100.1"}
            )
            assert res.status_code == 200

        # Lần thứ 6 từ cùng IP phải bị 429 Too Many Requests
        blocked_res = client.post(
            "/api/auth/register",
            json={"username": "spamuser_6", "password": "password123"},
            headers={"X-Forwarded-For": "198.51.100.1"}
        )
        assert blocked_res.status_code == 429
        assert "quá nhiều yêu cầu" in blocked_res.json()["detail"]

def test_authenticated_user_bypasses_rate_limit():
    """Học viên đã đăng nhập (có token) được MIỄN TRỪ HOÀN TOÀN, nghe phát âm thoải mái không bị 429."""
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    
    # Gọi liên tục 15 lần (người lạ max là 10)
    for _ in range(15):
        res = client.post(
            "/api/tts",
            json={"text": "hello", "voice": "en-GB-SoniaNeural"},
            headers={
                "Authorization": f"Bearer {token}",
                "X-Forwarded-For": "203.0.113.5",
            }
        )
        # Không bao giờ bị 429
        assert res.status_code != 429

def test_anonymous_tts_rate_limited(tmp_path, monkeypatch):
    """Sprint 2.2: Người lạ không có token gọi /api/tts bị chặn ở lần thứ 6 khi tổng hợp từ mới (5 req/phút)."""
    import config
    from routes.tts_routes import tts_service
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"fake_mp3_audio", False
    monkeypatch.setattr(tts_service, "synthesize_speech", _fake_synthesize)

    for i in range(5):
        res = client.post(
            "/api/tts",
            json={"text": f"hello_uncached_{i}", "voice": "en-GB-SoniaNeural"},
            headers={"X-Forwarded-For": "203.0.113.99"}
        )
        assert res.status_code != 429

    blocked = client.post(
        "/api/tts",
        json={"text": "hello_uncached_overflow", "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "203.0.113.99"}
    )
    assert blocked.status_code == 429

def test_tts_max_character_shield():
    """Kiểm tra văn bản > 300 ký tự bị từ chối để chống đốt tiền Azure TTS."""
    long_text = "a" * 305
    res = client.post(
        "/api/tts",
        json={"text": long_text},
    )
    assert res.status_code == 400
    assert "không được vượt quá 300 ký tự" in res.json()["detail"]

def test_payload_size_limit_413():
    """Kiểm tra gửi gói tin Content-Length > 2MB bị từ chối 413 Payload Too Large."""
    res = client.post(
        "/api/auth/login",
        headers={"Content-Length": str(3 * 1024 * 1024)},
        content=b"x" * 10,
    )
    assert res.status_code == 413
    assert "quá lớn" in res.json()["detail"]

def test_forgot_password_email_cooldown():
    """Kiểm tra cooldown 5 phút cho yêu cầu quên mật khẩu."""
    # Lần 1: Được phép
    assert limiter.check_email_cooldown("testuser", cooldown_seconds=300) is False
    # Lần 2 (ngay sau đó): Bị cooldown chặn
    assert limiter.check_email_cooldown("testuser", cooldown_seconds=300) is True
