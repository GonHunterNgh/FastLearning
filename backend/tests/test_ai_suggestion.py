import pytest
import json
from pathlib import Path
import sys

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService
from auth import create_access_token

client = TestClient(app)

@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "sugg_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}

@pytest.mark.asyncio
async def test_ai_service_suggest_word_details():
    service = AIService()
    result = await service.suggest_word_details("dog")
    assert isinstance(result, dict)
    assert result.get("term", "").lower() == "dog"
    assert "pos" in result
    assert "ipa" in result
    assert len(result.get("ipa", "")) > 0
    assert "definition" in result
    assert len(result.get("definition", "")) > 0
    assert "definitions" in result
    assert isinstance(result.get("definitions"), list)
    assert len(result.get("definitions")) > 0
    assert "example" in result
    assert len(result.get("example", "")) > 0
    assert "examples" in result
    assert isinstance(result.get("examples"), list)
    assert len(result.get("examples")) > 0
    # Ảnh minh họa đã bỏ khỏi pipeline (commit 0a393e8): backend luôn trả images=[]
    assert result.get("images") == []

def test_api_ai_suggest_endpoint(auth_headers):
    response = client.post("/api/ai/suggest", json={"word": "cat"}, headers=auth_headers)
    assert response.status_code == 200
    data = response.json()
    assert data.get("success") is True
    suggestion = data.get("suggestion")
    assert isinstance(suggestion, dict)
    assert suggestion.get("term", "").lower() == "cat"
    assert "ipa" in suggestion
    assert "definition" in suggestion
    assert "definitions" in suggestion
    assert isinstance(suggestion.get("definitions"), list)
    assert "example" in suggestion
    assert "examples" in suggestion
    assert isinstance(suggestion.get("examples"), list)
    assert "images" in suggestion

def test_api_ai_suggest_validation(auth_headers):
    # Empty word -> 422
    response = client.post("/api/ai/suggest", json={"word": ""}, headers=auth_headers)
    assert response.status_code == 422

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

