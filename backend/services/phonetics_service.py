import re
from functools import lru_cache

def _ipa(word: str) -> str:
    try:
        import eng_to_ipa
        return eng_to_ipa.convert(word)
    except Exception:
        return ""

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
def get_word_ipa(raw_term: str) -> str:
    """
    Converts a word or phrase to international phonetic alphabet (IPA) /.../
    Supports single words and multi-word phrases (phrasal verbs, idioms, compounds).
    Returns "" when out-of-vocabulary instead of wrapping the raw English word.
    """
    cleaned = clean_term_for_phonetics(raw_term)
    if not cleaned:
        return ""
    
    try:
        words = cleaned.split()
        if len(words) == 1:
            raw_conv = _ipa(words[0])
            if raw_conv.endswith("*"):
                raw_conv = _ipa(words[0].lower())
            if "*" in raw_conv:
                return ""
            converted = raw_conv.strip()
            if converted:
                return f"/{converted}/"
            return ""

        # Multi-word phrase: convert word by word to avoid whole-phrase failure
        converted_words = []
        any_in_vocab = False
        for w in words:
            res = _ipa(w)
            if res.endswith("*"):
                res = _ipa(w.lower())
            if "*" not in res and res.strip():
                any_in_vocab = True
                converted_words.append(res.strip())
            else:
                # If a token in a multi-word phrase is OOV, fail closed so we don't leak raw English as IPA
                return ""
        
        if not any_in_vocab:
            return ""
        joined = " ".join(converted_words)
        if joined:
            return f"/{joined}/"
        return ""
    except Exception:
        return ""

def get_batch_ipa(terms: list[str]) -> dict[str, str]:
    """
    Converts a batch of terms to their corresponding IPA representations.
    Returns a dictionary mapping {original_term: ipa_string}
    """
    result = {}
    for term in terms:
        result[term] = get_word_ipa(term)
    return result
