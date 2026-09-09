import json
import re
from typing import List, Dict, Any, Optional
import httpx

import config

def parse_ai_json_response(raw_text: str) -> List[Dict[str, str]]:
    cleaned = raw_text.strip()
    # Remove markdown code blocks if present
    code_block_match = re.search(r"```(?:json)?\s*(.*?)\s*```", cleaned, re.DOTALL)
    if code_block_match:
        cleaned = code_block_match.group(1).strip()

    # Extract bracketed JSON array if wrapped in conversational text
    array_match = re.search(r"\[\s*\{.*\}\s*\]", cleaned, re.DOTALL)
    if array_match:
        cleaned = array_match.group(0).strip()

    try:
        data = json.loads(cleaned)
    except Exception as e:
        raise ValueError(f"Không thể đọc định dạng JSON từ AI: {e}. Raw: {raw_text[:200]}")

    if not isinstance(data, list):
        data = [data]

    results = []
    for item in data:
        if isinstance(item, dict):
            term = str(item.get("term") or item.get("word") or "").strip()
            if not term:
                continue
            results.append({
                "term": term,
                "ipa": str(item.get("ipa") or item.get("phonetic") or "").strip(),
                "definition": str(item.get("definition") or item.get("meaning") or "").strip(),
                "example": str(item.get("example") or item.get("example_en") or "").strip(),
                "example_vi": str(item.get("example_vi") or item.get("example_translation") or "").strip(),
            })

    return results

class AIService:
    def __init__(
        self,
        base_url: Optional[str] = None,
        api_key: Optional[str] = None,
        default_model: str = "zen-default",
    ):
        self.base_url = (base_url or config.OPENCODE_ZEN_BASE_URL).rstrip("/")
        self.api_key = api_key or config.OPENCODE_API_KEY
        self.default_model = default_model

    async def enrich_words(
        self,
        words: List[str],
        api_key: Optional[str] = None,
        model: Optional[str] = None,
    ) -> List[Dict[str, str]]:
        active_key = api_key or self.api_key
        target_model = model or self.default_model

        clean_words = [w.strip() for w in words if w.strip()]
        if not clean_words:
            return []

        prompt_words = "\n".join(f"- {w}" for w in clean_words)

        messages = [
            {
                "role": "system",
                "content": (
                    "You are an expert English-Vietnamese dictionary and language tutor. "
                    "For each English word provided, generate high quality study flashcard details in Vietnamese. "
                    "You must output a JSON array of objects with the exact keys: "
                    "'term' (the original word), 'ipa' (phonetic transcription, e.g. /.../), "
                    "'definition' (natural Vietnamese definition), "
                    "'example' (natural English sentence demonstrating usage), "
                    "'example_vi' (accurate Vietnamese translation of the example sentence). "
                    "Output ONLY the JSON array."
                ),
            },
            {
                "role": "user",
                "content": f"Enrich these vocabulary words:\n{prompt_words}",
            },
        ]

        headers = {
            "Content-Type": "application/json",
        }
        if active_key:
            headers["Authorization"] = f"Bearer {active_key}"

        payload = {
            "model": target_model,
            "messages": messages,
            "temperature": 0.3,
        }

        url = f"{self.base_url}/chat/completions"
        async with httpx.AsyncClient(timeout=45.0) as client:
            try:
                response = await client.post(url, headers=headers, json=payload)
            except Exception as e:
                raise RuntimeError(f"Lỗi kết nối tới OpenCode Zen ({self.base_url}): {str(e)}")

            if response.status_code != 200:
                raise RuntimeError(
                    f"OpenCode Zen API lỗi ({response.status_code}): {response.text}"
                )

            data = response.json()
            try:
                content = data["choices"][0]["message"]["content"]
            except (KeyError, IndexError):
                raise RuntimeError(f"Định dạng phản hồi không hợp lệ từ OpenCode Zen: {data}")

            return parse_ai_json_response(content)
