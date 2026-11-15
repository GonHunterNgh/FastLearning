import pytest
from pathlib import Path
import sys

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app
from auth import create_access_token
from services.ai_service import AIService
from services.image_service import search_contextual_images
from services.tts_service import validate_ssml_params, get_audio_cache_key

client = TestClient(app)

class TestDeepSecurityAudit:
    """Kiểm thử bảo mật chuyên sâu (Pen-testing edge cases)"""

    def test_ssrf_edge_cases(self):
        token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
        headers = {"Authorization": f"Bearer {token}"}
        # Biến thể URL tấn công SSRF nâng cao
        evil_urls = [
            "http://127.0.0.1:8000/api/health",
            "http://localhost:5173",
            "http://169.254.169.254/latest/meta-data/",
            "https://quizlet.com.attacker.com/set/123",
            "ftp://quizlet.com/123",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://sub.evilquizlet.com/set",
        ]
        for url in evil_urls:
            resp = client.post("/api/scrape-quizlet", json={"url": url}, headers=headers)
            assert resp.status_code == 400, f"URL {url} should be rejected with 400 but got {resp.status_code}"

    def test_ssml_injection_fuzzing(self):
        # Fuzzing các chuỗi XML phá vỡ cấu trúc SSML
        malicious_voices = [
            'en-US-Nova"><break time="10s"/>',
            "en-US-Nova' OR '1'='1",
            "en-US-Nova<script>alert(1)</script>",
            "en-US-Nova; drop table users;",
            "en-US-Nova\n\r",
        ]
        for v in malicious_voices:
            with pytest.raises(ValueError):
                validate_ssml_params(v, "0%", "0Hz")

        malicious_rates = ["+1000%", "-500%", "fast; rm -rf /", "<pitch absvalue='high'/>"]
        for r in malicious_rates:
            with pytest.raises(ValueError):
                validate_ssml_params("en-US-Nova", r, "0Hz")

    def test_cache_wipe_bounds(self):
        # Endpoint clean-cache đã bị xoá -> mọi giá trị ngày đều ra 404 hoặc 405
        for days in [-10, 0, -1, 366, 10000]:
            resp = client.post(f"/api/tts/clean-cache?days={days}")
            assert resp.status_code in (404, 405), f"Days {days} phải trả 404/405 vì endpoint đã bị xoá"

    def test_payload_overflow_guard(self):
        # Gửi payload văn bản vượt quá 500 ký tự vào TTS
        huge_text = "A" * 501
        resp = client.post("/api/tts", json={"text": huge_text})
        assert resp.status_code == 422


class TestDeepAIEngineAudit:
    """Kiểm thử độ bền bỉ của AI Suggestion & Image Search"""

    @pytest.mark.asyncio
    async def test_ai_suggest_compound_and_whitespace(self, monkeypatch):
        import json
        from unittest.mock import AsyncMock, MagicMock
        from services.ai_service import ai_response_cache
        ai_response_cache.clear()
        response = MagicMock(status_code=200)
        response.json.return_value = {"choices": [{"message": {"content": json.dumps({"term": "ice cream", "definition": "kem"})}}]}
        mock_client = MagicMock(post=AsyncMock(return_value=response))
        monkeypatch.setattr('services.ai_service.get_shared_http_client', lambda: mock_client)
        service = AIService()
        res = await service.suggest_word_details("  ice cream  ", groq_api_key='gsk-test-fixture')
        assert res is not None
        assert "term" in res
        assert "ice cream" in res["term"].lower()
        assert len(res["definition"]) > 0

    @pytest.mark.asyncio
    async def test_ai_suggest_gibberish_fallback(self, monkeypatch):
        from unittest.mock import AsyncMock, MagicMock
        from services.ai_service import AIServiceUnavailableError, ai_response_cache
        ai_response_cache.clear()
        mock_client = MagicMock(post=AsyncMock(side_effect=ConnectionError('Unavailable')))
        monkeypatch.setattr('services.ai_service.get_shared_http_client', lambda: mock_client)
        service = AIService()
        with pytest.raises(AIServiceUnavailableError):
            await service.suggest_word_details('zxcvbnmasdfghjkl', groq_api_key='gsk-test-fixture')
        assert len(ai_response_cache) == 0

    @pytest.mark.asyncio
    async def test_image_search_protocol_strictness(self):
        # Đảm bảo không bao giờ trả về http không an toàn hoặc data URI
        imgs = await search_contextual_images("architecture", max_results=4)
        for img in imgs:
            assert img.startswith("https://")
            assert not img.startswith("http://")
            assert not img.startswith("data:")
