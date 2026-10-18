"""Bang giong canonical duy nhat: 3 giong Local + 1 giong Azure fallback.

Mac dinh: local-nu-anh-nhe.
Azure fallback cung: en-GB-SoniaNeural.
"""

DEFAULT_VOICE = "local-nu-anh-nhe"
AZURE_FALLBACK_VOICE = "en-GB-SoniaNeural"

LOCAL_VOICES = {"local-nu-anh-nhe", "local-nu-my-tre", "local-nam-my-teen"}

VOICE_SLOTS = [
    {
        "id": "local-nu-anh-nhe",
        "label": "Giọng 1 (Nữ Anh nhẹ, Mặc định)",
        "kind": "local",
        "instruct": "female, young adult, moderate pitch, british accent",
    },
    {
        "id": "local-nu-my-tre",
        "label": "Giọng 2 (Nữ Mỹ)",
        "kind": "local",
        # young adult + tu ngan = rush/collapse (0.40s cho 4 am tiet);
        # middle-aged noi cham tu nhien hon (0.87s) ma van giu chat nu My.
        "instruct": "female, middle-aged, moderate pitch, american accent",
    },
    {
        "id": "local-nam-my-teen",
        "label": "Giọng 3 (Nam Mỹ teen)",
        "kind": "local",
        "instruct": "male, teenager, high pitch, american accent",
    },
    {
        "id": "en-GB-SoniaNeural",
        "label": "Azure Giọng 1 - Nữ Anh chuẩn (Fallback)",
        "kind": "azure",
        "instruct": "female, young adult, moderate pitch, british accent",
    },
]

_BY_ID = {s["id"]: s for s in VOICE_SLOTS}


def is_local_voice(voice: str) -> bool:
    return voice in LOCAL_VOICES


def get_voice_instruct(voice: str) -> str:
    return _BY_ID.get(voice, {}).get("instruct", "")


def is_free_only(voice: str) -> bool:
    """Alias tuong thich nguoc cho is_local_voice."""
    return is_local_voice(voice)


def fallback_voice(voice: str) -> str:
    """Giong local miss -> tam phat giong Azure fallback.
    Unknown voice duoc map ve default, khong pass-through."""
    if voice in LOCAL_VOICES:
        return AZURE_FALLBACK_VOICE
    if voice in _BY_ID:
        return voice
    return AZURE_FALLBACK_VOICE
