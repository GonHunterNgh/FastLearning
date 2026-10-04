import pytest
from pathlib import Path
import sys

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService

client = TestClient(app)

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

def test_api_ai_suggest_endpoint():
    response = client.post("/api/ai/suggest", json={"word": "cat"})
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

def test_api_ai_suggest_validation():
    # Empty word -> 422
    response = client.post("/api/ai/suggest", json={"word": ""})
    assert response.status_code == 422

    # Huge word -> 422
    response = client.post("/api/ai/suggest", json={"word": "a" * 150})
    assert response.status_code == 422
