"""Cambridge-style English IPA normalization & orthographic syllabification.

Pure deterministic functions (zero external calls, zero copyrighted data):
- Normalizes eSpeak / CMU / ipa-dict symbols into Cambridge Learner IPA.
- Moves stress marks (ˈ, ˌ) from pre-vowel position to syllable-onset position.
- Inserts syllable dots (.) following English Maximal Onset Principle,
  omitting dots immediately before ˈ or ˌ (exact Cambridge convention:
  /əˈbæn.dən/, /ˌæk.wɪˈzɪʃ.ən/, /ˈkʌm.fə.tə.bəl/).
- Provides deterministic orthographic syllable division (e.g. a·ban·don)
  and syllable counting for UI display.
"""

from __future__ import annotations

import re

# Valid English syllable onsets (using canonical IPA 'ɡ' U+0261 and 'r')
_ONSETS_3 = frozenset({
    "spl", "spr", "str", "skr", "skw", "spj", "stj", "skj",
})

_ONSETS_2 = frozenset({
    "pl", "pr", "pj", "bl", "br", "bj",
    "tr", "tw", "tj", "dr", "dw", "dj",
    "kl", "kr", "kw", "kj", "ɡl", "ɡr", "ɡw", "ɡj",
    "fl", "fr", "fj", "vj",
    "θr", "θw", "θj", "ʃr",
    "sp", "st", "sk", "sm", "sn", "sl", "sw", "sj", "sf",
    "zj", "mj", "nj", "hj", "lj",
})

# Short lax stressed vowels that attract a single following consonant into coda
# when the next syllable is unstressed (matches Cambridge /əˈbɪl.ə.ti/, /ˈæk.wɪ.zɪʃ.ən/)
_LAX_SHORT_VOWELS = frozenset({"ɪ", "e", "ɛ", "æ", "ʌ", "ɒ", "ʊ"})

# Multi-char vowel nuclei ordered longest-first
_VOWEL_MULTI = (
    "iː", "uː", "ɑː", "ɔː", "ɜː",
    "eɪ", "aɪ", "ɔɪ", "aʊ", "əʊ", "oʊ",
    "ɪə", "eə", "ʊə", "ɛə",
)
_VOWEL_SINGLE = frozenset({"i", "ɪ", "e", "ɛ", "æ", "ʌ", "ɒ", "ɑ", "ɔ", "ʊ", "u", "ə", "ɜ", "a", "o"})

_CONSONANT_MULTI = ("tʃ", "dʒ")
_OPTIONAL_R = "(r)"

# Known irregular orthographic syllable divisions for high-frequency learner words
_ORTHO_EXCEPTIONS: dict[str, str] = {
    "abandon": "a·ban·don",
    "ability": "a·bil·i·ty",
    "abdominal": "ab·dom·i·nal",
    "acquisition": "ac·qui·si·tion",
    "amusement": "a·muse·ment",
    "area": "ar·e·a",
    "being": "be·ing",
    "client": "cli·ent",
    "comfortable": "com·fort·a·ble",
    "create": "cre·ate",
    "diet": "di·et",
    "doing": "do·ing",
    "environment": "en·vi·ron·ment",
    "extraordinary": "ex·traor·di·nar·y",
    "fluid": "flu·id",
    "giant": "gi·ant",
    "going": "go·ing",
    "idea": "i·de·a",
    "important": "im·por·tant",
    "interesting": "in·ter·est·ing",
    "museum": "mu·se·um",
    "necessary": "nec·es·sar·y",
    "opportunity": "op·por·tu·ni·ty",
    "poem": "po·em",
    "poet": "po·et",
    "presentation": "pres·en·ta·tion",
    "pronunciation": "pro·nun·ci·a·tion",
    "quiet": "qui·et",
    "radio": "ra·di·o",
    "schedule": "sched·ule",
    "science": "sci·ence",
    "temperature": "tem·per·a·ture",
    "vegetable": "veg·e·ta·ble",
    "video": "vid·e·o",
    "vocabulary": "vo·cab·u·lar·y",
}

_IPA_CURATED_FIXES: dict[str, dict[str, str]] = {
    "the": {"uk": "/ðə/", "us": "/ðə/"},
    "comfortable": {"uk": "/ˈkʌmf.tə.bəl/", "us": "/ˈkʌm.fər.tə.bəl/"},
    "vocabulary": {"uk": "/vəˈkæb.jə.lər.i/", "us": "/voʊˈkæb.jə.ler.i/"},
}

_STRESS_CHARS = frozenset({"ˈ", "ˌ"})


def _normalize_symbols(core: str, *, accent: str) -> str:
    """Normalize raw eSpeak/CMU/ipa-dict symbols to Cambridge Learner IPA."""
    s = core.strip()
    # Strip any pre-existing slashes, brackets, or syllable dots before re-syllabifying
    s = s.strip("/[]").replace(".", "")
    # Canonical symbol replacements
    s = (
        s.replace("ɐ", "ə")
        .replace("ɹ", "r")
        .replace("ɫ", "l")
        .replace("ʧ", "tʃ")
        .replace("ʤ", "dʒ")
        .replace("g", "ɡ")
        .replace("ːː", "ː")
    )
    if accent == "us":
        s = s.replace("ɝ", "ɜːr").replace("ɚ", "ər")
    else:
        s = s.replace("ɝ", "ɜː").replace("ɚ", "ə")

    # Fix single-syllable function-word stressed schwa artifacts (e.g. ˈðə, ðˈə)
    stripped_stress = s.replace("ˈ", "").replace("ˌ", "")
    if stripped_stress == "ðə":
        return "ðə"
    return s


def _tokenize_ipa(s: str) -> list[tuple[str, str]]:
    """Tokenize IPA string into (kind, value) tuples: 'stress', 'vowel', 'cons', 'opt_r'."""
    tokens: list[tuple[str, str]] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch in _STRESS_CHARS:
            tokens.append(("stress", ch))
            i += 1
            continue
        if s[i:i + 3] == _OPTIONAL_R:
            tokens.append(("opt_r", _OPTIONAL_R))
            i += 3
            continue
        # Check multi-char vowels first
        matched = None
        for v in _VOWEL_MULTI:
            if s.startswith(v, i):
                # Avoid splitting diphthong followed by length mark; keep length mark attached
                if s[i + len(v):i + len(v) + 1] == "ː":
                    matched = v + "ː"
                else:
                    matched = v
                break
        if matched:
            tokens.append(("vowel", matched))
            i += len(matched)
            continue
        # Check single vowel (plus optional length mark ː)
        if ch in _VOWEL_SINGLE:
            if i + 1 < n and s[i + 1] == "ː":
                tokens.append(("vowel", ch + "ː"))
                i += 2
            else:
                tokens.append(("vowel", ch))
                i += 1
            continue
        # Check multi-char affricates
        matched_c = None
        for c in _CONSONANT_MULTI:
            if s.startswith(c, i):
                matched_c = c
                break
        if matched_c:
            tokens.append(("cons", matched_c))
            i += len(matched_c)
            continue
        # Skip stray punctuation / whitespace inside single token
        if ch.isspace() or ch in {"'", "-", ","}:
            i += 1
            continue
        # Any other character treated as consonant
        tokens.append(("cons", ch))
        i += 1
    return tokens


def _maximal_onset_split(
    consonants: list[str],
    *,
    prev_vowel: str,
    current_stressed: bool,
    next_stressed: bool,
) -> int:
    """Return index inside `consonants` where the next syllable starts."""
    k = len(consonants)
    if k == 0:
        return 0
    if k == 1:
        c = consonants[0]
        # /ŋ/ is never a valid English syllable onset
        if c == "ŋ":
            return 1
        # Keep single consonant as coda of a stressed lax short vowel before an unstressed vowel
        # (matches Cambridge /ˈkʌm.fə.tə.bəl/, /əˈbɪl.ə.ti/, /æbˈdɒm.ɪ.nəl/)
        if not next_stressed and prev_vowel in _LAX_SHORT_VOWELS and current_stressed:
            return 1
        return 0

    # Check 3-consonant onsets
    if k >= 3:
        tail3 = "".join(consonants[k - 3:])
        if tail3 in _ONSETS_3:
            return k - 3

    # Check 2-consonant onsets
    if k >= 2:
        tail2 = "".join(consonants[k - 2:])
        # After a stressed short lax vowel followed by an unstressed syllable,
        # keep the first consonant in coda (e.g. /ˌæk.wɪˈzɪʃ.ən/, not /ˌæ.kwɪ.../)
        if not next_stressed and prev_vowel in _LAX_SHORT_VOWELS and tail2 in {"kw", "kj", "pj", "tj", "dj", "bj", "ɡj", "fj", "vj", "mj", "nj", "lj", "sj", "zj", "hj"}:
            return k - 1
        if tail2 in _ONSETS_2:
            # Never split invalid coda 'ŋ' differently; tail2 already excludes ŋ
            return k - 2

    # Single-consonant fallback (except /ŋ/)
    if consonants[-1] == "ŋ":
        return k
    return k - 1


def _syllabify_ipa_word(core: str, *, accent: str) -> str:
    norm = _normalize_symbols(core, accent=accent)
    if not norm:
        return ""
    tokens = _tokenize_ipa(norm)
    vowel_positions = [idx for idx, (kind, _) in enumerate(tokens) if kind == "vowel"]
    if len(vowel_positions) <= 1:
        stress = next((val for kind, val in tokens if kind == "stress"), "")
        body = "".join(val for kind, val in tokens if kind != "stress")
        return f"{stress}{body}" if (vowel_positions and stress) else body

    # Identify stress attached to each vowel nucleus (either immediately before vowel
    # OR earlier in the preceding consonant cluster)
    syllable_stresses: list[str] = [""] * len(vowel_positions)
    clean_tokens: list[tuple[str, str]] = []
    # Map vowel index -> index in clean_tokens
    new_vowel_pos: list[int] = []

    pending_stress = ""
    pending_consonant_stress_at: int | None = None
    seen_vowels = 0
    for kind, val in tokens:
        if kind == "stress":
            pending_stress = val
            # Track whether stress was placed before onset consonants
            pending_consonant_stress_at = len(clean_tokens)
            continue
        if kind == "vowel":
            if pending_stress:
                syllable_stresses[seen_vowels] = pending_stress
                pending_stress = ""
                pending_consonant_stress_at = None
            new_vowel_pos.append(len(clean_tokens))
            clean_tokens.append((kind, val))
            seen_vowels += 1
        else:
            clean_tokens.append((kind, val))

    # Strip spurious secondary stress on final unstressed short -i or -ə
    # e.g. /ɐbˈɪlətˌi/ -> /əˈbɪl.ə.ti/, /ˈkəmpəˌni/ -> /ˈkəm.pə.ni/
    has_primary = "ˈ" in syllable_stresses
    last_v_val = clean_tokens[new_vowel_pos[-1]][1]
    if has_primary and syllable_stresses[-1] == "ˌ" and last_v_val in {"i", "ə"}:
        syllable_stresses[-1] = ""
    _ = pending_consonant_stress_at  # kept clear for readability

    # Build syllable boundaries over clean_tokens
    n_syl = len(new_vowel_pos)
    boundaries: list[int] = [0]
    for s_idx in range(n_syl - 1):
        v_left = new_vowel_pos[s_idx]
        v_right = new_vowel_pos[s_idx + 1]
        between = [val for kind, val in clean_tokens[v_left + 1:v_right] if kind in ("cons", "opt_r")]
        # Keep optional linking (r) attached to coda of left syllable
        opt_r_offset = 0
        cons_for_split = []
        for tok in between:
            if tok == _OPTIONAL_R and not cons_for_split:
                opt_r_offset += 1
            else:
                cons_for_split.append(tok)
        next_stressed = bool(syllable_stresses[s_idx + 1])
        current_stressed = bool(syllable_stresses[s_idx])
        prev_v = clean_tokens[v_left][1]
        split_rel = _maximal_onset_split(
            cons_for_split,
            prev_vowel=prev_v,
            current_stressed=current_stressed,
            next_stressed=next_stressed,
        )
        boundaries.append(v_left + 1 + opt_r_offset + split_rel)
    boundaries.append(len(clean_tokens))

    # Assemble syllables with Cambridge convention:
    # - stress mark at start of syllable onset
    # - dot '.' between syllables ONLY when next syllable does NOT begin with ˈ or ˌ
    parts: list[str] = []
    for s_idx in range(n_syl):
        start_i = boundaries[s_idx]
        end_i = boundaries[s_idx + 1]
        syl_str = "".join(val for _, val in clean_tokens[start_i:end_i])
        stress = syllable_stresses[s_idx]
        if s_idx > 0:
            if stress:
                parts.append(stress + syl_str)
            else:
                parts.append("." + syl_str)
        else:
            parts.append(stress + syl_str)
    return "".join(parts)


def normalize_to_cambridge_ipa(raw_ipa: str | None, *, accent: str = "uk", word: str | None = None) -> str:
    """Normalize an IPA transcription string into Cambridge Learner IPA with syllable dots."""
    if word:
        w_key = word.strip().lower()
        curated = _IPA_CURATED_FIXES.get(w_key)
        if curated:
            return curated["us" if accent == "us" else "uk"]

    if not raw_ipa or not isinstance(raw_ipa, str):
        return ""
    stripped = raw_ipa.strip()
    if not stripped:
        return ""
    # Strip outer slashes/brackets cleanly (repairs unbalanced '/ðə' or 'ðə/')
    # Handle semicolon-separated heteronym variants (e.g. '/ˈprezənt/; /prɪˈzent/')
    if ";" in stripped:
        variants = []
        for part in stripped.split(";"):
            part_clean = part.strip().strip("/[]").strip()
            if not part_clean:
                continue
            # Keep optional POS tag like '(n)', '(n.)', '(v)', '(v.)', '(adj)' outside the IPA slashes
            tag_m = re.search(r"\s*(\((?:n|v|adj|adv)\.?\))\s*$", part_clean, flags=re.IGNORECASE)
            tag_suffix = ""
            if tag_m:
                tag_suffix = " " + tag_m.group(1)
                part_clean = part_clean[:tag_m.start()].strip()
            norm_v = normalize_to_cambridge_ipa(part_clean, accent=accent)
            if norm_v:
                variants.append(f"{norm_v}{tag_suffix}")
        return "; ".join(variants)

    inner = stripped.strip("/[]").strip()
    if not inner:
        return ""

    pieces = inner.split()
    out_pieces: list[str] = []
    for piece in pieces:
        syl = _syllabify_ipa_word(piece, accent=accent)
        if syl:
            out_pieces.append(syl)
    if not out_pieces:
        return ""
    return f"/{' '.join(out_pieces)}/"


def count_syllables_from_ipa(ipa: str | None) -> int:
    """Count phonetic syllables (vowel nuclei) for the primary pronunciation variant."""
    if not ipa or not isinstance(ipa, str):
        return 0
    primary = ipa.split(";", 1)[0]
    primary = re.sub(r"\((?:n|v|adj|adv)\.?\)", " ", primary, flags=re.IGNORECASE)
    inner = primary.strip().strip("/[]").strip()
    if not inner:
        return 0
    total = 0
    for piece in inner.split():
        tokens = _tokenize_ipa(piece.replace(".", ""))
        total += sum(1 for kind, _ in tokens if kind == "vowel")
    return total


# Simple English vowel-cluster orthographic regex for fallback syllabification
_VOWEL_GROUP_RE = re.compile(r"[aeiouy]+", re.IGNORECASE)
_SILENT_E_RE = re.compile(r"[^aeiouy]e$", re.IGNORECASE)
_VALID_WORD_ONSETS = frozenset({
    "bl", "br", "ch", "cl", "cr", "dr", "fl", "fr", "gl", "gr",
    "ph", "pl", "pr", "qu", "sc", "sh", "sk", "sl", "sm", "sn",
    "sp", "st", "sw", "th", "tr", "tw", "wh", "wr",
    "sch", "scr", "shr", "spl", "spr", "squ", "str", "thr",
})


def syllabify_english_word(word: str | None) -> str:
    """Return deterministic middle-dot syllable breakdown for a single English word.

    Examples:
        'abandon' -> 'a·ban·don'
        'acquisition' -> 'ac·qui·si·tion'
        'the' -> 'the'
    Multi-word phrases, abbreviations, or non-alphabetic tokens are returned unchanged.
    """
    if not word or not isinstance(word, str):
        return ""
    clean = word.strip()
    if not clean or " " in clean or not re.fullmatch(r"[A-Za-z]+", clean):
        return clean
    low = clean.lower()
    if low in _ORTHO_EXCEPTIONS:
        return _ORTHO_EXCEPTIONS[low]
    if len(low) <= 3:
        return clean

    groups = [(m.start(), m.end()) for m in _VOWEL_GROUP_RE.finditer(low)]
    # Exclude silent trailing -e (unless word ends in -le like 'table', 'bottle')
    if len(groups) > 1 and _SILENT_E_RE.search(low) and not low.endswith("le"):
        last_start, last_end = groups[-1]
        if last_end == len(low) and low[last_start:last_end] == "e":
            groups.pop()

    # Handle common vowel-hiatus splits (e.g. 'ia', 'io' outside -tion/-sion/-cial/-tial)
    if len(groups) <= 1:
        return clean

    split_points: list[int] = []
    for i in range(len(groups) - 1):
        _, end_l = groups[i]
        start_r, _ = groups[i + 1]
        cons = low[end_l:start_r]
        if len(cons) == 0:
            split_points.append(end_l)
        elif len(cons) == 1:
            # Keep 'qu' together
            if cons == "q":
                split_points.append(end_l)
            # Suffix -ing / -ed / -er / -est / -ish / -able
            elif low[start_r:].startswith(("ing", "ish", "able", "ible")) and end_l >= 2:
                split_points.append(start_r)
            else:
                split_points.append(end_l)
        elif len(cons) == 2:
            if cons in _VALID_WORD_ONSETS:
                split_points.append(end_l)
            else:
                split_points.append(end_l + 1)
        else:
            if cons[-3:] in _VALID_WORD_ONSETS:
                split_points.append(start_r - 3)
            elif cons[-2:] in _VALID_WORD_ONSETS:
                split_points.append(start_r - 2)
            else:
                split_points.append(end_l + 1)

    parts: list[str] = []
    prev = 0
    for sp in split_points:
        if sp > prev:
            parts.append(clean[prev:sp])
            prev = sp
    if prev < len(clean):
        parts.append(clean[prev:])
    return "·".join(parts) if len(parts) > 1 else clean
