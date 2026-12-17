import logging
import os
import re
import time

import config

from services.tts_service import get_shared_http_client

logger = logging.getLogger(__name__)

class LLMRouter:
    def __init__(self, groq_keys: list[str] | None = None):
        if groq_keys is not None:
            self._keys = [k.strip() for k in groq_keys if k.strip()]
        else:
            raw_keys = getattr(config, "GROQ_API_KEYS_RAW", "") or os.getenv("GROQ_API_KEYS", "")
            if raw_keys:
                self._keys = [k.strip() for k in raw_keys.split(",") if k.strip()]
            elif getattr(config, "GROQ_API_KEY", ""):
                self._keys = [config.GROQ_API_KEY.strip()]
            else:
                self._keys = []

        self._current_index = 0
        self._cooldowns: dict[str, float] = {}

    def get_next_groq_key(self) -> str | None:
        if not self._keys:
            return None
        now = time.time()
        # Find first non-cooldown key starting from current_index
        for _ in range(len(self._keys)):
            key = self._keys[self._current_index]
            self._current_index = (self._current_index + 1) % len(self._keys)
            cooldown_until = self._cooldowns.get(key, 0)
            if now >= cooldown_until:
                return key
        # If all keys are in cooldown, return the one with earliest cooldown expiry
        return min(self._keys, key=lambda k: self._cooldowns.get(k, 0))

    def mark_key_cooldown(self, key: str, cooldown_seconds: int = 60):
        if key:
            self._cooldowns[key] = time.time() + cooldown_seconds
            key_index = self._keys.index(key) if key in self._keys else -1
            logger.warning(f"Groq API key at index {key_index} put on cooldown for {cooldown_seconds}s")

    async def translate_text(
        self,
        text: str,
        source_lang: str = "en",
        target_lang: str = "vi",
        custom_key: str | None = None
    ) -> str:
        clean_text = (text or "").strip()
        if not clean_text:
            return ""

        # 1. Try Groq Translation first if key is available
        active_key = custom_key or self.get_next_groq_key()
        if active_key:
            try:
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {active_key}",
                }
                messages = [
                    {
                        "role": "system",
                        "content": (
                            "You are a professional translator. Translate the given English sentence into natural, accurate Vietnamese. "
                            "Output ONLY the translated Vietnamese sentence without notes, quotes, or markdown."
                        ),
                    },
                    {"role": "user", "content": clean_text},
                ]
                payload = {
                    "model": getattr(config, "GROQ_MODEL", "qwen/qwen3.8-27b"),
                    "messages": messages,
                    "temperature": 0.1,
                    "max_tokens": 150,
                }
                groq_base = getattr(config, "GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
                resp = await get_shared_http_client().post(f"{groq_base}/chat/completions", headers=headers, json=payload, timeout=8.0)
                if resp.status_code == 200:
                    content = resp.json()["choices"][0]["message"]["content"].strip()
                    # Strip outer quotes if any
                    content = re.sub(r'^["\']|["\']$', '', content).strip()
                    if content:
                        return content
                elif resp.status_code == 429:
                    self.mark_key_cooldown(active_key, cooldown_seconds=60)
            except Exception as e:
                logger.warning(f"Groq translation error: {e}")

        # 2. Fallback to Google Translate public endpoint (0đ, high availability, <150ms)
        try:
            url = "https://translate.googleapis.com/translate_a/single"
            params = {
                "client": "gtx",
                "sl": source_lang,
                "tl": target_lang,
                "dt": "t",
                "q": clean_text,
            }
            gtx_headers = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
            }
            resp = await get_shared_http_client().get(url, params=params, headers=gtx_headers, timeout=6.0)
            if resp.status_code == 200:
                data = resp.json()
                # data format: [[["bản dịch", "bản gốc", null, null, 10]], ...]
                if data and isinstance(data, list) and len(data) > 0 and isinstance(data[0], list):
                    parts = [seg[0] for seg in data[0] if seg and len(seg) > 0 and seg[0]]
                    translated = "".join(parts).strip()
                    if translated:
                        return translated
        except Exception as e:
            logger.warning(f"Google translate fallback error: {e}")

        return clean_text

    async def generate_chat_completion(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 450,
    ) -> str | None:
        """
        Failover cascade:
        1. Groq (qwen/qwen3.8-27b, openai/gpt-oss-120b)
        2. Ollama Cloud (gpt-oss:120b, gemma4:31b)
        3. OpenRouter (dots-studio/dots-3-note-preview:free)
        """
        # --- Provider 1: Groq ---
        default_groq_models = [
            getattr(config, "GROQ_MODEL", "qwen/qwen3.8-27b"),
            "openai/gpt-oss-120b",
            "openai/gpt-oss-20b",
        ]
        groq_models = [model] if model else list(dict.fromkeys(m for m in default_groq_models if m))
        groq_base = getattr(config, "GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
        
        # Try available Groq keys
        tried_keys = set()
        for _ in range(max(1, len(self._keys))):
            key = self.get_next_groq_key()
            if not key or key in tried_keys:
                break
            tried_keys.add(key)
            
            rate_limited_models = 0
            for g_model in groq_models:
                if not g_model:
                    continue
                try:
                    headers = {
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {key}",
                    }
                    payload = {
                        "model": g_model,
                        "messages": messages,
                        "temperature": temperature,
                        "max_tokens": max_tokens,
                    }
                    resp = await get_shared_http_client().post(f"{groq_base}/chat/completions", headers=headers, json=payload, timeout=25.0)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
                        if content:
                            return content
                    elif resp.status_code == 429:
                        rate_limited_models += 1
                        continue  # Groq rate-limits per model; try next model before key cooldown
                except Exception as e:
                    logger.warning(f"Groq generation failed ({g_model}): {e}")
            if rate_limited_models and rate_limited_models == len(groq_models):
                self.mark_key_cooldown(key, cooldown_seconds=60)

        # --- Provider 2: Ollama Cloud ---
        ollama_key = getattr(config, "OLLAMA_API_KEY", "") or os.getenv("OLLAMA_API_KEY", "")
        ollama_base = getattr(config, "OLLAMA_BASE_URL", "https://ollama.com/v1").rstrip("/")
        if ollama_key:
            ollama_models = ["gpt-oss:120b", "gemma4:31b"]
            for o_model in ollama_models:
                try:
                    headers = {
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {ollama_key}",
                    }
                    payload = {
                        "model": o_model,
                        "messages": messages,
                        "temperature": temperature,
                        "max_tokens": max_tokens,
                    }
                    resp = await get_shared_http_client().post(f"{ollama_base}/chat/completions", headers=headers, json=payload, timeout=15.0)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
                        if content:
                            return content
                except Exception as e:
                    logger.warning(f"Ollama Cloud generation failed ({o_model}): {e}")

        # --- Provider 3: OpenRouter ---
        openrouter_key = getattr(config, "OPENROUTER_API_KEY", "") or os.getenv("OPENROUTER_API_KEY", "")
        openrouter_base = getattr(config, "OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
        if openrouter_key:
            openrouter_models = [
                "google/gemma-4-26b-a4b-it:free",
                "z-ai/glm-5.3:free",
                "nvidia/nemotron-3.5-lightning:free",
            ]
            for or_model in openrouter_models:
                try:
                    headers = {
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {openrouter_key}",
                    }
                    payload = {
                        "model": or_model,
                        "messages": messages,
                        "temperature": temperature,
                        "max_tokens": max_tokens,
                    }
                    resp = await get_shared_http_client().post(f"{openrouter_base}/chat/completions", headers=headers, json=payload, timeout=25.0)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
                        if content:
                            return content
                except Exception as e:
                    logger.warning(f"OpenRouter generation failed ({or_model}): {e}")

        return None

llm_router = LLMRouter()
