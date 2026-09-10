import pytest
from pathlib import Path
import os
import sys

# Add backend to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.tts_service import TTSService, get_audio_cache_key

def test_audio_cache_key():
    key1 = get_audio_cache_key("hello", "en-US-JennyNeural")
    key2 = get_audio_cache_key("  HELLO  ", "en-US-JennyNeural")
    assert key1 == key2
    assert len(key1) == 32  # md5 hex length

@pytest.mark.asyncio
async def test_tts_service_synthesis_and_cache(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    
    # Test synthesizing a short word
    audio_bytes, is_cached = await service.synthesize_speech("test", voice="en-US-JennyNeural")
    assert len(audio_bytes) > 0
    assert is_cached is False
    
    # Second call for the same word should be loaded from cache
    audio_bytes_2, is_cached_2 = await service.synthesize_speech("test", voice="en-US-JennyNeural")
    assert audio_bytes == audio_bytes_2
    assert is_cached_2 is True

def test_15_day_cache_cleanup(tmp_path):
    import time
    service = TTSService(cache_dir=tmp_path)

    now = time.time()
    old_file = tmp_path / "old_audio.mp3"
    recent_file = tmp_path / "recent_audio.mp3"
    non_mp3 = tmp_path / "other.txt"

    old_file.write_bytes(b"old")
    recent_file.write_bytes(b"recent")
    non_mp3.write_bytes(b"keep")

    # Set old_file mtime to 16 days ago
    sixteen_days_ago = now - (16 * 86400)
    os.utime(old_file, (sixteen_days_ago, sixteen_days_ago))

    # Set recent_file mtime to 5 days ago
    five_days_ago = now - (5 * 86400)
    os.utime(recent_file, (five_days_ago, five_days_ago))

    deleted = service.clean_expired_cache(days=15)
    assert deleted == 1
    assert not old_file.exists(), "Old file (>15 days) should be deleted"
    assert recent_file.exists(), "Recent file (<15 days) should be kept"
    assert non_mp3.exists(), "Non-mp3 file should not be touched"

@pytest.mark.asyncio
async def test_cache_mtime_touch_on_access(tmp_path):
    import time
    service = TTSService(cache_dir=tmp_path)

    # Pre-cache word
    audio_bytes, _ = await service.synthesize_speech("touchtest", voice="en-US-JennyNeural")
    cache_key = get_audio_cache_key("touchtest_0%_0%", "en-US-JennyNeural")
    cache_file = tmp_path / f"{cache_key}.mp3"
    assert cache_file.exists()

    # Artificially age the file by 5 days
    five_days_ago = time.time() - (5 * 86400)
    os.utime(cache_file, (five_days_ago, five_days_ago))
    assert cache_file.stat().st_mtime < time.time() - 4 * 86400

    # Access word again -> should update mtime to now
    await service.synthesize_speech("touchtest", voice="en-US-JennyNeural")
    assert abs(cache_file.stat().st_mtime - time.time()) < 5

@pytest.mark.asyncio
async def test_prefetch_words_batch(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    res = await service.prefetch_words(["apple", "banana"], voice="en-US-JennyNeural")
    assert res["total"] == 2
    assert res["errors"] == 0
    assert (res["cached"] + res["synthesized"]) == 2

    # Second prefetch of same words should all be cached
    res2 = await service.prefetch_words(["apple", "banana"], voice="en-US-JennyNeural")
    assert res2["cached"] == 2
    assert res2["synthesized"] == 0

