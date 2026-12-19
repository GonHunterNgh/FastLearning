"""Dual-Tier Phoneme-Level IPA Pronunciation Assessment Engine.

Tier 1 (Always-On, Zero-OOM, <5MB RAM, 0ms cold start):
  - Reuses preloaded CMU dictionary from `services.phonetics_service`
  - Curated US/UK lexicon for high-frequency & Vietnamese-learner minimal pairs
  - Systematic US -> UK RP conversion rules + clean English G2P fallback
  - Optional `espeak-ng` subprocess support (timeout=1.5s, strict argv, no shell)
  - Discrete IPA tokenizer (diphthongs, affricates, long vowels)
  - CMU39 viseme mapper
  - Weighted phonetic edit distance aligner (exact=0.0, close=0.45, full=1.0)
  - Concrete Vietnamese articulatory coaching tips

Tier 2 (Optional `OPENPRONOUNCE_ENABLED=1` Wav2Vec2 Adapter):
  - Lazy-imports `openpronounce` and executes `compare_audio_with_text` in
    `asyncio.to_thread` guarded by a thread-owned `threading.Lock()` and shared
    deadline budget so timed-out/cancelled coroutines never allow concurrent
    Wav2Vec2 runs to OOM.
  - Gracefully falls back to Tier 1 when disabled, unavailable, busy, timed out,
    or audio absent.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import functools
import importlib
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Any, Literal

from services import phonetics_service

logger = logging.getLogger("quizfast.pronunciation")

Accent = Literal["us", "uk"]

MAX_DECODED_AUDIO_BYTES = int(2.5 * 1024 * 1024)  # 2.5 MB
ESPEAK_TIMEOUT_SECONDS = 1.5
OPENPRONOUNCE_TIMEOUT_SEC = 8.0

# Bounded executor for sync Tier 1 lookups (OOV espeak-ng subprocess) and phoneme alignment.
_PRONUNCIATION_EXECUTOR = ThreadPoolExecutor(
    max_workers=4,
    thread_name_prefix="pronunciation",
)

# Thread-owned lock serializing optional Tier 2 Wav2Vec2 inference so concurrent
# requests never OOM even if a waiting/timed-out coroutine cancels early.
_OPENPRONOUNCE_LOCK = threading.Lock()


async def run_in_pronunciation_executor(
    fn: Callable[..., Any],
    /,
    *args: Any,
    **kwargs: Any,
) -> Any:
    """Offload blocking pronunciation lookup/alignment onto the bounded ThreadPoolExecutor."""
    loop = asyncio.get_running_loop()
    call = functools.partial(fn, *args, **kwargs) if (args or kwargs) else fn
    return await loop.run_in_executor(_PRONUNCIATION_EXECUTOR, call)

# Canonical CMU39 viseme code set (41 symbols including H/HH and REST).
VALID_CMU39_VISEMES: frozenset[str] = frozenset(
    {
        "P", "B", "M", "F", "V", "TH", "DH", "T", "D", "N", "S", "Z",
        "SH", "ZH", "CH", "JH", "K", "G", "NG", "L", "R", "W", "Y",
        "H", "HH", "IY", "IH", "EH", "AE", "AA", "AO", "AH", "ER",
        "UW", "UH", "EY", "AY", "OY", "OW", "AW", "REST",
    }
)

# ---------------------------------------------------------------------------
# Curated high-frequency US & UK IPA lexicon (covers US/UK contrasts,
# Vietnamese learner minimal pairs, and frequent irregular words).
# ---------------------------------------------------------------------------
_CURATED_LEXICON_US: dict[str, str] = {
    # Vietnamese learner minimal pairs & core consonants
    "thin": "θɪn",
    "tin": "tɪn",
    "thick": "θɪk",
    "tick": "tɪk",
    "thank": "θæŋk",
    "tank": "tæŋk",
    "think": "θɪŋk",
    "sink": "sɪŋk",
    "three": "θɹiː",
    "tree": "tɹiː",
    "thought": "θɔːt",
    "taught": "tɔːt",
    "bath": "bæθ",
    "bat": "bæt",
    "path": "pæθ",
    "math": "mæθ",
    "mouth": "maʊθ",
    "mouse": "maʊs",
    "this": "ðɪs",
    "that": "ðæt",
    "they": "ðeɪ",
    "day": "deɪ",
    "then": "ðɛn",
    "den": "dɛn",
    "there": "ðɛɹ",
    "dare": "dɛɹ",
    "those": "ðoʊz",
    "doze": "doʊz",
    "mother": "ˈmʌðəɹ",
    "brother": "ˈbɹʌðəɹ",
    "father": "ˈfɑːðəɹ",
    "weather": "ˈwɛðəɹ",
    "breathe": "bɹiːð",
    "breath": "bɹɛθ",
    # Tense vs lax vowels
    "sheep": "ʃiːp",
    "ship": "ʃɪp",
    "seat": "siːt",
    "sit": "sɪt",
    "beat": "biːt",
    "bit": "bɪt",
    "heat": "hiːt",
    "hit": "hɪt",
    "leave": "liːv",
    "live": "lɪv",
    "feel": "fiːl",
    "fill": "fɪl",
    "cheap": "tʃiːp",
    "chip": "tʃɪp",
    "sleep": "sliːp",
    "slip": "slɪp",
    "beach": "biːtʃ",
    "sheet": "ʃiːt",
    "fool": "fuːl",
    "full": "fʊl",
    "pool": "puːl",
    "pull": "pʊl",
    "food": "fuːd",
    "foot": "fʊt",
    "suit": "suːt",
    "soot": "sʊt",
    # Sibilants & affricates
    "she": "ʃiː",
    "see": "siː",
    "shoe": "ʃuː",
    "sue": "suː",
    "sip": "sɪp",
    "short": "ʃɔːɹt",
    "sort": "sɔːɹt",
    "wash": "wɑːʃ",
    "watch": "wɑːtʃ",
    "cash": "kæʃ",
    "catch": "kætʃ",
    "chair": "tʃɛɹ",
    "share": "ʃɛɹ",
    "church": "tʃɜːɹtʃ",
    "judge": "dʒʌdʒ",
    "measure": "ˈmɛʒəɹ",
    "vision": "ˈvɪʒən",
    "pleasure": "ˈplɛʒəɹ",
    "treasure": "ˈtɹɛʒəɹ",
    "usual": "ˈjuːʒuəl",
    "decision": "dɪˈsɪʒən",
    "television": "ˈtɛləvɪʒən",
    # /æ/ vs /ɛ/, /l/ vs /ɹ/, /v/ vs /w/, voicing
    "bad": "bæd",
    "bed": "bɛd",
    "man": "mæn",
    "men": "mɛn",
    "pan": "pæn",
    "pen": "pɛn",
    "sad": "sæd",
    "said": "sɛd",
    "cat": "kæt",
    "cut": "kʌt",
    "hat": "hæt",
    "had": "hæd",
    "back": "bæk",
    "bag": "bæɡ",
    "light": "laɪt",
    "right": "ɹaɪt",
    "glass": "ɡlæs",
    "grass": "ɡɹæs",
    "play": "pleɪ",
    "pray": "pɹeɪ",
    "very": "ˈvɛɹi",
    "wary": "ˈwɛɹi",
    "vet": "vɛt",
    "wet": "wɛt",
    "vine": "vaɪn",
    "wine": "waɪn",
    "vest": "vɛst",
    "west": "wɛst",
    "fan": "fæn",
    "van": "væn",
    "safe": "seɪf",
    "save": "seɪv",
    "pat": "pæt",
    "pig": "pɪɡ",
    "big": "bɪɡ",
    "cap": "kæp",
    "cab": "kæb",
    "coat": "koʊt",
    "goat": "ɡoʊt",
    "cold": "koʊld",
    "gold": "ɡoʊld",
    # US/UK accent showcase words
    "water": "ˈwɔːtəɹ",
    "better": "ˈbɛtəɹ",
    "schedule": "ˈskɛdʒuːl",
    "car": "kɑːɹ",
    "can't": "kænt",
    "fast": "fæst",
    "last": "læst",
    "class": "klæs",
    "pass": "pæs",
    "ask": "æsk",
    "dance": "dæns",
    "chance": "tʃæns",
    "answer": "ˈænsəɹ",
    "after": "ˈæftəɹ",
    "half": "hæf",
    "laugh": "læf",
    "plant": "plænt",
    "example": "ɪɡˈzæmpəl",
    "tomato": "təˈmeɪtoʊ",
    "vitamin": "ˈvaɪtəmɪn",
    "either": "ˈiːðəɹ",
    "neither": "ˈniːðəɹ",
    "privacy": "ˈpɹaɪvəsi",
    "leisure": "ˈliːʒəɹ",
    "mobile": "ˈmoʊbəl",
    "zebra": "ˈziːbɹə",
    "often": "ˈɔːfən",
    "hot": "hɑːt",
    "not": "nɑːt",
    "stop": "stɑːp",
    "coffee": "ˈkɔːfi",
    "office": "ˈɔːfɪs",
    "go": "ɡoʊ",
    "no": "noʊ",
    "so": "soʊ",
    "hello": "həˈloʊ",
    "home": "hoʊm",
    "phone": "foʊn",
    "here": "hɪɹ",
    "near": "nɪɹ",
    "care": "kɛɹ",
    "tour": "tʊɹ",
    "bird": "bɜːɹd",
    "world": "wɜːɹld",
    "word": "wɜːɹd",
    "work": "wɜːɹk",
    "new": "nuː",
    "student": "ˈstuːdənt",
    "tune": "tuːn",
    "tuesday": "ˈtuːzdeɪ",
    # Common function words
    "the": "ðə",
    "a": "ə",
    "an": "æn",
    "and": "ænd",
    "of": "ʌv",
    "to": "tuː",
    "in": "ɪn",
    "is": "ɪz",
    "it": "ɪt",
    "are": "ɑːɹ",
    "was": "wʌz",
    "were": "wɜːɹ",
    "be": "biː",
    "have": "hæv",
    "has": "hæz",
    "do": "duː",
    "does": "dʌz",
    "you": "juː",
    "i": "aɪ",
    "we": "wiː",
    "he": "hiː",
    "nice": "naɪs",
    "pronunciation": "pɹəˌnʌnsiˈeɪʃən",
}

_CURATED_LEXICON_UK: dict[str, str] = {
    "water": "ˈwɔːtə",
    "better": "ˈbɛtə",
    "schedule": "ˈʃɛdjuːl",
    "car": "kɑː",
    "can't": "kɑːnt",
    "bath": "bɑːθ",
    "path": "pɑːθ",
    "fast": "fɑːst",
    "last": "lɑːst",
    "class": "klɑːs",
    "glass": "ɡlɑːs",
    "grass": "ɡɹɑːs",
    "pass": "pɑːs",
    "ask": "ɑːsk",
    "dance": "dɑːns",
    "chance": "tʃɑːns",
    "answer": "ˈɑːnsə",
    "after": "ˈɑːftə",
    "half": "hɑːf",
    "laugh": "lɑːf",
    "plant": "plɑːnt",
    "example": "ɪɡˈzɑːmpəl",
    "tomato": "təˈmɑːtəʊ",
    "vitamin": "ˈvɪtəmɪn",
    "either": "ˈaɪðə",
    "neither": "ˈnaɪðə",
    "privacy": "ˈpɹɪvəsi",
    "leisure": "ˈlɛʒə",
    "mobile": "ˈməʊbaɪl",
    "zebra": "ˈzɛbɹə",
    "often": "ˈɒfən",
    "hot": "hɒt",
    "not": "nɒt",
    "stop": "stɒp",
    "coffee": "ˈkɒfi",
    "office": "ˈɒfɪs",
    "wash": "wɒʃ",
    "watch": "wɒtʃ",
    "go": "ɡəʊ",
    "no": "nəʊ",
    "so": "səʊ",
    "hello": "həˈləʊ",
    "home": "həʊm",
    "phone": "fəʊn",
    "coat": "kəʊt",
    "goat": "ɡəʊt",
    "cold": "kəʊld",
    "gold": "ɡəʊld",
    "those": "ðəʊz",
    "doze": "dəʊz",
    "here": "hɪə",
    "near": "nɪə",
    "care": "keə",
    "there": "ðeə",
    "dare": "deə",
    "chair": "tʃeə",
    "share": "ʃeə",
    "tour": "tʊə",
    "bird": "bɜːd",
    "world": "wɜːld",
    "word": "wɜːd",
    "work": "wɜːk",
    "church": "tʃɜːtʃ",
    "short": "ʃɔːt",
    "sort": "sɔːt",
    "mother": "ˈmʌðə",
    "brother": "ˈbɹʌðə",
    "father": "ˈfɑːðə",
    "weather": "ˈwɛðə",
    "measure": "ˈmɛʒə",
    "pleasure": "ˈplɛʒə",
    "treasure": "ˈtɹɛʒə",
    "are": "ɑː",
    "were": "wɜː",
    "new": "njuː",
    "student": "ˈstjuːdənt",
    "tune": "tjuːn",
    "tuesday": "ˈtjuːzdeɪ",
}

_DIGIT_WORDS: dict[str, str] = {
    "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four",
    "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine",
}

# ---------------------------------------------------------------------------
# ARPAbet (CMUdict) -> Standard IPA conversion (US & UK)
# ---------------------------------------------------------------------------
_ARPABET_VOWELS: frozenset[str] = frozenset(
    {"AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"}
)

_ARPABET_TO_IPA_US: dict[str, str] = {
    "AA": "ɑː",
    "AE": "æ",
    "AH": "ʌ",
    "AO": "ɔː",
    "AW": "aʊ",
    "AY": "aɪ",
    "EH": "ɛ",
    "ER": "ɜːɹ",
    "EY": "eɪ",
    "IH": "ɪ",
    "IY": "iː",
    "OW": "oʊ",
    "OY": "ɔɪ",
    "UH": "ʊ",
    "UW": "uː",
    "B": "b",
    "CH": "tʃ",
    "D": "d",
    "DH": "ð",
    "F": "f",
    "G": "ɡ",
    "HH": "h",
    "JH": "dʒ",
    "K": "k",
    "L": "l",
    "M": "m",
    "N": "n",
    "NG": "ŋ",
    "P": "p",
    "R": "ɹ",
    "S": "s",
    "SH": "ʃ",
    "T": "t",
    "TH": "θ",
    "V": "v",
    "W": "w",
    "Y": "j",
    "Z": "z",
    "ZH": "ʒ",
}


def _arpabet_to_ipa(arpabet_str: str, accent: Accent = "us") -> str:
    """Convert a CMUdict ARPAbet sequence (e.g. 'th ih1 n') into standard IPA."""
    raw_tokens = [tok.upper() for tok in arpabet_str.split() if tok.strip()]
    if not raw_tokens:
        return ""

    parsed: list[tuple[str, str]] = []
    for tok in raw_tokens:
        if tok[-1] in ("0", "1", "2"):
            parsed.append((tok[:-1], tok[-1]))
        else:
            parsed.append((tok, ""))

    out: list[str] = []
    n = len(parsed)
    i = 0
    while i < n:
        sym, stress = parsed[i]
        next_sym = parsed[i + 1][0] if i + 1 < n else ""
        next2_sym = parsed[i + 2][0] if i + 2 < n else ""

        # Non-rhotic UK RP rules when R is word-final or before a consonant
        if accent == "uk" and next_sym == "R" and (not next2_sym or next2_sym not in _ARPABET_VOWELS):
            if sym == "IY":
                out.append("ɪə")
                i += 2
                continue
            if sym == "EH":
                out.append("eə")
                i += 2
                continue
            if sym == "UH":
                out.append("ʊə")
                i += 2
                continue
            if sym == "AA":
                out.append("ɑː")
                i += 2
                continue
            if sym == "AO":
                out.append("ɔː")
                i += 2
                continue

        if sym == "AH":
            out.append("ə" if stress == "0" else "ʌ")
        elif sym == "ER":
            if accent == "uk":
                out.append("ə" if stress == "0" else "ɜː")
            else:
                out.append("əɹ" if stress == "0" else "ɜːɹ")
        elif sym == "IY":
            out.append("i" if stress == "0" and i == n - 1 else "iː")
        elif sym == "OW":
            out.append("əʊ" if accent == "uk" else "oʊ")
        elif sym == "R" and accent == "uk" and (not next_sym or next_sym not in _ARPABET_VOWELS):
            # Drop syllable-final / pre-consonantal /r/ in non-rhotic UK RP
            pass
        else:
            out.append(_ARPABET_TO_IPA_US.get(sym, ""))
        i += 1

    return "".join(out)


# ---------------------------------------------------------------------------
# Clean English Grapheme-to-Phoneme (G2P) fallback for OOV words
# ---------------------------------------------------------------------------
_G2P_DIGRAPHS: list[tuple[str, str]] = [
    ("tion", "ʃən"),
    ("sion", "ʒən"),
    ("ough", "oʊ"),
    ("igh", "aɪ"),
    ("tch", "tʃ"),
    ("dge", "dʒ"),
    ("ch", "tʃ"),
    ("sh", "ʃ"),
    ("th", "θ"),
    ("ph", "f"),
    ("wh", "w"),
    ("ng", "ŋ"),
    ("ck", "k"),
    ("qu", "kw"),
    ("ee", "iː"),
    ("ea", "iː"),
    ("oo", "uː"),
    ("ai", "eɪ"),
    ("ay", "eɪ"),
    ("oi", "ɔɪ"),
    ("oy", "ɔɪ"),
    ("ou", "aʊ"),
    ("ow", "oʊ"),
    ("au", "ɔː"),
    ("aw", "ɔː"),
    ("ar", "ɑːɹ"),
    ("or", "ɔːɹ"),
    ("er", "əɹ"),
    ("ir", "ɜːɹ"),
    ("ur", "ɜːɹ"),
]

_G2P_SINGLES: dict[str, str] = {
    "a": "æ",
    "b": "b",
    "c": "k",
    "d": "d",
    "e": "ɛ",
    "f": "f",
    "g": "ɡ",
    "h": "h",
    "i": "ɪ",
    "j": "dʒ",
    "k": "k",
    "l": "l",
    "m": "m",
    "n": "n",
    "o": "ɑː",
    "p": "p",
    "q": "k",
    "r": "ɹ",
    "s": "s",
    "t": "t",
    "u": "ʌ",
    "v": "v",
    "w": "w",
    "x": "ks",
    "y": "j",
    "z": "z",
}


def _rule_based_g2p(word: str, accent: Accent = "us") -> str:
    """Deterministic English grapheme-to-phoneme fallback when a word is OOV."""
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return ""

    # Silent trailing 'e' on CVC+e words (e.g. 'make', 'bite', 'note')
    silent_e = len(w) >= 3 and w.endswith("e") and w[-2] not in "aeiouy" and w[-3] in "aeiou"
    core = w[:-1] if silent_e else w

    out: list[str] = []
    i = 0
    n = len(core)
    while i < n:
        # Collapse double consonants (e.g. 'tt' -> 't')
        if i + 1 < n and core[i] == core[i + 1] and core[i] not in "eo":
            i += 1
            continue

        matched = False
        for grapheme, ipa_val in _G2P_DIGRAPHS:
            if core.startswith(grapheme, i):
                # UK non-rhotic adjustment for r-digraphs at end or before consonant
                if accent == "uk" and grapheme in ("ar", "or", "er", "ir", "ur"):
                    nxt = core[i + len(grapheme)] if i + len(grapheme) < n else ""
                    if not nxt or nxt not in "aeiouy":
                        ipa_val = ipa_val.replace("ɹ", "")
                elif accent == "uk" and grapheme in ("ough", "ow"):
                    ipa_val = "əʊ"
                out.append(ipa_val)
                i += len(grapheme)
                matched = True
                break
        if matched:
            continue

        ch = core[i]
        nxt = core[i + 1] if i + 1 < n else ""
        # Soft c/g before e/i/y
        if ch == "c" and bool(nxt) and nxt in "eiy":
            out.append("s")
        elif ch == "g" and bool(nxt) and nxt in "eiy":
            out.append("dʒ")
        elif ch == "y" and i == n - 1 and n > 1:
            out.append("i")
        elif ch == "y" and i > 0:
            out.append("ɪ")
        elif silent_e and i == n - 2 and ch in "aeiou":
            long_map = {
                "a": "eɪ",
                "e": "iː",
                "i": "aɪ",
                "o": "əʊ" if accent == "uk" else "oʊ",
                "u": "uː",
            }
            out.append(long_map[ch])
        else:
            val = _G2P_SINGLES.get(ch, "")
            if accent == "uk" and ch == "o":
                val = "ɒ"
            out.append(val)
        i += 1

    return "".join(out)


def _normalize_external_ipa(raw_ipa: str) -> str:
    """Normalize IPA output from eng_to_ipa or espeak-ng into canonical symbols."""
    if not raw_ipa:
        return ""
    s = raw_ipa.strip().strip("/[]")
    replacements = (
        ("ʧ", "tʃ"),
        ("ʤ", "dʒ"),
        ("t͡ʃ", "tʃ"),
        ("d͡ʒ", "dʒ"),
        ("t͜ʃ", "tʃ"),
        ("d͜ʒ", "dʒ"),
        ("g", "ɡ"),
        ("ɝː", "ɜːɹ"),
        ("ɝ", "ɜːɹ"),
        ("ɚ", "əɹ"),
        ("ɛə", "eə"),
        ("ɫ", "l"),
        ("ːː", "ː"),
        (":", "ː"),
    )
    for src, dst in replacements:
        s = s.replace(src, dst)
    # Replace plain ASCII r with IPA ɹ
    s = s.replace("r", "ɹ")
    # Remove tie bars & zero-width markers
    s = re.sub(r"[͜͡\u200b\u200c\u200d]", "", s)
    return s.strip()


def _try_espeak_ipa(word: str, accent: Accent = "us") -> str:
    """Optional `espeak-ng` subprocess lookup (strict argv list, never shell=True)."""
    espeak_bin = shutil.which("espeak-ng")
    if not espeak_bin:
        return ""
    voice = "en-gb" if accent == "uk" else "en-us"
    try:
        proc = subprocess.run(
            [espeak_bin, "--ipa", "-q", "-v", voice, "--", word],
            capture_output=True,
            text=True,
            timeout=ESPEAK_TIMEOUT_SECONDS,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout:
            return ""
        first_line = proc.stdout.strip().splitlines()[0].strip()
        return _normalize_external_ipa(first_line)
    except (subprocess.TimeoutExpired, OSError, IndexError) as exc:
        logger.debug("espeak-ng fallback skipped for %r: %s", word, exc)
        return ""


@lru_cache(maxsize=16384)
def lookup_word_ipa(word: str, accent: Accent = "us") -> str:
    """Resolve a single English word to standard IPA (without outer slashes)."""
    w = (word or "").strip().lower().replace("’", "'").replace("‘", "'")
    if not w:
        return ""

    if w in _DIGIT_WORDS:
        w = _DIGIT_WORDS[w]

    # 1. Curated lexicon (UK override first when accent=='uk')
    if accent == "uk" and w in _CURATED_LEXICON_UK:
        return _CURATED_LEXICON_UK[w]
    if w in _CURATED_LEXICON_US:
        if accent == "uk":
            # Apply lightweight UK non-rhotic / goat shift to US curated entry if no explicit UK entry
            us_val = _CURATED_LEXICON_US[w]
            return us_val.replace("oʊ", "əʊ")
        return _CURATED_LEXICON_US[w]

    # 2. Preloaded CMU dict from services.phonetics_service (zero SQLite FDs)
    cmu_dict = getattr(phonetics_service, "_CMU_DICT", None)
    if cmu_dict is not None:
        prons = cmu_dict.get(w)
        if not prons and "'" in w:
            prons = cmu_dict.get(w.replace("'", ""))
        if prons:
            ipa = _arpabet_to_ipa(prons[0], accent=accent)
            if ipa:
                return ipa

    # 3. Fallback via phonetics_service.get_word_ipa (when _CMU_DICT unavailable)
    raw_ps = phonetics_service.get_word_ipa(w)
    if raw_ps:
        norm = _normalize_external_ipa(raw_ps)
        if norm:
            if accent == "uk":
                norm = norm.replace("oʊ", "əʊ")
            return norm

    # 4. Optional espeak-ng subprocess (only for OOV words when installed on host)
    espeak_ipa = _try_espeak_ipa(w, accent=accent)
    if espeak_ipa:
        return espeak_ipa

    # 5. Deterministic English G2P fallback rules
    return _rule_based_g2p(w, accent=accent)


# ---------------------------------------------------------------------------
# IPA Tokenizer (multi-char diphthongs, affricates, long vowels)
# ---------------------------------------------------------------------------
_MULTI_CHAR_PHONEMES: tuple[str, ...] = (
    # Affricates
    "tʃ", "dʒ",
    # Diphthongs
    "eɪ", "aɪ", "ɔɪ", "oʊ", "əʊ", "aʊ", "ɪə", "eə", "ʊə",
    # Long vowels
    "iː", "uː", "ɑː", "ɔː", "ɜː", "aː", "əː", "ɒː", "eː", "oː",
)

_IPA_STRIP_CHARS: frozenset[str] = frozenset(
    {"/", "[", "]", "ˈ", "ˌ", ".", " ", "\t", "\n", "ː", "ˑ", "ʰ", "ʲ", "ʷ", "̩", "̯"}
)


def tokenize_ipa(ipa_str: str) -> list[str]:
    """Split an IPA string into discrete phoneme tokens (diphthongs, affricates, long vowels)."""
    if not ipa_str:
        return []
    s = _normalize_external_ipa(ipa_str)
    tokens: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch in ("ˈ", "ˌ", ".", "/", "[", "]", " ", "\t", "\n", "ˑ", "ʰ", "ʲ", "ʷ", "̩", "̯"):
            i += 1
            continue

        matched = False
        for sym in _MULTI_CHAR_PHONEMES:
            if s.startswith(sym, i):
                tokens.append(sym)
                i += len(sym)
                matched = True
                break
        if matched:
            continue

        if ch == "ː":
            # Stray length mark — ignore
            i += 1
            continue

        tokens.append(ch)
        i += 1
    return tokens


# ---------------------------------------------------------------------------
# IPA Phoneme -> CMU39 Viseme Mapping
# ---------------------------------------------------------------------------
_IPA_TO_CMU39_VISEME: dict[str, str] = {
    # Bilabials
    "p": "P",
    "b": "B",
    "m": "M",
    # Labiodentals
    "f": "F",
    "v": "V",
    # Interdentals
    "θ": "TH",
    "ð": "DH",
    # Alveolars
    "t": "T",
    "ɾ": "T",
    "ʔ": "T",
    "d": "D",
    "n": "N",
    "s": "S",
    "z": "Z",
    # Post-alveolars & affricates
    "ʃ": "SH",
    "ʒ": "ZH",
    "tʃ": "CH",
    "dʒ": "JH",
    # Velars
    "k": "K",
    "ɡ": "G",
    "g": "G",
    "ŋ": "NG",
    # Liquids, glides, glottal
    "l": "L",
    "ɹ": "R",
    "r": "R",
    "w": "W",
    "j": "Y",
    "y": "Y",
    "h": "HH",
    # Monophthongs
    "iː": "IY",
    "i": "IY",
    "ɪ": "IH",
    "ɛ": "EH",
    "e": "EH",
    "eː": "EH",
    "æ": "AE",
    "ɑː": "AA",
    "ɑ": "AA",
    "a": "AA",
    "aː": "AA",
    "ɔː": "AO",
    "ɔ": "AO",
    "ɒ": "AO",
    "ɒː": "AO",
    "ʌ": "AH",
    "ə": "AH",
    "əː": "ER",
    "ɐ": "AH",
    "ɜː": "ER",
    "ɜ": "ER",
    "uː": "UW",
    "u": "UW",
    "ʊ": "UH",
    # Diphthongs
    "eɪ": "EY",
    "aɪ": "AY",
    "ɔɪ": "OY",
    "oʊ": "OW",
    "əʊ": "OW",
    "oː": "OW",
    "aʊ": "AW",
    "ɪə": "IH",
    "eə": "EH",
    "ʊə": "UH",
}


def phoneme_to_viseme(phoneme: str) -> str:
    """Map a single IPA phoneme token to a valid CMU39 viseme code."""
    if not phoneme:
        return "REST"
    return _IPA_TO_CMU39_VISEME.get(phoneme, "REST")


def phonemes_to_visemes(phonemes: list[str]) -> list[str]:
    """Map a sequence of IPA phoneme tokens to CMU39 viseme codes."""
    if not phonemes:
        return ["REST"]
    return [phoneme_to_viseme(p) for p in phonemes]


# ---------------------------------------------------------------------------
# Text -> Words + Phonemes + Visemes
# ---------------------------------------------------------------------------
_WORD_TOKEN_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)*|\d+")


def extract_words(text: str) -> list[str]:
    """Extract clean English word tokens from raw text."""
    if not text:
        return []
    cleaned = text.replace("’", "'").replace("‘", "'").replace("-", " ").replace("/", " ")
    return _WORD_TOKEN_RE.findall(cleaned)


def text_to_phonemes(text: str, accent: Accent = "us") -> dict[str, Any]:
    """Convert text to IPA string, per-word IPA, phoneme tokens, and CMU39 visemes."""
    words_raw = extract_words(text)
    word_entries: list[dict[str, Any]] = []
    ipa_parts: list[str] = []

    for w in words_raw:
        ipa_body = lookup_word_ipa(w, accent=accent)
        ph_tokens = tokenize_ipa(ipa_body)
        visemes = phonemes_to_visemes(ph_tokens)
        ipa_formatted = f"/{ipa_body}/" if ipa_body else "//"
        if ipa_body:
            ipa_parts.append(ipa_body)
        word_entries.append(
            {
                "word": w,
                "ipa": ipa_formatted,
                "phonemes": ph_tokens,
                "visemes": visemes,
            }
        )

    ipa_text = f"/{' '.join(ipa_parts)}/" if ipa_parts else "//"
    return {
        "ipa_text": ipa_text,
        "words": word_entries,
    }


# ---------------------------------------------------------------------------
# Weighted Phonetic Edit Distance (exact=0.0, close=0.45, full=1.0)
# ---------------------------------------------------------------------------
_EXACT_EQUIV_GROUPS: tuple[frozenset[str], ...] = (
    frozenset({"ɹ", "r"}),
    frozenset({"ɡ", "g"}),
    frozenset({"ɛ", "e"}),
    frozenset({"iː", "i"}),
    frozenset({"uː", "u"}),
    frozenset({"ɑː", "ɑ", "a"}),
    frozenset({"ɔː", "ɔ"}),
    frozenset({"ɜː", "ɜ"}),
    frozenset({"oʊ", "əʊ"}),
)

_CANONICAL_MAP: dict[str, str] = {}
for _grp in _EXACT_EQUIV_GROUPS:
    _rep = min(_grp)
    for _sym in _grp:
        _CANONICAL_MAP[_sym] = _rep

_CLOSE_PAIR_RAW: tuple[tuple[str, str], ...] = (
    # Dental fricatives (classic Vietnamese errors)
    ("θ", "t"), ("θ", "s"), ("θ", "f"), ("θ", "ð"),
    ("ð", "d"), ("ð", "z"), ("ð", "v"),
    # Sibilants & affricates
    ("ʃ", "s"), ("ʃ", "tʃ"), ("ʃ", "ʒ"),
    ("ʒ", "z"), ("ʒ", "dʒ"),
    ("tʃ", "t"), ("tʃ", "dʒ"), ("tʃ", "s"),
    ("dʒ", "d"), ("dʒ", "z"),
    # Tense / lax vowels
    ("iː", "ɪ"), ("i", "ɪ"),
    ("uː", "ʊ"), ("u", "ʊ"),
    ("æ", "e"), ("æ", "ɛ"), ("æ", "ʌ"), ("æ", "ɑː"),
    # Liquids & nasals
    ("l", "ɹ"), ("l", "r"), ("l", "n"),
    ("n", "ŋ"), ("m", "n"),
    # Voicing & labiodental/labiovelar pairs
    ("p", "b"),
    ("t", "d"), ("t", "ɾ"), ("d", "ɾ"), ("t", "ʔ"),
    ("k", "ɡ"), ("k", "g"),
    ("f", "v"),
    ("v", "w"), ("v", "b"),
    ("s", "z"),
    # Open/mid vowel neighbors
    ("ɑː", "ɔː"), ("ɑː", "ɒ"), ("ɔː", "ɒ"), ("ɑː", "ʌ"),
    ("ʌ", "ə"), ("ɜː", "ə"), ("ɜː", "ɔː"), ("ɪ", "ɛ"), ("ɪ", "ə"),
    ("eɪ", "ɛ"), ("eɪ", "æ"), ("oʊ", "ɔː"), ("əʊ", "ɔː"),
    ("ɪə", "ɪ"), ("eə", "ɛ"), ("ʊə", "ʊ"),
)

_CLOSE_PAIRS: frozenset[tuple[str, str]] = frozenset(
    pair
    for a, b in _CLOSE_PAIR_RAW
    for pair in (
        (_CANONICAL_MAP.get(a, a), _CANONICAL_MAP.get(b, b)),
        (_CANONICAL_MAP.get(b, b), _CANONICAL_MAP.get(a, a)),
    )
)

APPROX_COST = 0.45
FULL_COST = 1.0


def phoneme_substitution_cost(expected: str, heard: str) -> float:
    """Weighted articulatory substitution cost between two IPA phoneme tokens."""
    if expected == heard:
        return 0.0
    ce = _CANONICAL_MAP.get(expected, expected)
    ch = _CANONICAL_MAP.get(heard, heard)
    if ce == ch:
        return 0.0
    if (ce, ch) in _CLOSE_PAIRS:
        return APPROX_COST
    return FULL_COST


# ---------------------------------------------------------------------------
# Vietnamese Articulatory Coaching Tips
# ---------------------------------------------------------------------------
_PHONEME_TIPS_VI: dict[str, str] = {
    "θ": "Âm /θ/: Đặt nhẹ đầu lưỡi giữa hai hàm răng rồi thổi hơi nhẹ (vô thanh), tránh đọc thành /t/ hoặc /s/.",
    "ð": "Âm /ð/: Đặt đầu lưỡi giữa hai răng và rung dây thanh quản (hữu thanh), tránh đọc thành /d/ hoặc /z/.",
    "ʃ": "Âm /ʃ/: Chu tròn môi nhẹ, nâng thân lưỡi gần vòm miệng và đẩy hơi rộng, tránh đọc dẹt thành /s/.",
    "ʒ": "Âm /ʒ/: Giữ khẩu hình chu nhẹ môi như âm /ʃ/ nhưng rung dây thanh quản rõ, tránh đọc thành /z/.",
    "tʃ": "Âm /tʃ/: Chặn hơi bằng đầu lưỡi ở lợi trên rồi bật nhanh sang /ʃ/ (vô thanh), tròn môi nhẹ.",
    "dʒ": "Âm /dʒ/: Khẩu hình giống /tʃ/ nhưng bật hơi kèm rung dây thanh quản (hữu thanh), tránh đọc thành /d/ hoặc /z/.",
    "iː": "Âm /iː/ vs /ɪ/: Kéo căng khóe miệng như mỉm cười và ngân dài cho /iː/, tránh đọc ngắn thành /ɪ/.",
    "i": "Âm /iː/ vs /ɪ/: Kéo nhẹ khóe miệng và giữ âm sáng rõ, tránh nhầm sang /ɪ/.",
    "ɪ": "Âm /ɪ/ vs /iː/: Thả lỏng môi và phát âm ngắn gọn cho /ɪ/, tránh kéo dài thành /iː/.",
    "uː": "Âm /uː/ vs /ʊ/: Chu tròn môi chặt và ngân dài cho /uː/, tránh thả lỏng thành /ʊ/.",
    "u": "Âm /uː/ vs /ʊ/: Chu tròn môi và ngân đủ độ dài cho /uː/.",
    "ʊ": "Âm /ʊ/ vs /uː/: Mở nhẹ môi, thả lỏng và đọc ngắn gọn cho /ʊ/, tránh kéo dài thành /uː/.",
    "æ": "Âm /æ/: Mở rộng hàm dưới và kéo nhẹ hai khóe miệng sang ngang (giữa /e/ và /a/), tránh đọc khép thành /e/.",
    "ɹ": "Âm /ɹ/: Cuộn nhẹ đầu lưỡi ra sau nhưng không chạm vòm miệng, hơi chu môi; tránh nhầm với /l/.",
    "r": "Âm /ɹ/: Cuộn nhẹ đầu lưỡi ra sau nhưng không chạm vòm miệng, hơi chu môi; tránh nhầm với /l/.",
    "l": "Âm /l/: Chạm chắc đầu lưỡi lên chân răng cửa trên rồi thả hơi sang hai bên, tránh nhầm với /ɹ/ hoặc /n/.",
    "p": "Âm /p/: Mím chặt hai môi rồi bật hơi mạnh (vô thanh), tránh đọc thành /b/.",
    "b": "Âm /b/: Mím hai môi rồi bật ra kèm rung dây thanh quản (hữu thanh).",
    "t": "Âm /t/: Đặt đầu lưỡi ở lợi trên rồi bật hơi dứt khoát (vô thanh), chú ý không nuốt âm ở cuối từ.",
    "d": "Âm /d/: Đặt đầu lưỡi ở lợi trên và bật kèm rung thanh quản (hữu thanh), giữ rõ ở cuối từ.",
    "k": "Âm /k/: Nâng cuống lưỡi chạm ngạc mềm rồi bật hơi vô thanh rõ, không bỏ sót ở cuối từ.",
    "ɡ": "Âm /ɡ/: Nâng cuống lưỡi chạm ngạc mềm và bật kèm rung thanh quản (hữu thanh), tránh đọc thành /k/.",
    "g": "Âm /ɡ/: Nâng cuống lưỡi chạm ngạc mềm và bật kèm rung thanh quản (hữu thanh), tránh đọc thành /k/.",
    "f": "Âm /f/: Chạm nhẹ răng cửa trên lên môi dưới rồi thổi hơi đều (vô thanh), tránh đọc thành /p/ hoặc /v/.",
    "v": "Âm /v/: Chạm răng cửa trên lên môi dưới và rung dây thanh quản (hữu thanh), tránh đọc thành /w/.",
    "w": "Âm /w/: Chu tròn môi gọn như chuẩn bị huýt sáo rồi mở nhanh, không để răng chạm môi như /v/.",
    "s": "Âm /s/: Khép nhẹ hai hàm răng và xì hơi sắc (vô thanh), nhớ phát rõ âm /s/ ở cuối từ.",
    "z": "Âm /z/: Khẩu hình giống /s/ nhưng rung rõ dây thanh quản (hữu thanh), không nuốt âm ở cuối từ.",
    "ŋ": "Âm /ŋ/: Nâng cuống lưỡi chạm ngạc mềm cho hơi thoát qua mũi (giống 'ng'), tránh đọc thành /n/.",
    "ɜː": "Âm /ɜː/: Môi hơi tròn thả lỏng, nâng giữa lưỡi và ngân đều âm 'ơ' dài.",
    "ɑː": "Âm /ɑː/: Mở rộng miệng theo chiều dọc, hạ thấp cuống lưỡi và ngân dài.",
    "ɔː": "Âm /ɔː/: Tròn môi vừa phải, hạ hàm nhẹ và ngân dài âm /ɔː/.",
    "ɒ": "Âm /ɒ/: Mở hàm tròn nhẹ môi và đọc ngắn gọn âm /ɒ/ (giọng Anh–Anh).",
}

_FINAL_CONSONANTS_VI: frozenset[str] = frozenset({"t", "d", "k", "s", "z"})


def get_phoneme_tip_vi(
    expected: str | None,
    heard: str | None,
    *,
    is_final: bool = False,
) -> str | None:
    """Return a concrete Vietnamese articulatory coaching tip for a phoneme mismatch."""
    if not expected:
        if heard:
            return f"Thừa âm /{heard}/: Hãy giữ luồng hơi gọn, không thêm âm phụ ngoài phiên âm gốc."
        return None

    # Highlight dropped/mispronounced final consonants (/t, d, k, s, z/)
    if is_final and expected in _FINAL_CONSONANTS_VI and (heard is None or heard != expected):
        return (
            f"Âm cuối /{expected}/: Người Việt hay nuốt âm cuối; "
            f"hãy bật nhẹ nhưng rõ âm /{expected}/ ở cuối từ để phân biệt nghĩa."
        )

    tip = _PHONEME_TIPS_VI.get(expected)
    if tip:
        return tip
    return f"Âm /{expected}/: Nghe chậm giọng mẫu và điều chỉnh khẩu hình đúng vị trí cho âm /{expected}/."


# ---------------------------------------------------------------------------
# DP Aligners (Phoneme-Level & Word-Level)
# ---------------------------------------------------------------------------
def align_phonemes(
    expected_phonemes: list[str],
    heard_phonemes: list[str],
) -> tuple[float, list[dict[str, Any]]]:
    """Align expected vs heard phoneme sequences via weighted phonetic edit distance."""
    m = len(expected_phonemes)
    n = len(heard_phonemes)

    # DP table of (cost, op) where op in {'M' (match/sub), 'D' (delete exp), 'I' (insert heard)}
    dp: list[list[float]] = [[0.0] * (n + 1) for _ in range(m + 1)]
    back: list[list[str]] = [[""] * (n + 1) for _ in range(m + 1)]

    for i in range(1, m + 1):
        dp[i][0] = float(i) * FULL_COST
        back[i][0] = "D"
    for j in range(1, n + 1):
        dp[0][j] = float(j) * FULL_COST
        back[0][j] = "I"

    for i in range(1, m + 1):
        ep = expected_phonemes[i - 1]
        for j in range(1, n + 1):
            hp = heard_phonemes[j - 1]
            sub_cost = dp[i - 1][j - 1] + phoneme_substitution_cost(ep, hp)
            del_cost = dp[i - 1][j] + FULL_COST
            ins_cost = dp[i][j - 1] + FULL_COST

            best = sub_cost
            op = "M"
            if del_cost < best:
                best = del_cost
                op = "D"
            if ins_cost < best:
                best = ins_cost
                op = "I"
            dp[i][j] = best
            back[i][j] = op

    # Backtrack
    aligned_raw: list[tuple[str | None, str | None, float, int | None]] = []
    i, j = m, n
    while i > 0 or j > 0:
        op = back[i][j]
        if op == "M":
            ep = expected_phonemes[i - 1]
            hp = heard_phonemes[j - 1]
            c = phoneme_substitution_cost(ep, hp)
            aligned_raw.append((ep, hp, c, i - 1))
            i -= 1
            j -= 1
        elif op == "D":
            ep = expected_phonemes[i - 1]
            aligned_raw.append((ep, None, FULL_COST, i - 1))
            i -= 1
        else:
            hp = heard_phonemes[j - 1]
            aligned_raw.append((None, hp, FULL_COST, None))
            j -= 1

    aligned_raw.reverse()

    items: list[dict[str, Any]] = []
    for ep, hp, cost, exp_idx in aligned_raw:
        if cost == 0.0:
            status = "ok"
            tip_vi = None
        elif cost < FULL_COST:
            status = "approx"
            is_final = exp_idx is not None and exp_idx == m - 1 and m >= 2
            tip_vi = get_phoneme_tip_vi(ep, hp, is_final=is_final)
        else:
            status = "miss"
            is_final = exp_idx is not None and exp_idx == m - 1 and m >= 2
            tip_vi = get_phoneme_tip_vi(ep, hp, is_final=is_final)
        items.append(
            {
                "expected": ep,
                "heard": hp,
                "status": status,
                "tip_vi": tip_vi,
            }
        )

    return dp[m][n], items


def _word_pair_distance(exp_entry: dict[str, Any], heard_entry: dict[str, Any]) -> float:
    """Normalized phonetic distance [0..1] between an expected word and a heard word."""
    if exp_entry["word"].lower() == heard_entry["word"].lower():
        return 0.0
    ep = exp_entry["phonemes"]
    hp = heard_entry["phonemes"]
    if not ep and not hp:
        return 0.0
    cost, _ = align_phonemes(ep, hp)
    return min(1.0, cost / max(len(ep), len(hp), 1))


def _align_word_lists(
    exp_words: list[dict[str, Any]],
    heard_words: list[dict[str, Any]],
) -> tuple[list[tuple[dict[str, Any], dict[str, Any] | None]], list[dict[str, Any]]]:
    """Align expected word sequence against heard word sequence via phonetic-weighted DP.

    Returns (aligned_expected_pairs, extra_inserted_heard_words).
    """
    m = len(exp_words)
    n = len(heard_words)
    dp: list[list[float]] = [[0.0] * (n + 1) for _ in range(m + 1)]
    back: list[list[str]] = [[""] * (n + 1) for _ in range(m + 1)]

    for i in range(1, m + 1):
        dp[i][0] = float(i)
        back[i][0] = "D"
    for j in range(1, n + 1):
        dp[0][j] = float(j)
        back[0][j] = "I"

    for i in range(1, m + 1):
        for j in range(1, n + 1):
            dist = _word_pair_distance(exp_words[i - 1], heard_words[j - 1])
            # Slight weight >1.0 ensures a completely unrelated word prefers pairing with
            # an identical neighbor if one exists, while 1-to-1 substitutions still pair cleanly.
            sub_cost = dp[i - 1][j - 1] + (dist * 1.15)
            del_cost = dp[i - 1][j] + 1.0
            ins_cost = dp[i][j - 1] + 1.0

            best = sub_cost
            op = "M"
            if del_cost < best:
                best = del_cost
                op = "D"
            if ins_cost < best:
                best = ins_cost
                op = "I"
            dp[i][j] = best
            back[i][j] = op

    aligned_expected: list[tuple[dict[str, Any], dict[str, Any] | None]] = []
    extra_heard: list[dict[str, Any]] = []
    i, j = m, n
    while i > 0 or j > 0:
        op = back[i][j]
        if op == "M":
            aligned_expected.append((exp_words[i - 1], heard_words[j - 1]))
            i -= 1
            j -= 1
        elif op == "D":
            aligned_expected.append((exp_words[i - 1], None))
            i -= 1
        else:
            extra_heard.append(heard_words[j - 1])
            j -= 1

    aligned_expected.reverse()
    extra_heard.reverse()
    return aligned_expected, extra_heard


def _collect_top_tips(word_results: list[dict[str, Any]], limit: int = 3) -> list[str]:
    """Collect up to `limit` unique Vietnamese coaching tips prioritized by impact."""
    tips: list[str] = []
    seen: set[str] = set()
    for w in word_results:
        for ph in w.get("phonemes", []):
            tip = ph.get("tip_vi")
            if tip and tip not in seen:
                seen.add(tip)
                tips.append(tip)
                if len(tips) >= limit:
                    return tips
    return tips


def _build_assessment_from_word_pairs(
    exp_words: list[dict[str, Any]],
    heard_word_entries: list[dict[str, Any]],
    *,
    engine: Literal["phoneme_aligner", "openpronounce_wav2vec2"],
    duration_ms: int | None = None,
    override_heard_ipa: str | None = None,
) -> dict[str, Any]:
    """Core assessment scorer shared by Tier 1 and Tier 2."""
    if not exp_words:
        return {
            "score": 0,
            "engine": engine,
            "expected_ipa": "//",
            "heard_ipa": "",
            "phoneme_error_rate": 1.0,
            "word_error_rate": 1.0,
            "words": [],
            "coaching_tips_vi": [],
        }

    expected_ipa = f"/{' '.join(w['ipa'].strip('/') for w in exp_words if w['ipa'].strip('/'))}/"
    if override_heard_ipa is not None:
        heard_ipa = override_heard_ipa
    elif heard_word_entries:
        heard_ipa = f"/{' '.join(w['ipa'].strip('/') for w in heard_word_entries if w['ipa'].strip('/'))}/"
    else:
        heard_ipa = ""

    aligned_pairs, extra_heard = _align_word_lists(exp_words, heard_word_entries)

    total_expected_phonemes = sum(max(len(w["phonemes"]), 1) for w in exp_words)
    total_phoneme_cost = 0.0
    total_word_error = 0.0
    word_results: list[dict[str, Any]] = []

    for exp_w, heard_w in aligned_pairs:
        exp_ph = exp_w["phonemes"]
        visemes = exp_w["visemes"]

        if heard_w is None:
            ph_cost = float(max(len(exp_ph), 1))
            total_phoneme_cost += ph_cost
            total_word_error += 1.0
            ph_items = [
                {
                    "expected": p,
                    "heard": None,
                    "status": "miss",
                    "tip_vi": get_phoneme_tip_vi(
                        p,
                        None,
                        is_final=(idx == len(exp_ph) - 1 and len(exp_ph) >= 2),
                    ),
                }
                for idx, p in enumerate(exp_ph)
            ]
            word_results.append(
                {
                    "word": exp_w["word"],
                    "status": "miss",
                    "expected_ipa": exp_w["ipa"],
                    "heard_ipa": "",
                    "confidence": 0.0,
                    "phonemes": ph_items,
                    "visemes": visemes,
                }
            )
            continue

        heard_ph = heard_w["phonemes"]
        # Exact text match shortcuts to 0 cost even for heteronyms
        if exp_w["word"].lower() == heard_w["word"].lower():
            ph_cost = 0.0
            ph_items = [
                {"expected": p, "heard": p, "status": "ok", "tip_vi": None}
                for p in exp_ph
            ]
        else:
            ph_cost, ph_items = align_phonemes(exp_ph, heard_ph)

        total_phoneme_cost += ph_cost
        denom = max(len(exp_ph), len(heard_ph), 1)
        norm_err = ph_cost / denom
        confidence = round(max(0.0, min(1.0, 1.0 - norm_err)), 3)

        if ph_cost == 0.0:
            w_status = "ok"
        elif norm_err <= 0.45:
            w_status = "approx"
            total_word_error += 0.5
        else:
            w_status = "miss"
            total_word_error += 1.0

        word_results.append(
            {
                "word": exp_w["word"],
                "status": w_status,
                "expected_ipa": exp_w["ipa"],
                "heard_ipa": heard_w["ipa"],
                "confidence": confidence,
                "phonemes": ph_items,
                "visemes": visemes,
            }
        )

    # Penalize extra inserted words that did not align to any expected word
    for ins_w in extra_heard:
        total_word_error += 1.0
        total_phoneme_cost += float(max(len(ins_w["phonemes"]), 1))

    per = round(min(1.0, total_phoneme_cost / max(total_expected_phonemes, 1)), 4)
    wer = round(min(1.0, total_word_error / max(len(exp_words), 1)), 4)

    raw_score = round(100.0 * (0.65 * (1.0 - per) + 0.35 * (1.0 - wer)))
    score = max(0, min(100, int(raw_score)))

    # Mild pacing/fluency adjustment if duration_ms is wildly too short (<150ms) for multi-word text
    if duration_ms is not None and 0 <= duration_ms < 150 and len(exp_words) >= 2 and score > 0:
        score = max(0, score - 5)

    coaching_tips = _collect_top_tips(word_results, limit=3)

    return {
        "score": score,
        "engine": engine,
        "expected_ipa": expected_ipa,
        "heard_ipa": heard_ipa,
        "phoneme_error_rate": per,
        "word_error_rate": wer,
        "words": word_results,
        "coaching_tips_vi": coaching_tips,
    }


def assess_pronunciation_tier1(
    expected_text: str,
    spoken_transcript: str,
    accent: Accent = "us",
    duration_ms: int | None = None,
) -> dict[str, Any]:
    """Tier 1 deterministic IPA phoneme aligner & weighted feature scorer."""
    exp_info = text_to_phonemes(expected_text, accent=accent)
    heard_info = text_to_phonemes(spoken_transcript, accent=accent)
    return _build_assessment_from_word_pairs(
        exp_info["words"],
        heard_info["words"],
        engine="phoneme_aligner",
        duration_ms=duration_ms,
    )


# ---------------------------------------------------------------------------
# Tier 2 Optional OpenPronounce (Wav2Vec2) Adapter
# ---------------------------------------------------------------------------
def _decode_audio_base64(audio_base64: str) -> tuple[bytes, str] | None:
    """Decode optional base64 audio payload (<= 2.5 MB) and infer file extension."""
    raw = (audio_base64 or "").strip()
    if not raw:
        return None
    ext = ".wav"
    if raw.startswith("data:") and "," in raw:
        header, raw = raw.split(",", 1)
        header_low = header.lower()
        if "webm" in header_low:
            ext = ".webm"
        elif "mp4" in header_low or "m4a" in header_low:
            ext = ".mp4"
        elif "ogg" in header_low:
            ext = ".ogg"
    raw = re.sub(r"\s+", "", raw)
    if not raw:
        return None
    try:
        decoded = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        return None
    if not decoded or len(decoded) > MAX_DECODED_AUDIO_BYTES:
        return None

    # Sniff container magic bytes when header didn't specify
    if decoded.startswith(b"RIFF"):
        ext = ".wav"
    elif decoded.startswith(b"\x1a\x45\xdf\xa3"):
        ext = ".webm"
    elif decoded.startswith(b"OggS"):
        ext = ".ogg"
    elif len(decoded) >= 12 and decoded[4:8] == b"ftyp":
        ext = ".mp4"
    return decoded, ext


def _resolve_openpronounce_timeout(timeout_sec: float | None = None) -> float:
    """Resolve effective end-to-end Tier 2 timeout budget in seconds."""
    if timeout_sec is not None:
        return max(0.0, float(timeout_sec))
    raw_env = os.getenv("OPENPRONOUNCE_TIMEOUT_SEC")
    if raw_env:
        try:
            parsed = float(raw_env)
            if parsed > 0:
                return parsed
        except ValueError:
            pass
    return float(OPENPRONOUNCE_TIMEOUT_SEC)


def _run_openpronounce_sync(
    openpronounce_mod: Any,
    audio_bytes: bytes,
    ext: str,
    expected_text: str,
    *,
    deadline: float | None = None,
) -> Any:
    """Blocking call executed in a worker thread with thread-owned slot lock & temp cleanup."""
    if deadline is not None:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return None
        acquired = _OPENPRONOUNCE_LOCK.acquire(timeout=remaining)
    else:
        acquired = _OPENPRONOUNCE_LOCK.acquire(blocking=True)

    if not acquired:
        return None

    tmp_path = ""
    try:
        if deadline is not None and time.monotonic() >= deadline:
            return None
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            tmp_path = tmp.name
            tmp.write(audio_bytes)
        return openpronounce_mod.compare_audio_with_text(tmp_path, expected_text)
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        _OPENPRONOUNCE_LOCK.release()


def _normalize_openpronounce_result(
    raw_result: Any,
    expected_text: str,
    accent: Accent,
    duration_ms: int | None,
) -> dict[str, Any]:
    """Normalize `openpronounce.compare_audio_with_text` output into our exact API contract."""
    exp_info = text_to_phonemes(expected_text, accent=accent)
    exp_words = exp_info["words"]

    data: dict[str, Any] = {}
    if isinstance(raw_result, dict):
        data = raw_result
    elif raw_result is not None:
        for attr in (
            "heard_ipa", "predicted_ipa", "actual_ipa", "observed_ipa",
            "expected_ipa", "transcript", "spoken_transcript", "words", "score",
        ):
            if hasattr(raw_result, attr):
                data[attr] = getattr(raw_result, attr)

    # Case 1: Adapter returned per-word IPA entries
    raw_words = data.get("words")
    if isinstance(raw_words, list) and raw_words:
        heard_entries: list[dict[str, Any]] = []
        for idx, item in enumerate(raw_words):
            if not isinstance(item, dict):
                continue
            h_ipa_raw = (
                item.get("heard_ipa")
                or item.get("predicted_ipa")
                or item.get("actual_ipa")
                or item.get("ipa")
                or ""
            )
            h_ipa_norm = _normalize_external_ipa(str(h_ipa_raw))
            h_ph = tokenize_ipa(h_ipa_norm)
            w_label = str(item.get("word") or (exp_words[idx]["word"] if idx < len(exp_words) else ""))
            heard_entries.append(
                {
                    "word": w_label if h_ph else "",
                    "ipa": f"/{h_ipa_norm}/" if h_ipa_norm else "",
                    "phonemes": h_ph,
                    "visemes": phonemes_to_visemes(h_ph),
                }
            )
        usable_entries = [h for h in heard_entries if h["phonemes"]]
        if usable_entries:
            # Ensure phoneme-based comparison runs even if label matches expected word
            for he in usable_entries:
                he["word"] = f"__acoustic_{he['ipa']}"
            return _build_assessment_from_word_pairs(
                exp_words,
                usable_entries,
                engine="openpronounce_wav2vec2",
                duration_ms=duration_ms,
            )

    # Case 2: Adapter returned utterance-level heard/predicted IPA string
    heard_ipa_raw = (
        data.get("heard_ipa")
        or data.get("predicted_ipa")
        or data.get("actual_ipa")
        or data.get("observed_ipa")
        or ""
    )
    if isinstance(heard_ipa_raw, str) and heard_ipa_raw.strip():
        cleaned_heard = _normalize_external_ipa(heard_ipa_raw)
        ipa_chunks = [c for c in cleaned_heard.split() if c]
        # If openpronounce returned continuous IPA without word spaces for a single word
        if not ipa_chunks:
            ipa_chunks = [cleaned_heard]
        heard_entries = []
        for chunk in ipa_chunks:
            ph = tokenize_ipa(chunk)
            if ph:
                heard_entries.append(
                    {
                        "word": f"__acoustic_{chunk}",
                        "ipa": f"/{chunk}/",
                        "phonemes": ph,
                        "visemes": phonemes_to_visemes(ph),
                    }
                )
        return _build_assessment_from_word_pairs(
            exp_words,
            heard_entries,
            engine="openpronounce_wav2vec2",
            duration_ms=duration_ms,
            override_heard_ipa=f"/{' '.join(ipa_chunks)}/" if ipa_chunks else "",
        )

    # Case 3: Adapter returned a recognized transcript string
    transcript = data.get("transcript") or data.get("spoken_transcript")
    if isinstance(transcript, str):
        heard_info = text_to_phonemes(transcript, accent=accent)
        return _build_assessment_from_word_pairs(
            exp_words,
            heard_info["words"],
            engine="openpronounce_wav2vec2",
            duration_ms=duration_ms,
        )

    # Case 4: Minimal score-only response (never fabricate heard_ipa, per-phoneme status, or tips)
    raw_score = data.get("score")
    if isinstance(raw_score, (int, float)) and not isinstance(raw_score, bool):
        pct = raw_score * 100.0 if 0.0 <= raw_score <= 1.0 else float(raw_score)
        score_int = max(0, min(100, round(pct)))
        err = round(1.0 - (score_int / 100.0), 4)
        word_status = "ok" if score_int >= 85 else ("approx" if score_int >= 55 else "miss")
        words_out = [
            {
                "word": w["word"],
                "status": word_status,
                "expected_ipa": w["ipa"],
                "heard_ipa": "",
                "confidence": round(score_int / 100.0, 3),
                "phonemes": [],
                "visemes": w["visemes"],
            }
            for w in exp_words
        ]
        return {
            "score": score_int,
            "engine": "openpronounce_wav2vec2",
            "expected_ipa": exp_info["ipa_text"],
            "heard_ipa": "",
            "phoneme_error_rate": err,
            "word_error_rate": err,
            "words": words_out,
            "coaching_tips_vi": [],
        }

    raise ValueError("Unsupported openpronounce response format")


async def assess_pronunciation(
    expected_text: str,
    spoken_transcript: str = "",
    accent: Accent = "us",
    duration_ms: int | None = None,
    audio_base64: str | None = None,
    tier2_timeout_sec: float | None = None,
) -> dict[str, Any]:
    """Assess pronunciation using Tier 2 (if enabled & available) with graceful Tier 1 fallback."""
    if os.getenv("OPENPRONOUNCE_ENABLED") == "1" and audio_base64:
        decoded_pair = _decode_audio_base64(audio_base64)
        if decoded_pair is not None:
            try:
                openpronounce_mod = importlib.import_module("openpronounce")
                if hasattr(openpronounce_mod, "compare_audio_with_text"):
                    audio_bytes, ext = decoded_pair
                    budget = _resolve_openpronounce_timeout(tier2_timeout_sec)
                    if budget > 0:
                        deadline = time.monotonic() + budget
                        raw_result = await asyncio.wait_for(
                            asyncio.to_thread(
                                _run_openpronounce_sync,
                                openpronounce_mod,
                                audio_bytes,
                                ext,
                                expected_text,
                                deadline=deadline,
                            ),
                            timeout=budget,
                        )
                        if raw_result is not None:
                            return await run_in_pronunciation_executor(
                                _normalize_openpronounce_result,
                                raw_result,
                                expected_text=expected_text,
                                accent=accent,
                                duration_ms=duration_ms,
                            )
                        logger.warning(
                            "Tier 2 openpronounce skipped (slot busy or deadline exceeded after %.2fs); falling back to Tier 1.",
                            budget,
                        )
            except ImportError:
                logger.info("OPENPRONOUNCE_ENABLED=1 but 'openpronounce' is not installed; falling back to Tier 1.")
            except asyncio.TimeoutError:
                logger.warning("Tier 2 openpronounce timed out; falling back to Tier 1.")
            except Exception as exc:
                logger.warning("Tier 2 openpronounce inference failed (%s); falling back to Tier 1.", exc)

    return await run_in_pronunciation_executor(
        assess_pronunciation_tier1,
        expected_text=expected_text,
        spoken_transcript=spoken_transcript,
        accent=accent,
        duration_ms=duration_ms,
    )
