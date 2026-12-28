"""Context-aware English -> Vietnamese word lookup using 100% free sources.

Tầng 1: Lemmatization + syntactic/morphological POS inference (`infer_pos_from_context`).
Tầng 2: Concurrent lookup on Vietnamese Wiktionary + Free Dictionary API,
        ranked with Simplified Lesk overlap (`score_sense_overlap`).
Tầng 3: Zero-dead-end 404 fallback using offline CMUDict (`get_word_ipa`) +
        MyMemory translation + user context sentence as example.
Tầng 4: In-memory LRU cache (max 1024 entries) keyed by (term, pos, context_sig).
"""

import asyncio
import hashlib
import re
import urllib.parse
from collections import OrderedDict
from typing import Any

from services.phonetics_service import get_word_ipa
from services.tts_service import get_shared_http_client

WIKTIONARY_API_BASE = "https://vi.wiktionary.org/w/api.php"
DICTIONARY_API_BASE = "https://api.dictionaryapi.dev/api/v2/entries/en"
MYMEMORY_API_BASE = "https://api.mymemory.translated.net/get"
GTX_API_BASE = "https://translate.googleapis.com/translate_a/single"
LOOKUP_TIMEOUT_SECONDS = 5.0
_CACHE_CAPACITY = 1024

_lookup_cache: "OrderedDict[tuple[str, str, str], dict[str, Any]]" = OrderedDict()

POS_LABELS = {
    "n": "Danh từ",
    "v": "Động từ",
    "adj": "Tính từ",
    "adv": "Trạng từ",
    "prep": "Giới từ",
    "phrase": "Cụm từ",
    "other": "",
}

_DICT_POS_MAP = {
    "noun": ("n", "Danh từ"),
    "verb": ("v", "Động từ"),
    "adjective": ("adj", "Tính từ"),
    "adverb": ("adv", "Trạng từ"),
    "preposition": ("prep", "Giới từ"),
    "conjunction": ("other", "Liên từ"),
    "interjection": ("other", "Thán từ"),
    "pronoun": ("other", "Đại từ"),
    "determiner": ("other", "Từ hạn định"),
    "article": ("other", "Mạo từ"),
    "abbreviation": ("other", "Viết tắt"),
}

_WIKTIONARY_POS_MAP = {
    "danh từ": ("n", "Danh từ"),
    "ngoại động từ": ("v", "Động từ"),
    "nội động từ": ("v", "Động từ"),
    "động từ": ("v", "Động từ"),
    "tính từ": ("adj", "Tính từ"),
    "trạng từ": ("adv", "Trạng từ"),
    "phó từ": ("adv", "Trạng từ"),
    "giới từ": ("prep", "Giới từ"),
    "liên từ": ("other", "Liên từ"),
    "đại từ": ("other", "Đại từ"),
    "thán từ": ("other", "Thán từ"),
    "mạo từ": ("other", "Mạo từ"),
    "quán từ": ("other", "Mạo từ"),
    "hạn định từ": ("other", "Từ hạn định"),
    "từ hạn định": ("other", "Từ hạn định"),
    "cụm động từ": ("phrase", "Cụm từ"),
    "cụm từ": ("phrase", "Cụm từ"),
    "thành ngữ": ("phrase", "Thành ngữ"),
}

_WIKTIONARY_SKIP_SECTIONS = {
    "từ nguyên",
    "tham khảo",
    "cách phát âm",
    "cách dùng",
    "chia động từ",
    "từ phái sinh",
    "dịch",
    "từ đồng nghĩa",
    "trái nghĩa",
    "từ liên quan",
    "xem thêm",
    "chú thích",
    "liên kết ngoài",
    "hình thái",
}

_IRREGULAR_MAP = {
    "went": "go", "gone": "go", "came": "come", "took": "take", "taken": "take",
    "saw": "see", "seen": "see", "got": "get", "gotten": "get", "made": "make",
    "did": "do", "done": "do", "said": "say", "had": "have", "was": "be",
    "were": "be", "been": "be", "am": "be", "is": "be", "are": "be",
    "gave": "give", "given": "give", "found": "find", "told": "tell",
    "became": "become", "left": "leave", "felt": "feel", "brought": "bring",
    "thought": "think", "began": "begin", "begun": "begin", "kept": "keep",
    "held": "hold", "wrote": "write", "written": "write", "stood": "stand",
    "heard": "hear", "let": "let", "meant": "mean", "set": "set", "met": "meet",
    "ran": "run", "paid": "pay", "sat": "sit", "spoke": "speak", "spoken": "speak",
    "lay": "lie", "lain": "lie", "led": "lead", "read": "read", "grew": "grow",
    "grown": "grow", "lost": "lose", "fell": "fall", "fallen": "fall",
    "sent": "send", "built": "build", "understood": "understand", "drew": "draw",
    "drawn": "draw", "broke": "break", "broken": "break", "spent": "spend",
    "cut": "cut", "rose": "rise", "risen": "rise", "drove": "drive", "driven": "drive",
    "bought": "buy", "wore": "wear", "worn": "wear", "chose": "choose",
    "chosen": "choose", "ate": "eat", "eaten": "eat", "caught": "catch",
    "taught": "teach", "sang": "sing", "sung": "sing", "drank": "drink",
    "drunk": "drink", "swam": "swim", "swum": "swim", "blew": "blow",
    "blown": "blow", "flew": "fly", "flown": "fly", "knew": "know", "known": "know",
    "threw": "throw", "thrown": "throw", "slept": "sleep", "struck": "strike",
    "stricken": "strike", "won": "win", "sold": "sell", "wound": "wind",
    "froze": "freeze", "frozen": "freeze", "shook": "shake", "shaken": "shake",
    "shone": "shine", "hid": "hide", "hidden": "hide", "tore": "tear",
    "torn": "tear", "forgot": "forget", "forgotten": "forget", "hung": "hang",
    "bit": "bite", "bitten": "bite", "rode": "ride", "ridden": "ride",
    "forgave": "forgive", "forgiven": "forgive", "lit": "light", "sought": "seek",
    "wept": "weep", "bent": "bend", "crept": "creep", "lying": "lie", "dying": "die",
    "swung": "swing", "sank": "sink", "sunk": "sink", "dug": "dig", "fed": "feed",
    "bled": "bleed", "fled": "flee", "sped": "speed", "swept": "sweep", "knelt": "kneel",
    "dealt": "deal", "woke": "wake", "woken": "wake", "swore": "swear", "sworn": "swear",
    "wove": "weave", "woven": "weave", "withdrew": "withdraw", "withdrawn": "withdraw",
    "overcame": "overcome", "undertook": "undertake", "undertaken": "undertake",
    "forbade": "forbid", "forbidden": "forbid", "slid": "slide", "spun": "spin",
    "stung": "sting", "clung": "cling", "flung": "fling", "wrung": "wring",
    "bred": "breed", "dreamt": "dream", "burnt": "burn", "learnt": "learn",
    "spelt": "spell", "spoilt": "spoil",
    "children": "child", "men": "man", "women": "woman", "feet": "foot",
    "teeth": "tooth", "geese": "goose", "mice": "mouse", "lice": "louse",
    "oxen": "ox", "people": "person", "analyses": "analysis",
    "criteria": "criterion", "phenomena": "phenomenon", "cacti": "cactus",
    "fungi": "fungus", "alumni": "alumnus", "indices": "index", "matrices": "matrix",
    "crises": "crisis", "theses": "thesis", "hypotheses": "hypothesis",
    "diagnoses": "diagnosis", "bases": "basis", "appendices": "appendix",
    "parentheses": "parenthesis", "oases": "oasis", "stimuli": "stimulus", "radii": "radius",
    "curricula": "curriculum", "strata": "stratum", "memoranda": "memorandum",
    "better": "good", "best": "good", "worse": "bad", "worst": "bad",
    "less": "little", "least": "little", "more": "much", "most": "much",
    "farther": "far", "furthest": "far", "further": "far",
}
_AMBIGUOUS_WORDS = {"wound", "more", "most", "less", "least", "lay", "bases"}
_IRREGULAR_PAST_VERBS = {
    "went", "came", "took", "saw", "got", "made", "did", "said", "had",
    "gave", "found", "told", "became", "left", "felt", "brought", "thought",
    "began", "kept", "held", "wrote", "stood", "heard", "meant", "met",
    "ran", "paid", "sat", "spoke", "led", "grew", "lost", "fell", "sent",
    "built", "understood", "drew", "broke", "spent", "rose", "drove",
    "bought", "wore", "chose", "ate", "caught", "taught", "sang", "drank",
    "swam", "blew", "flew", "knew", "threw", "slept", "struck", "won",
    "sold", "froze", "shook", "shone", "hid", "tore", "forgot", "hung",
    "bit", "rode", "forgave", "sought", "wept", "bent", "crept",
}
_PLURAL_IRREGULARS = {"children", "men", "women", "feet", "teeth", "geese", "mice", "people"}

_ADVERB_LY_EXCEPTIONS = {
    "family", "friendly", "likely", "unlikely", "early", "only", "lonely",
    "lovely", "ugly", "silly", "holy", "daily", "weekly", "monthly", "yearly",
    "lively", "costly", "deadly", "elderly", "timely", "orderly", "belly",
    "bully", "jelly", "lily", "rally", "ally", "reply", "supply", "apply",
    "fly", "rely", "imply", "comply", "multiply", "italy", "assembly",
    "monopoly", "butterfly", "firefly",
}

_VERB_MARKERS = {
    "to", "will", "would", "can", "could", "should", "must", "may", "might",
    "shall", "do", "does", "did", "don't", "doesn't", "didn't", "won't",
    "wouldn't", "can't", "couldn't", "shouldn't", "mustn't", "shan't",
    "please", "let's", "lets",
}
_SUBJECT_PRONOUNS_BASE_VERB = {"i", "you", "we", "they"}
_BE_AUXILIARIES = {"am", "is", "are", "was", "were", "be", "been", "being"}
_HAVE_AUXILIARIES = {"have", "has", "had"}
_INTENSIFIERS = {
    "very", "quite", "too", "so", "more", "most", "extremely", "really",
    "rather", "fairly", "pretty", "somewhat", "highly", "incredibly",
    "especially", "particularly",
}
_PREPOSITIONS = {
    "of", "in", "on", "at", "for", "with", "from", "by", "about", "into",
    "through", "over", "under", "between", "near", "without", "against",
    "during", "after", "before",
}
_DETERMINERS = {
    "a", "an", "the", "this", "that", "these", "those", "my", "your",
    "his", "her", "its", "our", "their", "many", "some", "any", "every",
    "each", "no", "several", "few",
}
_DETERMINERS_AND_PREPS = _DETERMINERS | _PREPOSITIONS

_SINGULAR_DETERMINERS = {"a", "an", "this", "that", "every", "each"}
_COMMON_3SG_VERBS = {
    "lives", "works", "runs", "goes", "comes", "makes", "takes", "gives",
    "looks", "seems", "feels", "becomes", "needs", "wants", "likes", "loves",
    "contains", "offers", "means", "shows", "tells", "helps", "plays",
    "stays", "starts", "ends", "opens", "closes", "falls", "rises", "grows",
    "moves", "keeps", "holds", "brings", "sits", "stands", "walks", "talks",
    "speaks", "reads", "writes", "costs", "happens", "exists", "belongs",
    "depends", "consists", "requires", "includes", "provides", "produces",
}

_NON_NOUN_FOLLOWERS = (
    _BE_AUXILIARIES
    | _VERB_MARKERS
    | _HAVE_AUXILIARIES
    | _PREPOSITIONS
    | _DETERMINERS
    | _COMMON_3SG_VERBS
    | {
        "and", "or", "but", "nor", "yet", "so", "than", "as", "if",
        "because", "although", "though", "unless", "until", "since",
        "that", "which", "who", "whom", "whose", "where", "when", "while",
        "very", "quite", "too", "really", "then", "now", "here", "there",
        "not", "never", "always", "often", "already", "still", "also",
        "just", "even", "only", "i", "you", "he", "she", "it", "we", "they",
        "me", "him", "her", "us", "them",
    }
)

_PARTICIPIAL_ADJS = {
    "interesting", "amazing", "boring", "exciting", "surprising",
    "confusing", "tiring", "satisfying", "disappointing", "annoying",
    "worrying", "challenging", "promising", "outstanding", "leading", "willing",
}
_LEXICAL_ING_NOUNS = {
    "morning", "evening", "ceiling", "building", "meeting", "feeling",
    "meaning", "wedding", "painting", "training", "beginning", "ending",
}

_STOPWORDS = {
    "the", "and", "for", "are", "but", "not", "you", "all", "can", "had",
    "her", "was", "one", "our", "out", "has", "his", "how", "its", "may",
    "new", "now", "old", "see", "way", "who", "did", "get", "let", "put",
    "say", "she", "too", "use", "that", "this", "with", "have", "from",
    "they", "will", "would", "there", "their", "what", "about", "which",
    "when", "make", "like", "time", "just", "know", "take", "into", "year",
    "your", "some", "could", "them", "than", "then", "look", "only", "come",
    "over", "also", "been", "were", "very", "much", "more", "most", "such",
    "here", "where", "why", "because", "while", "after", "before", "being",
    "does", "doing", "done", "him", "hers", "ours", "theirs", "someone",
    "something", "person", "thing", "things", "used", "using",
    "của", "và", "là", "các", "những", "một", "trong", "cho", "với",
    "được", "không", "khi", "này", "đó", "như", "từ", "trên", "dưới",
    "theo", "về", "để", "đến",
}

_ADJ_SUFFIXES = ("ous", "ful", "less", "able", "ible", "ive", "ic", "ish", "al")
_NOUN_SUFFIXES = (
    "tion", "sion", "ment", "ness", "ity", "ance", "ence", "ism", "ist",
    "ship", "hood", "ology", "graphy",
)
_VERB_SUFFIXES = ("ize", "ise", "ify")
_CLAUSE_BREAK_RE = re.compile(r"[,;.!?:()\[\]—]")
_TOKEN_RE = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)?")
_CONTENT_WORD_RE = re.compile(r"[A-Za-zÀ-ỹ]+")
_PUNCT_STRIP_RE = re.compile(r'^[“”"\'‘’.,!?;:()\[\]{}]+|[“”"\'‘’.,!?;:()\[\]{}]+$')
_STUB_DEF_RE = re.compile(
    r"^(?:"
    r"(?:simple\s+)?(?:past\s+tense(?:\s+and\s+past\s+participle)?|past\s+participle|present\s+participle|plural|comparative|superlative|third[- ]person\s+singular[^.]*?)\s+(?:form\s+)?of\s+\S+"
    r"|(?:dạng\s+)?(?:số\s+nhiều|quá\s+khứ(?:\s+đơn)?|quá\s+khứ\s+phân\s+từ|phân\s+từ\s+hiện\s+tại(?:\s+và\s+danh\s+động\s+từ(?:\s*\([^)]*\))?)?|danh\s+động\s+từ(?:\s*\([^)]*\))?|so\s+sánh(?:\s+hơn|\s+nhất)?)\s+của\s+\S+"
    r")\.?$",
    re.IGNORECASE,
)


def clean_lookup_term(raw_term: str) -> str:
    collapsed = " ".join(str(raw_term or "").split()).strip()
    return _PUNCT_STRIP_RE.sub("", collapsed).strip()


def _is_in_cmu(word: str) -> bool:
    from services.phonetics_service import is_in_cmu

    return is_in_cmu(word)


_UK_OUR_EXCEPTIONS = {
    "four", "pour", "tour", "sour", "hour", "your", "flour", "scour",
    "devour", "velour", "contour", "detour", "glamour",
}


def uk_to_us_candidate(word: str) -> str | None:
    if len(word) < 5 or not word.isalpha():
        return None
    base_our = word[:-1] if word.endswith("ours") else word
    if base_our.endswith("our") and base_our in _UK_OUR_EXCEPTIONS:
        return None
    v = word
    for pat, rep in (
        (r"^(defen|offen|preten|licen)ce(s|d)?$", r"\1se\2"),
        (r"^practis(e|es|ed|ing)$", r"practic\1"),
        (r"isation(s?)$", r"ization\1"),
        (r"([a-z]{3,})ise(d|s|r|rs|ment)?$", r"\1ize\2"),
        (r"yse(d|s|r|rs)?$", r"yze\1"),
        (r"([a-z]{2,})our(s|ful|ite|ing|ed|able|ly)?$", r"\1or\2"),
        (r"^(cent|theat|met|lit|fib|somb|spect|calib|lust)re(s?)$", r"\1er\2"),
        (r"^(dialog|catalog|analog|monolog|prolog|epilog)ue(s?)$", r"\1\2"),
        (r"^programme(s?)$", r"program\1"),
        (r"^(travell|cancell|modell|labell|signall|marvell|jewell|counsell)(ed|ing|er|ers)$", lambda m: m.group(1)[:-1] + m.group(2)),
    ):
        v = re.sub(pat, rep, v)
    return v if v != word else None


def lemma_candidates(word: str) -> list[str]:
    """Generate ordered dictionary headword candidates (matching linguistics.js + CMU stem ranking)."""
    w = clean_lookup_term(word).lower().replace("’", "'")
    if not w:
        return []
    out: list[str] = []

    def push(s: str | None) -> None:
        if s and len(s) >= 1 and s not in out:
            out.append(s)

    if w.endswith("'s") and len(w) > 2:
        w = w[:-2]
    elif w.endswith("s'") and len(w) > 2:
        w = w[:-1]

    if w in _IRREGULAR_MAP and w not in _AMBIGUOUS_WORDS:
        push(_IRREGULAR_MAP[w])

    push(w)

    def undouble(s: str) -> str | None:
        if len(s) >= 2 and s[-1] == s[-2] and s[-1] not in "aeiou":
            return s[:-1]
        return None

    stems: list[str] = []
    us_var = uk_to_us_candidate(w)
    if us_var:
        stems.append(us_var)
    if w.endswith("ies") and len(w) > 4:
        stems.append(w[:-3] + "y")
    if w.endswith("ing") and len(w) > 4:
        stem = w[:-3]
        stems.extend([x for x in (undouble(stem), stem + "e", stem) if x])
    if w.endswith("ed") and len(w) > 3:
        stem = w[:-2]
        if w.endswith("ied"):
            stems.append(w[:-3] + "y")
        stems.extend([x for x in (undouble(stem), stem + "e", stem) if x])
    if w.endswith("es") and len(w) > 3:
        stems.extend([w[:-2], w[:-1]])
    if w.endswith("s") and not w.endswith("ss") and len(w) > 2:
        stems.append(w[:-1])
    # -ves -> -fe/-f placed AFTER -s so -ve+s verbs (serves, saves, gives, lives) resolve to base verb first
    if w.endswith("ves") and len(w) > 4:
        stems.extend([w[:-3] + "fe", w[:-3] + "f"])
    if w.endswith("er") and len(w) > 3:
        stem = w[:-2]
        if w.endswith("ier"):
            stems.append(w[:-3] + "y")
        stems.extend([x for x in (undouble(stem), stem + "e", stem) if x])
    if w.endswith("est") and len(w) > 4:
        stem = w[:-3]
        if w.endswith("iest"):
            stems.append(w[:-4] + "y")
        stems.extend([x for x in (undouble(stem), stem + "e", stem) if x])

    # Apply UK->US variant on extracted stems too (e.g. colours->colour->color, organised->organise->organize)
    extra_us: list[str] = []
    for s in stems:
        us_s = uk_to_us_candidate(s)
        if us_s and us_s not in stems and us_s not in extra_us:
            extra_us.append(us_s)
    stems.extend(extra_us)

    # Rank CMUDict-verified stems before invalid truncated stems (e.g. acquire before acquir)
    in_cmu = [s for s in stems if _is_in_cmu(s)]
    not_cmu = [s for s in stems if s not in in_cmu]
    for s in in_cmu + not_cmu:
        push(s)

    # Ambiguous irregulars (e.g. bases->basis, wound->wind) stay AFTER regular stems (bases->base)
    if w in _IRREGULAR_MAP and w in _AMBIGUOUS_WORDS:
        push(_IRREGULAR_MAP[w])

    return out


def _stem_word(word: str) -> str:
    w = word.lower()
    if len(w) <= 3:
        return w
    if w.endswith("ies") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith("ing") and len(w) > 5:
        base = w[:-3]
        if len(base) >= 2 and base[-1] == base[-2] and base[-1] not in "aeiou":
            return base[:-1]
        return base
    if w.endswith("ied") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith("ed") and len(w) > 4:
        return w[:-2]
    if w.endswith("es") and len(w) > 4:
        return w[:-2]
    if w.endswith("s") and not w.endswith(("ss", "us", "is")) and len(w) > 3:
        return w[:-1]
    return w


def _looks_like_noun_follower(tok: str | None, prev1: str | None = None) -> bool:
    if not tok:
        return False
    if tok in _NON_NOUN_FOLLOWERS or tok in _IRREGULAR_PAST_VERBS:
        return False
    if tok.endswith(("ly", "ed", "ing")) and tok not in _LEXICAL_ING_NOUNS:
        return False
    if prev1 in _SINGULAR_DETERMINERS and tok.endswith("s") and not tok.endswith(("ss", "us", "is", "ous", "ness")):
        return False
    return True


def infer_pos_from_context(term: str, context: str = "") -> str:
    """Infer POS ('n', 'v', 'adj', 'adv', or '') from syntactic context + morphology."""
    clean_term = clean_lookup_term(term).lower()
    if not clean_term:
        return ""
    if " " in clean_term:
        return ""

    ctx = " ".join(str(context or "").split()).strip()
    is_strong_noun = len(clean_term) > 4 and clean_term.endswith(_NOUN_SUFFIXES)
    is_strong_adj = len(clean_term) > 4 and clean_term.endswith(_ADJ_SUFFIXES)

    if ctx:
        matches = list(_TOKEN_RE.finditer(ctx))
        target_idx: int | None = None
        term_stem = _stem_word(clean_term)
        for idx, m in enumerate(matches):
            if m.group(0).lower() == clean_term:
                target_idx = idx
                break
        if target_idx is None:
            for idx, m in enumerate(matches):
                if _stem_word(m.group(0).lower()) == term_stem:
                    target_idx = idx
                    break

        if target_idx is not None:
            prev1: str | None = None
            prev2: str | None = None
            next1: str | None = None

            if target_idx > 0:
                gap = ctx[matches[target_idx - 1].end() : matches[target_idx].start()]
                if not _CLAUSE_BREAK_RE.search(gap):
                    prev1 = matches[target_idx - 1].group(0).lower()
                    if target_idx > 1:
                        gap2 = ctx[matches[target_idx - 2].end() : matches[target_idx - 1].start()]
                        if not _CLAUSE_BREAK_RE.search(gap2):
                            prev2 = matches[target_idx - 2].group(0).lower()

            if target_idx + 1 < len(matches):
                gap_next = ctx[matches[target_idx].end() : matches[target_idx + 1].start()]
                if not _CLAUSE_BREAK_RE.search(gap_next):
                    next1 = matches[target_idx + 1].group(0).lower()

            # 1. Adverb -ly (excluding adjective/noun -ly exceptions)
            if clean_term.endswith("ly") and len(clean_term) > 4 and clean_term not in _ADVERB_LY_EXCEPTIONS:
                return "adv"

            # 2. Gerund after preposition followed by object: "for booking a room" -> v
            if prev1 in _PREPOSITIONS and clean_term.endswith("ing") and next1 is not None and clean_term not in _LEXICAL_ING_NOUNS:
                return "v"

            # 3. Modals / auxiliaries / infinitive "to" / plural subject pronouns -> v
            if prev1 == "to" and clean_term.endswith("s") and not clean_term.endswith(("ss", "us", "is", "ous")) and len(clean_term) > 3:
                return "n"
            if prev1 in _VERB_MARKERS and not is_strong_noun:
                return "v"
            if prev1 in _SUBJECT_PRONOUNS_BASE_VERB and not is_strong_noun and not is_strong_adj:
                return "v"
            if prev1 in {"he", "she", "it"} and (clean_term.endswith(("s", "ed")) or clean_term in _IRREGULAR_PAST_VERBS) and not is_strong_noun:
                return "v"
            if prev1 in _BE_AUXILIARIES and clean_term.endswith("ing") and clean_term not in _PARTICIPIAL_ADJS:
                return "v"
            if prev1 in _HAVE_AUXILIARIES and (clean_term.endswith(("ed", "en")) or clean_term in _IRREGULAR_PAST_VERBS):
                return "v"

            # 4. Intensifiers -> adj (except plural noun after more/most)
            if prev1 in _INTENSIFIERS:
                if prev1 in {"more", "most"} and (
                    clean_term in _PLURAL_IRREGULARS
                    or (clean_term.endswith("s") and not clean_term.endswith(("ous", "ss", "is", "us")))
                ):
                    return "n"
                return "adj"

            # 5. Determiners / possessives / prepositions -> adj before noun, else n
            if prev1 in _DETERMINERS_AND_PREPS:
                if _looks_like_noun_follower(next1, prev1) and not is_strong_noun:
                    return "adj"
                return "n"

            # 6. End of noun phrase: det + modifier + headword (e.g. "on the river bank")
            if prev2 in _DETERMINERS_AND_PREPS and prev1 not in (_VERB_MARKERS | _BE_AUXILIARIES | _HAVE_AUXILIARIES):
                if not _looks_like_noun_follower(next1):
                    return "n"

    # Morphological fallback
    if clean_term.endswith("ly") and len(clean_term) > 4 and clean_term not in _ADVERB_LY_EXCEPTIONS:
        return "adv"
    if is_strong_adj:
        return "adj"
    if is_strong_noun:
        return "n"
    if len(clean_term) > 4 and clean_term.endswith(_VERB_SUFFIXES):
        return "v"
    return ""


def _extract_content_stems(text: str, excluded: set[str] | None = None) -> tuple[set[str], set[str]]:
    words: set[str] = set()
    stems: set[str] = set()
    excl = excluded or set()
    for m in _CONTENT_WORD_RE.finditer(str(text or "").lower()):
        tok = m.group(0)
        if len(tok) < 3 or tok in _STOPWORDS:
            continue
        st = _stem_word(tok)
        if tok in excl or st in excl:
            continue
        words.add(tok)
        stems.add(st)
    return words, stems


def score_sense_overlap(sense: dict[str, Any], inferred_pos: str, context: str, term: str = "") -> int:
    """Simplified Lesk overlap score: +10 for POS match, +3 per context word overlap."""
    score = 0
    sense_pos = str(sense.get("pos") or "").strip().lower()
    if inferred_pos and sense_pos == inferred_pos:
        score += 10

    if not context:
        return score

    clean_t = clean_lookup_term(term).lower()
    excluded: set[str] = set()
    if clean_t:
        excluded.add(clean_t)
        excluded.add(_stem_word(clean_t))

    ctx_words, _ = _extract_content_stems(context, excluded=excluded)
    if not ctx_words:
        return score

    sense_blob = " ".join(
        [
            str(sense.get("definition") or ""),
            str(sense.get("definitionEn") or ""),
            str(sense.get("meaningVi") or ""),
            str(sense.get("example") or ""),
            str(sense.get("keywords") or ""),
            " ".join(str(s) for s in (sense.get("synonyms") or [])),
        ]
    )
    sense_words, sense_stems = _extract_content_stems(sense_blob)

    overlap_count = 0
    for cw in ctx_words:
        if cw in sense_words or _stem_word(cw) in sense_stems:
            overlap_count += 1
    return score + overlap_count * 3


def _extract_english_wiktionary_section(extract: str) -> str:
    text = extract or ""
    if not re.search(r"^==\s*[^=\n].*==\s*$", text, flags=re.MULTILINE):
        return text
    match = re.search(r"^==\s*Tiếng Anh\s*==\s*$", text, flags=re.IGNORECASE | re.MULTILINE)
    if not match:
        return ""
    rest = text[match.end() :]
    nxt = re.search(r"^==\s*[^=\n]", rest, flags=re.MULTILINE)
    return rest[: nxt.start()] if nxt else rest


def _strip_leading_marks(line: str) -> str:
    s = line.strip()
    s = re.sub(r"^(?:[*#•:]+\s*)+", "", s)
    s = re.sub(r"^\d+[.)]\s*", "", s)
    s = re.sub(r"^[\-–—]+\s*", "", s)
    return s.strip()


def _strip_leading_notes(line: str) -> str:
    s = line.strip()
    while re.match(r"^\([^)]*\)\s*", s):
        stripped = re.sub(r"^\([^)]*\)\s*", "", s).strip()
        if not stripped:
            break
        s = stripped
    return s


def _is_valid_definition(defn: str) -> bool:
    s = (defn or "").strip()
    if len(s) < 2:
        return False
    if re.search(r"\.{2,}$|…$", s):
        return False
    return True


def parse_wiktionary_extract(extract: str, word: str) -> tuple[str, list[dict[str, Any]]]:
    """Parse Vietnamese Wiktionary plaintext extract into (ipa, senses)."""
    english_text = _extract_english_wiktionary_section(extract)
    if not english_text:
        return "", []

    ipa_match = re.search(r"IPA(?:[^\n:]*):\s*/([^/\n]+)/", english_text)
    ipa = f"/{ipa_match.group(1).strip()}/" if ipa_match else ""

    senses: list[dict[str, Any]] = []
    current_pos = ""
    current_pos_label = ""
    current_def: dict[str, Any] | None = None
    in_skip = False
    clean_w = clean_lookup_term(word).lower()

    for raw_line in english_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue

        heading = re.match(r"^(={3,})\s*(.+?)\s*\1\s*$", line)
        if heading:
            title = heading.group(2).strip().lower()
            if title in _WIKTIONARY_SKIP_SECTIONS:
                in_skip = True
                current_pos = ""
                current_pos_label = ""
                current_def = None
                continue
            in_skip = False
            pos_info = _WIKTIONARY_POS_MAP.get(title)
            if pos_info:
                current_pos, current_pos_label = pos_info
            else:
                current_pos, current_pos_label = "", ""
            current_def = None
            continue

        if in_skip or not current_pos or line.startswith("=="):
            continue

        if "—" in line or " - " in line:
            if current_def is None:
                continue
            cleaned_ex = _strip_leading_notes(_strip_leading_marks(line))
            sep = "—" if "—" in cleaned_ex else " - "
            idx = cleaned_ex.find(sep)
            if idx != -1:
                en = cleaned_ex[:idx].strip()
                vi = cleaned_ex[idx + len(sep) :].strip()
                if en and not current_def["example"]:
                    current_def["example"] = en
                    current_def["example_vi"] = vi
            continue

        low = line.lower()
        if clean_w and (
            low == clean_w
            or low.startswith((clean_w + " ", clean_w + "/", clean_w + "\t", clean_w + "("))
        ):
            continue

        raw_clean = _strip_leading_marks(line)
        defn = _strip_leading_notes(raw_clean)
        if not _is_valid_definition(defn):
            continue

        current_def = {
            "source": "wiktionary",
            "pos": current_pos,
            "posLabel": current_pos_label,
            "meaningVi": defn,
            "definition": defn,
            "definitionEn": "",
            "keywords": raw_clean if raw_clean != defn else "",
            "example": "",
            "example_vi": "",
            "synonyms": [],
        }
        senses.append(current_def)

    return ipa, senses


def parse_dictionary_entries(payload: Any) -> tuple[str, str, list[dict[str, Any]]]:
    """Parse Free Dictionary API JSON payload into (ipa, audio_url, senses)."""
    if not isinstance(payload, list) or not payload or not isinstance(payload[0], dict):
        return "", "", []

    entry = payload[0]
    phonetics = entry.get("phonetics") if isinstance(entry.get("phonetics"), list) else []
    ipa = str(entry.get("phonetic") or "").strip()
    if not ipa:
        for p in phonetics:
            if isinstance(p, dict) and str(p.get("text") or "").strip():
                ipa = str(p.get("text")).strip()
                break

    audio_url = ""
    for p in phonetics:
        if isinstance(p, dict) and p.get("audio") and "-us.mp3" in str(p.get("audio")).lower():
            audio_url = str(p.get("audio")).strip()
            break
    if not audio_url:
        for p in phonetics:
            if isinstance(p, dict) and str(p.get("audio") or "").strip():
                audio_url = str(p.get("audio")).strip()
                break
    if audio_url.startswith("//"):
        audio_url = "https:" + audio_url

    senses: list[dict[str, Any]] = []
    for meaning in entry.get("meanings") or []:
        if not isinstance(meaning, dict):
            continue
        raw_pos = str(meaning.get("partOfSpeech") or "").strip().lower()
        pos_tag, pos_label = _DICT_POS_MAP.get(raw_pos, ("other", raw_pos))
        meaning_syns = [str(s).strip() for s in (meaning.get("synonyms") or []) if str(s).strip()]

        for d in meaning.get("definitions") or []:
            if not isinstance(d, dict):
                continue
            defn = str(d.get("definition") or "").strip()
            if not defn:
                continue
            ex = " ".join(str(d.get("example") or "").split()).strip()
            syns: list[str] = []
            for s in meaning_syns + [str(x).strip() for x in (d.get("synonyms") or []) if str(x).strip()]:
                if s and s not in syns:
                    syns.append(s)
                if len(syns) >= 6:
                    break
            senses.append({
                "source": "dictionaryapi",
                "pos": pos_tag,
                "posLabel": pos_label,
                "meaningVi": "",
                "definition": defn,
                "definitionEn": defn,
                "example": ex,
                "example_vi": "",
                "synonyms": syns,
            })

    return ipa, audio_url, senses


def _is_stub_sense(sense: dict[str, Any]) -> bool:
    defn = str(sense.get("definition") or sense.get("definitionEn") or sense.get("meaningVi") or "").strip()
    return bool(_STUB_DEF_RE.match(defn))


def _all_inflection_stubs(senses: list[dict[str, Any]]) -> bool:
    if not senses:
        return False
    return all(_is_stub_sense(s) for s in senses)


async def _fetch_wiktionary(term: str) -> tuple[str, list[dict[str, Any]], bool]:
    """Return (ipa, senses, transient_error)."""
    url = (
        f"{WIKTIONARY_API_BASE}?action=query&titles={urllib.parse.quote(term, safe='')}"
        "&prop=extracts&explaintext=1&format=json"
    )
    try:
        resp = await get_shared_http_client().get(
            url,
            headers={"User-Agent": "QuizFast/1.0 (https://quizfast.nntz.tech)"},
            timeout=LOOKUP_TIMEOUT_SECONDS,
        )
        if resp.status_code != 200:
            return "", [], resp.status_code >= 500
        data = resp.json()
        pages = ((data or {}).get("query") or {}).get("pages") or {}
        if not isinstance(pages, dict) or not pages:
            return "", [], False
        page = next(iter(pages.values()), {})
        if not isinstance(page, dict) or "missing" in page:
            return "", [], False
        ipa, senses = parse_wiktionary_extract(str(page.get("extract") or ""), term)
        return ipa, senses, False
    except Exception:
        return "", [], True


async def _fetch_dictionaryapi(term: str) -> tuple[str, str, list[dict[str, Any]], bool]:
    """Return (ipa, audio_url, senses, transient_error)."""
    url = f"{DICTIONARY_API_BASE}/{urllib.parse.quote(term, safe='')}"
    try:
        resp = await get_shared_http_client().get(url, timeout=LOOKUP_TIMEOUT_SECONDS)
        if resp.status_code == 404:
            return "", "", [], False
        if resp.status_code != 200:
            return "", "", [], True
        ipa, audio_url, senses = parse_dictionary_entries(resp.json())
        return ipa, audio_url, senses, False
    except Exception:
        return "", "", [], True


async def _translate_gtx(text: str) -> tuple[str, bool]:
    """Translate English text to Vietnamese via keyless Google Translate GTX endpoint."""
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return "", True
    url = (
        f"{GTX_API_BASE}?client=gtx&sl=en&tl=vi&dt=t"
        f"&q={urllib.parse.quote(clean[:500], safe='')}"
    )
    try:
        resp = await get_shared_http_client().get(url, timeout=LOOKUP_TIMEOUT_SECONDS)
        if resp.status_code != 200:
            return "", False
        data = resp.json()
        if not isinstance(data, list) or not data or not isinstance(data[0], list):
            return "", False
        translated = "".join(
            seg[0] for seg in data[0] if isinstance(seg, list) and seg and isinstance(seg[0], str)
        ).strip()
        if not translated:
            return "", False
        return translated, True
    except Exception:
        return "", False


async def _translate_context_gtx(term: str, context: str) -> tuple[str, str, bool]:
    """Context-aware GTX translation using [word] bracket extraction.
    Returns (meaning_vi, example_vi, ok).
    """
    clean_t = clean_lookup_term(term)
    clean_ctx = " ".join(str(context or "").split()).strip()
    if not clean_t:
        return "", "", False
    if not clean_ctx:
        vi, ok = await _translate_gtx(clean_t)
        return vi, "", ok

    pattern = re.compile(rf"\b({re.escape(clean_t)})\b", re.IGNORECASE)
    # Avoid bracket collision when context already contains '[' or ']' (e.g. Wikipedia [1], [Note])
    if "[" in clean_ctx or "]" in clean_ctx or not pattern.search(clean_ctx):
        (word_vi, ok1), (ex_vi, _) = await asyncio.gather(
            _translate_gtx(clean_t),
            _translate_gtx(clean_ctx),
        )
        return word_vi, ex_vi, ok1

    marked = pattern.sub(r"[\1]", clean_ctx, count=1)
    out, ok = await _translate_gtx(marked)
    if not ok or not out:
        return "", "", False

    match = re.search(r"\[([^\]]+)\]", out)
    example_vi = re.sub(r"\[([^\]]+)\]", r"\1", out).strip()
    extracted = match.group(1).strip() if match else ""
    if extracted and extracted.lower() != clean_t.lower():
        return extracted, example_vi, True

    fallback_vi, fb_ok = await _translate_gtx(clean_t)
    if fallback_vi and fallback_vi.lower() != clean_t.lower():
        return fallback_vi, example_vi, fb_ok
    return extracted or fallback_vi, example_vi, ok or fb_ok


async def _translate_mymemory(text: str) -> tuple[str, bool]:
    """Translate short English text to Vietnamese via free MyMemory API. Returns (text, ok)."""
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return "", True
    url = f"{MYMEMORY_API_BASE}?q={urllib.parse.quote(clean[:300], safe='')}&langpair=en|vi"
    try:
        resp = await get_shared_http_client().get(url, timeout=LOOKUP_TIMEOUT_SECONDS)
        if resp.status_code != 200:
            return "", False
        data = resp.json() or {}
        resp_status = data.get("responseStatus")
        if resp_status is not None and int(resp_status) != 200:
            return "", False
        translated = (data.get("responseData") or {}).get("translatedText")
        if not isinstance(translated, str) or not translated.strip():
            return "", False
        if re.search(r"MYMEMORY WARNING|QUOTA", translated, re.IGNORECASE):
            return "", False
        return translated.strip(), True
    except Exception:
        return "", False


def _short_gloss_for_translation(defn: str) -> str:
    s = re.sub(r"^\([^)]*\)\s*", "", str(defn or "").strip())
    first = re.split(r"[.;]", s, maxsplit=1)[0].strip()
    chosen = first or s
    return chosen[:160].strip()


def _pick_best_sense(
    senses: list[dict[str, Any]],
    inferred_pos: str,
    context: str,
    term: str,
) -> tuple[dict[str, Any] | None, int]:
    best: dict[str, Any] | None = None
    best_score = -1
    for s in senses:
        sc = score_sense_overlap(s, inferred_pos, context, term=term)
        # Small tie-breaker (+1) for senses that include an example
        tie_score = sc * 2 + (1 if s.get("example") else 0)
        best_tie = best_score * 2 + (1 if (best and best.get("example")) else 0)
        if best is None or tie_score > best_tie:
            best = s
            best_score = sc
    return best, best_score


async def lookup_word_with_context(raw_term: str, context: str = "") -> dict[str, Any]:
    """Perform 0-AI-token context-aware lookup with 2-source Lesk ranking & 404 CMUDict fallback."""
    clean_term = clean_lookup_term(raw_term)
    if not clean_term:
        return {
            "ok": False,
            "errorCode": "INVALID_TEXT",
            "error": "Từ cần tra đang trống.",
        }

    clean_context = " ".join(str(context or "").split()).strip()
    inferred_pos = infer_pos_from_context(clean_term, clean_context)
    ctx_sig = hashlib.sha256(clean_context.lower().encode("utf-8")).hexdigest()[:16] if clean_context else ""
    cache_key = (clean_term.lower(), inferred_pos, ctx_sig)

    if cache_key in _lookup_cache:
        _lookup_cache.move_to_end(cache_key)
        return dict(_lookup_cache[cache_key])

    candidates = lemma_candidates(clean_term)[:3]
    found_lemma = candidates[0] if candidates else clean_term.lower()

    # Launch keyless Google GTX context-bracket translation concurrently with dictionary lookups
    gtx_task = asyncio.create_task(_translate_context_gtx(clean_term, clean_context))

    wiki_senses: list[dict[str, Any]] = []
    dict_senses: list[dict[str, Any]] = []
    wiki_ipa = ""
    dict_ipa = ""
    audio_url = ""
    any_transient_err = False
    first_raw_fallback: tuple[list[dict[str, Any]], list[dict[str, Any]], str, str, str, str] | None = None

    for cand in candidates:
        (w_ipa, w_senses, w_err), (d_ipa, d_audio, d_senses, d_err) = await asyncio.gather(
            _fetch_wiktionary(cand),
            _fetch_dictionaryapi(cand),
        )
        any_transient_err = any_transient_err or w_err or d_err

        # Strip individual stub senses (e.g. "Simple past tense and past participle of close")
        usable_w = [s for s in w_senses if not _is_stub_sense(s)]
        usable_d = [s for s in d_senses if not _is_stub_sense(s)]

        if (w_senses or d_senses) and first_raw_fallback is None:
            first_raw_fallback = (w_senses, d_senses, w_ipa, d_ipa, d_audio, cand)

        if not usable_w and not usable_d:
            continue

        if not wiki_senses and not dict_senses:
            wiki_senses = usable_w
            dict_senses = usable_d
            wiki_ipa, dict_ipa, audio_url = w_ipa, d_ipa, d_audio
            found_lemma = cand

        pos_matched = bool(
            inferred_pos
            and any(s.get("pos") == inferred_pos for s in (usable_w + usable_d))
        )
        if pos_matched or not inferred_pos:
            wiki_senses = usable_w
            dict_senses = usable_d
            wiki_ipa, dict_ipa, audio_url = w_ipa, d_ipa, d_audio
            found_lemma = cand
            break

    if not wiki_senses and not dict_senses and first_raw_fallback:
        wiki_senses, dict_senses, wiki_ipa, dict_ipa, audio_url, found_lemma = first_raw_fallback

    gtx_vi, gtx_ex_vi, gtx_ok = await gtx_task
    has_strong_gtx = bool(gtx_ok and gtx_vi and gtx_vi.lower() != clean_term.lower())

    best_wiki, best_wiki_score = _pick_best_sense(wiki_senses, inferred_pos, clean_context, clean_term)
    best_dict, best_dict_score = _pick_best_sense(dict_senses, inferred_pos, clean_context, clean_term)

    meaning_vi = ""
    definition_en = ""
    example = ""
    example_vi = ""
    synonyms: list[str] = []
    pos_tag = inferred_pos or "other"
    pos_label = POS_LABELS.get(pos_tag, "")
    dict_unavailable = not (wiki_senses or dict_senses)
    if dict_unavailable:
        found_lemma = clean_term
    trans_ok = True

    if has_strong_gtx:
        meaning_vi = gtx_vi
        example_vi = gtx_ex_vi
        if clean_context and gtx_ex_vi:
            example = clean_context
        primary_sense = best_dict or best_wiki
        if primary_sense:
            pos_tag = inferred_pos or primary_sense.get("pos") or pos_tag
            pos_label = POS_LABELS.get(pos_tag, "") or primary_sense.get("posLabel") or pos_label
            if best_dict:
                definition_en = str(best_dict.get("definitionEn") or "")
                synonyms = list(best_dict.get("synonyms") or [])
                if not example:
                    example = str(best_dict.get("example") or "")
            elif best_wiki and not example:
                example = str(best_wiki.get("example") or "")
    elif best_wiki and (best_dict is None or best_wiki_score >= best_dict_score):
        # Vietnamese Wiktionary sense won or tied at top score
        pos_tag = best_wiki.get("pos") or pos_tag
        pos_label = best_wiki.get("posLabel") or POS_LABELS.get(pos_tag, "")
        meaning_vi = str(best_wiki.get("meaningVi") or "")
        example = str(best_wiki.get("example") or "")
        example_vi = str(best_wiki.get("example_vi") or "")

        # Pair definitionEn / example / synonyms from matching DictAPI sense if available
        same_pos_dict = [s for s in dict_senses if s.get("pos") == pos_tag]
        paired_dict, _ = _pick_best_sense(same_pos_dict or dict_senses, pos_tag, clean_context, clean_term)
        if paired_dict:
            definition_en = str(paired_dict.get("definitionEn") or "")
            if not example:
                example = str(paired_dict.get("example") or "")
            synonyms = list(paired_dict.get("synonyms") or [])
    elif best_dict:
        # DictionaryAPI sense won (e.g. strictly higher Lesk overlap than Wiktionary)
        pos_tag = best_dict.get("pos") or pos_tag
        pos_label = best_dict.get("posLabel") or POS_LABELS.get(pos_tag, "")
        definition_en = str(best_dict.get("definitionEn") or "")
        example = str(best_dict.get("example") or "")
        synonyms = list(best_dict.get("synonyms") or [])

        should_translate_def = bool(
            definition_en
            and clean_context
            and (len(dict_senses) > 1 or best_dict_score > 10 or best_wiki is not None)
        )
        if should_translate_def:
            meaning_vi, trans_ok = await _translate_mymemory(_short_gloss_for_translation(definition_en))
        if not meaning_vi:
            meaning_vi, trans_ok = await _translate_mymemory(found_lemma)
        if not meaning_vi and best_wiki:
            meaning_vi = str(best_wiki.get("meaningVi") or "")
    else:
        # Tier 3: Zero-dead-end 404 fallback
        meaning_vi, trans_ok = await _translate_mymemory(found_lemma)
        if not meaning_vi and found_lemma != clean_term.lower():
            meaning_vi, trans_ok = await _translate_mymemory(clean_term)

    ipa = dict_ipa or wiki_ipa or get_word_ipa(found_lemma) or get_word_ipa(clean_term)
    if not ipa:
        for cand in candidates:
            cand_ipa = get_word_ipa(cand)
            if cand_ipa:
                ipa = cand_ipa
                break
    if not example and clean_context:
        example = clean_context

    if dict_unavailable and not meaning_vi and not definition_en:
        return {
            "ok": False,
            "errorCode": "LOOKUP_UNAVAILABLE",
            "error": "Tạm thời chưa tra được từ này. Bạn có thể tự nhập nghĩa hoặc lưu tạm để bổ sung sau.",
            "term": clean_term,
            "lemma": clean_term,
            "ipa": ipa,
            "posTag": pos_tag,
            "posLabel": pos_label,
            "example": example,
        }

    result: dict[str, Any] = {
        "ok": True,
        "mode": "word",
        "term": clean_term,
        "lemma": found_lemma,
        "ipa": ipa,
        "posTag": pos_tag,
        "posLabel": pos_label,
        "meaningVi": meaning_vi,
        "definitionEn": definition_en,
        "example": example,
        "exampleVi": example_vi,
        "synonyms": synonyms[:6],
        "audioUrl": audio_url,
        "audioFallbackUrl": "",
        "contextMatched": bool(clean_context),
        "dictionaryUnavailable": dict_unavailable,
        "inferredPos": inferred_pos,
    }

    # Cache only stable, successful results (never poison cache with transient upstream errors or empty meanings)
    skip_cache = (
        (not trans_ok)
        or any_transient_err
        or (not meaning_vi and not definition_en)
        or (not meaning_vi and dict_unavailable)
    )
    if not skip_cache:
        _lookup_cache[cache_key] = dict(result)
        while len(_lookup_cache) > _CACHE_CAPACITY:
            _lookup_cache.popitem(last=False)

    return result


def clear_cache() -> None:
    """Clear in-memory context lookup cache (for tests)."""
    _lookup_cache.clear()
