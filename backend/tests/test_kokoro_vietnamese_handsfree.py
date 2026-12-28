from contextlib import closing
from pathlib import Path

import config
import pytest
from fastapi.testclient import TestClient
from main import app
from routes import tts_routes
from services.server_kokoro_tts import (
    DEFAULT_KOKORO_VI_VOICE,
    azure_fallback_voice_for,
    is_kokoro_vi_voice,
    is_kokoro_voice,
    kokoro_lang_for_voice,
    normalize_kokoro_voice,
)


def test_kokoro_vi_voice_helpers():
    assert is_kokoro_vi_voice("vi-female") is True
    assert is_kokoro_vi_voice("diem_trinh") is True
    assert is_kokoro_vi_voice("af_bella") is False
    assert is_kokoro_voice("vi-female") is True
    assert normalize_kokoro_voice("vi-female") == DEFAULT_KOKORO_VI_VOICE
    assert kokoro_lang_for_voice("vi-female") == "vi"
    assert kokoro_lang_for_voice("af_bella") == "en-us"
    assert azure_fallback_voice_for("vi-female") == "vi-VN-HoaiMyNeural"


def test_vi_tts_rejected_outside_hands_free():
    with closing(TestClient(app)) as client:
        for v in ("vi-female", "VI-FEMALE", "DIEM_TRINH"):
            res = client.post("/api/tts", json={"text": "hành trình, chuyến đi", "voice": v})
            assert res.status_code == 400
            assert "Nghe rảnh tay" in res.json()["detail"]


def test_vi_tts_hands_free_synthesizes_and_caches(monkeypatch, tmp_path: Path):
    calls = []
    fake_mp3 = b"ID3" + b"\x00" * 512

    async def fake_synth(cleaned_text, voice="af_bella", emotion="articulate", resolved_ipa=None):
        calls.append((cleaned_text, voice, emotion))
        return fake_mp3

    monkeypatch.setattr(config, "KOKORO_TTS_URL", "http://127.0.0.1:8880")
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes, "synthesize_via_server_kokoro", fake_synth)

    payload = {
        "text": "hành trình, chuyến đi",
        "voice": "vi-female",
        "emotion": "natural",
        "purpose": "hands_free_meaning",
    }
    with closing(TestClient(app)) as client:
        res1 = client.post("/api/tts", json=payload)
        assert res1.status_code == 200
        assert res1.headers["content-type"].startswith("audio/mpeg")
        assert res1.content == fake_mp3
        assert len(calls) == 1
        assert calls[0][1] == DEFAULT_KOKORO_VI_VOICE
        assert calls[0][2] == "natural"

        # Second call MUST hit disk cache without re-invoking Kokoro
        res2 = client.post("/api/tts", json=payload)
        assert res2.status_code == 200
        assert res2.content == fake_mp3
        assert len(calls) == 1
