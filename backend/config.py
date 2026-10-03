import os
from pathlib import Path
from dotenv import load_dotenv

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

OLLAMA_API_KEY = os.getenv("OLLAMA_API_KEY", "")
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "https://ollama.com/v1")

OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
OPENROUTER_BASE_URL = os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")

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

# VAPID Keys for Web Push Notifications (PWA iOS/Android/Desktop)
VAPID_PUBLIC_KEY = os.getenv("VAPID_PUBLIC_KEY", "BG5taCzeV2UBWJrMiLH-chdI-cbzfT2paQjZXLY0LTuHC_7n2gE0xmdneww54h5ApqFFG8R8RqR_2bM95t6l1q4")
VAPID_PRIVATE_KEY_B64 = os.getenv("VAPID_PRIVATE_KEY_B64", "LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tCk1JR0hBZ0VBTUJNR0J5cUdTTTQ5QWdFR0NDcUdTTTQ5QXdFSEJHMHdhd0lCQVFRZ2htSGExb1B4eFhQSVVlSUkKaE1JeXpwRktNb3pvVTZKUE9OYzJOczdKN2RtaFJBTkNBQVJ1YldnczNsZGxBVmlheklpeC9uSVhTUG5HODMwOQpxV2tJMlZ5Mk5DMDdod3YrNTlvQk5NWm5aM3NNT2VJZVFLYWhSUnZFZkVha2Y5bXpQZWJlcGRhdQotLS0tLUVORCBQUklWQVRFIEtFWS0tLS0tCg==")
VAPID_CLAIMS_SUB = os.getenv("VAPID_CLAIMS_SUB", "mailto:admin@quizfast.app")

