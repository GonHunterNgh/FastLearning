from pathlib import Path
from unittest.mock import patch

import config
import pytest
from fastapi.testclient import TestClient
from main import app
from services.audio_serve import disk_path
from services.render_queue import cache_key_for
from services.tts_service import TTSService

client = TestClient(app)

@pytest.fixture
def test_audio_cache_file():
    """Tạo file cache audio giả lập để test serving"""
    service = TTSService()
    test_word = "test_x_accel_zero_cpu"
    key = cache_key_for(test_word, "en-GB-SoniaNeural", "0%", "0%", service._key_hash)
    cache_file = disk_path(Path(config.AUDIO_CACHE_DIR), key)
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    cache_file.write_bytes(b"FAKE_MP3_DATA_FOR_TESTING_12345")
    yield test_word, cache_file
    if cache_file.exists():
        cache_file.unlink()

def test_audio_serving_standard_fileresponse(test_audio_cache_file):
    """Khi không bật X-Accel, endpoint /api/tts phục vụ file bình thường qua FileResponse"""
    word, _cache_file = test_audio_cache_file
    with patch.object(config, "ENABLE_X_ACCEL_REDIRECT", False):
        res = client.post("/api/tts", json={"text": word, "voice": "en-GB-SoniaNeural"})
        assert res.status_code == 200
        assert res.headers.get("X-Audio-Cached") == "true"
        assert "X-Accel-Redirect" not in res.headers
        assert res.content == b"FAKE_MP3_DATA_FOR_TESTING_12345"

def test_audio_serving_x_accel_redirect_via_config(test_audio_cache_file):
    """Khi bật ENABLE_X_ACCEL_REDIRECT, endpoint trả header X-Accel-Redirect và 0 bytes Python body"""
    word, cache_file = test_audio_cache_file
    with patch.object(config, "ENABLE_X_ACCEL_REDIRECT", True):
        res = client.post("/api/tts", json={"text": word, "voice": "en-GB-SoniaNeural"})
        assert res.status_code == 200
        assert res.headers.get("X-Audio-Cached") == "true"
        assert res.headers.get("X-Accel-Redirect") == f"/internal-cache/audio/{cache_file.name}"
        assert "immutable" in res.headers.get("Cache-Control", "")
        # Zero-CPU: Python không truyền tải dữ liệu file
        assert res.content == b""

def test_audio_serving_x_accel_redirect_via_header(test_audio_cache_file):
    """Khi upstream Nginx gửi header X-Accel-Support: true, tự động kích hoạt X-Accel-Redirect"""
    word, cache_file = test_audio_cache_file
    with patch.object(config, "ENABLE_X_ACCEL_REDIRECT", False):
        res = client.post(
            "/api/tts",
            json={"text": word, "voice": "en-GB-SoniaNeural"},
            headers={"X-Accel-Support": "true"},
        )
        assert res.status_code == 200
        assert res.headers.get("X-Audio-Cached") == "true"
        assert res.headers.get("X-Accel-Redirect") == f"/internal-cache/audio/{cache_file.name}"
        assert res.content == b""


def test_audio_serving_rejects_spoofed_x_accel_header_from_non_loopback(test_audio_cache_file):
    """#13: Non-loopback client spoofing X-Accel-Support: true must NOT receive empty X-Accel-Redirect when flag is False."""
    from routes.tts_routes import make_cached_audio_response
    from starlette.requests import Request

    _, cache_file = test_audio_cache_file
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/tts",
        "headers": [(b"x-accel-support", b"true")],
        "client": ("203.0.113.10", 54321),
    }
    req = Request(scope)
    with patch.object(config, "ENABLE_X_ACCEL_REDIRECT", False):
        resp = make_cached_audio_response(cache_file, req)
        assert "X-Accel-Redirect" not in resp.headers
        assert Path(resp.path) == cache_file

