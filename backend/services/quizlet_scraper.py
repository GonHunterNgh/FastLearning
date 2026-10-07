import os
import re
import json
import html
import urllib.request
import urllib.parse
import ipaddress
import asyncio
from dataclasses import dataclass, field
from typing import List, Dict, Any, Optional
from services.phonetics_service import get_word_ipa

def validate_quizlet_url(url: str) -> str:
    cleaned = (url or "").strip()
    if not cleaned:
        raise ValueError("Đường dẫn Quizlet không được để trống.")
    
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
    terms: List[Dict[str, str]] = field(default_factory=list)

    @property
    def count(self) -> int:
        return len(self.terms)

class QuizletBlockedException(Exception):
    """Raised when Quizlet blocks automated requests with Cloudflare or 403"""
    pass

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

    # 2. Check for repeated phrase at start of sentence:
    # e.g. "at present At present, we don't have any available rooms."
    words = norm.split()
    for wlen in range(1, min(6, len(words) // 2 + 1)):
        p1 = " ".join(words[:wlen])
        p2 = " ".join(words[wlen:wlen * 2])
        if p1.lower() == p2.lower():
            return p1, " ".join(words[wlen:])

    # 3. Check for term without POS followed by a capitalized sentence ending with punctuation:
    # e.g. "at all He didn't help me at all."
    m = re.match(r"^([a-zA-Z0-9\s\-']+?)\s+([A-Z][a-zA-Z0-9\s\-',;:\"]+[.?!]['\"]?)$", norm)
    if m:
        t_words = m.group(1).strip().split()
        s_words = m.group(2).strip().split()
        if 1 <= len(t_words) <= 5 and len(s_words) >= 3:
            return m.group(1).strip(), m.group(2).strip()

    return norm, ""

remove_chinese_characters = clean_chinese_text

def _enrich_terms_with_ipa(terms: List[Dict[str, str]]) -> List[Dict[str, str]]:
    for t in terms:
        if not t.get("ipa"):
            t["ipa"] = get_word_ipa(t.get("term", ""))
    return terms

def parse_quizlet_html(html_str: str) -> QuizletScrapeResult:
    # Check if page is a Cloudflare / PerimeterX challenge page
    if any(marker in html_str for marker in ("px-captcha", "Just a moment...", "cf-mitigated", "Attention Required! | Cloudflare")):
        raise QuizletBlockedException(
            "Quizlet đang bật bảo vệ bot đối với máy chủ này. Vui lòng dùng tab 'Dán text Quizlet' để nhập ngay!"
        )

    terms: List[Dict[str, str]] = []
    title = "Quizlet Study Set"

    # Extract title from <title> tag if available
    title_match = re.search(r"<title[^>]*>(.*?)</title>", html_str, re.IGNORECASE | re.DOTALL)
    if title_match:
        raw_title = html.unescape(title_match.group(1).strip())
        raw_title = re.sub(r"\s*\|\s*Quizlet.*$", "", raw_title, flags=re.IGNORECASE)
        raw_title = re.sub(r"\s*Flashcards.*$", "", raw_title, flags=re.IGNORECASE)
        if raw_title:
            title = raw_title.strip()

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
                        c_word = clean_chinese_text(word.strip())
                        c_defn = clean_chinese_text(defn.strip())
                        if c_word and c_defn:
                            head_word, ex_text = split_term_and_example(c_word)
                            term_obj = {"term": head_word, "definition": c_defn}
                            if ex_text:
                                term_obj["example"] = ex_text
                            terms.append(term_obj)

            if not terms:
                # Fallback to direct set / cards props in pageProps
                set_data = page_props.get("set") or page_props.get("studyable") or {}
                if set_data.get("title") and (not title or title == "Quizlet Study Set"):
                    title = set_data.get("title")

                raw_terms = set_data.get("terms") or set_data.get("cards") or []
                for t in raw_terms:
                    word = t.get("word") or t.get("term") or t.get("question")
                    definition = t.get("definition") or t.get("answer")
                    if word and definition:
                        c_word = clean_chinese_text(str(word).strip())
                        c_defn = clean_chinese_text(str(definition).strip())
                        if c_word and c_defn:
                            head_word, ex_text = split_term_and_example(c_word)
                            term_obj = {"term": head_word, "definition": c_defn}
                            if ex_text:
                                term_obj["example"] = ex_text
                            terms.append(term_obj)
        except Exception:
            pass

    if terms:
        return QuizletScrapeResult(title=title, terms=_enrich_terms_with_ipa(terms))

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
                            c_word = clean_chinese_text(str(word).strip())
                            c_defn = clean_chinese_text(str(definition).strip())
                            if c_word and c_defn:
                                head_word, ex_text = split_term_and_example(c_word)
                                term_obj = {"term": head_word, "definition": c_defn}
                                if ex_text:
                                    term_obj["example"] = ex_text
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
        clean_word = html.unescape(re.sub(r"<[^>]+>", "", word_html).strip())
        clean_def = html.unescape(re.sub(r"<[^>]+>", "", def_html).strip())
        if clean_word and clean_def:
            c_word = clean_chinese_text(clean_word)
            c_defn = clean_chinese_text(clean_def)
            if c_word and c_defn:
                head_word, ex_text = split_term_and_example(c_word)
                term_obj = {"term": head_word, "definition": c_defn}
                if ex_text:
                    term_obj["example"] = ex_text
                terms.append(term_obj)

    return QuizletScrapeResult(title=title, terms=_enrich_terms_with_ipa(terms))

def _fetch_html_sync(url: str) -> str:
    safe_url = validate_quizlet_url(url)
    headers = {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Quizlet/8.28",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    req = urllib.request.Request(safe_url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise QuizletBlockedException(
                "Quizlet yêu cầu captcha bot đối với đường dẫn này. Bạn hãy dùng tab 'Dán text Quizlet' (Trên Quizlet bấm '...' -> 'Xuất/Export' -> Copy text) để nhập ngay tức thì!"
            )
        raise RuntimeError(f"Quizlet trả về mã lỗi HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"Không thể kết nối đến URL Quizlet: {str(e)}")

async def _fetch_html_playwright(url: str) -> str:
    safe_url = validate_quizlet_url(url)
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=[
                '--disable-blink-features=AutomationControlled',
                '--no-sandbox',
                '--disable-setuid-sandbox',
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
        try:
            await page.goto(safe_url, wait_until='domcontentloaded', timeout=20000)
            await asyncio.sleep(2)
            return await page.content()
        finally:
            await browser.close()

def _fetch_via_scraperapi(url: str, api_key: str) -> str:
    scraper_url = f"https://api.scraperapi.com?api_key={api_key.strip()}&url={urllib.parse.quote(url)}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    }
    req = urllib.request.Request(scraper_url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8")

def extract_quizlet_id(url: str) -> Optional[str]:
    match = re.search(r"quizlet\.com/(?:[a-zA-Z]{2}/)?(\d+)", url)
    return match.group(1) if match else None

def get_cached_quizlet_set(quizlet_id: str) -> Optional[QuizletScrapeResult]:
    try:
        from database import SessionLocal
        from models import QuizletCache, StudySet
        db = SessionLocal()
        try:
            # 1. Check Global QuizletCache table
            cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == quizlet_id).first()
            if cached and cached.terms:
                terms = json.loads(cached.terms)
                if terms:
                    return QuizletScrapeResult(title=cached.title, terms=terms)

            # 2. Check StudySet across ALL users in the system (Cross-User Share)
            candidate = (
                db.query(StudySet)
                .filter(
                    (StudySet.id.like(f"%{quizlet_id}%"))
                    | (StudySet.description.like(f"%[quizlet:{quizlet_id}]%"))
                    | (StudySet.description.like(f"%{quizlet_id}%"))
                )
                .first()
            )
            if candidate and candidate.cards:
                cards = json.loads(candidate.cards)
                terms = [
                    {"term": c.get("term", ""), "definition": c.get("definition", ""), "ipa": c.get("ipa", "")}
                    for c in cards if c.get("term") and c.get("definition")
                ]
                if terms:
                    result = QuizletScrapeResult(title=candidate.title, terms=terms)
                    # Automatically index into QuizletCache for future instant lookups
                    save_cached_quizlet_set(quizlet_id, result)
                    print(f"⚡ [Cross-User Share] Đã tìm thấy học phần Quizlet ID {quizlet_id} ({len(terms)} từ) từ kho người dùng khác trong hệ thống!")
                    return result
        finally:
            db.close()
    except Exception as e:
        print(f"Lỗi khi đọc cache Quizlet: {e}")
    return None

def save_cached_quizlet_set(quizlet_id: str, result: QuizletScrapeResult):
    try:
        from database import SessionLocal
        from models import QuizletCache
        db = SessionLocal()
        try:
            cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == quizlet_id).first()
            if cached:
                cached.title = result.title
                cached.terms = json.dumps(result.terms, ensure_ascii=False)
            else:
                cached = QuizletCache(
                    quizlet_id=quizlet_id,
                    title=result.title,
                    terms=json.dumps(result.terms, ensure_ascii=False)
                )
                db.add(cached)
            db.commit()
            print(f"⚡ [Global Cache] Đã lưu học phần Quizlet ID {quizlet_id} ({len(result.terms)} từ) vào bộ nhớ dùng chung.")
        finally:
            db.close()
    except Exception as e:
        print(f"Lỗi khi ghi cache Quizlet: {e}")

async def scrape_quizlet_url(url: str) -> QuizletScrapeResult:
    safe_url = validate_quizlet_url(url)
    quizlet_id = extract_quizlet_id(safe_url)

    # 0. Check Global Cache: Clone immediately if anyone already imported this set (0ms, 0 credits)
    if quizlet_id:
        cached_result = await asyncio.to_thread(get_cached_quizlet_set, quizlet_id)
        if cached_result and cached_result.terms:
            print(f"⚡ [Global Cache] Trả về ngay lập tức học phần ID {quizlet_id} ({len(cached_result.terms)} từ) không cần cào mạng!")
            return cached_result

    scraper_key = os.getenv("SCRAPER_API_KEY", "").strip()

    # 1. Primary for Cloud / Production: Use ScraperAPI if configured (100% bypass Cloudflare & PerimeterX)
    if scraper_key:
        try:
            html_content = await asyncio.to_thread(_fetch_via_scraperapi, safe_url, scraper_key)
            result = parse_quizlet_html(html_content)
            if result.terms:
                if quizlet_id:
                    await asyncio.to_thread(save_cached_quizlet_set, quizlet_id, result)
                return result
        except Exception as e:
            print(f"ScraperAPI fetch failed: {e}")

    # 2. Try fast direct request (works on residential IPs if not blocked)
    try:
        html_content = await asyncio.to_thread(_fetch_html_sync, safe_url)
        result = parse_quizlet_html(html_content)
        if result.terms:
            if quizlet_id:
                await asyncio.to_thread(save_cached_quizlet_set, quizlet_id, result)
            return result
    except Exception:
        pass

    # 3. Fallback: Use Playwright Chromium with anti-detection args
    try:
        html_content = await _fetch_html_playwright(safe_url)
        result = parse_quizlet_html(html_content)
        if result.terms:
            if quizlet_id:
                await asyncio.to_thread(save_cached_quizlet_set, quizlet_id, result)
            return result
    except Exception as e:
        err_msg = str(e)
        if "Executable doesn't exist" in err_msg or "playwright install" in err_msg:
            reason = "Máy chủ chưa cài trình duyệt (cần cấu hình SCRAPER_API_KEY)"
        elif "Timeout" in err_msg or "timed out" in err_msg.lower():
            reason = "Quá thời gian kết nối tới Quizlet"
        else:
            reason = "Quizlet yêu cầu xác thực bot"
        raise QuizletBlockedException(
            f"Không thể cào tự động ({reason}). Vui lòng dùng tab 'Dán text Quizlet' để nhập ngay!"
        )

    raise ValueError(
        "Không tìm thấy thẻ từ vựng nào trong link này (có thể do học phần để chế độ riêng tư). Hãy dùng tab 'Dán text Quizlet' nhé!"
    )
