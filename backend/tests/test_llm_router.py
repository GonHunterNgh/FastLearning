import pytest
import time
from pathlib import Path
import sys

# Ensure backend directory is in sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.llm_router import LLMRouter

def test_llm_router_key_rotation():
    router = LLMRouter(groq_keys=["key1", "key2", "key3"])
    k1 = router.get_next_groq_key()
    k2 = router.get_next_groq_key()
    k3 = router.get_next_groq_key()
    k4 = router.get_next_groq_key()
    assert [k1, k2, k3, k4] == ["key1", "key2", "key3", "key1"]

def test_llm_router_cooldown_on_429():
    router = LLMRouter(groq_keys=["key1", "key2"])
    router.mark_key_cooldown("key1", cooldown_seconds=10)
    assert router.get_next_groq_key() == "key2"
    assert router.get_next_groq_key() == "key2"

@pytest.mark.asyncio
async def test_llm_router_translate_google_fallback(monkeypatch):
    import httpx
    
    class MockResp:
        def __init__(self, data):
            self._data = data
            self.status_code = 200
        def json(self):
            return self._data
            
    async def mock_get(self, url, *args, **kwargs):
        if "translate.googleapis.com" in str(url):
            return MockResp([[["Kiến thức là sức mạnh.", "Knowledge is power.", None, None]]])
        return MockResp([])

    monkeypatch.setattr(httpx.AsyncClient, "get", mock_get)

    # With no groq keys, router directly falls back to Google Translate GTX endpoint
    router = LLMRouter(groq_keys=[])
    translated = await router.translate_text("Knowledge is power.", target_lang="vi")
    assert isinstance(translated, str)
    assert len(translated) > 0
    t_lower = translated.lower()
    assert "tri thức" in t_lower or "kiến thức" in t_lower or "sức mạnh" in t_lower

@pytest.mark.asyncio
async def test_llm_router_translate_empty_text():
    router = LLMRouter(groq_keys=[])
    assert await router.translate_text("") == ""
    assert await router.translate_text("   ") == ""

@pytest.mark.asyncio
async def test_llm_router_chat_completion_failover(monkeypatch):
    import httpx
    
    router = LLMRouter(groq_keys=["fake-groq-key"])
    
    # Mock httpx.AsyncClient.post:
    # First call (Groq) returns 429
    # Second call (Ollama) returns 200 with result
    calls = []
    
    class MockResponse:
        def __init__(self, status_code, data):
            self.status_code = status_code
            self._data = data
        def json(self):
            return self._data
            
    async def mock_post(self, url, *args, **kwargs):
        calls.append(url)
        if "groq.com" in str(url):
            return MockResponse(429, {"error": "Rate limit exceeded"})
        elif "ollama.com" in str(url):
            return MockResponse(200, {
                "choices": [{"message": {"content": "Ollama response success"}}]
            })
        return MockResponse(500, {})

    monkeypatch.setattr(httpx.AsyncClient, "post", mock_post)
    monkeypatch.setattr("config.OLLAMA_API_KEY", "test-ollama-key")
    
    res = await router.generate_chat_completion([{"role": "user", "content": "hi"}])
    assert res == "Ollama response success"
    assert any("groq.com" in str(c) for c in calls)
    assert any("ollama.com" in str(c) for c in calls)

