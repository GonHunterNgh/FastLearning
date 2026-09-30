import pytest
from pathlib import Path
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

def test_atomic_write_bytes_leaves_no_tmp_file(tmp_path):
    from services.tts_service import atomic_write_bytes

    target = tmp_path / "voice.mp3"
    atomic_write_bytes(target, b"mp3-bytes")

    assert target.read_bytes() == b"mp3-bytes"
    assert list(tmp_path.glob("*.tmp")) == []

def test_partial_tmp_file_is_never_served(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    key = get_audio_cache_key("hello_0%_0%", "en-GB-SoniaNeural")

    # Giả lập process chết giữa chừng khi ghi file
    (tmp_path / f"{key}.mp3.tmp").write_bytes(b"truncated")

    assert service.get_cached_file("hello", voice="en-GB-SoniaNeural") is None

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

