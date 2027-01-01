import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token
from fastapi import HTTPException
from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService, AIServiceUnavailableError, ai_response_cache

client = TestClient(app)


@pytest.fixture(autouse=True)
def _clear_cache(monkeypatch):
    monkeypatch.setattr('services.ai_service.config.GROQ_API_KEY', 'gsk-test-fixture')
    ai_response_cache.clear()
    yield
    ai_response_cache.clear()


@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "audit_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}


# =====================================================================
# B22: AI service suggest_word_details honesty & validation tests
# =====================================================================


@pytest.mark.asyncio
async def test_b22_both_providers_fail_raises_unavailable_and_no_poison_cache():
    """Both providers fail -> raises AIServiceUnavailableError, no cache poisoning; next request succeeds."""
    mock_client = MagicMock()
    # Providers fail
    mock_client.post = AsyncMock(side_effect=Exception("Connection refused to provider"))

    service = AIService()

    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError) as exc_info:
            await service.suggest_word_details("persist")
        assert "không khả dụng" in str(exc_info.value)

    # Verify no cache entry was stored for 'persist'
    assert len(ai_response_cache) == 0

    # Next request with working provider must succeed immediately
    valid_payload = {
        "term": "persist",
        "pos": "v",
        "ipa": "/pərˈsɪst/",
        "definition": "kiên trì, bền bỉ",
        "definitions": ["kiên trì, bền bỉ"],
        "example": "He persisted in his efforts.",
        "example_vi": "Anh ấy kiên trì trong nỗ lực của mình.",
        "examples": [{"en": "He persisted in his efforts.", "vi": "Anh ấy kiên trì trong nỗ lực của mình."}],
    }
    good_resp = MagicMock()
    good_resp.status_code = 200
    good_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(valid_payload)}}]
    }
    mock_client.post = AsyncMock(return_value=good_resp)

    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        result = await service.suggest_word_details("persist")

    assert result["term"] == "persist"
    assert result["definition"] == "kiên trì, bền bỉ"
    assert len(ai_response_cache) == 1


@pytest.mark.asyncio
async def test_b22_malformed_json_raises_unavailable_no_cache():
    """Malformed provider response raises AIServiceUnavailableError, never fabricates fake definitions."""
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": "Sorry, I am an AI and cannot help with that."}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError) as exc_info:
            await service.suggest_word_details("broken")
        assert "không đúng định dạng" in str(exc_info.value)

    assert len(ai_response_cache) == 0


@pytest.mark.asyncio
async def test_b22_empty_semantic_payload_raises_unavailable():
    """Valid JSON structure but empty definition raises AIServiceUnavailableError, no fake 'nghĩa của X'."""
    empty_payload = {
        "term": "emptyword",
        "definition": "",
        "definitions": [],
        "example": "",
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(empty_payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError) as exc_info:
            await service.suggest_word_details("emptyword")
        assert "không trả về định nghĩa hợp lệ" in str(exc_info.value)

    assert len(ai_response_cache) == 0


@pytest.mark.asyncio
async def test_b22_valid_hit_skips_network():
    """Valid response is cached and second call hits cache without network I/O."""
    valid_payload = {
        "term": "cachetest",
        "pos": "n",
        "definition": "thử nghiệm bộ nhớ đệm",
        "definitions": ["thử nghiệm bộ nhớ đệm"],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(valid_payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        first = await service.suggest_word_details("cachetest")
        assert mock_client.post.call_count == 1

        # Second call
        second = await service.suggest_word_details("cachetest")
        # Network post must NOT have been called again
        assert mock_client.post.call_count == 1
        assert first == second


@pytest.mark.asyncio
async def test_b22_no_fake_ipa_for_unknown_word():
    """When word has no IPA from AI and is unknown in local phonetics, never fabricate /word/."""
    valid_payload = {
        "term": "xyzfakeunkword123",
        "definition": "từ giả định nghĩa",
        "definitions": ["từ giả định nghĩa"],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(valid_payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        result = await service.suggest_word_details("xyzfakeunkword123")

    assert result["ipa"] == ""
    assert result["ipa"] != "/xyzfakeunkword123/"
    assert result["pos"] == ""
    assert result["example"] == ""
    assert result["example_vi"] == ""
    assert result["examples"] == []


@pytest.mark.asyncio
async def test_b22_valid_word_uses_local_ipa_if_omitted_by_ai():
    """When word is a known English word ('dog') and AI omits IPA, actual local phonetics is used."""
    valid_payload = {
        "term": "dog",
        "definition": "con chó",
        "definitions": ["con chó"],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(valid_payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        result = await service.suggest_word_details("dog")

    assert len(result["ipa"]) > 0
    assert result["ipa"] != "/dog/"


# =====================================================================
# B44: Error handling and secret sanitation tests
# =====================================================================


def test_b44_scrape_quizlet_internal_exception_sanitized(auth_headers, monkeypatch):
    """Unexpected exception with internal database/host details is sanitized to generic Vietnamese 500."""
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")
    secret_leak = "postgres://admin:SUPER_SECRET_DB_PASS@internal.cluster.local:5432/main"
    with patch("routes.import_routes.import_queue_manager.enqueue", side_effect=RuntimeError(f"Connection error {secret_leak}")):
        resp = client.post("/api/scrape-quizlet", json={"url": "https://quizlet.com/12345/test-set/"}, headers=auth_headers)

    assert resp.status_code == 500
    assert "SUPER_SECRET_DB_PASS" not in resp.text
    assert "internal.cluster.local" not in resp.text
    assert "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_enqueue_quizlet_internal_exception_sanitized(auth_headers, monkeypatch):
    """Unexpected exception in enqueue_quizlet_import does not leak secrets."""
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")
    secret_leak = "redis://:SECRET_TOKEN_XYZ@192.168.1.99:6379/0"
    with patch("routes.import_routes.import_queue_manager.enqueue", side_effect=Exception(f"Redis pool error {secret_leak}")):
        resp = client.post("/api/import-quizlet/enqueue", json={"url": "https://quizlet.com/12345/test-set/"}, headers=auth_headers)

    assert resp.status_code == 500
    assert "SECRET_TOKEN_XYZ" not in resp.text
    assert "192.168.1.99" not in resp.text
    assert "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_parse_google_sheet_internal_exception_sanitized(auth_headers):
    """Unexpected exception in parse_google_sheet does not leak GCP secrets."""
    secret_leak = "GoogleAuthError(credentials_json='{\"private_key\": \"SECRET_KEY_ABC123\"}')"
    with patch("routes.import_routes.parse_google_sheet_url", side_effect=Exception(secret_leak)):
        resp = client.post("/api/parse-google-sheet", json={"url": "https://docs.google.com/spreadsheets/d/abc12345/edit"}, headers=auth_headers)

    assert resp.status_code == 500
    assert "SECRET_KEY_ABC123" not in resp.text
    assert "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_import_routes_preserve_value_error_and_http_exception(auth_headers, monkeypatch):
    """Locally controlled ValueError messages are preserved as 400; HTTPException statuses preserved."""
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")
    # ValueError -> 400
    with patch("routes.import_routes.import_queue_manager.enqueue", side_effect=ValueError("Đường dẫn không hợp lệ")):
        resp = client.post("/api/scrape-quizlet", json={"url": "https://quizlet.com/12345/test-set/"}, headers=auth_headers)
    assert resp.status_code == 400
    assert resp.json().get("detail") == "Đường dẫn không hợp lệ"

    # HTTPException -> preserved
    with patch("routes.import_routes.import_queue_manager.enqueue", side_effect=HTTPException(status_code=403, detail="Chưa có quyền")):
        resp = client.post("/api/scrape-quizlet", json={"url": "https://quizlet.com/12345/test-set/"}, headers=auth_headers)
    assert resp.status_code == 403
    assert resp.json().get("detail") == "Chưa có quyền"


def test_b44_ai_suggest_route_sanitizes_unexpected_exception(auth_headers):
    """Unexpected exception in suggest route is sanitized to generic 500 and hides internal secrets."""
    secret_leak = "OpenAIClientError: API_KEY=sk-zen-super-secret-key-123456"
    with patch("routes.ai_routes.ai_service.suggest_word_details", side_effect=ValueError(secret_leak)):
        resp = client.post("/api/ai/suggest", json={"word": "test"}, headers=auth_headers)

    assert resp.status_code == 500
    assert "sk-zen-super-secret" not in resp.text
    assert "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_ai_suggest_route_handles_unavailable_as_503(auth_headers):
    """AIServiceUnavailableError in suggest route returns 503 Service Unavailable."""
    with patch("routes.ai_routes.ai_service.suggest_word_details", side_effect=AIServiceUnavailableError("Groq timeout")):
        resp = client.post("/api/ai/suggest", json={"word": "test"}, headers=auth_headers)

    assert resp.status_code == 503
    assert "Dịch vụ AI hiện không khả dụng. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_ai_suggest_route_validates_whitespace_before_service(auth_headers):
    """Whitespace-only word rejected at route before calling service."""
    with patch("routes.ai_routes.ai_service.suggest_word_details") as mock_suggest:
        resp = client.post("/api/ai/suggest", json={"word": "    \t  "}, headers=auth_headers)

    assert resp.status_code == 400
    assert "Từ vựng không được để trống." in resp.json().get("detail", "")
    assert mock_suggest.call_count == 0


# =====================================================================
# AI review followup (Issue 13 / F1) regression tests
# =====================================================================


@pytest.mark.asyncio
@pytest.mark.parametrize("invalid_def", [
    {"vi": "nghĩa object"},
    ["nghĩa 1", "nghĩa 2"],
    12345,
    12.34,
    True,
    False,
])
async def test_f1_non_string_definition_rejected_no_poison_cache(invalid_def):
    """Non-string definition (dict, list, int, float, bool) raises 503 and is never cached."""
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps({"term": "testword", "definition": invalid_def})}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError) as exc_info:
            await service.suggest_word_details("testword")
        assert "không trả về định nghĩa hợp lệ" in str(exc_info.value)

    assert len(ai_response_cache) == 0


@pytest.mark.asyncio
async def test_f1_malformed_definitions_array_rejected_no_poison_cache():
    """Malformed definitions array with objects/numbers/bools/whitespace is rejected and not cached."""
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{
            "message": {
                "content": json.dumps({
                    "term": "testword",
                    "definition": "",
                    "definitions": [{"vi": "nested"}, 99, True, False, ["list"], "   "],
                })
            }
        }]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError) as exc_info:
            await service.suggest_word_details("testword")
        assert "không trả về định nghĩa hợp lệ" in str(exc_info.value)

    assert len(ai_response_cache) == 0


@pytest.mark.asyncio
async def test_f1_malformed_definition_falls_back_to_valid_alternate_definitions():
    """Non-string primary definition falls back to valid string in definitions list."""
    payload = {
        "term": "fallbackword",
        "definition": {"invalid": "object"},
        "definitions": [123, "định nghĩa dự phòng hợp lệ", True],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        res = await service.suggest_word_details("fallbackword")

    assert res["definition"] == "định nghĩa dự phòng hợp lệ"
    assert res["definitions"] == ["định nghĩa dự phòng hợp lệ"]
    assert len(ai_response_cache) == 1


@pytest.mark.asyncio
async def test_f1_second_valid_response_retried_after_malformed_not_poisoned():
    """After a malformed response fails, a second valid response is retried and cached cleanly."""
    mock_client = MagicMock()
    bad_resp = MagicMock()
    bad_resp.status_code = 200
    bad_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps({"definition": {"not": "a string"}})}}]
    }
    mock_client.post = AsyncMock(return_value=bad_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        with pytest.raises(AIServiceUnavailableError):
            await service.suggest_word_details("retryword")
    assert len(ai_response_cache) == 0

    good_resp = MagicMock()
    good_resp.status_code = 200
    good_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps({"definition": "nghĩa hợp lệ", "definitions": ["nghĩa hợp lệ"]})}}]
    }
    mock_client.post = AsyncMock(return_value=good_resp)

    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        res = await service.suggest_word_details("retryword")

    assert res["definition"] == "nghĩa hợp lệ"
    assert len(ai_response_cache) == 1


@pytest.mark.asyncio
async def test_f1_non_string_optional_fields_sanitized():
    """Non-string optional fields (term/pos/ipa/examples) fall back to safe defaults without crashing."""
    payload = {
        "term": {"nested": "term"},
        "pos": 100,
        "ipa": False,
        "definition": "nghĩa chính",
        "example": ["not", "string"],
        "example_vi": True,
        "examples": [
            {"en": "Valid example.", "vi": 456},
            {"en": ["invalid"], "vi": "bad"},
            "raw string in examples",
        ],
    }
    fake_resp = MagicMock()
    fake_resp.status_code = 200
    fake_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps(payload)}}]
    }
    mock_client = MagicMock()
    mock_client.post = AsyncMock(return_value=fake_resp)

    service = AIService()
    with patch("services.ai_service.get_shared_http_client", return_value=mock_client):
        res = await service.suggest_word_details("cleanterm")

    assert res["term"] == "cleanterm"
    assert res["pos"] == ""
    assert res["ipa"] == ""
    assert res["definition"] == "nghĩa chính"
    assert res["example"] == ""
    assert res["example_vi"] == ""
    assert res["examples"] == [{"en": "Valid example.", "vi": ""}]
