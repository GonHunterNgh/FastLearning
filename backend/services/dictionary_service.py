"""Tra câu ví dụ theo từng sense từ Free Dictionary API (dictionaryapi.dev).

Nguồn dữ liệu: Wiktionary (license CC BY-SA 3.0, API trả kèm trong response).
API miễn phí, không cần key; giới hạn 450 request / 5 phút / IP theo code
nguồn mở của dự án. Mọi request của QuizFast đi từ IP của VPS nên module này
cache kết quả trong RAM (kể cả kết quả "không có sense nào") để mỗi từ chỉ
gọi API tối đa 1 lần trong vòng đời process.

Module chỉ thu thập các sense CÓ sẵn câu ví dụ. Việc chọn sense cho một thẻ
cụ thể nằm ở pick_example() với luật bảo thủ: lọc theo loại từ (pos) nếu
biết, và chỉ lấy khi còn đúng 1 ứng viên. Nhiều ứng viên thì trả None để
AI sinh ví dụ bám đúng nghĩa tiếng Việt của thẻ, thay vì đoán bừa sense.
"""

import asyncio
import urllib.parse
from collections import OrderedDict

from services.tts_service import get_shared_http_client

DICTIONARY_API_BASE = "https://api.dictionaryapi.dev/api/v2/entries/en"
DICTIONARY_TIMEOUT_SECONDS = 5.0
DICTIONARY_MAX_CONCURRENCY = 5
# API này thỉnh thoảng trả 502 chập chờn theo đợt (gặp thật trên production
# 01/11/2026: polite/zeal 502 suốt ~30 giây rồi tự hết). Lỗi 5xx về nhanh nên
# retry 1 lần sau 1 giây là rẻ và cứu được cả lô.
DICTIONARY_RETRY_DELAY_SECONDS = 1.0

_CACHE_CAPACITY = 1000
# term_lower -> list sense (list rỗng = đã tra và không có sense có ví dụ /
# từ không có trong từ điển). Lỗi mạng/timeout KHÔNG được cache để lần sau
# còn cơ hội tra lại.
_sense_cache: "OrderedDict[str, list[dict[str, str]]]" = OrderedDict()
_all_senses_cache: "OrderedDict[str, list[dict[str, str]]]" = OrderedDict()

_WIKTIONARY_POS_TO_SHORT = {
    "noun": "n",
    "verb": "v",
    "adjective": "adj",
    "adverb": "adv",
    "preposition": "prep",
    "conjunction": "conj",
    "pronoun": "pron",
    "determiner": "det",
    "interjection": "interj",
}

# Chuẩn hóa pos của thẻ (thường là viết tắt kiểu Quizlet/import) về
# partOfSpeech của Wiktionary.
_POS_MAP = {
    "n": "noun",
    "noun": "noun",
    "v": "verb",
    "verb": "verb",
    "adj": "adjective",
    "a": "adjective",
    "adjective": "adjective",
    "adv": "adverb",
    "adverb": "adverb",
    "prep": "preposition",
    "preposition": "preposition",
    "conj": "conjunction",
    "conjunction": "conjunction",
    "pron": "pronoun",
    "pronoun": "pronoun",
    "det": "determiner",
    "determiner": "determiner",
    "interj": "interjection",
    "interjection": "interjection",
}


def normalize_pos(pos: str | None) -> str:
    """Trả partOfSpeech chuẩn của Wiktionary, hoặc "" nếu pos lạ/không có."""
    return _POS_MAP.get(str(pos or "").strip().lower(), "")


def parse_entries(payload) -> list[dict[str, str]]:
    """Rút các sense có câu ví dụ từ payload của Free Dictionary API.

    Trả list [{"pos": ..., "definition": ..., "example": ...}] theo đúng thứ
    tự API trả về (Wiktionary xếp sense phổ biến trước). Payload lỗi/không
    phải list -> list rỗng.
    """
    senses: list[dict[str, str]] = []
    if not isinstance(payload, list):
        return senses
    for entry in payload:
        if not isinstance(entry, dict):
            continue
        for meaning in entry.get("meanings") or []:
            if not isinstance(meaning, dict):
                continue
            pos = str(meaning.get("partOfSpeech") or "").strip().lower()
            for definition in meaning.get("definitions") or []:
                if not isinstance(definition, dict):
                    continue
                example = " ".join(str(definition.get("example") or "").split()).strip()
                if not example:
                    continue
                senses.append({
                    "pos": pos,
                    "definition": str(definition.get("definition") or "").strip(),
                    "example": example,
                })
    return senses


def pick_example(senses: list[dict[str, str]], pos: str | None) -> dict[str, str] | None:
    """Chọn DUY NHẤT một sense có ví dụ cho thẻ, hoặc None nếu không chốt được.

    - Biết pos của thẻ: chỉ xét sense đúng pos đó; không sense nào khớp ->
      None (thà để AI sinh còn hơn lấy ví dụ sai loại từ).
    - Sau lọc mà còn đúng 1 ứng viên -> lấy. Nhiều hơn -> None (không đoán
      sense khi từ đa nghĩa).
    """
    if not senses:
        return None
    mapped = normalize_pos(pos)
    candidates = senses
    if mapped:
        candidates = [s for s in senses if s.get("pos") == mapped]
        if not candidates:
            return None
    if len(candidates) != 1:
        return None
    return candidates[0]


async def get_sense_examples(term: str) -> list[dict[str, str]]:
    """Tra các sense có ví dụ của 1 từ. Mọi lỗi (mạng, timeout, HTTP lạ)
    đều trả list rỗng để luồng gọi tự rơi về AI — trừ 404 và 200 thì được
    cache lại (kể cả rỗng) để không gọi lại API cho cùng một từ."""
    key = str(term or "").strip().lower()
    if not key:
        return []
    if key in _sense_cache:
        _sense_cache.move_to_end(key)
        return _sense_cache[key]

    senses: list[dict[str, str]] | None = None
    url = f"{DICTIONARY_API_BASE}/{urllib.parse.quote(key, safe='')}"
    for attempt in range(2):
        try:
            resp = await get_shared_http_client().get(url, timeout=DICTIONARY_TIMEOUT_SECONDS)
            if resp.status_code == 200:
                senses = parse_entries(resp.json())
                break
            if resp.status_code == 404:
                senses = []
                break
            print(f"dictionary_service: unexpected status {resp.status_code} for '{key}'")
            # Chỉ retry với 5xx (lỗi chập chờn phía API, phản hồi nhanh);
            # 4xx khác retry cũng vô ích.
            if resp.status_code < 500:
                break
        except Exception as e:
            print(f"dictionary_service warning for '{key}': {e}")
            break
        if attempt == 0:
            await asyncio.sleep(DICTIONARY_RETRY_DELAY_SECONDS)

    if senses is None:
        return []
    _sense_cache[key] = senses
    while len(_sense_cache) > _CACHE_CAPACITY:
        _sense_cache.popitem(last=False)
    return senses


async def get_sense_examples_many(terms: list[str]) -> dict[str, list[dict[str, str]]]:
    """Tra song song (tối đa DICTIONARY_MAX_CONCURRENCY) cho nhiều từ.

    Trả dict term_lower -> list sense. Từ nào lỗi cũng có mặt với list rỗng
    nhờ get_sense_examples nuốt lỗi; hàm này không bao giờ raise.
    """
    unique = sorted({str(t or "").strip().lower() for t in terms if str(t or "").strip()})
    if not unique:
        return {}
    semaphore = asyncio.Semaphore(DICTIONARY_MAX_CONCURRENCY)

    async def _one(t: str):
        async with semaphore:
            return t, await get_sense_examples(t)

    pairs = await asyncio.gather(*[_one(t) for t in unique], return_exceptions=True)
    out: dict[str, list[dict[str, str]]] = {}
    for pair in pairs:
        if isinstance(pair, Exception):
            continue
        out[pair[0]] = pair[1]
    return out


def parse_all_senses(payload) -> list[dict[str, str]]:
    """Rút tất cả các sense (kể cả không có ví dụ) từ payload Free Dictionary API."""
    senses: list[dict[str, str]] = []
    if not isinstance(payload, list):
        return senses
    for entry in payload:
        if not isinstance(entry, dict):
            continue
        for meaning in entry.get("meanings") or []:
            if not isinstance(meaning, dict):
                continue
            raw_pos = str(meaning.get("partOfSpeech") or "").strip().lower()
            short_pos = _WIKTIONARY_POS_TO_SHORT.get(raw_pos, raw_pos)
            for definition in meaning.get("definitions") or []:
                if not isinstance(definition, dict):
                    continue
                defn = " ".join(str(definition.get("definition") or "").split()).strip()
                if not defn:
                    continue
                example = " ".join(str(definition.get("example") or "").split()).strip()
                senses.append({
                    "pos": short_pos,
                    "definition": defn,
                    "example": example,
                })
    return senses


async def get_all_senses(term: str, timeout: float = 2.0) -> list[dict[str, str]] | None:
    """Tra tất cả sense tiếng Anh của 1 từ (có cache RAM).

    Trả None khi lỗi mạng/5xx để caller phân biệt lỗi tạm thời với 404/rỗng.
    """
    key = str(term or "").strip().lower()
    if not key:
        return []
    if key in _all_senses_cache:
        _all_senses_cache.move_to_end(key)
        return _all_senses_cache[key]

    senses: list[dict[str, str]] | None = None
    url = f"{DICTIONARY_API_BASE}/{urllib.parse.quote(key, safe='')}"
    try:
        resp = await get_shared_http_client().get(url, timeout=timeout)
        if resp.status_code == 200:
            senses = parse_all_senses(resp.json())
        elif resp.status_code == 404:
            senses = []
    except Exception as e:
        print(f"dictionary_service get_all_senses warning for '{key}': {e}")
        return None

    if senses is None:
        return None
    _all_senses_cache[key] = senses
    while len(_all_senses_cache) > _CACHE_CAPACITY:
        _all_senses_cache.popitem(last=False)
    return senses


def clear_cache() -> None:
    """Xóa cache trong RAM (chủ yếu phục vụ test)."""
    _sense_cache.clear()
    _all_senses_cache.clear()
