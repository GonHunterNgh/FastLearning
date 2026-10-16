import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

from services.voice_slots import (
    VOICE_SLOTS,
    DEFAULT_VOICE,
    AZURE_FALLBACK_VOICE,
    is_local_voice,
    get_voice_instruct,
    is_free_only,
    fallback_voice,
)


def test_four_slots_default_first():
    assert len(VOICE_SLOTS) == 4
    assert VOICE_SLOTS[0]["id"] == DEFAULT_VOICE == "local-nu-anh-nhe"
    assert AZURE_FALLBACK_VOICE == "en-GB-SoniaNeural"
    assert all("instruct" in s for s in VOICE_SLOTS)


def test_voice_helper_functions():
    assert is_local_voice("local-nu-anh-nhe") is True
    assert is_local_voice("local-nu-my-tre") is True
    assert is_local_voice("local-nam-my-teen") is True
    assert is_local_voice("en-GB-SoniaNeural") is False

    assert "british accent" in get_voice_instruct("local-nu-anh-nhe")
    assert "moderate pitch" in get_voice_instruct("local-nu-my-tre")
    assert "teenager" in get_voice_instruct("local-nam-my-teen")


def test_fallback_rule():
    assert fallback_voice("local-nu-anh-nhe") == AZURE_FALLBACK_VOICE
    assert fallback_voice("local-nam-my-teen") == AZURE_FALLBACK_VOICE
    assert fallback_voice("en-GB-SoniaNeural") == "en-GB-SoniaNeural"
    assert is_free_only("local-nam-my-teen") is True
    assert is_free_only("en-GB-SoniaNeural") is False


def test_dragon_hd_blocked_on_server_key():
    from services.tts_service import is_valid_azure_voice, sanitize_azure_voice
    # DragonHD phải bị từ chối nếu dùng key mặc định của server (đắt gấp nhiều lần)
    assert is_valid_azure_voice("en-US-Nova:DragonHDLatestNeural", allow_custom_key=False) is False
    assert sanitize_azure_voice("en-US-Nova:DragonHDLatestNeural", allow_custom_key=False) == "en-GB-SoniaNeural"
    # Chỉ cho phép nếu người dùng tự cung cấp custom key (BYOK)
    assert is_valid_azure_voice("en-US-Nova:DragonHDLatestNeural", allow_custom_key=True) is True

