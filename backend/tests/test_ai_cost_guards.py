import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

from main import app
from auth import create_access_token, hash_password
from database import SessionLocal
import models

client = TestClient(app)


@pytest.fixture
def approved_user():
    """Tạo (hoặc reset) 1 user đã duyệt để test auth/rate limit AI."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "ai_guard_user").first()
        if user is None:
            user = models.User(
                username="ai_guard_user",
                full_name="AI Guard",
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


def _patch_enrich():
    return patch(
        "services.ai_service.AIService.enrich_words",
        new_callable=AsyncMock,
        return_value=[{"term": "cat", "ipa": "/kæt/", "definition": "mèo", "example": "a cat", "example_vi": "con mèo"}],
    )


def _patch_suggest():
    return patch(
        "services.ai_service.AIService.suggest_word_details",
        new_callable=AsyncMock,
        return_value={
            "term": "dog", "pos": "n", "ipa": "/dɒɡ/", "definition": "con chó",
            "definitions": ["con chó"], "example": "a dog", "example_vi": "con chó",
            "examples": [{"en": "a dog", "vi": "con chó"}], "image_query": "dog", "images": [],
        },
    )


def test_enrich_requires_login():
    """Không token -> 401, không được rơi vào handler đốt token AI."""
    with _patch_enrich():
        res = client.post("/api/ai/enrich", json={"words": ["cat"]})
    assert res.status_code == 401
    assert "đăng nhập" in res.json()["detail"].lower()


def test_enrich_allowed_with_valid_token(approved_user):
    headers = {"Authorization": f"Bearer {approved_user['token']}"}
    with _patch_enrich() as mocked:
        res = client.post("/api/ai/enrich", json={"words": ["cat"]}, headers=headers)
    assert res.status_code == 200
    assert res.json()["success"] is True
    mocked.assert_awaited_once()


def test_suggest_rate_limited_for_anonymous():
    """Khách được 30 req/phút, req thứ 31 -> 429."""
    with _patch_suggest():
        for _ in range(30):
            res = client.post(
                "/api/ai/suggest",
                json={"word": "dog"},
                headers={"X-Forwarded-For": "198.51.100.7"},
            )
            assert res.status_code == 200
        blocked = client.post(
            "/api/ai/suggest",
            json={"word": "dog"},
            headers={"X-Forwarded-For": "198.51.100.7"},
        )
    assert blocked.status_code == 429
    assert "quá nhiều yêu cầu" in blocked.json()["detail"]


def test_suggest_authenticated_bypasses_rate_limit(approved_user):
    headers = {"Authorization": f"Bearer {approved_user['token']}", "X-Forwarded-For": "198.51.100.8"}
    with _patch_suggest():
        for _ in range(35):
            res = client.post("/api/ai/suggest", json={"word": "dog"}, headers=headers)
            assert res.status_code != 429


def test_enrich_rate_limited_even_for_authenticated(approved_user):
    """Enrich đốt tiền nên MỌI người (kể cả đã đăng nhập) bị chặn ở req thứ 11."""
    headers = {"Authorization": f"Bearer {approved_user['token']}", "X-Forwarded-For": "198.51.100.9"}
    with _patch_enrich():
        for _ in range(10):
            res = client.post("/api/ai/enrich", json={"words": ["cat"]}, headers=headers)
            assert res.status_code == 200
        blocked = client.post("/api/ai/enrich", json={"words": ["cat"]}, headers=headers)
    assert blocked.status_code == 429


class _FakeResponse:
    status_code = 200

    def json(self):
        return {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            [{"term": "cat", "ipa": "/kæt/", "definition": "mèo", "example": "a", "example_vi": "b"}]
                        )
                    }
                }
            ]
        }


class _FakeAsyncClient:
    captured_payloads = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, headers=None, json=None):
        _FakeAsyncClient.captured_payloads.append(dict(json))
        return _FakeResponse()


def test_enrich_words_sends_bounded_max_tokens(monkeypatch):
    """Payload AI cho enrich phải có max_tokens, scale theo số từ, trần 4000."""
    _FakeAsyncClient.captured_payloads.clear()
    monkeypatch.setattr("services.ai_service.httpx.AsyncClient", _FakeAsyncClient)

    from services.ai_service import AIService

    words = ["cat", "dog"]
    result = asyncio.run(AIService(api_key="test-key").enrich_words(words))

    assert result, "enrich_words phải trả về danh sách card"
    payload = _FakeAsyncClient.captured_payloads[0]
    assert payload["max_tokens"] == min(4000, 150 * len(words) + 200)
    assert payload["max_tokens"] <= 4000
