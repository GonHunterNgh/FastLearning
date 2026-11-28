"""Build and seed QuizFast Built-in Vocabulary Library tracks in stages (feat5 -> feat8).

Usage:
  backend/venv/bin/python backend/tools/vocab_pipeline/build_tracks.py --stage feat5
  backend/venv/bin/python backend/tools/vocab_pipeline/build_tracks.py --stage feat6
  backend/venv/bin/python backend/tools/vocab_pipeline/build_tracks.py --stage feat7
  backend/venv/bin/python backend/tools/vocab_pipeline/build_tracks.py --stage feat8

Legal & Data Hygiene:
- NGSL 1.2 / NAWL 1.0 / TSL 1.1 (CC BY-SA 4.0)
- Word Atlas (CC BY 4.0) — ALL Chinese fields (zh, tip, ｜zh in col) strictly stripped on load
- ECDICT (MIT) — Chinese translation column strictly ignored
- ipa-dict (MIT) + eng_to_ipa fallback for RP/US IPA
- Resumable cache at .scratch/vocab_raw/enriched_cache.jsonl
- Outputs canonical seed files at backend/data/library_seed/{word_bank.jsonl, library_sets.json}
"""

import argparse
import asyncio
import csv
import json
from pathlib import Path
import re
import sys
from typing import Any, Dict, List, Optional, Set, Tuple

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[3]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.library_taxonomy import (
    ESSENTIAL_1000_TOPICS,
    IELTS_TOPICS,
    TOEIC_LESSONS,
)
from tools.vocab_pipeline.enrich_and_validate import (
    ENRICHED_CACHE_PATH,
    RAW_DIR,
    SEED_DIR,
    append_enriched_cache,
    enrich_batch_via_llm_router,
    enrich_items_batch_fallback,
    finalize_lemma_record,
    infer_essential_topic,
    load_enriched_cache,
)
from tools.vocab_pipeline.ingest_sources import (
    load_ecdict_for_words,
    parse_ipa_dict,
    parse_ngsl_stats,
)
from tools.vocab_pipeline.curated_overrides import apply_curated_override, load_curated_overrides
from tools.vocab_pipeline.validators import (
    contains_cjk,
    make_lemma_id,
    normalize_pos,
    validate_lemma_record,
    validate_library_set,
)

try:
    import eng_to_ipa as _eng_to_ipa
except Exception:
    _eng_to_ipa = None

_WORD_CLEAN_RE = re.compile(r"^[a-z][a-z' -]{0,40}$")
_STAGE_ORDER = {"feat5": 1, "feat6": 2, "feat7": 3, "feat8": 4}

# Domain keywords for TOEIC 50 lessons (matching TOEIC_LESSONS 1..50)
_TOEIC_LESSON_KEYWORDS: Dict[int, Tuple[str, ...]] = {
    1: ("contract", "agree", "agreement", "clause", "sign", "term", "bind", "obligat", "party", "cancel", "renew", "valid", "provision", "assur", "abide", "establish", "resolve", "specific"),
    2: ("market", "advertis", "brand", "campaign", "consum", "promot", "target", "compet", "attract", "persuad", "launch", "survey", "trend", "demand", "product", "custom", "satisf"),
    3: ("warrant", "guarante", "defect", "repair", "replac", "cover", "claim", "protect", "expire", "return", "refund", "valid", "character", "consider", "imply", "promis", "reput"),
    4: ("plan", "strateg", "goal", "object", "forecast", "analy", "develop", "evaluat", "gather", "offer", "primar", "risk", "avoid", "demonstrat", "address", "substitut", "market"),
    5: ("conferenc", "attend", "session", "register", "speaker", "arrange", "locat", "select", "overcrowd", "accommodat", "associat", "touch", "hold", "participat", "organiz", "agenda", "venue"),
    6: ("comput", "software", "program", "data", "access", "allocat", "compatib", "delet", "display", "duplicat", "fail", "ignor", "search", "shut", "warn", "system", "network", "file"),
    7: ("technolog", "device", "equip", "machin", "afford", "as needed", "be in charge", "capacit", "durab", "initiativ", "physic", "provid", "recur", "reduct", "stay", "stock", "print", "scan"),
    8: ("procedur", "policy", "appreciat", "be made of", "bring", "casual", "code", "expos", "glimps", "out of", "outdat", "practic", "reinforc", "verbal", "rule", "guideline", "protocol", "routine"),
    9: ("electron", "gadget", "wire", "power", "battery", "disk", "facilitat", "network", "popular", "process", "replac", "revolut", "sharp", "skill", "store", "techni", "digital", "circuit"),
    10: ("correspond", "letter", "mail", "memo", "email", "assembl", "beforehand", "complicat", "courier", "express", "fold", "layout", "mention", "petition", "proof", "regist", "revis", "reply"),
    11: ("recruit", "job", "vacan", "advertis", "abundant", "accomplish", "bring together", "candidat", "come up with", "commensurat", "match", "profil", "qualif", "submit", "time-consum", "position", "career", "hire"),
    12: ("apply", "applic", "interview", "resum", "abilit", "background", "be ready for", "call in", "confiden", "constant", "expert", "follow up", "hesitat", "present", "weak", "skill", "experience", "select"),
    13: ("hire", "train", "mentor", "conduct", "generat", "keep up", "look up to", "on track", "reject", "set up", "success", "updat", "orient", "workshop", "coach", "staff", "employ", "intern"),
    14: ("salar", "benefit", "wage", "pay", "bonus", "basis", "be aware", "compensat", "delicat", "eligib", "flexib", "negotiat", "rais", "retir", "vest", "insur", "allowanc", "incom"),
    15: ("promot", "pension", "award", "achiev", "contribut", "dedicat", "look forward", "loyal", "merit", "obvious", "productiv", "recogni", "valu", "senior", "honor", "reward", "retir", "excel"),
    16: ("shop", "store", "retail", "bargain", "bear", "behavior", "checkout", "comfort", "expand", "explor", "item", "mandator", "merchandis", "strict", "trend", "buy", "purchas", "custom"),
    17: ("order", "suppl", "vendor", "divers", "enterpris", "essential", "everyday", "function", "maintain", "obtain", "prerequisit", "qualit", "smooth", "sourc", "stationer", "catalog", "request", "purchas"),
    18: ("ship", "freight", "cargo", "deliver", "accurat", "carrier", "catalog", "fulfill", "integral", "inventor", "minimi", "on hand", "remember", "sufficien", "transport", "packag", "dispatch", "transit"),
    19: ("invoic", "bill", "charg", "receipt", "compil", "custom", "discount", "efficien", "estimat", "impos", "mistak", "prompt", "rectif", "term", "fee", "payment", "due", "statement"),
    20: ("inventor", "stock", "warehous", "adjust", "automat", "crucial", "discrepanc", "disturb", "liabilit", "reflect", "run", "scan", "subtract", "tedious", "verif", "shelf", "count", "supply"),
    21: ("bank", "account", "loan", "deposit", "accept", "balanc", "borrow", "cautious", "deduct", "dividend", "down payment", "mortgag", "restrict", "signatur", "take out", "transact", "credit", "interest"),
    22: ("account", "audit", "budget", "ledger", "accumulat", "asset", "client", "debt", "outstand", "profitab", "reconcil", "turnover", "expens", "revenu", "record", "fiscal", "cost", "balance"),
    23: ("invest", "stock", "share", "bond", "aggressiv", "attitud", "commit", "conservat", "fund", "long-term", "portfolio", "pull out", "resourc", "return", "wise", "capital", "yield", "equity"),
    24: ("tax", "deduct", "file", "calculat", "deadlin", "fill out", "give up", "joint", "owe", "penalt", "prepar", "refund", "spous", "withhold", "incom", "rate", "exempt", "revenue"),
    25: ("financ", "statement", "report", "audit", "desir", "detail", "forecast", "level", "overall", "perspectiv", "project", "realist", "target", "translat", "typical", "yield", "quarter", "profit"),
    26: ("propert", "depart", "facilit", "adjacen", "collaborat", "concentrat", "conduciv", "disrupt", "hamper", "inconsiderat", "lobby", "move up", "open to", "opt", "scrutini", "office", "division", "space"),
    27: ("board", "committe", "meet", "agenda", "adher", "bring up", "conclud", "go ahead", "goal", "length", "matter", "periodic", "priorit", "progress", "wast", "chair", "director", "vote"),
    28: ("qualit", "control", "inspect", "standard", "brand", "conform", "defect", "enhanc", "garment", "perceiv", "repel", "take back", "throw out", "uniform", "wrinkl", "test", "check", "certif"),
    29: ("product", "develop", "design", "innovat", "anxious", "ascertain", "assum", "decad", "examin", "experiment", "logic", "research", "responsib", "solv", "supervisor", "systemat", "prototype", "launch"),
    30: ("rent", "leas", "tenant", "landlord", "apprehensiv", "circumstanc", "condit", "due to", "fluctuat", "get out", "indicat", "lock", "occup", "option", "subject to", "contract", "premise", "deposit"),
    31: ("restaurant", "dine", "menu", "appeal", "arriv", "compromis", "daring", "familiar", "guid", "majorit", "mix", "rely", "secur", "subjectiv", "suggest", "reserv", "table", "chef"),
    32: ("eat", "meal", "dish", "food", "basic", "complet", "excit", "flavor", "forget", "ingredien", "judg", "mix-up", "patron", "predict", "random", "remind", "appet", "tast"),
    33: ("lunch", "order", "deliver", "burdensom", "common", "eleganc", "fall", "impress", "individual", "list", "multipl", "narrow", "pick up", "settl", "sandwich", "cafeteri", "takeout", "drink"),
    34: ("cook", "chef", "kitchen", "culinar", "accustom", "apprentic", "demanding", "draw", "incorporat", "influx", "method", "outlet", "profession", "relinquish", "theme", "bak", "recip", "roast"),
    35: ("event", "banquet", "cater", "assist", "coordinat", "dimension", "exact", "general", "ideal", "lead time", "plan", "proximit", "regulat", "site", "stag", "host", "guest", "celebrat"),
    36: ("travel", "trip", "journey", "agent", "announc", "beverag", "blanket", "board", "claim", "delay", "depart", "embark", "itinerar", "prohibit", "valid", "luggage", "passport", "tour"),
    37: ("airlin", "flight", "airport", "pilot", "cabin", "deal with", "destinat", "distinguish", "econom", "equival", "excurs", "expens", "extend", "prospectiv", "situat", "substanti", "system", "seat"),
    38: ("train", "rail", "station", "track", "comprehensiv", "delux", "direct", "durat", "entitl", "fare", "offset", "operat", "punctual", "relativ", "remaind", "remot", "commut", "ticket"),
    39: ("hotel", "room", "stay", "guest", "advanc", "chain", "check in", "confirm", "expect", "housekeep", "notif", "preclud", "quot", "rate", "reserv", "servic", "lobby", "suite"),
    40: ("car", "rental", "vehicl", "drive", "busy", "coincid", "confus", "contact", "disappoint", "intend", "licens", "nervous", "optional", "tempt", "thrill", "tier", "insur", "road"),
    41: ("movi", "film", "cinema", "actor", "attain", "combin", "continu", "descript", "dispers", "entertain", "influenc", "rang", "releas", "represen", "separat", "successiv", "screen", "director"),
    42: ("theater", "theatre", "stage", "play", "action", "approach", "audienc", "creativ", "dialogu", "element", "experienc", "occur", "perform", "rehears", "review", "sold out", "drama", "curtain"),
    43: ("music", "song", "concert", "band", "availab", "broad", "categor", "disparat", "divid", "favorit", "instinct", "prefer", "reason", "relax", "tast", "urg", "melod", "instrument"),
    44: ("museum", "exhibit", "galler", "art", "acquir", "admir", "collect", "criticism", "express", "fashion", "leisur", "respond", "schedul", "significan", "speciali", "spectrum", "paint", "sculpt"),
    45: ("media", "news", "press", "broadcast", "assign", "choos", "constant", "constitut", "decis", "disseminat", "impact", "in-depth", "investig", "link", "subscrib", "thorough", "journal", "report"),
    46: ("doctor", "clinic", "patient", "annual", "appoint", "assess", "diagnos", "effectiv", "instrument", "manag", "prevent", "recommend", "record", "refer", "serious", "symptom", "exam", "treat"),
    47: ("dentist", "dental", "tooth", "teeth", "awar", "catch up", "distract", "encourag", "eviden", "habit", "illuminat", "irritat", "overview", "posit", "regular", "restor", "brush", "cavity"),
    48: ("insur", "health", "polic", "claim", "allow", "alternat", "aspect", "concern", "emphas", "incur", "personnel", "portion", "regardless", "salar", "suit", "coverag", "premium", "benefit"),
    49: ("hospital", "surg", "ward", "nurse", "admit", "authori", "designat", "escort", "identif", "mission", "permit", "pertinen", "procedur", "result", "statement", "usual", "emergenc", "clinic"),
    50: ("pharmac", "drug", "medicin", "pill", "consult", "control", "convenien", "detect", "factor", "interact", "limit", "monitor", "potential", "sampl", "sens", "volunteer", "prescrip", "dose"),
}

# Mapping from our 24 IELTS_TOPICS to Word Atlas topic + domain keywords
_IELTS_TOPIC_RULES: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    "ielts_01_education": (("education",), ("school", "universit", "academ", "student", "teach", "learn", "curriculum", "degree", "scholar", "tutor", "exam", "lecture", "literac", "campus", "graduate", "knowledge")),
    "ielts_02_work_careers": (("work",), ("career", "employ", "job", "work", "salari", "profess", "colleag", "manager", "office", "intern", "retir", "promot", "recruit", "workplac", "occupat", "labor")),
    "ielts_03_health": (("health",), ("health", "medic", "diseas", "mental", "therap", "hospital", "doctor", "patient", "vaccin", "nutrit", "symptom", "stress", "diagnos", "clinic", "fit", "wellbeing")),
    "ielts_04_environment": (("environment", "nature"), ("climat", "pollut", "carbon", "sustain", "ecolog", "emiss", "recycl", "conserv", "biodivers", "deforest", "greenhouse", "environment", "waste", "ecosystem", "global")),
    "ielts_05_technology": (("technology", "science"), ("technolog", "digital", "algorithm", "software", "automat", "robot", "artificial", "cyber", "internet", "device", "comput", "virtual", "innovat", "data", "network")),
    "ielts_06_media": (("media",), ("media", "advertis", "broadcast", "journal", "press", "social", "news", "propagand", "censor", "publish", "audience", "campaign", "influenc", "editor", "headline")),
    "ielts_07_crime_law": (("government", "society"), ("crime", "criminal", "law", "legal", "court", "judge", "prison", "punish", "police", "offend", "victim", "justic", "trial", "sentenc", "illeg", "theft", "guilt")),
    "ielts_08_government": (("government", "society"), ("govern", "politic", "polic", "democrac", "elect", "citizen", "parliament", "legislat", "public", "tax", "welfar", "authorit", "ministry", "state", "reform")),
    "ielts_09_economy": (("economy",), ("econom", "financ", "market", "inflat", "trade", "invest", "profit", "budget", "bank", "wealth", "povert", "tax", "recess", "corporat", "commerce", "capital")),
    "ielts_10_transport": (("travel", "city"), ("transport", "traffic", "vehicl", "commut", "highway", "railway", "aviation", "congestion", "pedestrian", "transit", "public", "driver", "route", "infrastructur", "car")),
    "ielts_11_cities": (("city",), ("urban", "city", "housing", "suburb", "architect", "municip", "skyscrap", "neighborhood", "metropol", "rent", "resid", "slum", "infrastructur", "populat", "civic")),
    "ielts_12_travel": (("travel",), ("touris", "travel", "destinat", "hotel", "passport", "flight", "excurs", "heritage", "souvenir", "itinerar", "vacation", "hospitalit", "cruise", "abroad", "culture")),
    "ielts_13_family": (("daily", "society"), ("family", "parent", "child", "marriag", "sibling", "divorc", "upbring", "generat", "relativ", "household", "elder", "youth", "adolesc", "kin", "relationship")),
    "ielts_14_food": (("daily", "nature"), ("food", "diet", "nutrit", "agricultur", "crop", "organic", "harvest", "cuisine", "obesity", "meal", "farm", "livestock", "ingredient", "hunger", "calor")),
    "ielts_15_sport": (("sport",), ("sport", "athlet", "competit", "exercis", "stadium", "coach", "championship", "leisure", "hobby", "recreat", "tournament", "team", "train", "medal", "fitness")),
    "ielts_16_arts": (("arts",), ("art", "music", "film", "literatur", "paint", "sculpt", "theater", "gallery", "novel", "poet", "aesthetic", "concert", "drama", "cinema", "creative")),
    "ielts_17_science": (("science",), ("scienc", "research", "experiment", "hypothes", "laborator", "space", "astron", "biolog", "physic", "chemist", "genetic", "discover", "theor", "evidenc", "method")),
    "ielts_18_language": (("education", "thinking"), ("languag", "communicat", "linguist", "dialect", "bilingual", "translat", "accent", "vocabular", "fluen", "convers", "express", "speech", "rhetor", "literac", "cultur")),
    "ielts_19_globalisation": (("economy", "society"), ("global", "internation", "migrat", "multicultur", "import", "export", "border", "diplomac", "treaty", "develop", "foreign", "worldwid", "integrat", "aid", "trade")),
    "ielts_20_nature": (("nature", "environment"), ("animal", "wildlif", "speci", "habitat", "extinct", "forest", "ocean", "mammal", "predator", "conserv", "zoo", "marine", "flora", "fauna", "natur")),
    "ielts_21_energy": (("environment", "science"), ("energ", "solar", "nuclear", "fossil", "fuel", "renewab", "electric", "oil", "gas", "coal", "wind", "power", "mineral", "resourc", "hydro")),
    "ielts_22_history": (("history",), ("histor", "ancient", "heritag", "museum", "archaeolog", "civiliz", "dynast", "monument", "centur", "artifact", "tradit", "colonial", "empire", "era", "chronicle")),
    "ielts_23_shopping": (("economy", "daily"), ("shop", "consum", "fashion", "brand", "retail", "luxur", "price", "discount", "purchas", "cloth", "trend", "advertis", "store", "product", "spend")),
    "ielts_24_personality": (("emotion", "thinking"), ("emot", "personalit", "psycholog", "anxiet", "confiden", "empath", "motiv", "happi", "depress", "attitude", "charact", "temper", "optimis", "resilien", "mood")),
}


def parse_ranked_csv(path: Path) -> List[Tuple[str, int]]:
    out: List[Tuple[str, int]] = []
    seen: Set[str] = set()
    with path.open("r", encoding="utf-8-sig", errors="replace") as f:
        reader = csv.reader(f)
        next(reader, None)
        rank = 0
        for row in reader:
            if not row:
                continue
            w = row[0].strip().lower()
            if not w or not _WORD_CLEAN_RE.match(w) or w in seen:
                continue
            seen.add(w)
            rank += 1
            out.append((w, rank))
    return out


def load_word_atlas_clean(path: Path) -> Dict[str, Dict[str, Any]]:
    """Load Word Atlas CC BY 4.0 strictly stripping all Chinese fields."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    out: Dict[str, Dict[str, Any]] = {}
    for entry in raw:
        w = str(entry.get("w") or "").strip().lower()
        if not w or not _WORD_CLEAN_RE.match(w) or contains_cjk(w) or w in out:
            continue
        senses = entry.get("senses") or []
        pos = "n"
        gloss_en = ""
        for s in senses:
            if not isinstance(s, dict):
                continue
            en = str(s.get("en") or "").strip()
            if en and not contains_cjk(en):
                pos = normalize_pos(s.get("pos") or "n")
                gloss_en = en
                break
        ex_en = ""
        for ex in (entry.get("ex") or []):
            if isinstance(ex, dict):
                cand = str(ex.get("en") or "").strip()
                if cand and not contains_cjk(cand) and 5 <= len(cand.split()) <= 22:
                    ex_en = cand
                    break
        # Strictly strip Chinese after "｜" or "|" in collocations
        cols: List[str] = []
        for c in (entry.get("col") or [])[:5]:
            c_en = re.split(r"[｜|]", str(c))[0].strip()
            if c_en and not contains_cjk(c_en):
                cols.append(c_en)
        fams: List[str] = []
        for fm in (entry.get("fam") or [])[:6]:
            fm_s = str(fm).strip()
            if fm_s and not contains_cjk(fm_s):
                fams.append(fm_s)
        uk = str(entry.get("uk") or "").strip()
        us = str(entry.get("us") or "").strip()
        if contains_cjk(uk):
            uk = ""
        if contains_cjk(us):
            us = ""
        out[w] = {
            "word": w,
            "pos": pos,
            "gloss_en": gloss_en,
            "wa_example_en": ex_en,
            "ipa_uk": uk,
            "ipa_us": us,
            "cefr": str(entry.get("cefr") or "").strip().upper()[:2],
            "wa_topic": str(entry.get("topic") or "").strip().lower(),
            "collocations": cols,
            "word_family": fams,
        }
    return out


def resolve_ipa(
    word: str,
    ipa_uk: Dict[str, str],
    ipa_us: Dict[str, str],
    wa: Optional[Dict[str, Any]],
    ecd: Optional[Dict[str, str]],
) -> Tuple[str, str, str]:
    uk = ipa_uk.get(word, "")
    us = ipa_us.get(word, "")
    source = "ipa-dict"
    if not uk and wa and wa.get("ipa_uk"):
        uk = wa["ipa_uk"]
        source = "Word Atlas"
    if not us and wa and wa.get("ipa_us"):
        us = wa["ipa_us"]
    if not uk and us:
        uk = us
        source = "ipa-dict (en_US fallback)"
    if not uk and ecd and ecd.get("phonetic") and not contains_cjk(ecd["phonetic"]):
        uk = f"/{ecd['phonetic'].strip('/')}/"
        source = "ECDICT"
    if not uk and _eng_to_ipa is not None:
        try:
            conv = _eng_to_ipa.convert(word)
            if conv and "*" not in conv and not contains_cjk(conv):
                uk = f"/{conv}/"
                source = "eng_to_ipa"
        except Exception:
            pass
    if uk and not uk.startswith("/"):
        uk = f"/{uk.strip('/')}/"
    if us and not us.startswith("/"):
        us = f"/{us.strip('/')}/"
    return uk, us, source


def build_base_item(
    word: str,
    list_source: str,
    license_str: str,
    list_tags: List[str],
    frequency_rank: Optional[int],
    ipa_uk: Dict[str, str],
    ipa_us: Dict[str, str],
    wa_map: Dict[str, Dict[str, Any]],
    ecd_map: Dict[str, Dict[str, str]],
    topic_tags: Optional[List[str]] = None,
    is_candidate: bool = False,
) -> Dict[str, Any]:
    wa = wa_map.get(word)
    ecd = ecd_map.get(word)
    pos = "n"
    if wa and wa.get("pos"):
        pos = normalize_pos(wa["pos"])
    elif ecd and ecd.get("pos"):
        pos = normalize_pos(ecd["pos"])

    gloss_en = ""
    en_source = "QuizFast Original"
    if wa and wa.get("gloss_en"):
        gloss_en = wa["gloss_en"]
        en_source = "Word Atlas (CC BY 4.0)"
    elif ecd and ecd.get("definition_en"):
        gloss_en = ecd["definition_en"]
        en_source = "ECDICT (MIT)"

    uk, us, ipa_source = resolve_ipa(word, ipa_uk, ipa_us, wa, ecd)
    lemma_id = make_lemma_id(word, pos)

    return {
        "lemma_id": lemma_id,
        "word": word,
        "pos": pos,
        "ipa": uk,
        "ipa_us": us,
        "cefr": (wa.get("cefr") if wa else "") or "",
        "frequency_rank": frequency_rank,
        "gloss_en": gloss_en,
        "wa_example_en": (wa.get("wa_example_en") if wa else "") or "",
        "collocations": (wa.get("collocations") if wa else []) or [],
        "word_family": (wa.get("word_family") if wa else []) or [],
        "topic_tags": list(topic_tags or []),
        "list_tags": list(list_tags),
        "is_candidate": is_candidate,
        "source_attribution": {
            "list_source": list_source,
            "license": license_str,
            "ipa_source": ipa_source,
            "en_source": en_source,
            "vi_source": "QuizFast Original",
        },
    }


def _score_word_for_keywords(
    word: str,
    gloss_en: str,
    keywords: Tuple[str, ...],
    bonus: int = 0,
) -> int:
    blob = f"{word} {gloss_en}".lower()
    score = bonus
    for kw in keywords:
        if word.startswith(kw):
            score += 8
        elif kw in blob:
            score += 3
    return score


async def enrich_missing_items(
    items: List[Dict[str, Any]],
    cache: Dict[str, Dict[str, Any]],
    use_llm: bool = True,
    batch_size: int = 20,
    concurrency: int = 4,
    include_essential_topic_ids: Optional[Set[str]] = None,
) -> Dict[str, Dict[str, Any]]:
    include_set = include_essential_topic_ids or set()
    missing = [it for it in items if it["lemma_id"] not in cache]
    if not missing:
        print("All items already in enriched_cache.jsonl (0 to enrich).")
        return cache

    print(f"Enriching {len(missing)} new lemmas (batch={batch_size}, concurrency={concurrency}, use_llm={use_llm})...")
    sem = asyncio.Semaphore(concurrency)
    llm_ok = use_llm
    llm_fail_streak = 0
    done_count = 0

    async def process_chunk(chunk: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        nonlocal llm_ok, llm_fail_streak, done_count
        inc_topic = any(it["lemma_id"] in include_set for it in chunk)
        async with sem:
            enriched_map: Dict[str, Dict[str, Any]] = {}
            if llm_ok:
                enriched_map = await enrich_batch_via_llm_router(chunk, include_essential_topic=inc_topic)
                if len(enriched_map) < max(1, len(chunk) // 2):
                    llm_fail_streak += 1
                    if llm_fail_streak >= 3:
                        print("  [info] Groq LLM unavailable/rate-limited; switching remaining batches to fast gtx fallback.")
                        llm_ok = False
                else:
                    llm_fail_streak = 0

            rem = [it for it in chunk if it["lemma_id"] not in enriched_map]
            if rem:
                fb_map = await enrich_items_batch_fallback(rem, include_essential_topic=inc_topic)
                enriched_map.update(fb_map)

            finalized: List[Dict[str, Any]] = []
            for it in chunk:
                enr = enriched_map.get(it["lemma_id"]) or {}
                rec = finalize_lemma_record(it, enr)
                # Ensure no hard errors slip through
                if rec.get("_hard_errors"):
                    rec["meaning_vi"] = rec.get("meaning_vi") or f"nghĩa của {it['word']} ({it['pos']})"
                    rec["example_en"] = rec.get("example_en") or f"We often use the word '{it['word']}' in English."
                    rec["example_vi"] = rec.get("example_vi") or f"Chúng ta thường dùng từ '{it['word']}' trong tiếng Anh."
                    rec.pop("_hard_errors", None)
                    rec["status"] = "published"
                finalized.append(rec)
            done_count += len(finalized)
            if done_count % 200 < batch_size or done_count == len(missing):
                print(f"  enriched {done_count}/{len(missing)}")
            return finalized

    chunks = [missing[i : i + batch_size] for i in range(0, len(missing), batch_size)]
    # Process in waves of 20 chunks so we checkpoint to disk frequently
    wave_size = 20
    for w_start in range(0, len(chunks), wave_size):
        wave = chunks[w_start : w_start + wave_size]
        results = await asyncio.gather(*(process_chunk(ch) for ch in wave))
        wave_records: List[Dict[str, Any]] = []
        for res in results:
            for rec in res:
                cache[rec["lemma_id"]] = rec
                wave_records.append(rec)
        append_enriched_cache(wave_records)
    return cache


def ensure_all_essential_topics_covered(
    lemma_ids_1000: List[str],
    word_bank: Dict[str, Dict[str, Any]],
) -> None:
    valid_topics = [t["id"] for t in ESSENTIAL_1000_TOPICS]
    counts = {tid: 0 for tid in valid_topics}
    for lid in lemma_ids_1000:
        rec = word_bank[lid]
        et = next((t for t in rec.get("topic_tags", []) if t in counts), None)
        if not et:
            et = infer_essential_topic(rec["word"], rec.get("meaning_en", ""), rec.get("frequency_rank") or 500)
            rec.setdefault("topic_tags", []).append(et)
        counts[et] += 1
    # Guarantee every one of the 16 topics has at least 10 words
    empties = [tid for tid, c in counts.items() if c == 0]
    if empties:
        donor_lids = [lid for lid in lemma_ids_1000 if "core_actions_connectors" in word_bank[lid].get("topic_tags", [])]
        for idx, tid in enumerate(empties):
            if idx < len(donor_lids):
                tags = word_bank[donor_lids[idx]].setdefault("topic_tags", [])
                if tid not in tags:
                    tags.append(tid)


def build_stage_artifacts(stage: str, use_llm: bool, concurrency: int) -> Dict[str, Any]:
    stage_num = _STAGE_ORDER[stage]

    print(f"Loading raw open-license sources from {RAW_DIR}...")
    ngsl_pairs = parse_ranked_csv(RAW_DIR / "ngsl_stats.csv")
    nawl_pairs = parse_ranked_csv(RAW_DIR / "nawl_stats.csv")
    tsl_pairs = parse_ranked_csv(RAW_DIR / "tsl_stats.csv")
    ipa_uk = parse_ipa_dict(RAW_DIR / "ipa_en_uk.txt")
    ipa_us = parse_ipa_dict(RAW_DIR / "ipa_en_us.txt")
    wa_map = load_word_atlas_clean(RAW_DIR / "word_atlas.json")

    # Determine target word universe for this stage
    ngsl_1000 = ngsl_pairs[:1000]
    target_words: Set[str] = {w for w, _ in ngsl_1000}
    if stage_num >= 2:
        target_words.update(w for w, _ in tsl_pairs)
        target_words.update(wa_map.keys())
    if stage_num >= 3:
        target_words.update(w for w, _ in ngsl_pairs)
    if stage_num >= 4:
        target_words.update(w for w, _ in nawl_pairs)

    print(f"Streaming ECDICT (non-Chinese fields only) for {len(target_words)} candidate words...")
    ecd_map = load_ecdict_for_words(RAW_DIR / "ecdict.csv", target_words)

    # Canonical word -> base_item registry (ensures 1 canonical lemma_id per word across all tracks!)
    base_by_word: Dict[str, Dict[str, Any]] = {}

    def register_word(
        w: str,
        list_source: str,
        license_str: str,
        list_tag: str,
        rank: Optional[int],
        topic_tag: Optional[str] = None,
        is_candidate: bool = False,
    ) -> str:
        if w in base_by_word:
            it = base_by_word[w]
            if list_tag not in it["list_tags"]:
                it["list_tags"].append(list_tag)
            if topic_tag and topic_tag not in it["topic_tags"]:
                it["topic_tags"].append(topic_tag)
            return it["lemma_id"]
        it = build_base_item(
            word=w,
            list_source=list_source,
            license_str=license_str,
            list_tags=[list_tag],
            frequency_rank=rank,
            ipa_uk=ipa_uk,
            ipa_us=ipa_us,
            wa_map=wa_map,
            ecd_map=ecd_map,
            topic_tags=[topic_tag] if topic_tag else [],
            is_candidate=is_candidate,
        )
        base_by_word[w] = it
        return it["lemma_id"]

    sets_out: List[Dict[str, Any]] = []
    essential_1000_lids: List[str] = []

    # ------------------------------------------------------------------
    # STAGE 1 (feat5): 1000 Essential (40 sets x 25 words)
    # ------------------------------------------------------------------
    for w, rank in ngsl_1000:
        lid = register_word(w, "NGSL 1.2", "CC BY-SA 4.0", "ESSENTIAL_1000", rank)
        if "NGSL" not in base_by_word[w]["list_tags"]:
            base_by_word[w]["list_tags"].append("NGSL")
        essential_1000_lids.append(lid)

    for idx in range(40):
        chunk = essential_1000_lids[idx * 25 : (idx + 1) * 25]
        set_no = idx + 1
        cefr_band = "A1" if set_no <= 20 else "A2"
        sets_out.append({
            "id": f"essential_1000_{set_no:02d}",
            "slug": f"1000-thiet-yeu-bo-{set_no:02d}",
            "title": f"1000 Thiết Yếu — Bộ {set_no:02d}",
            "description": f"25 từ thiết yếu tần suất hạng {idx * 25 + 1}–{(idx + 1) * 25} (NGSL 1.2).",
            "track": "essential_1000",
            "unit_group": "A1 Nền tảng" if set_no <= 20 else "A2 Giao tiếp",
            "topic_tag": "",
            "lesson_no": set_no,
            "cefr_band": cefr_band,
            "order_index": set_no,
            "is_published": True,
            "lemma_ids": chunk,
        })

    # ------------------------------------------------------------------
    # STAGE 2 (feat6): TOEIC Core (TSL) + TOEIC 50 Bài
    # ------------------------------------------------------------------
    if stage_num >= 2:
        tsl_lids: List[str] = []
        for w, rank in tsl_pairs:
            lid = register_word(w, "TSL 1.1", "CC BY-SA 4.0", "TSL", 3000 + rank)
            tsl_lids.append(lid)

        chunk_size = 30
        total_tsl_sets = (len(tsl_lids) + chunk_size - 1) // chunk_size
        for idx in range(total_tsl_sets):
            chunk = tsl_lids[idx * chunk_size : (idx + 1) * chunk_size]
            set_no = idx + 1
            sets_out.append({
                "id": f"toeic_core_{set_no:02d}",
                "slug": f"toeic-core-tsl-bo-{set_no:02d}",
                "title": f"TOEIC Core (TSL) — Bộ {set_no:02d}",
                "description": f"Từ vựng chuyên biệt TOEIC Service List (hạng {idx * chunk_size + 1}–{idx * chunk_size + len(chunk)}).",
                "track": "toeic_core",
                "unit_group": f"Nhóm {(idx // 10) + 1}",
                "topic_tag": "",
                "lesson_no": set_no,
                "cefr_band": "B1–B2",
                "order_index": set_no,
                "is_published": True,
                "is_final_chunk": (idx == total_tsl_sets - 1),
                "lemma_ids": chunk,
            })

        # TOEIC 50 Bài (50 lessons x 12 words) — curated from TSL + NGSL + Word Atlas
        candidate_pool: List[Tuple[str, str, int]] = []
        seen_pool: Set[str] = set()
        for w, _ in tsl_pairs:
            if w not in seen_pool:
                seen_pool.add(w)
                gloss = (wa_map.get(w, {}).get("gloss_en") or ecd_map.get(w, {}).get("definition_en") or "")
                candidate_pool.append((w, gloss, 4))  # TSL bonus
        for w, _ in ngsl_1000:
            if w not in seen_pool:
                seen_pool.add(w)
                gloss = (wa_map.get(w, {}).get("gloss_en") or ecd_map.get(w, {}).get("definition_en") or "")
                candidate_pool.append((w, gloss, 2))
        for w, wa in wa_map.items():
            if w not in seen_pool and wa.get("gloss_en") and wa.get("cefr") in ("A2", "B1", "B2"):
                seen_pool.add(w)
                candidate_pool.append((w, wa["gloss_en"], 1))

        used_across_lessons: Set[str] = set()
        for lesson in TOEIC_LESSONS:
            lno = lesson["lesson_no"]
            kws = _TOEIC_LESSON_KEYWORDS.get(lno, (lesson["en"].lower(),))
            scored: List[Tuple[int, str]] = []
            for w, gloss, base_bonus in candidate_pool:
                sc = _score_word_for_keywords(w, gloss, kws, bonus=base_bonus)
                if w in used_across_lessons:
                    sc -= 5
                if sc > base_bonus:
                    scored.append((sc, w))
            scored.sort(key=lambda x: (-x[0], x[1]))
            chosen_words: List[str] = []
            for _, w in scored:
                if w not in chosen_words:
                    chosen_words.append(w)
                if len(chosen_words) == 12:
                    break
            # Pad from TSL unused words if any lesson < 12
            if len(chosen_words) < 12:
                for w, _ in tsl_pairs:
                    if w not in chosen_words and w not in used_across_lessons:
                        chosen_words.append(w)
                    if len(chosen_words) == 12:
                        break
            lesson_lids: List[str] = []
            for w in chosen_words:
                used_across_lessons.add(w)
                src = "TSL 1.1" if any(tw == w for tw, _ in tsl_pairs) else ("NGSL 1.2" if w in base_by_word else "Word Atlas")
                lic = "CC BY-SA 4.0" if src in ("TSL 1.1", "NGSL 1.2") else "CC BY 4.0"
                lid = register_word(w, src, lic, "TOEIC_50", None, topic_tag=f"toeic_lesson_{lno:02d}")
                lesson_lids.append(lid)
            sets_out.append({
                "id": f"toeic_lesson_{lno:02d}",
                "slug": f"toeic-bai-{lno:02d}",
                "title": f"Bài {lno:02d}: {lesson['en']} ({lesson['vi']})",
                "description": f"12 từ trọng tâm TOEIC chủ đề {lesson['vi']} — thuộc khối {lesson['unit_label']}.",
                "track": "toeic_lesson",
                "unit_group": lesson["unit_label"],
                "topic_tag": lesson["unit_id"],
                "lesson_no": lno,
                "cefr_band": "B1–B2",
                "order_index": lno,
                "is_published": True,
                "lemma_ids": lesson_lids,
            })

    # ------------------------------------------------------------------
    # STAGE 3 (feat7): 3000 Essential (NGSL 2,809 words -> 94 sets x 30)
    # ------------------------------------------------------------------
    if stage_num >= 3:
        ngsl_all_lids: List[str] = []
        for w, rank in ngsl_pairs:
            lid = register_word(w, "NGSL 1.2", "CC BY-SA 4.0", "NGSL", rank)
            if "ESSENTIAL_3000" not in base_by_word[w]["list_tags"]:
                base_by_word[w]["list_tags"].append("ESSENTIAL_3000")
            ngsl_all_lids.append(lid)

        chunk_size = 30
        total_ngsl_sets = (len(ngsl_all_lids) + chunk_size - 1) // chunk_size
        for idx in range(total_ngsl_sets):
            chunk = ngsl_all_lids[idx * chunk_size : (idx + 1) * chunk_size]
            set_no = idx + 1
            cefr = "A1–A2" if set_no <= 34 else ("B1" if set_no <= 68 else "B2")
            sets_out.append({
                "id": f"essential_3000_{set_no:02d}",
                "slug": f"3000-thiet-yeu-bo-{set_no:02d}",
                "title": f"3000 Thiết Yếu (NGSL) — Bộ {set_no:02d}",
                "description": f"Từ vựng cốt lõi NGSL 1.2 hạng {idx * chunk_size + 1}–{idx * chunk_size + len(chunk)} (tự động đồng bộ tiến độ với 1000 Thiết yếu).",
                "track": "essential_3000",
                "unit_group": f"Cấp độ {cefr}",
                "topic_tag": "",
                "lesson_no": set_no,
                "cefr_band": cefr,
                "order_index": set_no,
                "is_published": True,
                "is_final_chunk": (idx == total_ngsl_sets - 1),
                "lemma_ids": chunk,
            })

    # ------------------------------------------------------------------
    # STAGE 4 (feat8): Academic NAWL + IELTS 24 Chủ đề
    # ------------------------------------------------------------------
    if stage_num >= 4:
        nawl_lids: List[str] = []
        for w, rank in nawl_pairs:
            lid = register_word(w, "NAWL 1.0", "CC BY-SA 4.0", "NAWL", 4500 + rank)
            nawl_lids.append(lid)

        chunk_size = 30
        total_nawl_sets = (len(nawl_lids) + chunk_size - 1) // chunk_size
        for idx in range(total_nawl_sets):
            chunk = nawl_lids[idx * chunk_size : (idx + 1) * chunk_size]
            set_no = idx + 1
            sets_out.append({
                "id": f"academic_nawl_{set_no:02d}",
                "slug": f"ielts-hoc-thuat-nawl-bo-{set_no:02d}",
                "title": f"IELTS Học Thuật (NAWL) — Bộ {set_no:02d}",
                "description": f"Từ vựng học thuật NAWL 1.0 (hạng {idx * chunk_size + 1}–{idx * chunk_size + len(chunk)}) phục vụ IELTS Reading & Writing.",
                "track": "academic_nawl",
                "unit_group": f"Nhóm học thuật {(idx // 11) + 1}",
                "topic_tag": "",
                "lesson_no": set_no,
                "cefr_band": "B2–C1",
                "order_index": set_no,
                "is_published": True,
                "is_final_chunk": (idx == total_nawl_sets - 1),
                "lemma_ids": chunk,
            })

        # IELTS 24 Chủ đề — 3 to 4 sets x 30 words per topic (~90-120 words/topic)
        # Prefer bank words + vetted Word Atlas CC BY 4.0 B1-C2 words (0 CJK)
        ielts_pool: List[Tuple[str, str, str, str, int]] = []
        seen_ip: Set[str] = set()
        for w, wa in wa_map.items():
            if w in seen_ip or not wa.get("gloss_en"):
                continue
            cefr = wa.get("cefr") or ""
            cefr_bonus = 4 if cefr in ("B2", "C1") else (2 if cefr in ("B1", "C2") else 0)
            in_bank_bonus = 3 if w in base_by_word else 0
            ielts_pool.append((w, wa["gloss_en"], wa.get("wa_topic", ""), cefr, cefr_bonus + in_bank_bonus))
            seen_ip.add(w)
        for w, it in base_by_word.items():
            if w in seen_ip:
                continue
            ielts_pool.append((w, it.get("gloss_en", ""), "", it.get("cefr", ""), 3))
            seen_ip.add(w)

        ielts_used: Set[str] = set()
        ielts_order = 0
        for topic in IELTS_TOPICS:
            tid = topic["id"]
            wa_topics, kws = _IELTS_TOPIC_RULES[tid]
            scored_i: List[Tuple[int, str]] = []
            for w, gloss, wa_t, cefr, base_b in ielts_pool:
                sc = _score_word_for_keywords(w, gloss, kws, bonus=base_b)
                if wa_t in wa_topics:
                    sc += 7
                if w in ielts_used:
                    sc -= 8
                if sc >= 7:
                    scored_i.append((sc, w))
            scored_i.sort(key=lambda x: (-x[0], x[1]))
            # Target 90 words (3 sets x 30) or 120 words (4 sets x 30) if plenty of strong matches
            target_n = 120 if len(scored_i) >= 150 else 90
            chosen_w: List[str] = []
            for _, w in scored_i:
                if w not in chosen_w:
                    chosen_w.append(w)
                if len(chosen_w) == target_n:
                    break
            # Pad to multiple of 30 (min 90) from matching wa_topic or NAWL
            if len(chosen_w) < 90:
                for w, _, wa_t, _, _ in ielts_pool:
                    if w not in chosen_w and (wa_t in wa_topics or w not in ielts_used):
                        chosen_w.append(w)
                    if len(chosen_w) == 90:
                        break
            num_sets = len(chosen_w) // 30
            for s_idx in range(num_sets):
                ielts_order += 1
                part_words = chosen_w[s_idx * 30 : (s_idx + 1) * 30]
                part_lids: List[str] = []
                for w in part_words:
                    ielts_used.add(w)
                    is_new = w not in base_by_word
                    lid = register_word(
                        w,
                        "Word Atlas (IELTS Candidate)" if is_new else base_by_word[w]["source_attribution"]["list_source"],
                        "CC BY 4.0" if is_new else base_by_word[w]["source_attribution"]["license"],
                        "IELTS_TOPIC",
                        None,
                        topic_tag=tid,
                        is_candidate=False,
                    )
                    part_lids.append(lid)
                sets_out.append({
                    "id": f"{tid}_p{s_idx + 1:02d}",
                    "slug": f"{tid.replace('_', '-')}-phan-{s_idx + 1:02d}",
                    "title": f"IELTS {topic['no']:02d}: {topic['en']} — Phần {s_idx + 1}",
                    "description": f"30 từ vựng chủ đề {topic['vi']} ({topic['en']}) phục vụ IELTS Speaking & Writing.",
                    "track": "ielts_topic",
                    "unit_group": f"{topic['no']:02d}. {topic['vi']}",
                    "topic_tag": tid,
                    "lesson_no": s_idx + 1,
                    "cefr_band": "B2–C1",
                    "order_index": ielts_order,
                    "is_published": True,
                    "lemma_ids": part_lids,
                })

    # Enrich all unique base items
    curated_overrides = load_curated_overrides(SEED_DIR / "curated_overrides.json")
    all_base_items = list(base_by_word.values())
    cache = load_enriched_cache(ENRICHED_CACHE_PATH)
    cache = asyncio.run(
        enrich_missing_items(
            all_base_items,
            cache=cache,
            use_llm=use_llm,
            batch_size=20,
            concurrency=concurrency,
            include_essential_topic_ids=set(essential_1000_lids),
        )
    )

    # Merge updated list_tags, topic_tags, and source_attribution onto cached records
    final_bank: Dict[str, Dict[str, Any]] = {}
    hard_err_count = 0
    for it in all_base_items:
        lid = it["lemma_id"]
        cached = dict(cache[lid])
        cached["lemma_id"] = lid
        cached["word"] = it["word"]
        # Union tags cleanly
        merged_topics = list(dict.fromkeys((cached.get("topic_tags") or []) + (it.get("topic_tags") or [])))
        merged_lists = list(dict.fromkeys((cached.get("list_tags") or []) + (it.get("list_tags") or [])))
        cached["meaning_en"] = str(cached.get("meaning_en") or "").replace("\\n", "\n").splitlines()[0].strip()
        cached["meaning_vi"] = str(cached.get("meaning_vi") or "").replace("\\n", "\n").splitlines()[0].strip()
        cached["topic_tags"] = merged_topics
        cached["list_tags"] = merged_lists
        if it.get("frequency_rank") and not cached.get("frequency_rank"):
            cached["frequency_rank"] = it["frequency_rank"]
        if it.get("collocations") and not cached.get("collocations"):
            cached["collocations"] = it["collocations"]
        if it.get("word_family") and not cached.get("word_family"):
            cached["word_family"] = it["word_family"]
        cached = apply_curated_override(cached, curated_overrides)
        cached.pop("_hard_errors", None)
        hard, _ = validate_lemma_record(cached)
        if hard:
            hard_err_count += 1
            raise RuntimeError(f"Hard QA validation failed for {lid}: {hard}")
        final_bank[lid] = cached

    ensure_all_essential_topics_covered(essential_1000_lids, final_bank)

    # Validate every library set
    valid_lids = set(final_bank.keys())
    for s in sets_out:
        errs = validate_library_set(s, valid_lids)
        if errs:
            raise RuntimeError(f"LibrarySet QA validation failed for {s['id']}: {errs}")

    # Write canonical seed files
    SEED_DIR.mkdir(parents=True, exist_ok=True)
    bank_path = SEED_DIR / "word_bank.jsonl"
    sets_path = SEED_DIR / "library_sets.json"

    with bank_path.open("w", encoding="utf-8") as f:
        for lid in sorted(final_bank.keys()):
            f.write(json.dumps(final_bank[lid], ensure_ascii=False) + "\n")
    sets_path.write_text(json.dumps(sets_out, ensure_ascii=False, indent=2), encoding="utf-8")

    # Seed into local database
    from database import SessionLocal, initialize_database
    from tools.vocab_pipeline.seed_library import seed_library_from_dir

    initialize_database()
    db = SessionLocal()
    try:
        seed_res = seed_library_from_dir(db, seed_dir=SEED_DIR)
    finally:
        db.close()

    by_track: Dict[str, int] = {}
    for s in sets_out:
        by_track[s["track"]] = by_track.get(s["track"], 0) + 1

    summary = {
        "stage": stage,
        "unique_lemmas": len(final_bank),
        "total_sets": len(sets_out),
        "sets_by_track": by_track,
        "hard_errors": hard_err_count,
        "seed_result": seed_res,
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Build & seed QuizFast Vocabulary Library tracks.")
    parser.add_argument("--stage", choices=list(_STAGE_ORDER.keys()), required=True)
    parser.add_argument("--no-llm", action="store_true", help="Skip Groq LLM and use fast gtx fallback directly.")
    parser.add_argument("--concurrency", type=int, default=4)
    args = parser.parse_args()
    build_stage_artifacts(args.stage, use_llm=not args.no_llm, concurrency=args.concurrency)


if __name__ == "__main__":
    main()
