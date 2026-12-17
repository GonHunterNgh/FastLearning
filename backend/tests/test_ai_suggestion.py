import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token
from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService, ai_response_cache

client = TestClient(app)

@pytest.fixture(autouse=True)
def _clear_cache(monkeypatch):
    monkeypatch.setattr('services.ai_service.config.GROQ_API_KEY', 'gsk-test-fixture')
    ai_response_cache.clear()
    yield
    ai_response_cache.clear()

@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "sugg_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}

@pytest.mark.asyncio
async def test_ai_service_suggest_word_details():
    mock_payload = {
        "term": "dog",
        "pos": "n",
        "ipa": "/dɔːɡ/",
        "definition": "con chó",
        "definitions": ["con chó", "chó săn"],
        "example": "The dog barked loudly.",
        "example_vi": "Con chó sủa to.",
        "examples": [{"en": "The dog barked loudly.", "vi": "Con chó sủa to."}],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(mock_payload)}}]
    }

    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        service = AIService()
        result = await service.suggest_word_details("dog")

    assert isinstance(result, dict)
    assert result.get("term", "").lower() == "dog"
    assert result.get("pos") == "n"
    assert result.get("ipa") == "/dɔːɡ/"
    assert result.get("definition") == "con chó"
    assert result.get("definitions") == ["con chó", "chó săn"]
    assert result.get("example") == "The dog barked loudly."
    assert result.get("example_vi") == "Con chó sủa to."
    assert len(result.get("examples")) == 1
    # Ảnh minh họa đã bỏ khỏi pipeline: backend luôn trả images=[]
    assert result.get("images") == []

def test_api_ai_suggest_endpoint(auth_headers):
    mock_payload = {
        "term": "cat",
        "pos": "n",
        "ipa": "/kæt/",
        "definition": "con mèo",
        "definitions": ["con mèo", "loài mèo"],
        "example": "The cat is sleeping.",
        "example_vi": "Con mèo đang ngủ.",
        "examples": [{"en": "The cat is sleeping.", "vi": "Con mèo đang ngủ."}],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(mock_payload)}}]
    }

    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        response = client.post("/api/ai/suggest", json={"word": "cat"}, headers=auth_headers)

    assert response.status_code == 200
    data = response.json()
    assert data.get("success") is True
    suggestion = data.get("suggestion")
    assert isinstance(suggestion, dict)
    assert suggestion.get("term", "").lower() == "cat"
    assert suggestion.get("ipa") == "/kæt/"
    assert suggestion.get("definition") == "con mèo"
    assert suggestion.get("definitions") == ["con mèo", "loài mèo"]
    assert suggestion.get("example") == "The cat is sleeping."
    assert isinstance(suggestion.get("examples"), list)
    assert suggestion.get("images") == []

def test_api_ai_suggest_validation(auth_headers):
    # Empty word -> 422
    response = client.post("/api/ai/suggest", json={"word": ""}, headers=auth_headers)
    assert response.status_code == 422

    # Whitespace-only word -> 400
    response = client.post("/api/ai/suggest", json={"word": "   "}, headers=auth_headers)
    assert response.status_code == 400
    assert "Từ vựng không được để trống." in response.json().get("detail", "")

    # Huge word -> 422
    response = client.post("/api/ai/suggest", json={"word": "a" * 150}, headers=auth_headers)
    assert response.status_code == 422

def test_extract_json_various_formats():
    from services.ai_service import _extract_json, parse_ai_json_response

    # 1. Plain JSON
    assert _extract_json('[{"term": "apple"}]') == [{"term": "apple"}]

    # 2. Markdown fence with markdown prefix
    fenced = "Here is your response:\n```json\n[{\"term\": \"banana\", \"definition\": \"chuối\"}]\n```\nHope it helps!"
    assert _extract_json(fenced) == [{"term": "banana", "definition": "chuối"}]

    # 3. Outer bracket search with conversational wrappers
    wrapped = "Sure, I generated this: [{\"term\": \"cherry\"}] Have a good day!"
    assert _extract_json(wrapped) == [{"term": "cherry"}]

    # 4. Malformed/non-JSON text never raises, returns empty
    assert _extract_json("Not a json at all") == []
    assert _extract_json(None) == []
    assert parse_ai_json_response("Random broken output from LLM") == []

def test_ai_output_filters_chinese_characters():
    from services.ai_service import parse_ai_json_response

    raw_ai_text = json.dumps([
        {
            "term": "testify",
            "ipa": "/ˈtɛstɪfaɪ/",
            "definition": "làm chứng 证明, xác nhận",
            "example": "He testified in court.",
            "example_vi": "Anh ấy đã làm chứng 出庭 trước tòa."
        }
    ])
    cards = parse_ai_json_response(raw_ai_text)
    assert len(cards) == 1
    assert "证明" not in cards[0]["definition"]
    assert "出庭" not in cards[0]["example_vi"]
    assert "làm chứng, xác nhận" == cards[0]["definition"]


def test_ai_parse_and_suggest_extract_short_meaning_vi():
    from services.ai_service import parse_ai_json_response

    raw = json.dumps([
        {
            "term": "abolish",
            "pos": "v",
            "ipa": "/əˈbɒlɪʃ/",
            "short_meaning_vi": "bãi bỏ, xóa bỏ.",
            "definition": "Chính thức chấm dứt hiệu lực của một đạo luật hay chế độ.",
            "example": "They voted to abolish the outdated law.",
            "example_vi": "Họ bỏ phiếu bãi bỏ đạo luật lỗi thời.",
        }
    ])
    cards = parse_ai_json_response(raw)
    assert len(cards) == 1
    assert cards[0]["pos"] == "v"
    assert cards[0]["short_meaning_vi"] == "bãi bỏ, xóa bỏ"
    assert cards[0]["definition"] == "Chính thức chấm dứt hiệu lực của một đạo luật hay chế độ."


