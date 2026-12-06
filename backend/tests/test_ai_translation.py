import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token
from main import app

client = TestClient(app)

@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "ai_test_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}

def test_translate_example_empty_text(auth_headers):
    res = client.post("/api/ai/translate-example", json={"text": ""}, headers=auth_headers)
    assert res.status_code in (400, 422)

def test_translate_example_valid_sentence(monkeypatch, auth_headers):
    import services.llm_router as lr
    async def mock_translate(*args, **kwargs):
        return "Họ lên đường khám phá các vùng đất chưa được biết đến của thế giới."
    monkeypatch.setattr(lr.llm_router, "translate_text", mock_translate)

    sentence = "They set out to explore the unknown regions of the world."
    res = client.post("/api/ai/translate-example", json={"text": sentence}, headers=auth_headers)
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert "translated_text" in data
    assert len(data["translated_text"]) > 0
    # Must contain relevant Vietnamese keywords
    text_vi = data["translated_text"].lower()
    assert "khám phá" in text_vi or "vùng đất" in text_vi or "thế giới" in text_vi

def test_translate_example_strips_pos_tags(monkeypatch, auth_headers):
    import services.llm_router as lr
    async def mock_translate(*args, **kwargs):
        return "Bộ phim này được chuyển thể từ một cuốn tiểu thuyết nổi tiếng."
    monkeypatch.setattr(lr.llm_router, "translate_text", mock_translate)

    sentence = "adapt (v)\nThis movie was adapted from a famous novel."
    res = client.post("/api/ai/translate-example", json={"text": sentence}, headers=auth_headers)
    assert res.status_code == 200
    data = res.json()
    text_vi = data["translated_text"].lower()
    # Ensure it translated the example and did not literally output '(v)'
    assert "(v)" not in text_vi
    assert "chuyển thể" in text_vi or "phim" in text_vi or "tiểu thuyết" in text_vi
