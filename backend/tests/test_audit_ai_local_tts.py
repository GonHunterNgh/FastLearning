import asyncio
import concurrent.futures
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from fastapi import HTTPException
from main import app
from services.ai_service import AIService, AIServiceUnavailableError, ai_response_cache
from services.local_tts_service import LocalTTSService
from services.tts_service import clean_text_for_tts, normalize_for_cache
from auth import create_access_token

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


def test_b44_scrape_quizlet_internal_exception_sanitized(auth_headers):
    """Unexpected exception with internal database/host details is sanitized to generic Vietnamese 500."""
    secret_leak = "postgres://admin:SUPER_SECRET_DB_PASS@internal.cluster.local:5432/main"
    with patch("routes.import_routes.import_queue_manager.enqueue", side_effect=RuntimeError(f"Connection error {secret_leak}")):
        resp = client.post("/api/scrape-quizlet", json={"url": "https://quizlet.com/12345/test-set/"}, headers=auth_headers)

    assert resp.status_code == 500
    assert "SUPER_SECRET_DB_PASS" not in resp.text
    assert "internal.cluster.local" not in resp.text
    assert "Lỗi máy chủ nội bộ. Vui lòng thử lại sau." in resp.json().get("detail", "")


def test_b44_enqueue_quizlet_internal_exception_sanitized(auth_headers):
    """Unexpected exception in enqueue_quizlet_import does not leak secrets."""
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


def test_b44_import_routes_preserve_value_error_and_http_exception(auth_headers):
    """Locally controlled ValueError messages are preserved as 400; HTTPException statuses preserved."""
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
# B33 & B59: Local TTS async cache, SSML pitch/rate, and atomic write tests
# =====================================================================


@pytest.mark.asyncio
async def test_b33_cached_async_path_without_model_import(tmp_path):
    """Existing cached file is returned via asyncio.to_thread without importing or loading model."""
    service = LocalTTSService(cache_dir=tmp_path)
    clean = clean_text_for_tts("hello")
    key = normalize_for_cache(f"{clean}_0%_0%", "en-GB-SoniaNeural")
    cache_file = tmp_path / f"{key}.mp3"
    fake_audio_bytes = b"ID3fake-mp3-audio-cached-bytes"
    cache_file.write_bytes(fake_audio_bytes)

    # If _load_model is invoked, raise error
    with patch("services.local_tts_service._load_model", side_effect=AssertionError("Should not load model on cache hit")):
        data, hit = await service.synthesize_speech("hello")

    assert hit is True
    assert data == fake_audio_bytes


@pytest.mark.asyncio
async def test_b59_rejects_unsupported_non_neutral_pitch(tmp_path):
    """Non-neutral pitch is rejected with ValueError before synthesis; no false cache entry."""
    service = LocalTTSService(cache_dir=tmp_path)

    with pytest.raises(ValueError) as exc_info:
        await service.synthesize_speech("hello", pitch="+15%")

    assert "Local TTS không hỗ trợ điều chỉnh pitch" in str(exc_info.value)
    # Cache directory should be empty (no false cache entry created)
    assert len(list(tmp_path.glob("*.mp3"))) == 0


@pytest.mark.asyncio
async def test_b59_rejects_unsupported_non_neutral_rate_on_mlx(tmp_path):
    """MLX backend does not support speed/rate; non-neutral rate is rejected; no false cache entry."""
    service = LocalTTSService(cache_dir=tmp_path)

    mock_model = MagicMock()
    with patch("services.local_tts_service._load_model", return_value=(mock_model, "mlx")):
        with pytest.raises(ValueError) as exc_info:
            await service.synthesize_speech("hello", rate="+15%")

    assert "Local TTS backend MLX không hỗ trợ điều chỉnh tốc độ đọc" in str(exc_info.value)
    assert len(list(tmp_path.glob("*.mp3"))) == 0


@pytest.mark.asyncio
async def test_b59_torch_backend_passes_speed_param(tmp_path):
    """Torch backend supports rate; converts to speed param and synthesizes."""
    service = LocalTTSService(cache_dir=tmp_path)
    mock_model = MagicMock()
    mock_model.sampling_rate = 24000
    mock_model.generate.return_value = [b"fake_audio_tensor"]

    def fake_sf_write(file, audio, samplerate, format, bitrate_mode):
        Path(file).write_bytes(b"ID3torch-generated-mp3")

    mock_sf = MagicMock()
    mock_sf.write.side_effect = fake_sf_write

    with patch("services.local_tts_service._load_model", return_value=(mock_model, "torch")), \
         patch.dict(sys.modules, {"soundfile": mock_sf}):
        data, hit = await service.synthesize_speech("hello", rate="+20%")

    assert hit is False
    assert data == b"ID3torch-generated-mp3"
    # Verify speed was passed to model.generate
    kwargs = mock_model.generate.call_args[1]
    assert kwargs.get("speed") == pytest.approx(1.2)


def test_b59_concurrent_writes_same_key_no_collision_or_dangling_tmp(tmp_path):
    """Two concurrent threads synthesizing same key produce valid bytes and zero dangling .tmp files."""
    service = LocalTTSService(cache_dir=tmp_path)
    mock_model = MagicMock()
    mock_model.sampling_rate = 24000
    mock_model.generate.return_value = [b"fake_audio_tensor"]

    def fake_sf_write(file, audio, samplerate, format, bitrate_mode):
        import time
        time.sleep(0.01)
        Path(file).write_bytes(b"ID3concurrent-valid-mp3")

    mock_sf = MagicMock()
    mock_sf.write.side_effect = fake_sf_write

    def run_synth():
        return asyncio.run(service.synthesize_speech("concurrent_test"))

    with patch("services.local_tts_service._load_model", return_value=(mock_model, "torch")), \
         patch.dict(sys.modules, {"soundfile": mock_sf}):
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            f1 = executor.submit(run_synth)
            f2 = executor.submit(run_synth)
            r1 = f1.result()
            r2 = f2.result()

    assert r1[0] == b"ID3concurrent-valid-mp3"
    assert r2[0] == b"ID3concurrent-valid-mp3"
    # Ensure no dangling .tmp files exist in cache_dir
    dangling_tmps = list(tmp_path.glob("*.tmp"))
    assert dangling_tmps == []


@pytest.mark.asyncio
async def test_b59_failed_synth_cleans_up_own_temp_file(tmp_path):
    """If soundfile.write fails, the created unique temp file is unlinked in finally block."""
    service = LocalTTSService(cache_dir=tmp_path)
    mock_model = MagicMock()
    mock_model.sampling_rate = 24000
    mock_model.generate.return_value = [b"fake_audio_tensor"]

    def failing_sf_write(file, audio, samplerate, format, bitrate_mode):
        # Create a partial file then crash
        Path(file).write_bytes(b"partial-corrupted")
        raise IOError("Disk write simulation error")

    mock_sf = MagicMock()
    mock_sf.write.side_effect = failing_sf_write

    with patch("services.local_tts_service._load_model", return_value=(mock_model, "torch")), \
         patch.dict(sys.modules, {"soundfile": mock_sf}):
        with pytest.raises(IOError) as exc_info:
            await service.synthesize_speech("failing_audio")
        assert "Disk write simulation error" in str(exc_info.value)

    # Ensure no dangling .tmp files exist
    dangling_tmps = list(tmp_path.glob("*.tmp"))
    assert dangling_tmps == []
    assert len(list(tmp_path.glob("*.mp3"))) == 0


# =====================================================================
# AI review followup (Issue 13 / F1, F2, F3) regression tests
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


@pytest.mark.asyncio
async def test_f2_preexisting_wrong_nonneutral_pitch_not_served_from_cache(tmp_path):
    """Pre-existing cache file with pitch!=0% is not served; ValueError raised; file preserved."""
    service = LocalTTSService(cache_dir=tmp_path)
    clean = clean_text_for_tts("hello")
    key = normalize_for_cache(f"{clean}_0%_+15%", "en-GB-SoniaNeural")
    cache_file = tmp_path / f"{key}.mp3"
    fake_audio = b"ID3legacy-wrong-pitch-audio"
    cache_file.write_bytes(fake_audio)

    assert service.get_cached_file("hello", pitch="+15%") is None

    with pytest.raises(ValueError) as exc_info:
        await service.synthesize_speech("hello", pitch="+15%")
    assert "Local TTS không hỗ trợ điều chỉnh pitch" in str(exc_info.value)
    assert cache_file.exists()
    assert cache_file.read_bytes() == fake_audio


@pytest.mark.asyncio
async def test_f2_preexisting_wrong_nonneutral_rate_on_mlx_not_served_from_cache(tmp_path):
    """Pre-existing cache file with rate!=0% on MLX backend is not served; file preserved."""
    service = LocalTTSService(cache_dir=tmp_path)
    clean = clean_text_for_tts("hello")
    key = normalize_for_cache(f"{clean}_+15%_0%", "en-GB-SoniaNeural")
    cache_file = tmp_path / f"{key}.mp3"
    fake_audio = b"ID3legacy-wrong-rate-audio"
    cache_file.write_bytes(fake_audio)

    with patch("services.local_tts_service._model_kind", "mlx"):
        assert service.get_cached_file("hello", rate="+15%") is None

    mock_model = MagicMock()
    with patch("services.local_tts_service._load_model", return_value=(mock_model, "mlx")):
        with pytest.raises(ValueError) as exc_info:
            await service.synthesize_speech("hello", rate="+15%")
        assert "Local TTS backend MLX không hỗ trợ điều chỉnh tốc độ đọc" in str(exc_info.value)

    assert cache_file.exists()
    assert cache_file.read_bytes() == fake_audio


@pytest.mark.asyncio
async def test_f2_preexisting_nonneutral_rate_on_torch_served_from_cache(tmp_path):
    """Pre-existing cache file with rate!=0% on torch backend is served."""
    service = LocalTTSService(cache_dir=tmp_path)
    clean = clean_text_for_tts("hello")
    key = normalize_for_cache(f"{clean}_+20%_0%", "en-GB-SoniaNeural")
    cache_file = tmp_path / f"{key}.mp3"
    fake_audio = b"ID3torch-cached-rate-audio"
    cache_file.write_bytes(fake_audio)

    with patch("services.local_tts_service._model_kind", "torch"):
        cached_p = service.get_cached_file("hello", rate="+20%")
        assert cached_p == cache_file

    mock_model = MagicMock()
    with patch("services.local_tts_service._load_model", return_value=(mock_model, "torch")):
        data, hit = await service.synthesize_speech("hello", rate="+20%")

    assert hit is True
    assert data == fake_audio


@pytest.mark.asyncio
async def test_f3_generated_mp3_file_mode_0644(tmp_path):
    """Newly generated MP3 temp file is chmod 0644 before atomic replace for Nginx readability."""
    service = LocalTTSService(cache_dir=tmp_path)
    mock_model = MagicMock()
    mock_model.sampling_rate = 24000
    mock_model.generate.return_value = [b"fake_audio_tensor"]

    def fake_sf_write(file, audio, samplerate, format, bitrate_mode):
        Path(file).write_bytes(b"ID3generated-mp3-bytes")

    mock_sf = MagicMock()
    mock_sf.write.side_effect = fake_sf_write

    with patch("services.local_tts_service._load_model", return_value=(mock_model, "torch")), \
         patch.dict(sys.modules, {"soundfile": mock_sf}):
        data, hit = await service.synthesize_speech("permtest")

    assert hit is False
    assert data == b"ID3generated-mp3-bytes"

    mp3_files = list(tmp_path.glob("*.mp3"))
    assert len(mp3_files) == 1
    mode = mp3_files[0].stat().st_mode & 0o777
    assert mode == 0o644
