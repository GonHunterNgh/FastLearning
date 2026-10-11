import importlib

import pytest

import database


def test_production_without_database_url_fails_fast(monkeypatch):
    """Render (RENDER=true) mà thiếu DATABASE_URL -> app phải từ chối khởi động."""
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.setenv("RENDER", "true")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        database.ensure_durable_storage()


def test_production_with_database_url_allowed(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", False)
    monkeypatch.setenv("RENDER", "true")
    database.ensure_durable_storage()  # không raise


def test_production_via_environment_var_also_enforced(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "production")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        database.ensure_durable_storage()


def test_local_dev_sqlite_still_allowed(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    database.ensure_durable_storage()  # dev local chạy SQLite bình thường


def test_sqlite_database_url_on_production_fails_fast(monkeypatch):
    """DATABASE_URL trỏ sqlite scheme trên production cũng phải fail-fast (không lọt guard)."""
    # Snapshot module state TRƯỚC reload — reload với env khác sẽ rebind engine/SessionLocal/Base
    # sang DB sai, phá các test khác (mỗi test module set DATABASE_URL tempfile lúc collection).
    saved = {
        attr: getattr(database, attr)
        for attr in ("DATABASE_URL", "USING_SQLITE_FALLBACK", "engine", "SessionLocal", "Base")
    }
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("DATABASE_URL", "sqlite:///tmp/x.db")
    importlib.reload(database)  # refresh flag như lúc import-time với env mới
    try:
        with pytest.raises(RuntimeError, match="DATABASE_URL"):
            database.ensure_durable_storage()
        assert database.USING_SQLITE_FALLBACK is True
    finally:
        for attr, value in saved.items():
            setattr(database, attr, value)


from main import app, lifespan, check_audio_cache_telemetry
from tools.warm_audio_cache import warm_cache_for_all_sets


def test_audio_cache_telemetry_healthy_with_10_plus_files(tmp_path, caplog):
    """Khi có >= 10 file mp3, telemetry ghi nhận bình thường và không cảnh báo."""
    for i in range(12):
        (tmp_path / f"audio_{i}.mp3").write_bytes(b"dummy_mp3_content")
    (tmp_path / "readme.txt").write_text("not an audio file")

    with caplog.at_level("INFO", logger="quizfast.startup"):
        result = check_audio_cache_telemetry(tmp_path)

    assert result["count"] == 12
    assert result["exists"] is True
    assert result["warning"] is False
    assert "12 file MP3" in caplog.text
    assert "Cảnh Báo" not in caplog.text


def test_audio_cache_telemetry_low_count_triggers_warning(tmp_path, caplog):
    """Khi số file mp3 < 10, phải cảnh báo nguy cơ cold-start trên Render và gợi ý warm_audio_cache.py."""
    for i in range(3):
        (tmp_path / f"audio_{i}.mp3").write_bytes(b"dummy_mp3_content")

    with caplog.at_level("INFO", logger="quizfast.startup"):
        result = check_audio_cache_telemetry(tmp_path)

    assert result["count"] == 3
    assert result["exists"] is True
    assert result["warning"] is True
    assert "3 file MP3" in caplog.text
    assert "Startup Cache Cảnh Báo" in caplog.text
    assert "warm_audio_cache.py" in caplog.text


def test_audio_cache_telemetry_nonexistent_directory_safe(tmp_path, caplog):
    """Thư mục audio cache chưa tồn tại không được gây sập server startup."""
    nonexistent = tmp_path / "cache_missing"

    with caplog.at_level("INFO", logger="quizfast.startup"):
        result = check_audio_cache_telemetry(nonexistent)

    assert result["count"] == 0
    assert result["exists"] is False
    assert result["warning"] is True
    assert "0 file MP3" in caplog.text
    assert "Startup Cache Cảnh Báo" in caplog.text


@pytest.mark.asyncio
async def test_lifespan_startup_audio_cache_telemetry(monkeypatch, tmp_path, caplog):
    """Lifespan của FastAPI chạy kiểm tra telemetry âm thanh lúc startup mà không gây crash."""
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", tmp_path)
    (tmp_path / "test.mp3").write_bytes(b"test")

    with caplog.at_level("INFO", logger="quizfast.startup"):
        async with lifespan(app):
            pass

    assert "Startup Cache" in caplog.text
    assert "1 file MP3" in caplog.text


@pytest.mark.asyncio
async def test_warm_audio_cache_tool_handles_execution(monkeypatch):
    """Script warm_audio_cache.py chạy an toàn và trả về kết quả thống kê."""
    from unittest.mock import AsyncMock
    from services.tts_service import TTSService

    mock_prefetch = AsyncMock(return_value={"total": 2, "cached": 2, "synthesized": 0, "errors": 0})
    monkeypatch.setattr(TTSService, "prefetch_words", mock_prefetch)

    result = await warm_cache_for_all_sets()
    assert isinstance(result, dict)
    assert "total" in result
    assert "cached" in result
    assert "synthesized" in result
    assert "errors" in result

