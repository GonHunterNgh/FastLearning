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

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "REDACTED_GROQ_KEY")
GROQ_BASE_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b")

AUDIO_CACHE_DIR = Path(os.getenv("AUDIO_CACHE_DIR", str(base_dir / "cache" / "audio")))
AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
