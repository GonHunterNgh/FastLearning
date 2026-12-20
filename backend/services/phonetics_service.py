import logging
import re
import sqlite3
from functools import lru_cache
from pathlib import Path

from services.cambridge_phonetics import normalize_to_cambridge_ipa

logger = logging.getLogger("phonetics_service")


def _load_cmu_dict() -> dict[str, list[str]] | None:
    """Load eng_to_ipa's CMU_dict.db once into memory and close connection cleanly."""
    try:
        import eng_to_ipa
        db_path = Path(eng_to_ipa.__file__).resolve().parent / "resources" / "CMU_dict.db"
        if not db_path.is_file():
            logger.warning("CMU_dict.db not found at %s; phonetics will fallback to eng_to_ipa.convert", db_path)
            return None
        cmu: dict[str, list[str]] = {}
        conn = sqlite3.connect(str(db_path))
        try:
            for word, phonemes in conn.execute("SELECT word, phonemes FROM dictionary"):
                cmu.setdefault(word, []).append(phonemes)
        finally:
            conn.close()
        return cmu
    except Exception as exc:
        logger.warning("Failed to preload CMU_dict.db: %s", exc)
        return None


_CMU_DICT: dict[str, list[str]] | None = _load_cmu_dict()


_CMU_PUNCT_STRIP = '!"#$%&\'()*+,-./:;<=>/?@[\\]^_`{|}~«» '


def is_in_cmu(word: str) -> bool:
    """Check whether all tokens of a word/phrase exist in the preloaded in-memory CMU dict (zero SQLite FDs).

    Matches eng_to_ipa.isin_cmu semantics (split + preprocess per token, True iff all tokens are present).
    """
    if not word or not isinstance(word, str):
        return False
    tokens = [w.strip(_CMU_PUNCT_STRIP).lower() for w in word.split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return False
    if _CMU_DICT is not None:
        return all(tok in _CMU_DICT for tok in tokens)
    try:
        import eng_to_ipa
        return bool(eng_to_ipa.isin_cmu(" ".join(tokens)))
    except Exception:
        return False


@lru_cache(maxsize=32768)
def _ipa_cached(word_lower: str) -> str:
    if _CMU_DICT is not None:
        try:
            from eng_to_ipa import transcribe as _et
            words = [_et.preserve_punc(w)[0] for w in word_lower.split()]
            if not words:
                return ""
            cmu = [_CMU_DICT.get(w[1], [f"__IGNORE__{w[1]}"]) for w in words]
            ipa = _et.cmu_to_ipa(cmu, stress_marking="both")
            ipa = _et._punct_replace_word(words, ipa)
            return _et.get_top(ipa)
        except Exception as exc:
            logger.warning("eng_to_ipa private API path failed (%s); falling back to convert()", exc)
    try:
        import eng_to_ipa
        return eng_to_ipa.convert(word_lower)
    except Exception:
        return ""


def _ipa(word: str) -> str:
    if not word:
        return ""
    return _ipa_cached(word.lower())

# Characteristic IPA characters (including script g U+0261)
IPA_CHARS = set("əɪʊæʌɔɒɑɜɛɐɤɨʉɯɵθðʃʒŋɡʔɹɾɲɬɮʋɣχʁˈˌːˑ")

# British to American common normalization for IPA dictionary lookup
BRITISH_TO_AMERICAN = [
    (r"\bpublicise\b", "publicize"),
    (r"\bpublicising\b", "publicizing"),
    (r"\bpublicised\b", "publicized"),
    (r"\brecognise\b", "recognize"),
    (r"\borganise\b", "organize"),
    (r"\bcolour\b", "color"),
    (r"\bflavour\b", "flavor"),
    (r"\bneighbour\b", "neighbor"),
]

def clean_term_for_phonetics(raw_term: str) -> str:
    """
    Cleans raw card term into a headword suitable for phonetic conversion:
    - Extracts first line before newline
    - Strips bracketed annotations/IPA [...] and slash-enclosed IPA /.../
    - Strips POS tags like (n), (v), (adj - ...)
    - Expands common dictionary abbreviations (sb, sth, s.o., s.t.)
    - Cleans punctuation and replaces slashes/hyphens with spaces
    """
    if not raw_term:
        return ""
    
    # 1. Take primary line before newline
    primary = raw_term.split("\n")[0].strip()
    
    # 1a. Strip bracketed segments e.g. [fəˈnɑməˌnɑn], [U], [C1]
    primary = re.sub(r"\[[^\]]*\]", " ", primary).strip()

    # 1a-2. Strip slash-enclosed IPA segments only when they contain IPA characters
    # (preserves legitimate slash compounds like "and/or", "24/7", "N/A")
    primary = re.sub(
        r"/([^/\n]+)/",
        lambda m: " " if any(ch in IPA_CHARS for ch in m.group(1)) else m.group(0),
        primary,
    ).strip()

    # 1b. Strip inline example sentences in quotes (e.g. balance (n) "I checked...")
    if any(q in primary for q in ['"', '“', '”', '‘', '’']):
        primary = re.split(r'["“”‘’]', primary)[0].strip()

    # 1c. If POS in parentheses is followed by sentence text (e.g. "balance (n) I checked my bank balance..."), strip text after POS
    m_pos = re.search(r'\s*\((?:n|v|adj|adv|prep|conj|pron|phr(?:\s*v)?|idiom|noun|verb|adjective|adverb)[^\)]*\)', primary, flags=re.IGNORECASE)
    if m_pos and len(primary) > m_pos.end():
        primary = primary[:m_pos.end()].strip()

    # 2. Remove parenthetical notes e.g. (v), (adj - đứng trước n), (phrasal v)
    primary = re.sub(r"\([^)]*\)", "", primary).strip()
    
    # 3. Expand common dictionary abbreviations
    primary = re.sub(r"(?i)\b(sb|s\.b\.)\b", "somebody", primary)
    primary = re.sub(r"(?i)\b(sth|s\.t\.h\.)\b", "something", primary)
    primary = re.sub(r"(?i)(?:^|\s)s\.o\.?(?=\s|$)", " someone", primary)
    primary = re.sub(r"(?i)(?:^|\s)s\.t\.?(?=\s|$)", " something", primary)

    # 4. Replace slashes and hyphens with spaces for compound terms
    cleaned = primary.replace("/", " ").replace("-", " ")
    
    # 5. Remove extra non-word symbols except apostrophes
    cleaned = re.sub(r"[^\w\s']", " ", cleaned)
    
    # 6. Normalize British spellings
    for pattern, replacement in BRITISH_TO_AMERICAN:
        cleaned = re.sub(pattern, replacement, cleaned, flags=re.IGNORECASE)
        
    return re.sub(r"\s+", " ", cleaned).strip()

@lru_cache(maxsize=16384)
def _lookup_cleaned_ipa(cleaned_lower: str) -> str:
    if not cleaned_lower:
        return ""
    try:
        words = cleaned_lower.split()
        if len(words) == 1:
            raw_conv = _ipa(words[0])
            if "*" in raw_conv:
                return ""
            converted = raw_conv.strip()
            return normalize_to_cambridge_ipa(f"/{converted}/", accent="us", word=words[0]) if converted else ""

        # Multi-word phrase: convert word by word to avoid whole-phrase failure
        converted_words = []
        any_in_vocab = False
        for w in words:
            res = _ipa(w)
            if "*" not in res and res.strip():
                any_in_vocab = True
                converted_words.append(res.strip())
            else:
                # If a token in a multi-word phrase is OOV, fail closed so we don't leak raw English as IPA
                return ""

        if not any_in_vocab:
            return ""
        joined = " ".join(converted_words)
        return normalize_to_cambridge_ipa(f"/{joined}/", accent="us") if joined else ""
    except Exception:
        return ""


def get_word_ipa(raw_term: str) -> str:
    """
    Converts a word or phrase to international phonetic alphabet (IPA) /.../
    Supports single words and multi-word phrases (phrasal verbs, idioms, compounds).
    Returns "" when out-of-vocabulary instead of wrapping the raw English word.
    """
    cleaned = clean_term_for_phonetics(raw_term)
    if not cleaned:
        return ""
    return _lookup_cleaned_ipa(cleaned.lower())


get_word_ipa.cache_info = _lookup_cleaned_ipa.cache_info
get_word_ipa.cache_clear = _lookup_cleaned_ipa.cache_clear


def get_batch_ipa(terms: list[str]) -> dict[str, str]:
    """
    Converts a batch of terms to their corresponding IPA representations.
    Returns a dictionary mapping {original_term: ipa_string}.
    Non-string entries are ignored safely (hashable non-strings coerced or skipped without raising).
    """
    result = {}
    for term in terms or []:
        if not isinstance(term, str):
            continue
        if len(term) > 200:
            result[term] = ""
            continue
        result[term] = get_word_ipa(term)
    return result
