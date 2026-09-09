import hashlib
import html
from pathlib import Path
from typing import Tuple, Optional
import httpx

import config

def get_audio_cache_key(text: str, voice: str) -> str:
    normalized = text.strip().lower()
    raw = f"{normalized}_{voice}"
    return hashlib.md5(raw.encode("utf-8")).hexdigest()

class TTSService:
    def __init__(
        self,
        speech_key: Optional[str] = None,
        speech_region: Optional[str] = None,
        cache_dir: Optional[Path] = None,
    ):
        self.speech_key = speech_key or config.SPEECH_KEY
        self.speech_region = speech_region or config.SPEECH_REGION
        self.cache_dir = Path(cache_dir or config.AUDIO_CACHE_DIR)
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    async def synthesize_speech(
        self,
        text: str,
        voice: str = "en-US-JennyNeural",
        rate: str = "0%",
        pitch: str = "0%",
    ) -> Tuple[bytes, bool]:
        """
        Synthesizes speech using Azure Speech REST API.
        Returns a tuple of (audio_bytes, is_from_cache).
        """
        cache_key = get_audio_cache_key(f"{text}_{rate}_{pitch}", voice)
        cache_file = self.cache_dir / f"{cache_key}.mp3"

        if cache_file.exists():
            return cache_file.read_bytes(), True

        if not self.speech_key:
            raise ValueError("Azure Speech Key is not configured.")

        escaped_text = html.escape(text.strip())
        ssml = (
            f"<speak version='1.0' xml:lang='en-US'>"
            f"<voice xml:lang='en-US' xml:gender='Female' name='{voice}'>"
            f"<prosody rate='{rate}' pitch='{pitch}'>{escaped_text}</prosody>"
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

        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.post(url, headers=headers, content=ssml.encode("utf-8"))
            if response.status_code != 200:
                raise RuntimeError(
                    f"Azure Speech Error ({response.status_code}): {response.text}"
                )

            audio_bytes = response.content
            # Save to disk cache
            cache_file.write_bytes(audio_bytes)
            return audio_bytes, False
