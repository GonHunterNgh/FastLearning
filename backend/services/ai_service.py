import json
import re
from typing import List, Dict, Any, Optional
from collections import OrderedDict
import httpx

import config
from services.phonetics_service import get_word_ipa


class _ResponseLRUCache:
    """Cache response AI in-memory kiểu LRU, không TTL: kết quả từ vựng hầu như bất biến."""

    def __init__(self, capacity: int = 500):
        self.capacity = capacity
        self._data: "OrderedDict[str, Any]" = OrderedDict()

    def get(self, key: str):
        if key not in self._data:
            return None
        self._data.move_to_end(key)
        return self._data[key]

    def set(self, key: str, value: Any) -> None:
        if key in self._data:
            self._data.move_to_end(key)
        self._data[key] = value
        while len(self._data) > self.capacity:
            self._data.popitem(last=False)

    def clear(self) -> None:
        self._data.clear()

    def __len__(self) -> int:
        return len(self._data)


ai_response_cache = _ResponseLRUCache(capacity=500)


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
        groq_api_key: Optional[str] = None,
    ) -> List[Dict[str, str]]:
        active_groq_key = groq_api_key or (api_key if api_key and api_key.startswith("gsk_") else None) or config.GROQ_API_KEY
        active_zen_key = api_key or self.api_key

        clean_words = [w.strip() for w in words if w.strip()]
        if not clean_words:
            return []

        cache_key = "enrich:" + (model or self.default_model) + ":" + "|".join(w.lower() for w in clean_words)
        cached = ai_response_cache.get(cache_key)
        if cached is not None:
            return list(cached)

        # Ngân sách token: đủ cho term/ipa/definition/example của từng từ, nhưng chặn lỗ
        # hổng sinh chuỗi vô hạn (mặc định provider sẽ đốt full context nếu thiếu tham số này)
        max_tokens = min(4000, 150 * len(clean_words) + 200)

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

        # 1. Try Groq first if key available
        if active_groq_key:
            try:
                groq_model = model if (model and ("llama" in model.lower() or "mixtral" in model.lower())) else config.GROQ_MODEL
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {active_groq_key}",
                }
                payload = {
                    "model": groq_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": max_tokens,
                }
                url = f"{config.GROQ_BASE_URL}/chat/completions"
                async with httpx.AsyncClient(timeout=30.0) as client:
                    response = await client.post(url, headers=headers, json=payload)
                    if response.status_code == 200:
                        content = response.json()["choices"][0]["message"]["content"]
                        result = parse_ai_json_response(content)
                        ai_response_cache.set(cache_key, result)
                        return result
            except Exception as e:
                print(f"Groq enrich_words error: {e}")

        # 2. Fallback to OpenCode Zen
        target_model = model or self.default_model
        headers = {"Content-Type": "application/json"}
        if active_zen_key:
            headers["Authorization"] = f"Bearer {active_zen_key}"

        payload = {
            "model": target_model,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": max_tokens,
        }

        url = f"{self.base_url}/chat/completions"
        async with httpx.AsyncClient(timeout=45.0) as client:
            try:
                response = await client.post(url, headers=headers, json=payload)
            except Exception as e:
                raise RuntimeError(f"Lỗi kết nối tới AI ({self.base_url}): {str(e)}")

            if response.status_code != 200:
                raise RuntimeError(
                    f"AI API lỗi ({response.status_code}): {response.text}"
                )

            data = response.json()
            try:
                content = data["choices"][0]["message"]["content"]
            except (KeyError, IndexError):
                raise RuntimeError(f"Định dạng phản hồi không hợp lệ từ AI: {data}")

            result = parse_ai_json_response(content)
            ai_response_cache.set(cache_key, result)
            return result

    async def suggest_word_details(
        self,
        word: str,
        groq_api_key: Optional[str] = None,
        api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_word = (word or "").strip()
        if not clean_word:
            raise ValueError("Từ vựng không được để trống.")

        cache_key = f"suggest:{clean_word.lower()}"
        cached = ai_response_cache.get(cache_key)
        if cached is not None:
            return dict(cached)

        groq_key = groq_api_key or (api_key if api_key and api_key.startswith("gsk_") else None) or config.GROQ_API_KEY
        groq_url = f"{config.GROQ_BASE_URL}/chat/completions"
        groq_model = config.GROQ_MODEL

        prompt = (
            f"You are an expert English-Vietnamese dictionary. For the English word '{clean_word}', "
            "provide concise, accurate vocabulary details in JSON format.\n"
            "Keys required:\n"
            "- 'term': the English word\n"
            "- 'pos': part of speech (e.g. n, v, adj, adv)\n"
            "- 'ipa': IPA phonetic transcription like /.../\n"
            "- 'definition': the primary natural Vietnamese definition\n"
            "- 'definitions': array of 2-4 distinct, concise Vietnamese definitions/meanings for this word\n"
            "- 'example': primary natural English example sentence demonstrating everyday usage\n"
            "- 'example_vi': natural Vietnamese translation of the primary example sentence\n"
            "- 'examples': array of 2-3 objects, each with 'en' (English sentence) and 'vi' (Vietnamese translation)\n"
            "Output ONLY the valid JSON object."
        )

        messages = [
            {"role": "user", "content": prompt}
        ]

        content = ""
        # 1. Try Groq API for ultra-fast latency (~140ms)
        if groq_key:
            try:
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {groq_key}",
                }
                payload = {
                    "model": groq_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 450,
                }
                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.post(groq_url, headers=headers, json=payload)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
            except Exception as e:
                print(f"Groq API call warning: {e}")

        # 2. Fallback to OpenCode Zen if Groq failed
        active_zen_key = api_key or self.api_key
        if not content and active_zen_key:
            try:
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {active_zen_key}",
                }
                payload = {
                    "model": self.default_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 450,
                }
                async with httpx.AsyncClient(timeout=12.0) as client:
                    resp = await client.post(f"{self.base_url}/chat/completions", headers=headers, json=payload)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
            except Exception as e:
                print(f"OpenCode Zen fallback warning: {e}")

        # Parse JSON from content
        parsed_data = {}
        if content:
            cleaned_text = re.sub(r"^```(?:json)?\s*", "", content.strip(), flags=re.MULTILINE)
            cleaned_text = re.sub(r"\s*```$", "", cleaned_text, flags=re.MULTILINE).strip()
            obj_match = re.search(r"\{.*\}", cleaned_text, re.DOTALL)
            if obj_match:
                try:
                    parsed_data = json.loads(obj_match.group(0))
                except Exception:
                    pass

        term = str(parsed_data.get("term") or clean_word).strip()
        ipa = str(parsed_data.get("ipa") or get_word_ipa(clean_word) or f"/{clean_word}/").strip()
        pos = str(parsed_data.get("pos") or "n").strip()
        definition = str(parsed_data.get("definition") or f"nghĩa của {clean_word}").strip()
        
        raw_defs = parsed_data.get("definitions")
        if isinstance(raw_defs, list) and len(raw_defs) > 0:
            definitions = [str(d).strip() for d in raw_defs if str(d).strip()]
        else:
            definitions = [definition]
        if definition not in definitions:
            definitions.insert(0, definition)

        example = str(parsed_data.get("example") or f"This is an example for {clean_word}.").strip()
        example_vi = str(parsed_data.get("example_vi") or "").strip()

        raw_examples = parsed_data.get("examples")
        examples = []
        if isinstance(raw_examples, list) and len(raw_examples) > 0:
            for ex in raw_examples:
                if isinstance(ex, dict) and ex.get("en"):
                    examples.append({
                        "en": str(ex.get("en")).strip(),
                        "vi": str(ex.get("vi") or "").strip(),
                    })
        if not examples:
            examples = [{"en": example, "vi": example_vi}]

        result = {
            "term": term,
            "pos": pos,
            "ipa": ipa,
            "definition": definition,
            "definitions": definitions,
            "example": example,
            "example_vi": example_vi,
            "examples": examples,
            "images": [],
        }
        ai_response_cache.set(cache_key, result)
        return result

    async def generate_sense_examples(
        self,
        word: str,
        senses: List[Dict[str, Any]],
        groq_api_key: Optional[str] = None,
        api_key: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        clean_word = (word or "").strip()
        if not clean_word or not senses:
            return []

        groq_key = groq_api_key or (api_key if api_key and api_key.startswith("gsk_") else None) or config.GROQ_API_KEY
        groq_url = f"{config.GROQ_BASE_URL}/chat/completions"
        groq_model = config.GROQ_MODEL

        senses_lines = []
        for i, s in enumerate(senses):
            sid = s.get("id") or f"sense-{i}"
            sdef = s.get("definition") or ""
            senses_lines.append(f"- ID: {sid} | Nghĩa: {sdef}")
        senses_text = "\n".join(senses_lines)

        prompt = (
            f"You are an expert English-Vietnamese linguist. For the English word '{clean_word}', "
            f"we have the following Vietnamese definitions/senses:\n{senses_text}\n\n"
            "For each sense above, generate ONE natural English example sentence demonstrating that specific meaning in everyday life, "
            "and provide its natural Vietnamese translation.\n"
            "Return a JSON array of objects with the exact keys:\n"
            "- 'id': the exact ID from above\n"
            "- 'en': natural English example sentence\n"
            "- 'vi': natural Vietnamese translation\n"
            "Output ONLY the JSON array."
        )

        messages = [
            {"role": "user", "content": prompt}
        ]

        content = ""
        if groq_key:
            try:
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {groq_key}",
                }
                payload = {
                    "model": groq_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 500,
                }
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.post(groq_url, headers=headers, json=payload)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
            except Exception as e:
                print(f"Groq generate_sense_examples warning: {e}")

        # Fallback to OpenCode Zen if Groq failed
        active_zen_key = api_key or self.api_key
        if not content and active_zen_key:
            try:
                headers = {
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {active_zen_key}",
                }
                payload = {
                    "model": self.default_model,
                    "messages": messages,
                    "temperature": 0.3,
                    "max_tokens": 500,
                }
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(f"{self.base_url}/chat/completions", headers=headers, json=payload)
                    if resp.status_code == 200:
                        content = resp.json()["choices"][0]["message"]["content"]
            except Exception as e:
                print(f"OpenCode Zen fallback warning: {e}")

        if not content:
            return []

        try:
            cleaned_text = re.sub(r"^```(?:json)?\s*", "", content.strip(), flags=re.MULTILINE)
            cleaned_text = re.sub(r"\s*```$", "", cleaned_text, flags=re.MULTILINE).strip()
            arr_match = re.search(r"\[.*\]", cleaned_text, re.DOTALL)
            if arr_match:
                data = json.loads(arr_match.group(0))
                if isinstance(data, list):
                    return [
                        {
                            "id": item.get("id"),
                            "en": str(item.get("en", "")).strip(),
                            "vi": str(item.get("vi", "")).strip(),
                        }
                        for item in data if isinstance(item, dict) and item.get("en")
                    ]
        except Exception as e:
            print(f"Parse sense examples JSON error: {e}")

        return []
