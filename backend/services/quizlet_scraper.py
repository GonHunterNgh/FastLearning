import asyncio
import html
import ipaddress
import json
import logging
import os
import re
import threading
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from sqlalchemy.exc import IntegrityError

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")
from services.phonetics_service import get_word_ipa

logger = logging.getLogger(__name__)

def extract_quizlet_url(text: str) -> str:
    """Extract first Quizlet URL from arbitrary text if present."""
    if not text:
        return ""
    pattern = r"(?:([a-zA-Z][a-zA-Z0-9+.-]*)://)?(?<![a-zA-Z0-9-])(?:[a-zA-Z0-9-]+\.)*quizlet\.com/[^\s\"\'<>]+"
    match = re.search(pattern, text, re.IGNORECASE)
    if match:
        url = match.group(0)
        # Strip trailing punctuation attached from text
        url = re.sub(r'[.,;:!?)\"\'\]}>]+$', '', url)
        return url
    return text.strip()

def validate_quizlet_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError("Đường dẫn Quizlet không được để trống.")
    
    extracted = extract_quizlet_url(cleaned)
    if extracted:
        cleaned = extracted
    
    scheme_match = re.match(r"^([a-zA-Z][a-zA-Z0-9+.-]*)://", cleaned)
    if scheme_match:
        if scheme_match.group(1).lower() not in ("http", "https"):
            raise ValueError("Chỉ chấp nhận giao thức an toàn http hoặc https.")
    else:
        cleaned = "https://" + cleaned

    parsed = urllib.parse.urlsplit(cleaned)
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("Chỉ chấp nhận giao thức an toàn http hoặc https.")
    
    hostname = (parsed.hostname or "").lower()
    if not hostname:
        raise ValueError("Đường dẫn không có tên miền hợp lệ.")
    
    # Block raw IP addresses (SSRF protection for localhost, private clouds, metadata 169.254.x)
    try:
        ip = ipaddress.ip_address(hostname)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("Chỉ chấp nhận đường dẫn từ tên miền Quizlet hợp lệ (quizlet.com).")
    except ValueError:
        pass
    
    if hostname in ("localhost", "127.0.0.1") or hostname.startswith("127."):
        raise ValueError("Chỉ chấp nhận đường dẫn từ tên miền Quizlet hợp lệ (quizlet.com).")

    # Strict domain check: quizlet.com or subdomain.quizlet.com
    if hostname != "quizlet.com" and not hostname.endswith(".quizlet.com"):
        raise ValueError("Chỉ chấp nhận đường dẫn từ tên miền Quizlet hợp lệ (quizlet.com).")
    
    return cleaned

@dataclass
class QuizletScrapeResult:
    title: str
    terms: list[dict[str, str]] = field(default_factory=list)
    total_declared: int | None = None

    @property
    def count(self) -> int:
        return len(self.terms)

    @property
    def is_truncated(self) -> bool:
        return bool(self.total_declared and self.total_declared > len(self.terms))

class QuizletBlockedException(Exception):
    """Raised when Quizlet blocks automated requests with Cloudflare or 403"""


class ScraperAPIProtectedError(RuntimeError):
    """Raised when ScraperAPI rejects a target as a protected domain requiring premium/ultra_premium."""

def clean_chinese_text(text: str) -> str:
    """
    Filters out Chinese Hanzi Unicode characters and CJK punctuation/symbols,
    then normalizes surrounding whitespace and punctuation, PRESERVING newlines.
    """
    if not text:
        return ""
    # Normalize HTML breaks into newlines first
    cleaned = re.sub(r"<br\s*/?>", "\n", str(text), flags=re.IGNORECASE)
    cleaned = re.sub(r"<\/?(?:div|p)[^>]*>", "\n", cleaned, flags=re.IGNORECASE)
    # Strip CJK ideographs, compatibility chars, CJK punctuation, fullwidth forms
    cleaned = re.sub(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]", "", cleaned)
    cleaned = re.sub(r"[^\S\r\n]*,[^\S\r\n]*", ", ", cleaned)
    cleaned = re.sub(r",[^\S\r\n]*,+", ", ", cleaned)
    # Normalize horizontal whitespace only, preserving \n
    cleaned = re.sub(r"[^\S\r\n]+", " ", cleaned)
    cleaned = re.sub(r"(\r?\n)+", "\n", cleaned)
    lines = [re.sub(r"^[,\s]+", "", line).strip().rstrip(",").strip() for line in cleaned.splitlines()]
    cleaned = "\n".join(l for l in lines if l)
    return cleaned.strip()

def split_term_and_example(raw_word: str) -> tuple[str, str]:
    """
    Splits a Quizlet card word into headword (or phrase) and example sentence.
    A term can be a multi-word phrase (e.g. 'at present', 'at all'), not just 1 single word.
    Newlines strictly denote separation between headword and example sentence.
    """
    if not raw_word:
        return "", ""

    norm = re.sub(r"<br\s*/?>", "\n", str(raw_word), flags=re.IGNORECASE)
    norm = re.sub(r"<\/?(?:div|p)[^>]*>", "\n", norm, flags=re.IGNORECASE).strip()

    # 1. Newline is the primary delimiter
    if "\n" in norm:
        lines = [l.strip() for l in norm.splitlines() if l.strip()]
        if len(lines) > 1:
            return lines[0], " ".join(lines[1:])
        if lines:
            return lines[0], ""

    # 2. Check for inline example enclosed in quotes e.g. balance (n) "I checked my bank balance online."
    quote_match = re.search(r'[\"“\u201c](.+?)[\"”\u201d]?', norm)
    if quote_match and len(quote_match.group(1).strip().split()) >= 3:
        head_part = norm[:quote_match.start()].strip()
        ex_part = quote_match.group(1).strip()
        if head_part:
            return head_part, ex_part

    # 3. Check for term with POS followed by capitalized sentence:
    # e.g. "balance (n) I checked my bank balance online."
    pos_sent_match = re.match(r"^([a-zA-Z0-9\s\-']+\s*\([a-zA-Z\s,./-]+\))\s+([A-Z][a-zA-Z0-9\s\-',;:\"]+[.?!]['\"]?)$", norm)
    if pos_sent_match:
        return pos_sent_match.group(1).strip(), pos_sent_match.group(2).strip()

    # 4. Check for repeated phrase at start of sentence:
    # e.g. "at present At present, we don't have any available rooms."
    words = norm.split()
    for wlen in range(1, min(6, len(words) // 2 + 1)):
        p1 = " ".join(words[:wlen])
        p2 = " ".join(words[wlen:wlen * 2])
        if p1.lower() == p2.lower():
            return p1, " ".join(words[wlen:])

    # 5. Check for term without POS followed by a capitalized sentence ending with punctuation:
    # e.g. "at all He didn't help me at all."
    m = re.match(r"^([a-zA-Z0-9\s\-']+?)\s+([A-Z][a-zA-Z0-9\s\-',;:\"]+[.?!]['\"]?)$", norm)
    if m:
        t_words = m.group(1).strip().split()
        s_words = m.group(2).strip().split()
        if 1 <= len(t_words) <= 5 and len(s_words) >= 3:
            return m.group(1).strip(), m.group(2).strip()

    return norm, ""

SCRAPER_POS_MAP = [
    (r"\((?:art|mạo từ)\)", "art", "mạo từ", "article"),
    (r"\((?:det|từ hạn định)\)", "det", "từ hạn định", "determiner"),
    (r"\((?:mod|modal)\)", "mod", "động từ khuyết thiếu", "modal verb"),
    (r"\((?:num|số từ)\)", "num", "số từ", "number"),
    (r"\((?:ord|số thứ tự)\)", "ord", "số thứ tự", "ordinal number"),
    (r"\((?:n[,\/]\s*v|v[,\/]\s*n)\)", "n, v", "danh / động từ", "noun & verb"),
    (r"\((?:prep[,\/]\s*adv|adv[,\/]\s*prep)\)", "prep, adv", "giới / trạng từ", "preposition & adverb"),
    (r"\((?:n|n\.|noun)\)", "n", "danh từ", "noun"),
    (r"\((?:v|v\.|verb)\)", "v", "động từ", "verb"),
    (r"\((?:adj|adj\.|a|adjective)\)", "adj", "tính từ", "adjective"),
    (r"\((?:adv|adv\.|adverb)\)", "adv", "trạng từ", "adverb"),
    (r"\((?:prep|prep\.|preposition)\)", "prep", "giới từ", "preposition"),
    (r"\((?:conj|conj\.|conjunction)\)", "conj", "liên từ", "conjunction"),
    (r"\((?:pron|pron\.|pronoun)\)", "pron", "đại từ", "pronoun"),
    (r"\((?:phr\s*v|phrasal\s*verb)\)", "phr v", "cụm động từ", "phrasal verb"),
    (r"\((?:idiom)\)", "idiom", "thành ngữ", "idiom"),
]

# Characteristic IPA characters (Unicode IPA Extensions & Modifiers, including script g U+0261)
IPA_CHARS = set("əɪʊæʌɔɒɑɜɛɐɤɨʉɯɵθðʃʒŋɡʔɹɾɲɬɮʋɣχʁˈˌːˑ")
VIETNAMESE_ACCENTS = set(
    "àáảãạâầấẩẫậăằắẳẵặđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ"
    "ÀÁẢÃẠÂẦẤẨẪẬĂẰẮẲẴẶĐÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ"
)

def is_valid_ipa_candidate(cand: str) -> bool:
    if not cand:
        return False
    # Check individual slash segments /.../ so connector words like "hoặc" don't reject valid IPA
    segments = re.findall(r"/([^/\n]+)/", cand)
    if not segments:
        segments = [cand]
    for seg in segments:
        if any(ch in VIETNAMESE_ACCENTS for ch in seg):
            return False
    return any(ch in IPA_CHARS for ch in cand)

def decompose_definition(defn: str, term: str = "") -> dict:
    """
    Decomposes an embedded definition string into:
    - clean definition (meaning in Vietnamese)
    - POS tag (e.g. art, v, n, adj)
    - IPA transcription (e.g. /ə/ hoặc /eɪ/)
    - example sentence (English)
    - example translation (Vietnamese if available)
    """
    if not defn or not isinstance(defn, str):
        return {"definition": "", "pos": None, "ipa": None, "example": "", "example_vi": ""}

    text = defn.strip()

    # 1. Extract POS
    extracted_pos = None
    for pattern, tag, label, full in SCRAPER_POS_MAP:
        m = re.search(pattern, text, flags=re.IGNORECASE)
        if m:
            extracted_pos = {"tag": tag, "label": label, "full": full}
            text = text[:m.start()] + " " + text[m.end():]
            break

    # 2. Extract IPA: /.../ or /.../ hoặc /.../ (must pass IPA validation so Vietnamese slashes are preserved)
    extracted_ipa = None
    ipa_match = re.search(r"/(?:[^/\n]+)/(?:\s*(?:hoặc|or|,)\s*/(?:[^/\n]+)/)*", text)
    if ipa_match and is_valid_ipa_candidate(ipa_match.group(0)):
        extracted_ipa = ipa_match.group(0).strip()
        text = text[:ipa_match.start()] + " " + text[ipa_match.end():]

    # 3. Check for example split (support Ví dụ:, VD:, Ex:, Example:, e.g.:)
    ex_en = ""
    ex_vi = ""
    clean_def = ""

    parts = re.split(
        r"\|\s*v[íi]\s*dụ\s*:\s*|v[íi]\s*dụ\s*:\s*|\|\s*vd\s*:\s*|vd\s*:\s*|\|\s*ex(?:ample)?\s*:\s*|ex(?:ample)?\s*:\s*|\|\s*e\.?g\.?\s*:\s*",
        text,
        maxsplit=1,
        flags=re.IGNORECASE
    )
    if len(parts) > 1:
        left_part = parts[0].strip()
        raw_ex = parts[1].strip()
        left_cleaned = re.sub(r"\s+", " ", left_part).strip(" ;,|-")

        en_sent_match = re.search(r"([A-Z0-9\"'\u201c\u2018].*?[.?!]['\"”’]?)", raw_ex)
        if not left_cleaned and en_sent_match:
            en_start = en_sent_match.start()
            clean_def = raw_ex[:en_start].strip(" ;,|-…")
            ex_en = en_sent_match.group(1).strip()
            ex_vi = raw_ex[en_sent_match.end():].strip()
        elif en_sent_match:
            clean_def = left_cleaned
            ex_en = en_sent_match.group(1).strip()
            ex_vi = raw_ex[en_sent_match.end():].strip()
        else:
            clean_def = left_cleaned
            ex_en = raw_ex
    else:
        en_sent_match = re.search(r"([A-Z][a-zA-Z0-9\s,;'\-_!?–—\"'’“”]+\b[.?!]['\"”’]?)", text)
        if en_sent_match:
            clean_def = text[:en_sent_match.start()].strip(" ;,|-")
            ex_en = en_sent_match.group(1).strip()
            ex_vi = text[en_sent_match.end():].strip()
        else:
            clean_def = text.strip(" ;,|-")

    clean_def = re.sub(r"\s+", " ", clean_def).strip(" ;,|-")
    if not clean_def and term:
        clean_def = term

    return {
        "definition": clean_def,
        "pos": extracted_pos,
        "ipa": extracted_ipa,
        "example": ex_en,
        "example_vi": ex_vi
    }

def create_parsed_term(raw_word: str, raw_defn: str) -> dict | None:
    if not raw_word or not raw_defn:
        return None
    c_word = clean_chinese_text(str(raw_word).strip())
    c_defn = clean_chinese_text(str(raw_defn).strip())
    if not c_word or not c_defn:
        return None

    head_word, ex_text = split_term_and_example(c_word)
    d = decompose_definition(c_defn, head_word)
    term_obj = {
        "term": head_word,
        "definition": d["definition"] or c_defn,
    }
    if d["example"]:
        term_obj["example"] = d["example"]
    elif ex_text:
        term_obj["example"] = ex_text

    if d["example_vi"]:
        term_obj["example_vi"] = d["example_vi"]
    if d["pos"]:
        term_obj["pos"] = d["pos"]["tag"]
    if d["ipa"]:
        term_obj["ipa"] = d["ipa"]

    return term_obj

remove_chinese_characters = clean_chinese_text

def _enrich_terms_with_ipa(terms: list[dict[str, str]]) -> list[dict[str, str]]:
    for t in terms:
        if not t.get("ipa"):
            t["ipa"] = get_word_ipa(t.get("term", ""))
    return terms

_BLOCKED_HTML_MARKERS = (
    "px-captcha",
    "Just a moment...",
    "Just a moment",
    "Chờ một chút...",
    "Chờ một chút",
    "cf-mitigated",
    "Attention Required! | Cloudflare",
    "cf-turnstile",
    "challenges.cloudflare.com",
)


def parse_quizlet_html(html_str: str) -> QuizletScrapeResult:
    terms: list[dict[str, str]] = []
    title = "Quizlet Study Set"

    # Extract title from <title> tag if available
    title_match = re.search(r"<title[^>]*>(.*?)</title>", html_str, re.IGNORECASE | re.DOTALL)
    if title_match:
        raw_title = html.unescape(title_match.group(1).strip())
        raw_title = re.sub(r"\s*\|\s*Quizlet.*$", "", raw_title, flags=re.IGNORECASE)
        raw_title = re.sub(r"\s*Flashcards.*$", "", raw_title, flags=re.IGNORECASE)
        if raw_title:
            title = raw_title.strip()

    total_declared: int | None = None

    # 1. Try __NEXT_DATA__ (primary Quizlet SSR state)
    next_data_match = re.search(
        r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>',
        html_str,
        re.DOTALL | re.IGNORECASE
    )
    if next_data_match:
        try:
            data = json.loads(next_data_match.group(1).strip())
            page_props = data.get("props", {}).get("pageProps", {})
            if page_props.get("setTitle"):
                title = page_props.get("setTitle")

            # Check Redux dehydrated state (where modern Quizlet stores cards)
            redux_raw = page_props.get("dehydratedReduxStateKey")
            if redux_raw:
                redux = json.loads(redux_raw) if isinstance(redux_raw, str) else redux_raw
                
                # Check declared total terms from set metadata or pagingMeta
                sp = redux.get("setPage", {})
                if isinstance(sp, dict):
                    set_meta = sp.get("set", {})
                    if isinstance(set_meta, dict) and set_meta.get("numTerms"):
                        total_declared = int(set_meta["numTerms"])
                    paging_meta = sp.get("pagingMeta", {})
                    if isinstance(paging_meta, dict) and paging_meta.get("total") and not total_declared:
                        total_declared = int(paging_meta["total"])

                studiable_items = (
                    redux.get("studyModesCommon", {})
                    .get("studiableData", {})
                    .get("studiableItems", [])
                )
                for item in studiable_items:
                    sides = item.get("cardSides", [])
                    word, defn = "", ""
                    for side in sides:
                        media = side.get("media", [])
                        if media and "plainText" in media[0]:
                            if side.get("label") == "word":
                                word = media[0]["plainText"]
                            elif side.get("label") == "definition":
                                defn = media[0]["plainText"]
                    if word and defn:
                        term_obj = create_parsed_term(word, defn)
                        if term_obj:
                            terms.append(term_obj)

            # Always extract set metadata (title, numTerms) independent of where terms come from
            set_data = page_props.get("set") or page_props.get("studyable") or {}
            if isinstance(set_data, dict):
                if set_data.get("title") and (not title or title == "Quizlet Study Set"):
                    title = set_data.get("title")
                if set_data.get("numTerms") and not total_declared:
                    total_declared = int(set_data["numTerms"])
            if page_props.get("numTerms") and not total_declared:
                total_declared = int(page_props["numTerms"])

            # Check if full terms list is in pageProps.terms (e.g. from /print endpoint or direct SSR payload)
            direct_terms = page_props.get("terms")
            if isinstance(direct_terms, list) and len(direct_terms) > len(terms):
                parsed_direct = []
                for t in direct_terms:
                    word = t.get("word") or t.get("term")
                    definition = t.get("definition") or t.get("answer")
                    if word and definition:
                        term_obj = create_parsed_term(word, definition)
                        if term_obj:
                            parsed_direct.append(term_obj)
                if parsed_direct:
                    terms = parsed_direct

            if not terms and isinstance(set_data, dict):
                # Fallback to direct set / cards props in pageProps
                raw_terms = set_data.get("terms") or set_data.get("cards") or []
                for t in raw_terms:
                    word = t.get("word") or t.get("term") or t.get("question")
                    definition = t.get("definition") or t.get("answer")
                    if word and definition:
                        term_obj = create_parsed_term(word, definition)
                        if term_obj:
                            terms.append(term_obj)
        except Exception:
            pass

    if terms:
        return QuizletScrapeResult(title=title, terms=_enrich_terms_with_ipa(terms), total_declared=total_declared)

    # 2. Try application/ld+json
    ld_json_matches = re.findall(
        r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        html_str,
        re.DOTALL | re.IGNORECASE
    )
    for match in ld_json_matches:
        try:
            data = json.loads(match.strip())
            items = data if isinstance(data, list) else [data]
            for item in items:
                if item.get("name") and not title:
                    title = item.get("name")
                if "hasPart" in item and isinstance(item["hasPart"], list):
                    for part in item["hasPart"]:
                        word = part.get("text") or part.get("word") or part.get("name")
                        definition = part.get("definition") or part.get("text")
                        if word and definition and word != definition:
                            term_obj = create_parsed_term(word, definition)
                            if term_obj:
                                terms.append(term_obj)
        except Exception:
            continue

    if terms:
        return QuizletScrapeResult(title=title, terms=_enrich_terms_with_ipa(terms))

    # 3. Regex Fallback for DOM classes
    regex_terms = re.findall(
        r'class="[^"]*(?:SetPageTerm-wordText|TermText)[^"]*"[^>]*>(.*?)</div>.*?class="[^"]*(?:SetPageTerm-definitionText|TermText)[^"]*"[^>]*>(.*?)</div>',
        html_str,
        re.DOTALL
    )
    for word_html, def_html in regex_terms:
        clean_word = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", word_html, flags=re.IGNORECASE)).strip())
        clean_def = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", def_html, flags=re.IGNORECASE)).strip())
        if clean_word and clean_def:
            term_obj = create_parsed_term(clean_word, clean_def)
            if term_obj:
                terms.append(term_obj)

    if not terms and any(marker in html_str for marker in _BLOCKED_HTML_MARKERS):
        raise QuizletBlockedException(
            "Quizlet đang bật bảo vệ bot đối với máy chủ này. Vui lòng dùng tab 'Dán text Quizlet' để nhập ngay!"
        )

    return QuizletScrapeResult(title=title, terms=_enrich_terms_with_ipa(terms))

class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """H7: không follow redirect sang host ngoài quizlet.com (SSRF guard).

    urlopen mặc định follow redirect → có thể bị dẫn tới 169.254.169.254/127.0.0.1.
    Ta re-validate host đích trước khi follow."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_quizlet_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


MAX_QUIZLET_HTML_BYTES = 5 * 1024 * 1024


def _read_bounded_utf8(resp, max_bytes: int = MAX_QUIZLET_HTML_BYTES) -> str:
    """Read at most max_bytes + 1 bytes; reject oversized bodies and decode strict UTF-8."""
    raw = resp.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise RuntimeError(f"Nội dung trang Quizlet vượt quá giới hạn cho phép ({max_bytes // (1024 * 1024)} MiB)")
    return raw.decode("utf-8")


def _fetch_html_sync(url: str) -> str:
    safe_url = validate_quizlet_url(url)
    headers = {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Quizlet/8.28",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    req = urllib.request.Request(safe_url, headers=headers)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    try:
        with opener.open(req, timeout=8) as resp:
            return _read_bounded_utf8(resp, MAX_QUIZLET_HTML_BYTES)
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise QuizletBlockedException(
                "Quizlet yêu cầu captcha bot đối với đường dẫn này. Bạn hãy dùng tab 'Dán text Quizlet' (Trên Quizlet bấm '...' -> 'Xuất/Export' -> Copy text) để nhập ngay tức thì!"
            )
        raise RuntimeError(f"Quizlet trả về mã lỗi HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"Không thể kết nối đến URL Quizlet: {e!s}")

_PLAYWRIGHT_SEMAPHORE: asyncio.Semaphore | None = None
_PLAYWRIGHT_LOOP: asyncio.AbstractEventLoop | None = None
PLAYWRIGHT_TIMEOUT_SECONDS: float = float(os.getenv("PLAYWRIGHT_TIMEOUT_SECONDS", "15.0"))
DISABLE_PLAYWRIGHT: bool = os.getenv("DISABLE_PLAYWRIGHT", "0").lower() in ("1", "true", "yes")

def _get_playwright_semaphore() -> asyncio.Semaphore:
    """Module-level lazy-bound semaphore ensuring max 1 concurrent Chromium per worker (BN1)."""
    global _PLAYWRIGHT_SEMAPHORE, _PLAYWRIGHT_LOOP
    try:
        current_loop = asyncio.get_running_loop()
    except RuntimeError:
        current_loop = None
    if _PLAYWRIGHT_SEMAPHORE is None or _PLAYWRIGHT_LOOP != current_loop:
        _PLAYWRIGHT_SEMAPHORE = asyncio.Semaphore(1)
        _PLAYWRIGHT_LOOP = current_loop
    return _PLAYWRIGHT_SEMAPHORE

async def _fetch_html_playwright(url: str, timeout: float | None = None) -> str:
    """Fetch Quizlet HTML via headless Chromium with strict concurrency cap (BN1) and zombie cleanup (BN2)."""
    if DISABLE_PLAYWRIGHT:
        raise RuntimeError("Playwright scraper bị vô hiệu hóa trên môi trường cấu hình thấp (DISABLE_PLAYWRIGHT=1).")
    
    safe_url = validate_quizlet_url(url)
    effective_timeout = timeout if timeout is not None else PLAYWRIGHT_TIMEOUT_SECONDS
    sem = _get_playwright_semaphore()

    async with sem:
        async def _do_fetch() -> str:
            from playwright.async_api import async_playwright
            async with async_playwright() as p:
                browser = None
                context = None
                try:
                    browser = await p.chromium.launch(
                        headless=True,
                        args=[
                            '--disable-blink-features=AutomationControlled',
                            '--no-sandbox',
                            '--disable-setuid-sandbox',
                            '--disable-dev-shm-usage',
                        ]
                    )
                    context = await browser.new_context(
                        viewport={'width': 1280, 'height': 800},
                        locale='vi-VN',
                    )
                    page = await context.new_page()
                    await page.add_init_script('''
                        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                    ''')
                    await page.goto(safe_url, wait_until='domcontentloaded', timeout=8000)
                    await asyncio.sleep(1)
                    return await page.content()
                finally:
                    if context is not None:
                        try:
                            await asyncio.shield(context.close())
                        except Exception:
                            pass
                    if browser is not None:
                        try:
                            await asyncio.shield(browser.close())
                        except Exception:
                            pass

        return await asyncio.wait_for(_do_fetch(), timeout=effective_timeout)

SCRAPER_API_TIMEOUT_SECONDS: float = float(os.getenv("SCRAPER_API_TIMEOUT_SECONDS", "65.0"))


def get_scraper_api_keys() -> list[str]:
    """Retrieves list of ScraperAPI keys from SCRAPER_API_KEYS or SCRAPER_API_KEY env vars."""
    keys_str = os.getenv("SCRAPER_API_KEYS", "").strip()
    if keys_str:
        return [k.strip() for k in keys_str.split(",") if k.strip()]
    single_key = os.getenv("SCRAPER_API_KEY", "").strip()
    return [single_key] if single_key else []

def _fetch_via_scraperapi(url: str, api_keys: list[str] | None = None) -> str:
    keys = api_keys if api_keys is not None else get_scraper_api_keys()
    if not keys:
        raise ValueError("Chưa cấu hình SCRAPER_API_KEYS hoặc SCRAPER_API_KEY trong .env")

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    }

    last_err: Exception | None = None
    protected_domain = False
    for idx, key in enumerate(keys):
        try:
            scraper_url = f"https://api.scraperapi.com?api_key={key.strip()}&url={urllib.parse.quote(url, safe='')}"
            req = urllib.request.Request(scraper_url, headers=headers)
            with urllib.request.urlopen(req, timeout=SCRAPER_API_TIMEOUT_SECONDS) as resp:
                html_text = _read_bounded_utf8(resp, MAX_QUIZLET_HTML_BYTES)
                print(f"⚡ [ScraperAPI] Request thành công với key #{idx + 1}")
                return html_text
        except urllib.error.HTTPError as e:
            last_err = e
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="ignore").strip()[:500]
            except Exception:
                pass
            if e.code == 500:
                lower_body = err_body.lower()
                if any(
                    marker in lower_body
                    for marker in ("protected domains", "premium=true", "ultra_premium=true")
                ):
                    protected_domain = True
            logger.warning(
                "[ScraperAPI] Key #%d trả HTTP %d: %s",
                idx + 1,
                e.code,
                err_body[:200] or e.reason,
            )
            # 401/403/429 = invalid/exhausted/rate-limited; 500/502/503/504 = upstream failure -> rotate
            if e.code in (401, 403, 429, 500, 502, 503, 504):
                continue
            raise
        except Exception as e:
            last_err = e
            print(f"⚠️ [ScraperAPI] Key #{idx + 1} gặp lỗi: {e}. Thử key tiếp theo...")
            continue

    if protected_domain:
        raise ScraperAPIProtectedError(f"Tất cả các key ScraperAPI đều bị chặn domain bảo vệ: {last_err}")
    raise RuntimeError(f"Tất cả các key ScraperAPI đều thất bại hoặc hết credit: {last_err}")

def extract_quizlet_id(url: str) -> str | None:
    match = re.search(r"quizlet\.com/(?:[a-zA-Z]{2}/)?(\d+)", url)
    return match.group(1) if match else None

def get_cached_quizlet_set(quizlet_id: str) -> QuizletScrapeResult | None:
    try:
        from database import SessionLocal
        from models import QuizletCache
        db = SessionLocal()
        try:
            # 1. Check Global QuizletCache table
            cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == quizlet_id).first()
            if cached and cached.terms:
                terms = json.loads(cached.terms)
                if terms:
                    return QuizletScrapeResult(title=cached.title, terms=terms)

            # Cross-user StudySet reuse disabled for privacy; only QuizletCache is shared.
        finally:
            db.close()
    except Exception as e:
        print(f"Lỗi khi đọc cache Quizlet: {e}")
    return None

def _update_cached_row_if_allowed(cached, title: str, terms: list[dict[str, Any]], allow_replace: bool) -> bool:
    old_count = 0
    try:
        old_count = len(json.loads(cached.terms)) if cached.terms else 0
    except Exception:
        old_count = 0
    if not allow_replace and len(terms) < old_count:
        logger.info(
            "Skipping QuizletCache downgrade for %s (%d < %d existing terms)",
            cached.quizlet_id,
            len(terms),
            old_count,
        )
        return False
    cached.title = title or cached.title or "Bộ từ Quizlet"
    cached.terms = json.dumps(terms, ensure_ascii=False)
    return True


def save_cached_quizlet_set(
    quizlet_id: str,
    result: QuizletScrapeResult,
    *,
    allow_replace: bool = False,
    only_if_missing: bool = False,
) -> bool:
    """Persist a Quizlet set into global QuizletCache."""
    qid = quizlet_id.strip() if isinstance(quizlet_id, str) else ""
    if not re.fullmatch(r"\d{1,50}", qid):
        logger.warning("Refusing QuizletCache write for invalid quizlet_id=%r", quizlet_id)
        return False
    if not result or not getattr(result, "terms", None):
        return False
    # INCOMPLETE CACHE GUARD: Never cache truncated sets (e.g. 100/1000 terms)
    if result.is_truncated:
        print(f"🛡️ [Cache Guard] KHÔNG lưu học phần ID {qid} vào cache vì bị cắt cụt ({len(result.terms)}/{result.total_declared} từ).")
        return False

    from database import SessionLocal
    from models import QuizletCache
    db = SessionLocal()
    try:
        try:
            cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
            if cached:
                if only_if_missing:
                    return False
                if not _update_cached_row_if_allowed(cached, result.title, result.terms, allow_replace):
                    return False
            else:
                db.add(QuizletCache(
                    quizlet_id=qid,
                    title=result.title or "Bộ từ Quizlet",
                    terms=json.dumps(result.terms, ensure_ascii=False),
                ))
            db.commit()
            print(f"⚡ [Global Cache] Đã lưu học phần Quizlet ID {qid} ({len(result.terms)} từ) vào bộ nhớ dùng chung.")
            return True
        except IntegrityError:
            db.rollback()
            if only_if_missing:
                return False
            cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
            if not cached or not _update_cached_row_if_allowed(cached, result.title, result.terms, allow_replace):
                return False
            db.commit()
            return True
        except Exception as e:
            db.rollback()
            logger.warning("Lỗi khi ghi cache Quizlet %s: %s", qid, e)
            return False
    finally:
        db.close()

async def _persist_scrape_cache(
    quizlet_id: str | None, result: QuizletScrapeResult, force_refetch: bool
) -> None:
    if not quizlet_id:
        return
    if force_refetch:
        await asyncio.to_thread(save_cached_quizlet_set, quizlet_id, result, allow_replace=True)
    else:
        await asyncio.to_thread(save_cached_quizlet_set, quizlet_id, result)


def _is_unverified_preview(result: QuizletScrapeResult) -> bool:
    """Quizlet standard pages cap previews at 100 terms; without total_declared, 100 terms has unknown completeness."""
    return result.total_declared is None and len(result.terms) == 100


async def scrape_quizlet_url(url: str, force_refetch: bool = False) -> QuizletScrapeResult:
    safe_url = validate_quizlet_url(url)
    quizlet_id = extract_quizlet_id(safe_url)

    # 0. Check Global Cache: Clone immediately if anyone already imported this set (0ms, 0 credits)
    if quizlet_id and not force_refetch:
        cached_result = await asyncio.to_thread(get_cached_quizlet_set, quizlet_id)
        if cached_result and cached_result.terms:
            # If the cached set has only <= 100 terms while the set name suggests more or declared more, bypass!
            has_larger_number = False
            for match in re.finditer(r'\b([1-9]\d{2,})\b', cached_result.title or ""):
                try:
                    if int(match.group(1)) > len(cached_result.terms):
                        has_larger_number = True
                        break
                except ValueError:
                    pass
            if len(cached_result.terms) <= 100 and (has_larger_number or "1000" in (cached_result.title or "")):
                print(f"⚠️ [Global Cache] Bỏ qua cache cũ bị cụt ({len(cached_result.terms)} từ, tiêu đề '{cached_result.title}') của học phần {quizlet_id}. Bắt đầu cào lại đầy đủ...")
            else:
                print(f"⚡ [Global Cache] Trả về ngay lập tức học phần ID {quizlet_id} ({len(cached_result.terms)} từ) không cần cào mạng!")
                return cached_result

    # 1. Primary Free: Fast direct request (works on residential IPs or unblocked links for 0đ)
    try:
        html_content = await asyncio.to_thread(_fetch_html_sync, safe_url)
        result = await asyncio.to_thread(parse_quizlet_html, html_content)
        if result.terms:
            if not _is_unverified_preview(result):
                await _persist_scrape_cache(quizlet_id, result, force_refetch)
            return result
    except Exception as e:
        logger.warning("[QuizletScraper] Tier 1 (direct HTTP) failed for %s: %s", safe_url, e)

    # 2. Secondary Free: Playwright Chromium with anti-detection args (0đ)
    try:
        html_content = await _fetch_html_playwright(safe_url)
        result = await asyncio.to_thread(parse_quizlet_html, html_content)
        if result.terms:
            if not _is_unverified_preview(result):
                await _persist_scrape_cache(quizlet_id, result, force_refetch)
            return result
    except Exception as e:
        logger.warning("[QuizletScraper] Tier 2 (Playwright) failed for %s: %s", safe_url, e)

    # 3. Last Resort Fallback: Use ScraperAPI if configured (only when step 1 & 2 are blocked)
    scraper_keys = get_scraper_api_keys()
    if not scraper_keys:
        logger.warning(
            "[QuizletScraper] Tier 3 (ScraperAPI) skipped: SCRAPER_API_KEY / SCRAPER_API_KEYS not configured."
        )
    if scraper_keys:
        logger.info("[Scraper Fallback] Kích hoạt ScraperAPI fallback với %d keys...", len(scraper_keys))
        result: QuizletScrapeResult | None = None
        protected_blocked = False
        try:
            html_content = await asyncio.to_thread(_fetch_via_scraperapi, safe_url, scraper_keys)
            result = await asyncio.to_thread(parse_quizlet_html, html_content)
        except ScraperAPIProtectedError as prot_err:
            protected_blocked = True
            logger.warning(
                "[ScraperAPI] Protected domain blocked for %s, skipping /print fallback: %s",
                safe_url,
                prot_err,
            )
        except Exception as std_err:
            logger.warning("[ScraperAPI] Standard URL attempt failed for %s: %s", safe_url, std_err)

        needs_print = (
            result is None
            or not result.terms
            or result.is_truncated
            or _is_unverified_preview(result)
        )
        verified_by_print = False
        if needs_print and quizlet_id and not protected_blocked:
            print_url = f"https://quizlet.com/{quizlet_id}/print"
            try:
                print_html = await asyncio.to_thread(_fetch_via_scraperapi, print_url, scraper_keys)
                print_result = await asyncio.to_thread(parse_quizlet_html, print_html)
                if print_result.terms:
                    known_totals = [
                        t for t in (result.total_declared if result else None, print_result.total_declared)
                        if t is not None
                    ]
                    merged_total = max(known_totals) if known_totals else None
                    if result is None or len(print_result.terms) >= len(result.terms):
                        result = print_result
                    if merged_total is not None and (result.total_declared is None or merged_total > result.total_declared):
                        result.total_declared = merged_total
                    if not result.is_truncated:
                        verified_by_print = True
            except Exception as print_err:
                logger.warning("[ScraperAPI] /print fallback failed for %s: %s", quizlet_id, print_err)

        if result and result.terms:
            if not result.is_truncated and (verified_by_print or not _is_unverified_preview(result)):
                await _persist_scrape_cache(quizlet_id, result, force_refetch)
            else:
                logger.info(
                    "[Cache Guard] Không lưu bản chưa đầy đủ (%d/%s từ) cho ID %s.",
                    len(result.terms),
                    result.total_declared,
                    quizlet_id,
                )
            return result

    # If all tiers failed, raise informative exception
    raise QuizletBlockedException(
        "Quizlet yêu cầu xác thực bot hoặc học phần bị khóa. Vui lòng dùng tab 'Dán text Quizlet' (Trên Quizlet bấm '...' -> 'Xuất/Export' -> Copy text) để nhập ngay tức thì!"
    )

def normalize_single_card(card: dict) -> tuple[dict, bool]:
    """
    Normalizes a single card dict:
    - Cleans leaked examples or newlines from term
    - Extracts inline IPA from term and definition: /.../, [...], {...}, (...)
    - Cleans leaked examples from ipa field
    - Normalizes definition, extracting inline example and POS
    - Eliminates 40-word question IPA
    Preserves all other card keys (SRS state, star, id, etc.).
    """
    modified = False
    c = dict(card)
    term = str(c.get("term") or "").strip()
    ipa = str(c.get("ipa") or "").strip()
    defn = str(c.get("definition") or "").strip()
    ex = str(c.get("example") or "").strip()
    str(c.get("example_vi") or "").strip()
    pos = c.get("pos")

    # 1. Term multiline check
    if "\n" in term or "\r" in term:
        lines = [l.strip() for l in re.split(r'[\r\n]+', term) if l.strip()]
        if len(lines) > 1:
            headword_line = lines[0]
            example_lines = " ".join(lines[1:])
            c["term"] = headword_line
            term = headword_line
            if not ex:
                c["example"] = example_lines
                ex = example_lines
            modified = True

    # 2. Term inline IPA: [], {}, (), //
    bracket_cand = re.search(r'\[([a-zA-Z0-9ˈˌːθðʃʒŋæɑɔəɛɪʊʌ\s\.\,\-\'\:\/]+)\]', term)
    if bracket_cand and is_valid_ipa_candidate(bracket_cand.group(1)):
        cand_str = bracket_cand.group(1).strip()
        if not re.match(r'^(?:n|v|adj|adv|prep|conj|pron|phr|noun|verb)$', cand_str, re.IGNORECASE):
            clean_ipa = f"/{cand_str.strip('/')}/"
            if not ipa or ipa == cand_str:
                c["ipa"] = clean_ipa
                ipa = clean_ipa
            c["term"] = re.sub(r'\s+', ' ', term.replace(bracket_cand.group(0), '')).strip()
            term = c["term"]
            modified = True

    curly_cand = re.search(r'\{([a-zA-Z0-9ˈˌːθðʃʒŋæɑɔəɛɪʊʌ\s\.\,\-\'\:\/]+)\}', term)
    if curly_cand and is_valid_ipa_candidate(curly_cand.group(1)):
        cand_str = curly_cand.group(1).strip()
        if not re.match(r'^(?:n|v|adj|adv|prep|conj|pron|phr|noun|verb)$', cand_str, re.IGNORECASE):
            clean_ipa = f"/{cand_str.strip('/')}/"
            if not ipa or ipa == cand_str:
                c["ipa"] = clean_ipa
                ipa = clean_ipa
            c["term"] = re.sub(r'\s+', ' ', term.replace(curly_cand.group(0), '')).strip()
            term = c["term"]
            modified = True

    paren_cand = re.search(r'\(([a-zA-Z0-9ˈˌːθðʃʒŋæɑɔəɛɪʊʌ\s\.\,\-\'\:\/]+)\)', term)
    if paren_cand and is_valid_ipa_candidate(paren_cand.group(1)):
        cand_str = paren_cand.group(1).strip()
        is_pos = bool(re.match(r'^(?:n|v|adj|adv|prep|conj|pron|phr\s*v|idiom|noun|verb|adjective|adverb)$', cand_str, re.IGNORECASE))
        if not is_pos:
            clean_ipa = f"/{cand_str.strip('/')}/"
            if not ipa or ipa == cand_str:
                c["ipa"] = clean_ipa
                ipa = clean_ipa
            c["term"] = re.sub(r'\s+', ' ', term.replace(paren_cand.group(0), '')).strip()
            term = c["term"]
            modified = True

    # Check for POS in term if not set
    if not pos:
        for pattern, tag, label, full in SCRAPER_POS_MAP:
            m_pos = re.search(pattern, term, re.IGNORECASE)
            if m_pos:
                c["pos"] = {"tag": tag, "label": label, "full": full}
                modified = True
                break

    # 3. Process IPA field
    if ipa:
        orig_ipa = ipa
        term_word_count = len(re.sub(r'\([^)]*\)', '', term).split())
        if term_word_count > 5 and len(ipa.split()) > 5:
            c["ipa"] = ""
            ipa = ""
            modified = True
        else:
            if ipa.startswith("[") and ipa.endswith("]") or ipa.startswith("{") and ipa.endswith("}") or ipa.startswith("(") and ipa.endswith(")"):
                ipa = f"/{ipa[1:-1].strip('/')}/"

            if "\n" in ipa or "\r" in ipa:
                ipa_lines = [l.strip() for l in re.split(r'[\r\n]+', ipa) if l.strip()]
                ipa_line = next((l for l in ipa_lines if "/" in l or any(ch in l for ch in IPA_CHARS)), ipa_lines[0])
                other_lines = " ".join(l for l in ipa_lines if l != ipa_line)
                ipa = ipa_line
                if other_lines and not ex:
                    c["example"] = other_lines
                    ex = other_lines

            slash_m = re.search(r'/[^\/\n]+/', ipa)
            if slash_m and len(ipa) > len(slash_m.group(0)) + 2:
                if not re.search(r'/(?:hoặc|or)\s*/', ipa):
                    leaked = ipa[slash_m.end():].strip()
                    if leaked and not ex:
                        c["example"] = leaked
                        ex = leaked
                    ipa = slash_m.group(0)

            if ipa and not ipa.startswith("/"):
                ipa = f"/{ipa.lstrip('/')}"
            if ipa and not ipa.endswith("/"):
                ipa = f"{ipa.rstrip('/')}/"
                
            if ipa != orig_ipa:
                c["ipa"] = ipa
                modified = True

    # 4. Process definition: inline IPA, POS, Example
    if defn:
        orig_defn = defn
        text = defn.strip()
        
        extracted_pos = c.get("pos")
        for pattern, tag, label, full in SCRAPER_POS_MAP:
            m_pos = re.search(pattern, text, flags=re.IGNORECASE)
            if m_pos:
                if not extracted_pos:
                    extracted_pos = {"tag": tag, "label": label, "full": full}
                    c["pos"] = extracted_pos
                    modified = True
                text = text[:m_pos.start()] + " " + text[m_pos.end():]
                break

        extracted_ipa = c.get("ipa")
        ipa_m = re.search(r'/(?:[^/\n]+)/(?:\s*(?:hoặc|or|,)\s*/(?:[^/\n]+)/)*', text)
        if ipa_m and is_valid_ipa_candidate(ipa_m.group(0)):
            cand = ipa_m.group(0).strip()
            if not extracted_ipa:
                extracted_ipa = cand
                c["ipa"] = extracted_ipa
                modified = True
            text = text[:ipa_m.start()] + " " + text[ipa_m.end():]
        else:
            bracket_defn = re.search(r'\[([a-zA-Z0-9ˈˌːθðʃʒŋæɑɔəɛɪʊʌ\s\.\,\-\'\:\/]+)\]', text)
            if bracket_defn and is_valid_ipa_candidate(bracket_defn.group(1)):
                cand_str = bracket_defn.group(1).strip()
                if not extracted_ipa:
                    extracted_ipa = f"/{cand_str.strip('/')}/"
                    c["ipa"] = extracted_ipa
                    modified = True
                text = text[:bracket_defn.start()] + " " + text[bracket_defn.end():]

        ex_en = c.get("example") or ""
        ex_vn = c.get("example_vi") or ""
        clean_def = ""

        split_match = re.split(
            r"\|\s*v[íi]\s*dụ\s*:\s*|v[íi]\s*dụ\s*:\s*|\|\s*vd\s*:\s*|vd\s*:\s*|\|\s*ex(?:ample)?\s*:\s*|ex(?:ample)?\s*:\s*|\|\s*e\.?g\.?\s*:\s*",
            text,
            maxsplit=1,
            flags=re.IGNORECASE
        )
        if len(split_match) > 1:
            left_part = split_match[0].strip()
            raw_ex = split_match[1].strip()
            left_cleaned = re.sub(r"\s+", " ", left_part).strip(" ;,|-")

            en_sent_match = re.search(r"([A-Z0-9\"'\u201c\u2018].*?[.?!]['\"”’]?)", raw_ex)
            if not left_cleaned and en_sent_match:
                en_start = en_sent_match.start()
                clean_def = raw_ex[:en_start].strip(" ;,|-…")
                if not ex_en:
                    ex_en = en_sent_match.group(1).strip()
                    ex_vn = raw_ex[en_sent_match.end():].strip()
            elif en_sent_match:
                clean_def = left_cleaned
                if not ex_en:
                    ex_en = en_sent_match.group(1).strip()
                    ex_vn = raw_ex[en_sent_match.end():].strip()
            else:
                clean_def = left_cleaned
                if not ex_en:
                    ex_en = raw_ex
        else:
            en_sent_match = re.search(r"([A-Z][a-zA-Z0-9\s,;'\-_!?–—\"'’“”]{8,}\b[.?!]['\"”’]?)", text)
            if en_sent_match:
                clean_def = text[:en_sent_match.start()].strip(" ;,|-")
                after_en = text[en_sent_match.end():].strip()
                if not ex_en:
                    ex_en = en_sent_match.group(1).strip()
                    if after_en and not ex_vn:
                        ex_vn = after_en
            else:
                clean_def = text.strip(" ;,|-")

        clean_def = re.sub(r"\s+", " ", clean_def).strip(" ;,|-")
        if clean_def and clean_def != orig_defn:
            c["definition"] = clean_def
            modified = True
            
        if ex_en and ex_en != (c.get("example") or ""):
            c["example"] = ex_en
            modified = True
            
        if ex_vn and ex_vn != (c.get("example_vi") or ""):
            c["example_vi"] = ex_vn
            modified = True

    return c, modified

_normalize_stop_event = threading.Event()


def normalize_all_cached_and_saved_sets():
    """
    Normalizes existing QuizletCache and StudySet cards in short per-record / per-user
    transactions with CAS (QuizletCache) and lock_library_user (StudySet) so concurrent
    requests never suffer lost updates or 409 conflicts.
    """
    from database import SessionLocal
    from models import QuizletCache, StudySet, utcnow
    from sqlalchemy import update
    from sqlalchemy.exc import NoResultFound

    from services.default_library import lock_library_user

    # 1. Read candidate QuizletCache IDs in a short session
    db = SessionLocal()
    try:
        cache_ids = [row[0] for row in db.query(QuizletCache.quizlet_id).all()]
        user_ids = [row[0] for row in db.query(StudySet.user_id).distinct().all() if row[0] is not None]
    except Exception as e:
        print(f"Lỗi đọc danh sách chuẩn hóa: {e}")
        return
    finally:
        db.close()

    # 2. Normalize QuizletCache one entry at a time using atomic SQL content CAS
    for qid in cache_ids:
        if _normalize_stop_event.is_set():
            return
        row_db = SessionLocal()
        try:
            c = row_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
            if not c or not c.terms:
                continue
            orig_terms = c.terms
            raw_terms = json.loads(orig_terms)
            if not isinstance(raw_terms, list):
                continue
            updated = False
            new_terms = []
            for t in raw_terms:
                norm_t, mod = normalize_single_card(t)
                if mod:
                    updated = True
                new_terms.append(norm_t)
            if updated:
                new_terms_json = json.dumps(new_terms, ensure_ascii=False)
                res = row_db.execute(
                    update(QuizletCache)
                    .where(QuizletCache.quizlet_id == qid, QuizletCache.terms == orig_terms)
                    .values(terms=new_terms_json, updated_at=utcnow())
                )
                row_db.commit()
                if res.rowcount == 0:
                    continue
        except Exception as err:
            row_db.rollback()
            print(f"Error normalizing QuizletCache {qid}: {err}")
        finally:
            row_db.close()

    # 3. Normalize StudySet per user with lock_library_user
    for uid in user_ids:
        if _normalize_stop_event.is_set():
            return
        user_db = SessionLocal()
        try:
            try:
                lock_library_user(user_db, uid)
            except NoResultFound:
                user_db.rollback()
                continue
            study_sets = user_db.query(StudySet).filter(StudySet.user_id == uid).all()
            user_modified = False
            for s in study_sets:
                set_updated = False
                if s.title and "[quizlet:" in s.title.lower():
                    s.title = re.sub(r'\[quizlet:[^\]]*\]', '', s.title, flags=re.IGNORECASE).strip()
                    set_updated = True

                if s.description and ("Từ Google Sheet:" in s.description or "Quizlet:" in s.description):
                    desc_m = re.search(r'(?:Ngày:\s*[^•]+•\s*)?([^•]+?)\s*•\s*(?:Quizlet:|Từ Google Sheet:)', s.description, re.IGNORECASE)
                    if desc_m and desc_m.group(1) and desc_m.group(1).strip() and "quizlet" not in desc_m.group(1).lower():
                        cand_title = desc_m.group(1).strip()
                        if cand_title and cand_title != s.title:
                            s.title = cand_title
                            set_updated = True

                if s.cards:
                    try:
                        raw_cards = json.loads(s.cards) if isinstance(s.cards, str) else s.cards
                        if isinstance(raw_cards, list):
                            cards_updated = False
                            new_cards = []
                            for card in raw_cards:
                                norm_c, mod = normalize_single_card(card)
                                if mod:
                                    cards_updated = True
                                new_cards.append(norm_c)
                            if cards_updated:
                                s.cards = json.dumps(new_cards, ensure_ascii=False)
                                set_updated = True
                    except Exception as err:
                        print(f"Error normalizing StudySet {s.id}: {err}")

                if set_updated:
                    user_modified = True
            if user_modified:
                user_db.commit()
        except Exception as err:
            user_db.rollback()
            print(f"Lỗi khi chuẩn hóa bộ từ user {uid}: {err}")
        finally:
            user_db.close()

    if not _normalize_stop_event.is_set():
        print("✨ [Data Normalization] Đã chuẩn hóa toàn bộ các bộ từ vựng trong database.")

