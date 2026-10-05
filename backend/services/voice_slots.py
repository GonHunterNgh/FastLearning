"""Bang 10 giong canonical duy nhat — frontend/backend/worker deu an theo.

Slot 1-4: giong goc Azure (id giu nguyen de tuong thich cache cu).
Slot 5-10: giong free MLX-only. Quy tac phat: co free thi free, chua co thi goc.
Mac dinh: slot 1 (en-GB-SoniaNeural).
"""

DEFAULT_VOICE = "en-GB-SoniaNeural"

VOICE_SLOTS = [
    {"id": "en-GB-SoniaNeural", "label": "Giọng 1 (Nữ Anh, gốc)", "kind": "original",
     "instruct": "female, young adult, moderate pitch, british accent"},
    {"id": "en-GB-RyanNeural", "label": "Giọng 2 (Nam Anh, gốc)", "kind": "original",
     "instruct": "male, middle-aged, low pitch, british accent"},
    {"id": "en-US-Nova:DragonHDLatestNeural", "label": "Giọng 3 (Nữ Mỹ, gốc)", "kind": "original",
     "instruct": "female, young adult, high pitch, american accent"},
    {"id": "en-US-ChristopherNeural", "label": "Giọng 4 (Nam Mỹ, gốc)", "kind": "original",
     "instruct": "male, teenager, high pitch, american accent"},
    {"id": "local-nu-anh-nhe", "label": "Giọng 5 (Nữ Anh nhẹ, free)", "kind": "free",
     "instruct": "female, young adult, moderate pitch, british accent"},
    {"id": "local-nu-my-tre", "label": "Giọng 6 (Nữ Mỹ trẻ, free)", "kind": "free",
     "instruct": "female, young adult, high pitch, american accent"},
    {"id": "local-nam-anh-tram", "label": "Giọng 7 (Nam Anh trầm, free)", "kind": "free",
     "instruct": "male, middle-aged, low pitch, british accent"},
    {"id": "local-nam-my-teen", "label": "Giọng 8 (Nam Mỹ teen, free)", "kind": "free",
     "instruct": "male, teenager, high pitch, american accent"},
    {"id": "local-nu-uc", "label": "Giọng 9 (Nữ Úc, free)", "kind": "free",
     "instruct": "female, young adult, moderate pitch, australian accent"},
    {"id": "local-nam-my-tram", "label": "Giọng 10 (Nam Mỹ trầm, free)", "kind": "free",
     "instruct": "male, middle-aged, moderate pitch, american accent"},
]

_BY_ID = {s["id"]: s for s in VOICE_SLOTS}


def is_free_only(voice: str) -> bool:
    return _BY_ID.get(voice, {}).get("kind") == "free"


def fallback_voice(voice: str) -> str:
    """Giong free miss -> tam phat giong 1. Giong goc miss -> tu xu ly (Azure)."""
    if is_free_only(voice):
        return DEFAULT_VOICE
    return voice
