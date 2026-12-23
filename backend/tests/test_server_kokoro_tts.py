import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from services import server_kokoro_tts as sk

client = TestClient(app)


def test_kokoro_voice_and_emotion_normalization():
    assert sk.is_kokoro_voice("af_bella") is True
    assert sk.is_kokoro_voice("af_heart") is True
    assert sk.is_kokoro_voice("bf_emma") is True
    assert sk.is_kokoro_voice("en-GB-SoniaNeural") is False

    assert sk.normalize_kokoro_voice("unknown") == "af_bella"
    assert sk.normalize_kokoro_emotion("energetic") == "energetic"
    assert sk.normalize_kokoro_emotion("bad") == "articulate"
    assert sk.kokoro_lang_for_voice("af_bella") == "en-us"
    assert sk.kokoro_lang_for_voice("bf_emma") == "en-gb"


def test_kokoro_cache_key_deterministic_and_distinct():
    k1 = sk.kokoro_cache_key("resilient", "af_bella", "articulate")
    k2 = sk.kokoro_cache_key("resilient", "af_bella", "articulate")
    k3 = sk.kokoro_cache_key("resilient", "bf_emma", "articulate")
    k4 = sk.kokoro_cache_key("resilient", "af_bella", "energetic")
    assert k1 == k2
    assert k1 != k3
    assert k1 != k4


def test_tts_capabilities_endpoint(monkeypatch):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    with patch("routes.tts_routes.check_server_kokoro_health", new=AsyncMock(return_value=True)):
        resp = client.get("/api/tts/capabilities")
    assert resp.status_code == 200
    data = resp.json()
    assert data["server_kokoro_enabled"] is True
    assert data["server_kokoro_healthy"] is True
    assert data["default_voice"] == "af_bella"
    assert any(v["id"] == "af_bella" for v in data["voices"])
    assert any(v["id"] == "af_heart" for v in data["voices"])


def test_tts_endpoint_uses_server_kokoro_and_caches(monkeypatch, tmp_path):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr("config.AUDIO_CACHE_DIR", tmp_path)
    fake_mp3 = b"ID3" + b"\x00" * 512

    with patch("routes.tts_routes.synthesize_via_server_kokoro", new=AsyncMock(return_value=fake_mp3)) as mock_synth:
        r1 = client.post("/api/tts", json={"text": "resilient", "voice": "af_bella", "emotion": "articulate"})
        assert r1.status_code == 200
        assert r1.headers.get("X-TTS-Engine") == "server-kokoro"
        assert r1.headers.get("X-Audio-Cached") == "false"
        assert r1.content == fake_mp3
        assert mock_synth.await_count == 1

        # Second request must hit disk cache directly (0 calls to microservice)
        r2 = client.post("/api/tts", json={"text": "resilient", "voice": "af_bella", "emotion": "articulate"})
        assert r2.status_code == 200
        assert r2.headers.get("X-TTS-Engine") == "server-kokoro"
        assert r2.headers.get("X-Audio-Cached") == "true"
        assert mock_synth.await_count == 1
