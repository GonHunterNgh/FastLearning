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
