import re
import json
import html
from dataclasses import dataclass, field
from typing import List, Dict, Any, Optional
import httpx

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

def parse_quizlet_html(html_str: str) -> QuizletScrapeResult:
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

    # 1. Try application/ld+json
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
                            terms.append({"term": str(word).strip(), "definition": str(definition).strip()})
        except Exception:
            continue

    if terms:
        return QuizletScrapeResult(title=title, terms=terms)

    # 2. Try __NEXT_DATA__
    next_data_match = re.search(
        r'<script[^>]+id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>',
        html_str,
        re.DOTALL | re.IGNORECASE
    )
    if next_data_match:
        try:
            data = json.loads(next_data_match.group(1).strip())
            page_props = data.get("props", {}).get("pageProps", {})
            set_data = page_props.get("set") or page_props.get("studyable") or {}
            if set_data.get("title"):
                title = set_data.get("title")

            raw_terms = set_data.get("terms") or set_data.get("cards") or []
            for t in raw_terms:
                word = t.get("word") or t.get("term") or t.get("question")
                definition = t.get("definition") or t.get("answer")
                if word and definition:
                    terms.append({"term": str(word).strip(), "definition": str(definition).strip()})
        except Exception:
            pass

    if terms:
        return QuizletScrapeResult(title=title, terms=terms)

    # 3. Regex Fallback for term / definition containers
    regex_terms = re.findall(
        r'class="[^"]*(?:SetPageTerm-wordText|TermText)[^"]*"[^>]*>(.*?)</div>.*?class="[^"]*(?:SetPageTerm-definitionText|TermText)[^"]*"[^>]*>(.*?)</div>',
        html_str,
        re.DOTALL
    )
    for word_html, def_html in regex_terms:
        clean_word = html.unescape(re.sub(r"<[^>]+>", "", word_html).strip())
        clean_def = html.unescape(re.sub(r"<[^>]+>", "", def_html).strip())
        if clean_word and clean_def:
            terms.append({"term": clean_word, "definition": clean_def})

    return QuizletScrapeResult(title=title, terms=terms)

async def scrape_quizlet_url(url: str) -> QuizletScrapeResult:
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,vi;q=0.8",
        "Sec-Ch-Ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
        "Sec-Ch-Ua-Mobile": "?0",
        "Sec-Ch-Ua-Platform": '"macOS"',
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Upgrade-Insecure-Requests": "1",
    }

    async with httpx.AsyncClient(headers=headers, follow_redirects=True, timeout=12.0) as client:
        try:
            response = await client.get(url)
        except Exception as e:
            raise RuntimeError(f"Không thể kết nối đến URL Quizlet: {str(e)}")

        if response.status_code in (403, 429) or "challenge-platform" in response.text:
            raise QuizletBlockedException(
                "Quizlet yêu cầu xác thực Cloudflare bot. Hãy sử dụng tab 'Dán text Quizlet' (Trên Quizlet bấm '...' -> 'Xuất/Export' -> Copy text) để nhập ngay tức thì!"
            )

        if response.status_code != 200:
            raise RuntimeError(f"Quizlet trả về mã lỗi HTTP {response.status_code}")

        result = parse_quizlet_html(response.text)
        if not result.terms:
            raise ValueError(
                "Không tìm thấy từ vựng nào trong link Quizlet này (có thể học phần đặt ở chế độ riêng tư). Hãy dùng tính năng 'Dán text Quizlet' nhé!"
            )

        return result
