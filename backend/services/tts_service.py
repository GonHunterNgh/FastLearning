import asyncio
import hashlib
import html
import os
import re
import threading
import uuid
from collections.abc import Callable
from contextvars import ContextVar
from pathlib import Path
from typing import Any

import config
import httpx

from services.audio_serve import (
    admit_and_write_audio,
    is_audio_cache_full,
    maybe_trigger_audio_cache_alert,
)

DEFAULT_AZURE_VOICE = "en-GB-SoniaNeural"
VOICE_REGEX = re.compile(r"^[a-zA-Z0-9\-_:]+$")
RATE_REGEX = re.compile(r"^[+-]?\d{1,3}%$")
PITCH_REGEX = re.compile(r"^[+-]?\d{1,3}%$")
AZURE_VOICE_FORMAT_REGEX = re.compile(r"^[a-z]{2,3}-[A-Z]{2,4}-[a-zA-Z0-9:]+$")
SPEECH_REGION_REGEX = re.compile(r"^[a-z0-9]{3,25}$")

def validate_speech_region(region: str | None) -> str:
    """Kiểm tra và chuẩn hóa Azure Speech Region, ngăn chặn SSRF và rò rỉ credential."""
    if not region:
        return config.SPEECH_REGION or "southeastasia"
    clean_region = str(region).strip().lower()
    if not SPEECH_REGION_REGEX.match(clean_region):
        raise ValueError("Azure Speech Region không hợp lệ. Chỉ chấp nhận chữ cái thường và số (3-25 ký tự).")
    return clean_region

ALLOWED_SERVER_AZURE_VOICES = {
    "en-GB-SoniaNeural",
    "en-GB-RyanNeural",
    "en-US-ChristopherNeural",
    "en-US-JennyNeural",
}

_MALE_AZURE_VOICES = {
    "en-gb-ryanneural",
    "en-us-christopherneural",
    "en-us-guyneural",
    "en-us-andrewneural",
    "en-us-brianneural",
    "en-us-davisneural",
    "en-us-ericneural",
    "en-us-jacobneural",
    "en-us-jasonneural",
    "en-us-rogerneural",
    "en-us-steffanneural",
    "en-us-tonyneural",
    "en-gb-alfieneural",
    "en-gb-elliotneural",
    "en-gb-ethanneural",
    "en-gb-noahneural",
    "en-gb-oliverneural",
    "en-gb-thomasneural",
    "en-au-williamneural",
    "en-ca-liamneural",
}


def _infer_voice_gender(voice: str) -> str:
    """Return SSML xml:gender ('Male' or 'Female') matching Azure Neural voice name."""
    return "Male" if (voice or "").strip().lower() in _MALE_AZURE_VOICES else "Female"

def is_valid_azure_voice(voice: str, allow_custom_key: bool = False) -> bool:
    """Kiểm tra xem voice có phải là tên giọng Azure Speech hợp lệ không."""
    if not voice or not isinstance(voice, str):
        return False
    clean_voice = voice.strip()
    if clean_voice.startswith("local-"):
        return False
    if not VOICE_REGEX.match(clean_voice):
        return False
    if not allow_custom_key and clean_voice not in ALLOWED_SERVER_AZURE_VOICES:
        return False
    return bool(AZURE_VOICE_FORMAT_REGEX.match(clean_voice))

def sanitize_azure_voice(voice: str, allow_custom_key: bool = False) -> str:
    """Chuyển đổi an toàn về giọng Azure mặc định nếu voice không hợp lệ (ví dụ local-* hoặc chuỗi lạ)."""
    if is_valid_azure_voice(voice, allow_custom_key=allow_custom_key):
        return voice.strip()
    return DEFAULT_AZURE_VOICE

def validate_ssml_params(voice: str, rate: str = "0%", pitch: str = "0%", allow_custom_key: bool = False) -> tuple[str, str, str]:
    raw_voice = (voice or "").strip()
    if not raw_voice or not VOICE_REGEX.match(raw_voice):
        raise ValueError("Giọng đọc không hợp lệ. Chỉ chấp nhận ký tự chữ, số, dấu gạch nối và hai chấm.")

    clean_voice = sanitize_azure_voice(raw_voice, allow_custom_key=allow_custom_key)
    clean_rate = (rate or "0%").strip()
    clean_pitch = (pitch or "0%").strip()

    if not RATE_REGEX.match(clean_rate):
        raise ValueError("Tốc độ đọc không hợp lệ. Ví dụ hợp lệ: -10%, 0%, +15%.")

    if not PITCH_REGEX.match(clean_pitch):
        raise ValueError("Cao độ giọng không hợp lệ. Ví dụ hợp lệ: -5%, 0%, +10%.")

    return clean_voice, clean_rate, clean_pitch


# 1 pattern POS duy nhất cho mọi đường key/speak (mirror POS_MAP frontend):
# (n)/(noun), (v)/(verb), (adj)/(adjective), (adv)/(adverb), (prep), (conj),
# (pron), (interj), (phr v), (idiom), (n/v)... — thêm tag mới thì sửa 1 chỗ này.
POS_TAG_PATTERN = re.compile(
    r"\s*\((?:n(?:\.|oun)?|v(?:\.|erb)?|a(?:dj(?:\.|ective)?)?|adv(?:\.|erb)?|"
    r"prep(?:\.|osition)?|conj(?:\.|unction)?|pron(?:\.|oun)?|interj(?:\.|ection)?|"
    r"art(?:icle)?|det(?:erminer)?|mod(?:al)?|num(?:ber)?|ord(?:inal)?|"
    r"phr\s*v|phrasal\s*verb|idiom|phrase|"
    r"n[,\/]\s*v|v[,\/]\s*n|noun[,\/]\s*verb|verb[,\/]\s*noun|"
    r"prep[,\/]\s*adv|adv[,\/]\s*prep)\)\s*",
    re.IGNORECASE,
)

# Characteristic non-ASCII IPA characters used to distinguish /.../ transcriptions from normal slashes like "and/or"
_TTS_IPA_CHARS = set("ˈˌɑɒæɛɪʊʌəɜɔðθʃʒŋɡɹɾɫɐɚɝːˑʔɤɨʉɯɵɲɬɮʋɣχʁ")
_SAFE_IPA_REGEX = re.compile(r"^[a-zA-Zˈˌɑɒæɛɪʊʌəɜɔðθʃʒŋɡɹɾɫɐɚɝːˑʔɤɨʉɯɵɲɬɮʋɣχʁ().\s-]+$")


def sanitize_server_ipa(raw_ipa: str | None) -> str | None:
    """Validate & strip slashes from a server-sourced IPA string before SSML <phoneme>.

    Strict whitelist prevents XML/SSML injection even if DB data is malformed.
    """
    if not raw_ipa or not isinstance(raw_ipa, str):
        return None
    s = raw_ipa.strip().strip("/[]").strip()
    if not s or len(s) > 64:
        return None
    # Strip optional linking (r) marker for Azure IPA phoneme compatibility
    s = s.replace("(r)", "").strip()
    if not s or not _SAFE_IPA_REGEX.match(s):
        return None
    return s


def build_tts_cache_input(cleaned: str, rate: str, pitch: str, resolved_ipa: str | None = None) -> str:
    """Build deterministic cache key payload.

    Preserves legacy `{cleaned}_{rate}_{pitch}` when no IPA override is active so
    existing production audio cache remains 100% valid; switches to
    `{cleaned}|{safe_ipa}|{rate}|{pitch}` when a server-resolved IPA is applied.
    """
    safe_ipa = sanitize_server_ipa(resolved_ipa)
    if safe_ipa:
        return f"{cleaned}|{safe_ipa}|{rate}|{pitch}"
    return f"{cleaned}_{rate}_{pitch}"


def clean_text_for_tts(text: str) -> str:
    """Strip POS tags like (n)/(v)/(noun)/(verb) so Azure never reads them aloud."""
    if not text:
        return ""
    # Replace HTML line breaks so <br> is never read aloud as "br"
    t = re.sub(r"<br\s*/?>", " ", text, flags=re.IGNORECASE)
    # Normalize smart quotes & apostrophes: ‘ ’ -> ' and “ ” -> "
    t = t.replace("‘", "'").replace("’", "'").replace("“", '"').replace("”", '"')
    # Strip Chinese Hanzi characters & CJK symbols from TTS text
    t = re.sub(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]", "", t)
    # Strip POS tags
    t = POS_TAG_PATTERN.sub(" ", t)
    # Expand dictionary abbreviations so Azure reads full words (never bare "so": real word)
    t = re.sub(r"\bs\.o\.?", "someone", t, flags=re.IGNORECASE)
    t = re.sub(r"\bs\.t\.?", "something", t, flags=re.IGNORECASE)
    t = re.sub(r"\bsth\b\.?", "something", t, flags=re.IGNORECASE)
    t = re.sub(r"\bsb\b\.?", "somebody", t, flags=re.IGNORECASE)
    # Strip slash-enclosed IPA /.../ only when inside contains characteristic IPA symbols (preserves "and/or", "input/output")
    t = re.sub(
        r"/([^/\n]+)/",
        lambda m: " " if any(ch in _TTS_IPA_CHARS for ch in m.group(1)) else m.group(0),
        t,
    )
    # Catch-all như frontend: ngoặc còn sót (vd "(informal)") cũng không được đọc
    t = re.sub(r"\([^)]*\)", " ", t)
    t = re.sub(r"\[[^\]]*\]", " ", t)
    # Strip unclosed parentheses and brackets at end of string: e.g. "abandon (v", "adapt [adj"
    t = re.sub(r"\s*\([a-zA-Z0-9\s.,\-_/]*$", "", t)
    t = re.sub(r"\s*\[[a-zA-Z0-9\s.,\-_/]*$", "", t)
    # Strip hyphen/colon/comma POS suffixes: e.g. "abandon - v", "abandon, n.", "adapt: v"
    t = re.sub(r"\s*[-:,/]\s*(?:n|v|adj|adv|prep|conj|pron|phr\s*v|idiom)\.?\s*$", "", t, flags=re.IGNORECASE)
    # Strip study symbols like ~
    t = t.replace("~", "")
    t = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F]", "", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t

def normalize_text_for_cache(text: str) -> str:
    if not text:
        return ""
    # Normalize smart quotes & apostrophes: ‘ ’ -> ' and “ ” -> "
    t = text.replace("‘", "'").replace("’", "'").replace("“", '"').replace("”", '"')
    # Strip POS tags so legacy key path also avoids double billing
    t = POS_TAG_PATTERN.sub(" ", t)
    # Collapse multiple whitespaces/newlines into a single space
    t = re.sub(r"\s+", " ", t).strip()
    return t.lower()

def normalize_for_cache(text: str, voice: str, key_hash: str = "") -> str:
    t = normalize_text_for_cache(text)
    base = f"{voice}:{t}"
    if key_hash:
        base = f"{voice}:{t}:{key_hash}"
    return hashlib.md5(base.encode("utf-8")).hexdigest()
# ponytail: lower+collapse, upgrade khi cần rate/pitch trong key

def get_audio_cache_key(text: str, voice: str) -> str:
    """Chuẩn hóa tạo mã băm MD5 đồng nhất 100% giữa TTSService và RenderQueue."""
    return normalize_for_cache(text, voice)

def get_legacy_audio_cache_key(text: str, voice: str) -> str:
    """Mã băm ngược cũ ({normalized}_{voice}) dùng làm fallback đọc file cũ nếu có."""
    normalized = normalize_text_for_cache(text)
    raw = f"{normalized}_{voice}"
    return hashlib.md5(raw.encode("utf-8")).hexdigest()

# Shared in-flight deduplication across all instances (including custom key requests)
_SHARED_ACTIVE_TASKS: dict[str, asyncio.Task] = {}

# Shared per-event-loop semaphore for prefetch concurrency control (Ticket 05)
_shared_prefetch_semaphores: dict["asyncio.AbstractEventLoop", asyncio.Semaphore] = {}

# ContextVar observer notified right before outbound Azure HTTP dispatch (Ticket 05)
_tts_dispatch_observer: ContextVar[Callable[[str], None] | None] = ContextVar(
    "_tts_dispatch_observer", default=None
)
_tts_prefetch_refund_ctx: ContextVar[Any] = ContextVar(
    "_tts_prefetch_refund_ctx", default=None
)


class PrefetchBudgetTracker:
    """Coordinates reserved synthesis slots between queued prefetch_words and interactive /api/tts Play."""

    def __init__(self, actor_key: str, reserved_keys: set[str], refund_fn: Callable[[int], int]):
        self.actor_key = actor_key
        self.reserved_keys: set[str] = set(reserved_keys)
        self.refund_fn = refund_fn
        self.lock = threading.Lock()
        self.dispatched_keys: set[str] = set()
        self.refunded_keys: set[str] = set()
        self.claimed_keys: set[str] = set()

    def mark_dispatched(self, ck: str) -> None:
        with self.lock:
            self.dispatched_keys.add(ck)
        _remove_reserved_ref(self.actor_key, ck, self)

    def refund_once(self, ck: str, *, allow_claimed: bool = False) -> int:
        do_refund = False
        with self.lock:
            if ck in self.reserved_keys and ck not in self.refunded_keys and ck not in self.dispatched_keys:
                if allow_claimed or ck not in self.claimed_keys:
                    self.refunded_keys.add(ck)
                    do_refund = True
        if do_refund:
            _remove_reserved_ref(self.actor_key, ck, self)
            return self.refund_fn(1)
        return 0

    def try_claim(self, ck: str) -> bool:
        with self.lock:
            if (
                ck not in self.reserved_keys
                or ck in self.dispatched_keys
                or ck in self.refunded_keys
                or ck in self.claimed_keys
            ):
                return False
            self.claimed_keys.add(ck)
            return True

    def refund_remaining_unspent(self) -> int:
        with self.lock:
            unspent = self.reserved_keys - self.dispatched_keys - self.refunded_keys - self.claimed_keys
            if not unspent:
                return 0
            self.refunded_keys.update(unspent)
            n = len(unspent)
        return self.refund_fn(n)


_PREFETCH_RESERVED_LOCK = threading.Lock()
_PREFETCH_RESERVED_REFS: dict[tuple[str, str], list[PrefetchBudgetTracker]] = {}


def register_prefetch_reservations(tracker: PrefetchBudgetTracker) -> None:
    if not tracker.reserved_keys:
        return
    with _PREFETCH_RESERVED_LOCK:
        for ck in tracker.reserved_keys:
            _PREFETCH_RESERVED_REFS.setdefault((tracker.actor_key, ck), []).append(tracker)


def unregister_prefetch_reservations(tracker: PrefetchBudgetTracker) -> None:
    if not tracker.reserved_keys:
        return
    with _PREFETCH_RESERVED_LOCK:
        for ck in tracker.reserved_keys:
            ref_key = (tracker.actor_key, ck)
            entries = _PREFETCH_RESERVED_REFS.get(ref_key)
            if entries:
                try:
                    entries.remove(tracker)
                except ValueError:
                    pass
                if not entries:
                    _PREFETCH_RESERVED_REFS.pop(ref_key, None)


def _remove_reserved_ref(actor_key: str, ck: str, tracker: PrefetchBudgetTracker) -> None:
    ref_key = (actor_key, ck)
    with _PREFETCH_RESERVED_LOCK:
        entries = _PREFETCH_RESERVED_REFS.get(ref_key)
        if entries:
            try:
                entries.remove(tracker)
            except ValueError:
                pass
            if not entries:
                _PREFETCH_RESERVED_REFS.pop(ref_key, None)


def claim_prefetch_reservation(actor_key: str, synth_key: str) -> PrefetchBudgetTracker | None:
    ref_key = (actor_key, synth_key)
    with _PREFETCH_RESERVED_LOCK:
        entries = _PREFETCH_RESERVED_REFS.get(ref_key)
        if not entries:
            return None
        while entries:
            tracker = entries.pop(0)
            if not entries:
                _PREFETCH_RESERVED_REFS.pop(ref_key, None)
            if tracker.try_claim(synth_key):
                return tracker
        _PREFETCH_RESERVED_REFS.pop(ref_key, None)
        return None


def get_shared_prefetch_semaphore() -> asyncio.Semaphore:
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.Semaphore(2)
    sem = _shared_prefetch_semaphores.get(loop)
    if sem is None:
        for dead_loop in [lp for lp in _shared_prefetch_semaphores if lp.is_closed()]:
            _shared_prefetch_semaphores.pop(dead_loop, None)
        sem = asyncio.Semaphore(2)
        _shared_prefetch_semaphores[loop] = sem
    return sem

# Shared httpx client tái dùng connection pool/TLS cho mọi call Azure (ponytail: 1 client
# thay vì mở mới mỗi request; đóng ở lifespan shutdown, tự mở lại nếu đã close).
# Key theo event loop vì pytest-asyncio mỗi test một loop (client pool gắn với loop tạo ra nó).
_shared_http_clients: dict["asyncio.AbstractEventLoop", httpx.AsyncClient] = {}
_HTTP_LIMITS = httpx.Limits(max_connections=50, max_keepalive_connections=20, keepalive_expiry=60.0)
_HTTP_TIMEOUT = httpx.Timeout(15.0, connect=5.0)

def get_shared_http_client() -> httpx.AsyncClient:
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return httpx.AsyncClient(limits=_HTTP_LIMITS, timeout=_HTTP_TIMEOUT)
    client = _shared_http_clients.get(loop)
    if client is None or client.is_closed:
        for dead_loop, dead_client in list(_shared_http_clients.items()):
            if dead_loop.is_closed() or dead_client.is_closed:
                del _shared_http_clients[dead_loop]
        client = httpx.AsyncClient(limits=_HTTP_LIMITS, timeout=_HTTP_TIMEOUT)
        _shared_http_clients[loop] = client
    return client

async def aclose_shared_http_client() -> None:
    while _shared_http_clients:
        _, client = _shared_http_clients.popitem()
        try:
            await client.aclose()
        except Exception:
            pass

def atomic_write_bytes(path: Path, data: bytes) -> None:
    """
    Ghi file nguyên tử: ghi vào <name>.<pid>.<uuid>.tmp rồi os.replace() sang tên thật.
    Tránh để lại file .mp3 cụt và tránh race condition giữa các tiến trình/worker đồng thời.
    """
    tmp = path.parent / f"{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
    tmp.write_bytes(data)
    os.replace(tmp, path)

class TTSService:
    def __init__(
        self,
        speech_key: str | None = None,
        speech_region: str | None = None,
        cache_dir: Path | None = None,
    ):
        self.speech_key = speech_key or config.SPEECH_KEY
        self.speech_region = validate_speech_region(speech_region or config.SPEECH_REGION)
        self.cache_dir = Path(cache_dir or config.AUDIO_CACHE_DIR)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        import hashlib as _hl
        _server_key = (config.SPEECH_KEY or "").strip()
        _mine = (self.speech_key or "").strip()
        self._key_hash = "" if (not _mine or _mine == _server_key) else _hl.sha256(_mine.encode()).hexdigest()[:12]
        # Tracking dictionary to prevent duplicate concurrent requests to Azure
        self._active_tasks: dict[str, asyncio.Task] = _SHARED_ACTIVE_TASKS

    def get_cached_file(
        self,
        text: str,
        voice: str = "en-GB-SoniaNeural",
        rate: str = "0%",
        pitch: str = "0%",
        resolved_ipa: str | None = None,
    ) -> Path | None:
        clean_voice, clean_rate, clean_pitch = validate_ssml_params(voice, rate, pitch, allow_custom_key=bool(self._key_hash))
        cleaned = clean_text_for_tts(text)
        if not cleaned:
            return None
        # Pre-strip POS BEFORE appending rate/pitch: "abandon (v)_0%_0%" would
        # otherwise leave a stray space ("abandon _0%_0%") and fork the key.
        key_payload = build_tts_cache_input(cleaned, clean_rate, clean_pitch, resolved_ipa)
        cache_key = normalize_for_cache(key_payload, clean_voice, self._key_hash)
        cache_file = self.cache_dir / f"{cache_key}.mp3"
        if cache_file.exists():
            return cache_file
        return None

    async def synthesize_speech(
        self,
        text: str,
        voice: str = "en-GB-SoniaNeural",
        rate: str = "0%",
        pitch: str = "0%",
        resolved_ipa: str | None = None,
    ) -> tuple[bytes, bool]:
        """
        Synthesizes speech using Azure Speech REST API.
        Returns a tuple of (audio_bytes, is_from_cache).
        Cache file được giữ vĩnh viễn, không có TTL.
        """
        voice, rate, pitch = validate_ssml_params(voice, rate, pitch, allow_custom_key=bool(self._key_hash))
        cleaned = clean_text_for_tts(text)
        if not cleaned:
            raise ValueError("Văn bản phát âm không hợp lệ hoặc chỉ chứa ký hiệu loại từ.")
        safe_ipa = sanitize_server_ipa(resolved_ipa)
        key_payload = build_tts_cache_input(cleaned, rate, pitch, safe_ipa)
        cache_key = normalize_for_cache(key_payload, voice, self._key_hash)
        cache_file = self.cache_dir / f"{cache_key}.mp3"

        if await asyncio.to_thread(cache_file.exists):
            return await asyncio.to_thread(cache_file.read_bytes), True

        # In-flight deduplication: check active task after disk miss; fallback to disk if task fails after file appeared
        if cache_key in self._active_tasks:
            try:
                audio_bytes = await self._active_tasks[cache_key]
                return audio_bytes, True
            except Exception:
                if await asyncio.to_thread(cache_file.exists):
                    return await asyncio.to_thread(cache_file.read_bytes), True
                raise

        if not self.speech_key:
            raise ValueError("Azure Speech Key is not configured.")

        async def _fetch_from_azure() -> bytes:
            escaped_text = html.escape(cleaned)
            parts = voice.split("-")
            xml_lang = f"{parts[0]}-{parts[1]}" if len(parts) >= 2 and parts[0] and parts[1] else "en-US"
            inner_content = (
                f"<phoneme alphabet='ipa' ph='{html.escape(safe_ipa, quote=True)}'>{escaped_text}</phoneme>"
                if safe_ipa and " " not in cleaned
                else escaped_text
            )
            xml_gender = _infer_voice_gender(voice)
            ssml = (
                f"<speak version='1.0' xml:lang='{xml_lang}'>"
                f"<voice xml:lang='{xml_lang}' xml:gender='{xml_gender}' name='{voice}'>"
                f"<prosody rate='{rate}' pitch='{pitch}'>{inner_content}</prosody>"
                f"</voice>"
                f"</speak>"
            )

            url = f"https://{self.speech_region}.tts.speech.microsoft.com/cognitiveservices/v1"
            headers = {
                "Ocp-Apim-Subscription-Key": self.speech_key,
                "Content-Type": "application/ssml+xml",
                "X-Microsoft-OutputFormat": "audio-16khz-128kbitrate-mono-mp3",
                "User-Agent": "QuizletJennyApp",
            }

            client = get_shared_http_client()
            observer = _tts_dispatch_observer.get()
            if observer is not None:
                observer(cache_key)
            response = await client.post(url, headers=headers, content=ssml.encode("utf-8"))
            if response.status_code != 200:
                raise RuntimeError(
                    f"Azure Speech Error ({response.status_code}): {response.text}"
                )

            data = response.content
            # Save to disk cache atomically under 1GiB admission lock (if full, still return bytes)
            await asyncio.to_thread(admit_and_write_audio, self.cache_dir, cache_key, data)
            return data

        task = asyncio.create_task(_fetch_from_azure())
        self._active_tasks[cache_key] = task
        try:
            audio_bytes = await task
            return audio_bytes, False
        finally:
            self._active_tasks.pop(cache_key, None)


    async def prefetch_words(
        self,
        words: list[str],
        voice: str = "en-GB-SoniaNeural",
        rate: str = "0%",
        pitch: str = "0%",
    ) -> dict:
        """
        Asynchronously prefetches audio for a list of words with concurrency control
        to avoid Azure 429 Too Many Requests rate limits.
        """
        semaphore = get_shared_prefetch_semaphore()  # Shared max 2 concurrent Azure requests per event loop
        synthesized_count = 0
        cached_count = 0
        errors = []
        refund_ctx = _tts_prefetch_refund_ctx.get()
        tracker = refund_ctx if isinstance(refund_ctx, PrefetchBudgetTracker) else None

        prev_observer = _tts_dispatch_observer.get()

        def _on_dispatch(ck: str) -> None:
            if tracker is not None:
                tracker.mark_dispatched(ck)
            if prev_observer is not None:
                prev_observer(ck)

        def _refund_once(ck: str) -> None:
            if tracker is not None:
                tracker.refund_once(ck, allow_claimed=False)

        full, full_stats = await asyncio.to_thread(is_audio_cache_full, self.cache_dir, 64 * 1024)
        if full:
            await asyncio.to_thread(maybe_trigger_audio_cache_alert, self.cache_dir, "full", full_stats)
            if tracker is not None:
                tracker.refund_remaining_unspent()
            return {
                "total": len(words),
                "cached": cached_count,
                "synthesized": 0,
                "errors": 0,
                "cache_full": True,
            }

        async def _process_word(w: str):
            nonlocal synthesized_count, cached_count
            clean = clean_text_for_tts(w)
            if not clean:
                return
            ck: str | None = None
            try:
                clean_voice, clean_rate, clean_pitch = validate_ssml_params(
                    voice, rate, pitch, allow_custom_key=bool(self._key_hash)
                )
                ck = normalize_for_cache(f"{clean}_{clean_rate}_{clean_pitch}", clean_voice, self._key_hash)
            except Exception as err:
                if ck is not None:
                    _refund_once(ck)
                errors.append({"word": clean, "error": str(err)})
                return

            async with semaphore:
                tok = _tts_dispatch_observer.set(_on_dispatch)
                try:
                    cached_hit = await asyncio.to_thread(
                        lambda: self.get_cached_file(clean, voice=voice, rate=rate, pitch=pitch)
                    )
                    if not cached_hit:
                        now_full, now_stats = await asyncio.to_thread(is_audio_cache_full, self.cache_dir, 64 * 1024)
                        if now_full:
                            await asyncio.to_thread(maybe_trigger_audio_cache_alert, self.cache_dir, "full", now_stats)
                            _refund_once(ck)
                            return
                    _, is_cached = await self.synthesize_speech(
                        clean, voice=voice, rate=rate, pitch=pitch
                    )
                    if is_cached:
                        cached_count += 1
                        _refund_once(ck)
                    else:
                        synthesized_count += 1
                        # Polite small pause between outbound Azure API requests
                        await asyncio.sleep(0.08)
                except Exception as err:
                    _refund_once(ck)
                    errors.append({"word": clean, "error": str(err)})
                finally:
                    _tts_dispatch_observer.reset(tok)

        tasks = [_process_word(w) for w in words]
        try:
            await asyncio.gather(*tasks)
        finally:
            if tracker is not None:
                tracker.refund_remaining_unspent()

        return {
            "total": len(words),
            "cached": cached_count,
            "synthesized": synthesized_count,
            "errors": len(errors),
        }

