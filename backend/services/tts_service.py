import hashlib
import html
import os
import time
import asyncio
from pathlib import Path
from typing import Tuple, Optional, List, Dict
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
        # Tracking dictionary to prevent duplicate concurrent requests to Azure
        self._active_tasks: Dict[str, asyncio.Task] = {}


    def clean_expired_cache(self, days: int = 15) -> int:
        """
        Deletes audio cache files that have not been accessed/modified in the last `days` days.
        Returns the count of deleted files.
        """
        now = time.time()
        max_age_seconds = days * 86400
        deleted_count = 0

        for f in self.cache_dir.glob("*.mp3"):
            try:
                mtime = f.stat().st_mtime
                if (now - mtime) > max_age_seconds:
                    f.unlink(missing_ok=True)
                    deleted_count += 1
            except Exception as e:
                print(f"Lỗi khi dọn dẹp file cache {f}: {e}")

        return deleted_count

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
        Refreshes cache file timestamp (mtime) on every access to enforce 15-day sliding TTL.
        """
        cache_key = get_audio_cache_key(f"{text}_{rate}_{pitch}", voice)
        cache_file = self.cache_dir / f"{cache_key}.mp3"

        if cache_file.exists():
            # Refresh modification time (sliding 15-day TTL)
            try:
                os.utime(cache_file, None)
            except Exception:
                pass
            return cache_file.read_bytes(), True

        # In-flight deduplication: if another coroutine is already fetching this exact audio, wait for it
        if cache_key in self._active_tasks:
            audio_bytes = await self._active_tasks[cache_key]
            return audio_bytes, True

        if not self.speech_key:
            raise ValueError("Azure Speech Key is not configured.")

        async def _fetch_from_azure() -> bytes:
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

                data = response.content
                # Save to disk cache
                cache_file.write_bytes(data)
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
        words: List[str],
        voice: str = "en-US-JennyNeural",
        rate: str = "0%",
        pitch: str = "0%",
    ) -> Dict:
        """
        Asynchronously prefetches audio for a list of words with concurrency control
        to avoid Azure 429 Too Many Requests rate limits.
        """
        semaphore = asyncio.Semaphore(2)  # Max 2 concurrent Azure requests
        synthesized_count = 0
        cached_count = 0
        errors = []

        async def _process_word(w: str):
            nonlocal synthesized_count, cached_count
            clean = w.strip()
            if not clean:
                return

            async with semaphore:
                try:
                    _, is_cached = await self.synthesize_speech(
                        clean, voice=voice, rate=rate, pitch=pitch
                    )
                    if is_cached:
                        cached_count += 1
                    else:
                        synthesized_count += 1
                        # Polite small pause between outbound Azure API requests
                        await asyncio.sleep(0.08)
                except Exception as err:
                    errors.append({"word": clean, "error": str(err)})

        tasks = [_process_word(w) for w in words]
        await asyncio.gather(*tasks)

        return {
            "total": len(words),
            "cached": cached_count,
            "synthesized": synthesized_count,
            "errors": len(errors),
        }

