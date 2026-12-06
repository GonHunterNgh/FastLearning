import os
import time
import tempfile
import pytest
from fastapi.testclient import TestClient

temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

from database import Base, engine, SessionLocal
import models
from models import User
from main import app, tts_service
from middleware.rate_limiter import limiter
from auth import create_access_token, hash_password, revoke_token

Base.metadata.create_all(bind=engine)
client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_limiter_fixture():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def fake_azure(monkeypatch, tmp_path):
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"fake_mp3_audio", False

    monkeypatch.setattr(tts_service, "synthesize_speech", _fake_synthesize)


def test_m1_sweep_preserves_per_key_window():
    """M1: Sweep lười (>200 calls) không được xóa nhầm timestamp >1h của key có window 86400s."""
    now = time.time()
    daily_key = "guest:global_tts_daily:test_today"
    
    # Đăng ký key với window 86400s và gán timestamp cách đây 2 giờ (7200s)
    limiter.is_rate_limited(daily_key, 300, 86400)
    limiter._requests[daily_key] = [now - 7200, now - 3600, now]

    # Kích hoạt sweep bằng cách gọi 205 lần vào key khác
    for i in range(205):
        limiter.is_rate_limited(f"dummy_ip_{i%10}:test", 1000, 60)

    # Key daily_key phải còn nguyên cả timestamp 2 giờ trước vì window là 86400s (24h)
    assert daily_key in limiter._requests
    assert len(limiter._requests[daily_key]) == 3
    assert any(t <= now - 7000 for t in limiter._requests[daily_key])


def test_m2_revoked_or_unapproved_token_falls_back_to_guest_tts():
    """M2: Token bị revoke hoặc user chưa duyệt không được hưởng quota user 45/phút mà bị hạ cấp về khách."""
    import uuid
    uname = f"m2_user_{uuid.uuid4().hex[:8]}"
    db = SessionLocal()
    u = User(username=uname, hashed_password=hash_password("pass123"), is_approved=True, token_version=0)
    db.add(u)
    db.commit()
    db.refresh(u)
    token = create_access_token({"sub": str(u.id), "username": u.username, "role": "user", "tv": 0})
    db.close()

    # Thu hồi token (giả lập logout)
    revoke_token(token)

    # Gửi 5 từ chưa cache với token đã revoke -> lần 6 phải 429 mức khách (5 từ/phút)
    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.77"}
    for i in range(5):
        r = client.post("/api/tts", json={"text": f"revoked_word_{i}"}, headers=headers)
        assert r.status_code == 200

    r_overflow = client.post("/api/tts", json={"text": "revoked_word_overflow"}, headers=headers)
    assert r_overflow.status_code == 429
    assert "5 từ/phút" in r_overflow.json()["detail"]


def test_l1_change_password_rate_limit_regression():
    """L1: Route /auth/change-password phải có rate limit hoạt động (chặn lần thứ 6/phút)."""
    import uuid
    uname = f"pwd_user_{uuid.uuid4().hex[:8]}"
    db = SessionLocal()
    u = User(username=uname, hashed_password=hash_password("correct_pass"), is_approved=True, token_version=0)
    db.add(u)
    db.commit()
    db.refresh(u)
    token = create_access_token({"sub": str(u.id), "username": u.username, "role": "user", "tv": 0})
    db.close()

    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.88"}
    
    # 5 lần đầu thử sai mật khẩu -> 400 Bad Request
    for _ in range(5):
        r = client.post(
            "/api/auth/change-password",
            json={"current_password": "wrong_password", "new_password": "new_pass_123"},
            headers=headers,
        )
        assert r.status_code == 400
        assert "không chính xác" in r.json()["detail"]

    # Lần 6 -> phải bị 429 Too Many Requests do decorator @rate_limit(max_requests=5)
    r6 = client.post(
        "/api/auth/change-password",
        json={"current_password": "wrong_password", "new_password": "new_pass_123"},
        headers=headers,
    )
    assert r6.status_code == 429
    assert r6.headers.get("Retry-After") == "60"
