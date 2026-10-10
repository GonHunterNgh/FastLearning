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
def fake_azure(monkeypatch):
    """Không bao giờ chạm Azure thật trong test."""
    async def _fake_prefetch(words, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        return {"total": len(words), "cached": len(words), "synthesized": 0, "errors": 0}

    monkeypatch.setattr(tts_service, "prefetch_words", _fake_prefetch)


def test_prefetch_vẫn_cho_khách_dùng():
    """Không bắt đăng nhập — khách/trial vẫn phải prefetch được."""
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"], "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "198.51.100.21"},
    )
    assert res.status_code == 200
    assert res.json()["word_count"] == 1


def test_prefetch_từ_quá_300_ký_tự_bị_từ_chối():
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["a" * 301], "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "198.51.100.22"},
    )
    assert res.status_code == 400
    assert "300" in res.json()["detail"]


def test_prefetch_quá_30_phần_tử_bị_từ_chối():
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["w"] * 31, "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "198.51.100.23"},
    )
    assert res.status_code == 422


def test_prefetch_rate_limit_áp_dụng_cho_tất_cả():
    ip = {"X-Forwarded-For": "198.51.100.44"}
    for i in range(20):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"w{i}"], "voice": "en-GB-SoniaNeural"},
            headers=ip,
        )
        assert res.status_code == 200, f"Request {i + 1} không được chặn: {res.status_code}"

    blocked = client.post(
        "/api/tts/prefetch",
        json={"words": ["overflow"], "voice": "en-GB-SoniaNeural"},
        headers=ip,
    )
    assert blocked.status_code == 429


def test_prefetch_user_đăng_nhập_bị_miễn_rate_limit():
    """L9: user đã đăng nhập không được 429 khi prefetch (hết 20/phút = key bị kẹt im lặng)."""
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "198.51.100.55",
    }
    for i in range(25):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"authword{i}"], "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res.status_code == 200, f"Request {i + 1} không được 429: {res.status_code}"


def test_tts_429_copy_regression():
    # Guest spam 10 lần -> lần 11 phải 429 và có chữ "10 từ/phút" và "45 từ/phút"
    for _ in range(10):
        client.post("/api/tts", json={"text": "hello"}, headers={"X-Forwarded-For": "203.0.113.99"})
    r = client.post("/api/tts", json={"text": "hello"}, headers={"X-Forwarded-For": "203.0.113.99"})
    assert r.status_code == 429
    assert "10 từ/phút" in r.json()["detail"]
    assert "45 từ/phút" in r.json()["detail"]
    assert r.headers.get("Retry-After") == "60"

    # User spam 45 lần -> lần 46 phải 429 và có chữ "30 giây"
    token = create_access_token({"sub": "user_copy_test", "username": "user1", "role": "user"})
    auth_headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "203.0.113.100"}
    for _ in range(45):
        client.post("/api/tts", json={"text": "hello"}, headers=auth_headers)
    r2 = client.post("/api/tts", json={"text": "hello"}, headers=auth_headers)
    assert r2.status_code == 429
    assert "30 giây" in r2.json()["detail"]
    assert r2.headers.get("Retry-After") == "30"
