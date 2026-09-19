import re
import eng_to_ipa as ipa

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
    - Strips POS tags like (n), (v), (adj - ...)
    - Cleans punctuation and replaces slashes/hyphens with spaces
    """
    if not raw_term:
        return ""
    
    # 1. Take primary line before newline
    primary = raw_term.split("\n")[0].strip()
    
    # 2. Remove parenthetical notes e.g. (v), (adj - đứng trước n), (phrasal v)
    primary = re.sub(r"\([^)]*\)", "", primary).strip()
    
    # 3. Replace slashes and hyphens with spaces for compound terms
    cleaned = primary.replace("/", " ").replace("-", " ")
    
    # 4. Remove extra non-word symbols except apostrophes
    cleaned = re.sub(r"[^\w\s']", " ", cleaned)
    
    # 5. Normalize British spellings
    for pattern, replacement in BRITISH_TO_AMERICAN:
        cleaned = re.sub(pattern, replacement, cleaned, flags=re.IGNORECASE)
        
    return re.sub(r"\s+", " ", cleaned).strip()

def get_word_ipa(raw_term: str) -> str:
    """
    Converts a word or phrase to international phonetic alphabet (IPA) /.../
    """
    cleaned = clean_term_for_phonetics(raw_term)
    if not cleaned:
        return ""
    
    try:
        converted = ipa.convert(cleaned)
        # Remove any stray asterisks left by eng_to_ipa for unknown words
        converted = converted.replace("*", "").strip()
        if converted:
            return f"/{converted}/"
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
