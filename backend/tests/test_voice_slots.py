import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest

from services.voice_slots import VOICE_SLOTS, DEFAULT_VOICE, is_free_only, fallback_voice


def test_ten_slots_default_first():
    assert len(VOICE_SLOTS) == 10
    assert VOICE_SLOTS[0]["id"] == DEFAULT_VOICE == "en-GB-SoniaNeural"
    assert all("instruct" in s for s in VOICE_SLOTS)


def test_fallback_rule():
    assert fallback_voice("local-nu-anh-nhe") == DEFAULT_VOICE
    assert fallback_voice("en-GB-RyanNeural") == "en-GB-RyanNeural"
    assert is_free_only("local-nam-my-teen") is True
    assert is_free_only("en-GB-SoniaNeural") is False
