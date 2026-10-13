import pytest
from pathlib import Path
import sys

# Add backend to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.tts_service import TTSService, get_audio_cache_key, clean_text_for_tts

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
    from services.tts_service import normalize_for_cache
    key = normalize_for_cache("hello_0%_0%", "en-GB-SoniaNeural")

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

def test_audio_cache_key_normalization():
    # Whitespace collapsing
    key1 = get_audio_cache_key("hello   world", "en-US-JennyNeural")
    key2 = get_audio_cache_key("hello world", "en-US-JennyNeural")
    assert key1 == key2

    # Smart quotes and apostrophes
    key_curly = get_audio_cache_key("“It’s a wonderful day”", "en-US-JennyNeural")
    key_straight = get_audio_cache_key('"It\'s a wonderful day"', "en-US-JennyNeural")
    assert key_curly == key_straight

def test_shared_active_tasks_deduplication():
    from services.tts_service import _SHARED_ACTIVE_TASKS
    s1 = TTSService(speech_key="key1")
    s2 = TTSService(speech_key="key2")
    assert s1._active_tasks is s2._active_tasks
    assert s1._active_tasks is _SHARED_ACTIVE_TASKS

def test_cache_key_pos_stripped():
    from services.tts_service import normalize_for_cache
    assert normalize_for_cache("abandon (v)", "en-US-ChristopherNeural") == normalize_for_cache("abandon", "en-US-ChristopherNeural")

def test_abbreviations_expanded_for_tts():
    assert clean_text_for_tts("tell sb sth") == "tell somebody something"
    assert clean_text_for_tts("ask s.o. sth") == "ask someone something"
    assert clean_text_for_tts("so good") == "so good"

def test_pos_full_words_stripped_for_tts():
    assert clean_text_for_tts("abandon (noun)") == "abandon"
    assert clean_text_for_tts("abandon (verb)") == "abandon"
    assert clean_text_for_tts(" acquire (verb) ") == "acquire"
    assert clean_text_for_tts("word (informal)") == "word"
    assert clean_text_for_tts("so good") == "so good"

def test_ssml_parity_with_cache_key_for_dirty_pos():
    from services.tts_service import clean_text_for_tts, normalize_for_cache
    for dirty, expect in [
        ("conversion (noun)", "conversion"),
        ("run (informal)", "run"),
        ("hello [adj]", "hello"),
        ("at present (phr v)", "at present"),
        ("abandon (v)", "abandon"),
    ]:
        assert clean_text_for_tts(dirty) == expect
        # key của dirty phải bằng key của text sạch (không fork key)
        assert normalize_for_cache(f"{clean_text_for_tts(dirty)}_0%_0%", "en-GB-SoniaNeural") == \
               normalize_for_cache(f"{expect}_0%_0%", "en-GB-SoniaNeural")

def test_byok_cache_namespaced_server_key_unchanged():
    import config
    from services.tts_service import TTSService, normalize_for_cache
    svc_server = TTSService()
    assert svc_server._key_hash == ""
    svc_byok = TTSService(speech_key="CUSTOMER_KEY_123", speech_region="southeastasia")
    assert svc_byok._key_hash != ""
    # Cùng từ + voice: file server khác file BYOK
    f_s = svc_server.cache_dir / f"{normalize_for_cache('hello_0%_0%', 'en-GB-SoniaNeural', svc_server._key_hash)}.mp3"
    f_b = svc_byok.cache_dir / f"{normalize_for_cache('hello_0%_0%', 'en-GB-SoniaNeural', svc_byok._key_hash)}.mp3"
    assert f_s.name != f_b.name
    # Server-key tường minh vẫn ra file cũ (backward-compat 239 files)
    svc_explicit = TTSService(speech_key=config.SPEECH_KEY, speech_region=config.SPEECH_REGION)
    assert svc_explicit._key_hash == ""

@pytest.mark.asyncio
async def test_synthesize_speech_rejects_empty_or_pos_only(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("   ")
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("(n)")
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("[adj]")

def test_clean_text_parity_features():
    # CJK Chinese characters stripped
    assert clean_text_for_tts("hello 你好 world") == "hello world"
    # Unclosed parentheses / brackets stripped at end of string
    assert clean_text_for_tts("abandon (v") == "abandon"
    assert clean_text_for_tts("adapt [adj") == "adapt"
    # POS suffixes stripped
    assert clean_text_for_tts("abandon - v") == "abandon"
    assert clean_text_for_tts("abandon: n.") == "abandon"
    assert clean_text_for_tts("adapt, adj") == "adapt"
    # Smart quotes normalized
    assert clean_text_for_tts("“wonderful” day") == '"wonderful" day'
    assert clean_text_for_tts("don’t stop") == "don't stop"
    # Study symbols stripped
    assert clean_text_for_tts("play ~ guitar") == "play guitar"

@pytest.mark.asyncio
async def test_prefetch_skips_empty_cleaned_terms(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    res = await service.prefetch_words(["(v)", "  ", "[n]"], voice="en-US-JennyNeural")
    assert res["total"] == 3
    assert res["synthesized"] == 0
    assert res["errors"] == 0


def test_azure_voice_sanitization_and_fallback():
    from services.tts_service import is_valid_azure_voice, sanitize_azure_voice, validate_ssml_params, DEFAULT_AZURE_VOICE

    assert is_valid_azure_voice("en-GB-SoniaNeural") is True
    assert is_valid_azure_voice("en-US-ChristopherNeural") is True
    assert is_valid_azure_voice("en-US-Nova:DragonHDLatestNeural") is True
    assert is_valid_azure_voice("en-GB-RyanNeural") is True

    # Giọng local hoặc giọng rác bắt buộc là False
    assert is_valid_azure_voice("local-nu-anh-nhe") is False
    assert is_valid_azure_voice("local-nu-my-tre") is False
    assert is_valid_azure_voice("local-nam-my-teen") is False
    assert is_valid_azure_voice("random_voice") is False
    assert is_valid_azure_voice("") is False
    assert is_valid_azure_voice(None) is False

    # sanitize_azure_voice phải tự động map về default voice
    assert sanitize_azure_voice("local-nu-anh-nhe") == DEFAULT_AZURE_VOICE
    assert sanitize_azure_voice("random_voice") == DEFAULT_AZURE_VOICE
    assert sanitize_azure_voice("en-GB-SoniaNeural") == "en-GB-SoniaNeural"

    # validate_ssml_params phải sanitize sạch voice
    voice, rate, pitch = validate_ssml_params("local-nu-anh-nhe", "0%", "0%")
    assert voice == DEFAULT_AZURE_VOICE



