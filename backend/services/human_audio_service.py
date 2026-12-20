"""Free human native single-word audio proxy & permanent disk cache.

Fetches CC BY-SA recordings from Wiktionary / Wikimedia Commons using a single
`generator=images` API query and downloads Wikimedia's official transcoded MP3
(`/wikipedia/commons/transcoded/<h1/h2>/<Filename>/<Filename>.mp3`) — zero
`ffmpeg` required on the VPS, Safari/iOS compatible, SSRF-allowlisted, and
cached permanently in `cache/audio/human/`.
"""

from __future__ import annotations

import hashlib
import logging
import re
import threading
import time
import urllib.parse
from collections import OrderedDict
from pathlib import Path
from typing import Literal

import config
import httpx

from services.audio_serve import admit_and_write_subpath_audio

logger = logging.getLogger("quizfast.human_audio")


class UpstreamAudioError(RuntimeError):
    """Raised when Wiktionary/Wikimedia upstream fails transiently (429/5xx/network)."""

WORD_RE = re.compile(r"^[a-zA-Z][a-zA-Z'\-]{0,48}$")
ALLOWED_AUDIO_HOSTS = frozenset({"upload.wikimedia.org"})
ALLOWED_ACCENTS = frozenset({"uk", "us", "any"})
ALLOWED_POS = frozenset({"n", "v", "adj", "adv"})

WIKTIONARY_API_URL = "https://en.wiktionary.org/w/api.php"
COMMONS_PREFIX = "/wikipedia/commons/"
USER_AGENT = "QuizFast/1.0 (https://quizfast.nntz.tech)"
HTTP_TIMEOUT_SECONDS = 6.0
MAX_AUDIO_BYTES = 512 * 1024

MAX_MISS_CACHE = 4096
MISS_TTL_SECONDS = 6 * 3600

_miss_lock = threading.Lock()
_miss_cache: OrderedDict[str, float] = OrderedDict()

_http_client: httpx.AsyncClient | None = None
_http_loop_ref: int | None = None


def _get_http_client() -> httpx.AsyncClient:
    """Reuse a shared AsyncClient bound to the current running event loop."""
    import asyncio

    global _http_client, _http_loop_ref
    loop_id = id(asyncio.get_running_loop())
    if _http_client is None or _http_client.is_closed or _http_loop_ref != loop_id:
        _http_client = httpx.AsyncClient(
            timeout=HTTP_TIMEOUT_SECONDS,
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT},
        )
        _http_loop_ref = loop_id
    return _http_client


def normalize_word(word: str | None) -> str:
    """Validate and lowercase a single English headword."""
    clean = str(word or "").strip()
    if not clean or not WORD_RE.match(clean):
        raise ValueError("Invalid single English word")
    return clean.lower()


def normalize_accent(accent: str | None) -> Literal["uk", "us", "any"]:
    clean = str(accent or "any").strip().lower()
    if clean not in ALLOWED_ACCENTS:
        raise ValueError("Invalid accent; expected uk, us, or any")
    return clean  # type: ignore[return-value]


def normalize_pos(pos: str | None) -> str:
    clean = str(pos or "").strip().lower().rstrip(".")
    alias = {
        "noun": "n",
        "verb": "v",
        "adjective": "adj",
        "adverb": "adv",
    }
    clean = alias.get(clean, clean)
    return clean if clean in ALLOWED_POS else ""


def is_valid_mp3(data: bytes) -> bool:
    if len(data) < 256:
        return False
    if data.startswith(b"ID3"):
        return True
    return data[0] == 0xFF and (data[1] & 0xE0) == 0xE0


def is_allowed_audio_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_AUDIO_HOSTS:
        return False
    return parsed.path.lower().endswith(".mp3")


def to_wikimedia_mp3_url(raw_url: str | None) -> str | None:
    """Convert a Wikimedia Commons audio URL to its official transcoded MP3 URL.

    Strips query strings (`?utm_source=...`), validates `https://upload.wikimedia.org/wikipedia/commons/...`,
    returns `.mp3` URLs unchanged, and maps `.ogg`/`.oga`/`.wav` URLs to:
    `https://upload.wikimedia.org/wikipedia/commons/transcoded/<h1/h2>/<Filename>/<Filename>.mp3`
    """
    if not raw_url or not isinstance(raw_url, str):
        return None
    clean = raw_url.strip().split("?", 1)[0]
    try:
        parsed = urllib.parse.urlparse(clean)
    except Exception:
        return None
    if parsed.scheme != "https" or (parsed.hostname or "").lower() not in ALLOWED_AUDIO_HOSTS:
        return None
    if not parsed.path.startswith(COMMONS_PREFIX):
        return None
    rel = parsed.path[len(COMMONS_PREFIX):]
    if not rel or rel.startswith("transcoded/") or "/" not in rel:
        return None
    low_rel = rel.lower()
    if low_rel.endswith(".mp3"):
        return f"https://{parsed.hostname}{parsed.path}"
    if not low_rel.endswith((".ogg", ".oga", ".wav")):
        return None
    filename = rel.rsplit("/", 1)[-1]
    if not filename:
        return None
    return f"https://{parsed.hostname}{COMMONS_PREFIX}transcoded/{rel}/{filename}.mp3"


def _human_cache_dir() -> Path:
    return Path(config.AUDIO_CACHE_DIR) / "human"


def human_cache_filename(word_lower: str, accent: str, pos: str = "") -> str:
    pos_key = pos or "any"
    if re.fullmatch(r"[a-z]+", word_lower):
        return f"{accent}_{pos_key}_{word_lower}.mp3"
    digest = hashlib.md5(f"{accent}:{pos_key}:{word_lower}".encode()).hexdigest()[:16]
    safe_prefix = re.sub(r"[^a-z0-9]+", "_", word_lower).strip("_")[:20] or "w"
    return f"{accent}_{pos_key}_{safe_prefix}_{digest}.mp3"


def human_cache_path(word_lower: str, accent: str, pos: str = "") -> Path:
    return _human_cache_dir() / human_cache_filename(word_lower, accent, pos)


def _miss_key(word_lower: str, accent: str, pos: str) -> str:
    return f"{accent}:{pos or 'any'}:{word_lower}"


def _is_in_miss_cache(key: str) -> bool:
    now = time.time()
    with _miss_lock:
        exp = _miss_cache.get(key)
        if exp is None:
            return False
        if now >= exp:
            _miss_cache.pop(key, None)
            return False
        _miss_cache.move_to_end(key)
        return True


def _record_miss(key: str) -> None:
    now = time.time()
    with _miss_lock:
        _miss_cache[key] = now + MISS_TTL_SECONDS
        _miss_cache.move_to_end(key)
        while len(_miss_cache) > MAX_MISS_CACHE:
            _miss_cache.popitem(last=False)


def clear_miss_cache() -> None:
    with _miss_lock:
        _miss_cache.clear()


def _pos_score(title_lower: str, pos: str, word_lower: str) -> int:
    """Higher score = better match for requested POS / function word."""
    score = 0
    if word_lower == "the" and "unstressed" in title_lower:
        score += 20
    if pos == "v":
        if "verb" in title_lower:
            score += 15
        elif "noun" in title_lower or "adjective" in title_lower:
            score -= 5
    elif pos in ("n", "adj"):
        if pos == "n" and "noun" in title_lower or pos == "adj" and "adjective" in title_lower:
            score += 15
        elif "verb" in title_lower and "noun" not in title_lower and "adjective" not in title_lower:
            score -= 5
    # Prefer plain canonical filename (e.g. en-uk-schedule.ogg) over stressed/obscure variants
    if "unstressed" not in title_lower and "stressed" not in title_lower:
        score += 2
    score -= min(len(title_lower) // 50, 3)
    return score


def select_best_human_audio_url(
    candidates: list[tuple[str, str]],
    *,
    accent: str = "any",
    pos: str = "",
    word: str = "",
) -> str | None:
    """Select the safest, exact-headword Wikimedia MP3 transcode URL for accent & POS.

    Strict matching rules:
    - Rejects phrase files like `File:En-uk-a sheep.ogg` (must match exact headword).
    - `accent == 'uk'`: ONLY `en-uk-` / `en-gb-` exact headword recordings.
    - `accent == 'us'`: ONLY `en-us-` exact headword recordings.
    - `accent == 'any'`: prefers `en-us-`, then `en-uk-`/`en-gb-`, then `LL-Q1860 (eng)`.
    """
    w_low = word.strip().lower()
    if not w_low:
        return None
    w_esc = re.escape(w_low)
    std_re = re.compile(
        rf"^file:en-(uk|gb|us)-{w_esc}(?:-[a-z0-9-]+|\d+)?\.(?:ogg|oga|wav|mp3)$",
        re.IGNORECASE,
    )
    ll_re = re.compile(
        rf"^file:ll-q1860 \(eng\)-[^-]+-{w_esc}\d*\.(?:wav|ogg|mp3)$",
        re.IGNORECASE,
    )

    uk_hits: list[tuple[str, str]] = []
    us_hits: list[tuple[str, str]] = []
    ll_hits: list[tuple[str, str]] = []

    for title, raw_url in candidates:
        if not isinstance(title, str) or not isinstance(raw_url, str):
            continue
        mp3_url = to_wikimedia_mp3_url(raw_url)
        if not mp3_url:
            continue
        norm_title = re.sub(r"[_ ]+", " ", title.strip())
        # For standard en-xx-word files, compare normalized title without spaces after prefix
        std_norm = re.sub(r"[_]+", "-", title.strip())
        m_std = std_re.match(std_norm)
        if m_std:
            tag = m_std.group(1).lower()
            if tag in ("uk", "gb"):
                uk_hits.append((title.lower(), mp3_url))
            elif tag == "us":
                us_hits.append((title.lower(), mp3_url))
            continue
        if ll_re.match(norm_title):
            ll_hits.append((title.lower(), mp3_url))

    if accent == "uk":
        pool = uk_hits
    elif accent == "us":
        pool = us_hits
    else:
        pool = us_hits or uk_hits or ll_hits

    if not pool:
        return None

    best_title, best_url = max(pool, key=lambda pair: _pos_score(pair[0], pos, w_low))
    _ = best_title
    return best_url


async def fetch_or_get_human_audio(
    word: str,
    *,
    accent: str = "any",
    pos: str = "",
) -> tuple[Path, bool] | None:
    """Return (mp3_path, cache_hit) for a single English word, None on genuine miss.

    Raises UpstreamAudioError on transient upstream errors (429/5xx/network/download failure)
    so callers return 502/503 instead of caching a false 404.
    """
    w_low = normalize_word(word)
    acc = normalize_accent(accent)
    pos_norm = normalize_pos(pos)

    dest = human_cache_path(w_low, acc, pos_norm)
    if dest.is_file() and dest.stat().st_size >= 256:
        return dest, True

    mkey = _miss_key(w_low, acc, pos_norm)
    if _is_in_miss_cache(mkey):
        return None

    client = _get_http_client()
    params = {
        "action": "query",
        "titles": w_low,
        "generator": "images",
        "gimlimit": "100",
        "prop": "imageinfo",
        "iiprop": "url|size|mime",
        "format": "json",
    }
    try:
        resp = await client.get(WIKTIONARY_API_URL, params=params)
        if resp.status_code != 200:
            raise UpstreamAudioError(f"Wiktionary lookup HTTP {resp.status_code}")
        data = resp.json()
        pages = ((data or {}).get("query") or {}).get("pages") or {}
        if not isinstance(pages, dict):
            _record_miss(mkey)
            return None
    except UpstreamAudioError:
        raise
    except Exception as exc:
        logger.debug("Wiktionary audio lookup failed for %s: %s", w_low, exc)
        raise UpstreamAudioError("Wiktionary lookup failed") from exc

    candidates: list[tuple[str, str]] = []
    for page in pages.values():
        if not isinstance(page, dict):
            continue
        title = str(page.get("title") or "")
        if not title.lower().endswith((".ogg", ".oga", ".wav", ".mp3")):
            continue
        infos = page.get("imageinfo") or []
        if not infos or not isinstance(infos[0], dict):
            continue
        url = str(infos[0].get("url") or "")
        if url:
            candidates.append((title, url))

    chosen_url = select_best_human_audio_url(candidates, accent=acc, pos=pos_norm, word=w_low)
    if not chosen_url:
        _record_miss(mkey)
        return None

    try:
        async with client.stream("GET", chosen_url) as audio_resp:
            if audio_resp.status_code == 404:
                _record_miss(mkey)
                return None
            if audio_resp.status_code != 200:
                raise UpstreamAudioError(f"Wikimedia download HTTP {audio_resp.status_code}")
            final_url = str(audio_resp.url)
            if not is_allowed_audio_url(final_url):
                logger.warning("Blocked disallowed redirect host for human audio: %s", final_url)
                raise UpstreamAudioError("Disallowed redirect host")
            chunks: list[bytes] = []
            total = 0
            async for chunk in audio_resp.aiter_bytes(chunk_size=16384):
                total += len(chunk)
                if total > MAX_AUDIO_BYTES:
                    _record_miss(mkey)
                    return None
                chunks.append(chunk)
            audio_bytes = b"".join(chunks)
            if not is_valid_mp3(audio_bytes):
                _record_miss(mkey)
                return None
    except UpstreamAudioError:
        raise
    except Exception as exc:
        logger.debug("Wikimedia MP3 download failed for %s (%s): %s", w_low, chosen_url, exc)
        raise UpstreamAudioError("Wikimedia MP3 download failed") from exc

    written, _status, _stats = admit_and_write_subpath_audio(
        Path(config.AUDIO_CACHE_DIR), "human", dest.name, audio_bytes
    )
    if not written and not dest.is_file():
        return None
    return dest, False
