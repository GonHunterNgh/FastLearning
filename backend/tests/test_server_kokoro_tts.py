import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from services import server_kokoro_tts as sk

client = TestClient(app)


def test_kokoro_voice_and_emotion_normalization():
    assert sk.is_kokoro_voice("af_bella") is True
    assert sk.is_kokoro_voice("af_heart") is True
    assert sk.is_kokoro_voice("bf_emma") is True
    assert sk.is_kokoro_voice("us-female") is True
    assert sk.is_kokoro_voice("us-female-alt") is True
    assert sk.is_kokoro_voice("uk-female") is True
    assert sk.is_kokoro_voice("en-GB-SoniaNeural") is False

    assert sk.normalize_kokoro_voice("us-female") == "af_heart"
    assert sk.normalize_kokoro_voice("us-female-alt") == "af_bella"
    assert sk.normalize_kokoro_voice("uk-female") == "bf_emma"
    assert sk.normalize_kokoro_voice("unknown") == "af_heart"
    assert sk.normalize_kokoro_emotion("energetic") == "energetic"
    assert sk.normalize_kokoro_emotion("bad") == "articulate"
    assert sk.kokoro_lang_for_voice("af_bella") == "en-us"
    assert sk.kokoro_lang_for_voice("us-female") == "en-us"
    assert sk.kokoro_lang_for_voice("bf_emma") == "en-gb"
    assert sk.kokoro_lang_for_voice("uk-female") == "en-gb"

    assert sk.azure_fallback_voice_for("uk-female") == "en-GB-SoniaNeural"
    assert sk.azure_fallback_voice_for("bf_emma") == "en-GB-SoniaNeural"
    assert sk.azure_fallback_voice_for("en-GB-SoniaNeural") == "en-GB-SoniaNeural"
    assert sk.azure_fallback_voice_for("us-female") == "en-US-JennyNeural"
    assert sk.azure_fallback_voice_for("us-female-alt") == "en-US-JennyNeural"
    assert sk.azure_fallback_voice_for("af_bella") == "en-US-JennyNeural"
    assert sk.azure_fallback_voice_for("en-US-JennyNeural") == "en-US-JennyNeural"


def test_kokoro_cache_key_deterministic_and_alias_parity():
    k1 = sk.kokoro_cache_key("resilient", "af_heart", "articulate")
    k2 = sk.kokoro_cache_key("resilient", "us-female", "articulate")
    k3 = sk.kokoro_cache_key("resilient", "bf_emma", "articulate")
    k4 = sk.kokoro_cache_key("resilient", "uk-female", "articulate")
    k5 = sk.kokoro_cache_key("resilient", "af_heart", "energetic")
    k6 = sk.kokoro_cache_key("resilient", "af_heart", "articulate", resolved_ipa="rɪˈzɪljənt")
    assert k1 == k2
    assert k3 == k4
    assert k1 != k3
    assert k1 != k5
    assert k1 != k6


def test_tts_capabilities_endpoint_removed():
    resp = client.get("/api/tts/capabilities")
    assert resp.status_code == 404


def test_tts_endpoint_hides_engine_and_caches(monkeypatch, tmp_path):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr("config.AUDIO_CACHE_DIR", tmp_path)
    fake_mp3 = b"ID3" + b"\x00" * 512

    with patch("routes.tts_routes.synthesize_via_server_kokoro", new=AsyncMock(return_value=fake_mp3)) as mock_synth:
        r1 = client.post("/api/tts", json={"text": "resilient", "voice": "us-female", "emotion": "articulate"})
        assert r1.status_code == 200
        assert r1.headers.get("content-type", "").startswith("audio/mpeg")
        assert "x-tts-engine" not in {k.lower() for k in r1.headers}
        assert "kokoro" not in str(r1.headers).lower()
        assert r1.headers.get("X-Audio-Cached") == "false"
        assert r1.content == fake_mp3
        assert mock_synth.await_count == 1

        # Second request must hit disk cache directly (0 calls to microservice)
        r2 = client.post("/api/tts", json={"text": "resilient", "voice": "us-female", "emotion": "articulate"})
        assert r2.status_code == 200
        assert r2.headers.get("content-type", "").startswith("audio/mpeg")
        assert "x-tts-engine" not in {k.lower() for k in r2.headers}
        assert "kokoro" not in str(r2.headers).lower()
        assert r2.headers.get("X-Audio-Cached") == "true"
        assert mock_synth.await_count == 1


def test_tts_prefetch_returns_studio_engine_without_kokoro(auth_user, monkeypatch, tmp_path):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr("config.AUDIO_CACHE_DIR", tmp_path)
    fake_mp3 = b"ID3" + b"\x00" * 512

    with patch("routes.tts_routes.synthesize_via_server_kokoro", new=AsyncMock(return_value=fake_mp3)):
        resp = client.post(
            "/api/tts/prefetch",
            headers={"Authorization": f"Bearer {auth_user['token']}"},
            json={"words": ["resilient"], "voice": "us-female", "emotion": "articulate"},
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["engine"] == "studio"
    assert "kokoro" not in resp.text.lower()
    assert "kokoro" not in str(resp.headers).lower()


def test_tts_kokoro_passes_resolved_ipa_for_lemma(monkeypatch, tmp_path):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr("config.AUDIO_CACHE_DIR", tmp_path)
    fake_mp3 = b"ID3" + b"\x00" * 512

    with (
        patch("routes.tts_routes._resolve_server_ipa", return_value="riːd") as mock_ipa,
        patch("routes.tts_routes.synthesize_via_server_kokoro", new=AsyncMock(return_value=fake_mp3)) as mock_synth,
    ):
        resp = client.post(
            "/api/tts",
            json={"text": "read", "voice": "us-female", "emotion": "articulate", "lemma_id": "read_v"},
        )
    assert resp.status_code == 200
    assert mock_ipa.call_count == 1
    mock_synth.assert_awaited_once_with(
        "read", voice="af_heart", emotion="articulate", resolved_ipa="riːd"
    )


def test_resolve_server_ipa_selects_us_or_uk_for_kokoro_voices():
    from types import SimpleNamespace

    from routes.tts_routes import _resolve_server_ipa

    fake_row = SimpleNamespace(word="schedule", ipa="/ˈʃedjuːl/", ipa_us="/ˈskedʒuːl/")

    class _FakeDB:
        def query(self, _model):
            return self

        def filter(self, *_args, **_kwargs):
            return self

        def first(self):
            return fake_row

    db = _FakeDB()
    assert _resolve_server_ipa(db, "schedule_n", "schedule", "af_heart") == "ˈskedʒuːl"
    assert _resolve_server_ipa(db, "schedule_n", "schedule", "us-female") == "ˈskedʒuːl"
    assert _resolve_server_ipa(db, "schedule_n", "schedule", "bf_emma") == "ˈʃedjuːl"
    assert _resolve_server_ipa(db, "schedule_n", "other", "af_heart") is None


def test_tts_kokoro_db_ipa_error_falls_back_to_text_200(monkeypatch, tmp_path):
    monkeypatch.setattr("config.KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr("config.AUDIO_CACHE_DIR", tmp_path)
    fake_mp3 = b"ID3" + b"\x00" * 512

    with (
        patch("routes.tts_routes._resolve_server_ipa", side_effect=RuntimeError("db down")),
        patch("routes.tts_routes.synthesize_via_server_kokoro", new=AsyncMock(return_value=fake_mp3)) as mock_synth,
    ):
        resp = client.post(
            "/api/tts",
            json={"text": "read", "voice": "us-female", "emotion": "articulate", "lemma_id": "read_v"},
        )
    assert resp.status_code == 200
    mock_synth.assert_awaited_once_with(
        "read", voice="af_heart", emotion="articulate", resolved_ipa=None
    )
