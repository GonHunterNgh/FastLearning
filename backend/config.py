import logging
import math
import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

_config_logger = logging.getLogger("config")


def _env_int(name: str, default: int, *, min_val: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return max(min_val, int(str(raw).strip()))
    except ValueError:
        _config_logger.warning("Invalid integer env %s=%r; falling back to %s", name, raw, default)
        return default


def _env_float(name: str, default: float, *, min_val: float = 0.1, max_val: float = 0.99) -> float:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        parsed = float(str(raw).strip())
        if not math.isfinite(parsed):
            raise ValueError("non-finite")
        return min(max_val, max(min_val, parsed))
    except ValueError:
        _config_logger.warning("Invalid float env %s=%r; falling back to %s", name, raw, default)
        return default


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    return str(raw).strip().lower() in ("true", "1", "yes", "on")

# Load .env file from backend directory or project root
base_dir = Path(__file__).resolve().parent
env_path = base_dir / ".env"
load_dotenv(dotenv_path=env_path)

SPEECH_KEY = os.getenv("SPEECH_KEY", "")
SPEECH_REGION = os.getenv("SPEECH_REGION", "southeastasia")
SPEECH_VOICE = os.getenv("SPEECH_VOICE", "en-GB-SoniaNeural")

OPENCODE_ZEN_BASE_URL = os.getenv("OPENCODE_ZEN_BASE_URL", "https://opencode.ai/zen/v1")
OPENCODE_API_KEY = os.getenv("OPENCODE_API_KEY", "")

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
GROQ_API_KEYS_RAW = os.getenv("GROQ_API_KEYS", "")
GROQ_BASE_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b")
# Model riêng cho batch-fill-examples: model không-thinking có trần tokens/phút
# free cao hơn hẳn (llama-3.3-70b-versatile: 12.000 TPM so với 8.000 TPM của
# qwen thinking, lại không tốn token cho phần suy luận). Các luồng AI khác
# (enrich, suggest, sense-examples) vẫn dùng GROQ_MODEL như cũ.
GROQ_BATCH_MODEL = os.getenv("GROQ_BATCH_MODEL", "llama-3.3-70b-versatile")

OLLAMA_API_KEY = os.getenv("OLLAMA_API_KEY", "")
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "https://ollama.com/v1")

OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
OPENROUTER_BASE_URL = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")

is_production = bool(os.getenv("RENDER") or os.getenv("ENVIRONMENT") == "production")
INVITE_CODE = os.getenv("INVITE_CODE", "")

cache_env = os.getenv("AUDIO_CACHE_DIR", "")
if cache_env:
    raw_path = Path(cache_env)
    if raw_path.is_absolute():
        AUDIO_CACHE_DIR = raw_path
    else:
        # If relative, anchor to project root (base_dir.parent) if present, else base_dir
        if (base_dir.parent / raw_path).exists() or (base_dir.parent / "cache").exists():
            AUDIO_CACHE_DIR = (base_dir.parent / raw_path).resolve()
        else:
            AUDIO_CACHE_DIR = (base_dir / raw_path).resolve()
else:
    AUDIO_CACHE_DIR = (base_dir.parent / "cache" / "audio").resolve()
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)

# Trần dung lượng audio cache trên đĩa (mặc định 1 GiB, không tự xóa file cũ)
AUDIO_CACHE_MAX_BYTES = _env_int("AUDIO_CACHE_MAX_BYTES", 1024 * 1024 * 1024, min_val=1)
AUDIO_CACHE_WARN_RATIO = _env_float("AUDIO_CACHE_WARN_RATIO", 0.85, min_val=0.1, max_val=0.99)
AUDIO_CACHE_ALERT_COOLDOWN_SECONDS = _env_int("AUDIO_CACHE_ALERT_COOLDOWN_SECONDS", 6 * 3600, min_val=60)
AUDIO_CACHE_ALERT_FAILURE_BACKOFF_SECONDS = _env_int("AUDIO_CACHE_ALERT_FAILURE_BACKOFF_SECONDS", 300, min_val=30)

# Zero-CPU Audio Serving qua Nginx X-Accel-Redirect (Phase 4)
ENABLE_X_ACCEL_REDIRECT = os.getenv("ENABLE_X_ACCEL_REDIRECT", "false").lower() in ("true", "1", "yes")
X_ACCEL_PREFIX = os.getenv("X_ACCEL_PREFIX", "/internal-cache/audio")

# Server-side Kokoro-82M TTS Microservice (chạy trên VPS ARM64/x86_64: 0đ Azure, 0 RAM/CPU client)
KOKORO_TTS_URL = os.getenv("KOKORO_TTS_URL", "").strip().rstrip("/")
KOKORO_TTS_TIMEOUT_SECONDS = _env_float("KOKORO_TTS_TIMEOUT_SECONDS", 15.0, min_val=1.0, max_val=60.0)
KOKORO_DEFAULT_VOICE = os.getenv("KOKORO_DEFAULT_VOICE", "af_bella").strip() or "af_bella"

# Built-in Vocabulary Library feature flag
LIBRARY_ENABLED = _env_bool("LIBRARY_ENABLED", True)

# VAPID Keys for Web Push Notifications (PWA iOS/Android/Desktop)
# Public key được client dùng để subscribe nên không bí mật; private key
# BẮT BUỘC qua env, không default trong source (từng lộ trên git).
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "BG5taCzeV2UBWJrMiLH-chdI-cbzfT2paQjZXLY0LTuHC_7n2gE0xmdneww54h5ApqFFG8R8RqR_2bM95t6l1q4")
VAPID_PRIVATE_KEY_B64 = os.getenv("VAPID_PRIVATE_KEY_B64", "")
VAPID_CLAIMS_SUB = os.getenv("VAPID_CLAIMS_SUB", "mailto:admin@quizfast.app")

# Google OAuth 2.0 / Google Identity Services (GIS)
GOOGLE_CLIENT_ID = os.getenv(
    "GOOGLE_CLIENT_ID",
    "325679722713-5lmimqfnrb4kfqdc51529ke9669h6ish.apps.googleusercontent.com"
).strip()
ADMIN_EMAIL = os.getenv("ADMIN_NOTIFICATION_EMAIL", "").strip().lower()

# JWT Secret Key for HMAC-SHA256 (minimum 32 bytes / 256 bits entropy)
_EPHEMERAL_DEV_JWT_SECRET = secrets.token_urlsafe(48)
JWT_SECRET = os.getenv("JWT_SECRET") or _EPHEMERAL_DEV_JWT_SECRET
if not os.getenv("JWT_SECRET") and (os.getenv("RENDER") or os.getenv("ENVIRONMENT") == "production"):
    raise RuntimeError(
        "JWT_SECRET chưa được cấu hình trên môi trường production. "
        "Hãy đặt biến môi trường JWT_SECRET (tối thiểu 32 bytes) rồi khởi động lại. "
        "(Local dev không có RENDER/ENVIRONMENT=production sẽ tự sinh khóa tạm thời trong RAM.)"
    )
if len(JWT_SECRET.encode("utf-8")) < 32:
    raise ValueError(
        f"JWT_SECRET phải có độ dài tối thiểu 32 bytes (256 bits) cho thuật toán HS256. "
        f"Độ dài hiện tại: {len(JWT_SECRET.encode('utf-8'))} bytes."
    )


