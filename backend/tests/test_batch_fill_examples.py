import pytest
import json
from pathlib import Path
import sys
from unittest.mock import patch, MagicMock, AsyncMock

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService, _sentence_contains_term
from auth import create_access_token

client = TestClient(app)

@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "batch_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}


def test_sentence_contains_term_inflections():
    # Regular inflections
    assert _sentence_contains_term("She studied hard for the test.", "study") is True
    assert _sentence_contains_term("He is reading books.", "read") is True
    assert _sentence_contains_term("They are cats.", "cat") is True
    
    # Irregular verbs
    assert _sentence_contains_term("She ran a marathon yesterday.", "run") is True
    assert _sentence_contains_term("The company went bankrupt.", "go") is True
    assert _sentence_contains_term("He took the morning train.", "take") is True
    
    # Multi-word phrasal compounds
    assert _sentence_contains_term("I look forward to meeting you.", "look forward to") is True
    
    # Negative cases
    assert _sentence_contains_term("The dog barked at the moon.", "cat") is False
    assert _sentence_contains_term("", "cat") is False


def test_batch_fill_unauthorized():
    # Without auth token, should return 401
    resp = client.post("/api/ai/batch-fill-examples", json={
        "items": [{"id": "1", "term": "resilient", "definition": "kiên cường"}]
    })
    assert resp.status_code == 401


def test_batch_fill_limit_50(auth_headers):
    # Sending more than 50 items should return 422 or 400 validation error
    oversized = [
        {"id": f"id_{i}", "term": "word", "definition": "nghĩa"}
        for i in range(51)
    ]
    resp = client.post("/api/ai/batch-fill-examples", json={"items": oversized}, headers=auth_headers)
    assert resp.status_code in (400, 422)


@pytest.mark.asyncio
async def test_batch_fill_deterministic_ipa():
    service = AIService()
    # Test items with needs_ipa=True
    items = [
        {"id": "c1", "term": "cat", "definition": "con mèo", "needs_ipa": True},
        {"id": "c2", "term": "dog", "definition": "con chó", "needs_ipa": False},
    ]
    
    # Mock groq call so it fails or returns empty, verify IPA is STILL returned for c1
    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=Exception("AI network error"))
        mock_client.return_value = mock_http
        
        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        # Since AI failed, items will be in failures, but c1 MUST have its IPA preserved!
        c1_fail = next((f for f in res["failures"] if f["id"] == "c1"), None)
        assert c1_fail is not None
        assert "/kæt/" in c1_fail.get("ipa", "")


@pytest.mark.asyncio
async def test_batch_fill_successful_mock():
    service = AIService()
    items = [
        {"id": "c1", "term": "issue", "pos": "v", "definition": "ban hành", "needs_ipa": True},
        {"id": "c2", "term": "run", "pos": "v", "definition": "điều hành", "needs_ipa": True},
    ]

    mock_ai_json = json.dumps([
        {
            "key": "k_0",
            "example": "The ministry issued a new circular regarding foreign investment yesterday.",
            "example_vi": "Bộ đã ban hành một thông tư mới liên quan đến đầu tư nước ngoài ngày hôm qua."
        },
        {
            "key": "k_1",
            "example": "She ran the family restaurant for over twenty years successfully.",
            "example_vi": "Bà ấy đã điều hành nhà hàng của gia đình hơn hai mươi năm rất thành công."
        }
    ])

    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": mock_ai_json}}]
        }
        mock_http = MagicMock()
        mock_http.post = AsyncMock(return_value=mock_resp)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        assert len(res["results"]) == 2
        
        r1 = next(r for r in res["results"] if r["id"] == "c1")
        assert "issued" in r1["example"]
        assert len(r1["ipa"]) > 0
        assert "ban hành" in r1["example_vi"]

        r2 = next(r for r in res["results"] if r["id"] == "c2")
        assert "ran" in r2["example"]
        assert len(r2["ipa"]) > 0


@pytest.mark.asyncio
async def test_batch_fill_tautological_rejection():
    service = AIService()
    items = [
        {"id": "c1", "term": "present", "definition": "món quà"}
    ]

    # Model lazily returns example_vi identical to definition
    mock_ai_json = json.dumps([
        {
            "key": "k_0",
            "example": "He gave me a birthday present this morning.",
            "example_vi": "món quà"  # Identical to definition -> must be rejected
        }
    ])

    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": mock_ai_json}}]
        }
        mock_http = MagicMock()
        mock_http.post = AsyncMock(return_value=mock_resp)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        assert len(res["results"]) == 0
        assert len(res["failures"]) == 1
        assert res["failures"][0]["reason"] == "tautological_translation"
