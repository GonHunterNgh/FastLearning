import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import middleware.rate_limiter as rl
import models
from auth import create_extension_token
from database import SessionLocal
from main import app
from services import context_lookup_service as cls


@pytest.fixture(autouse=True)
def _clear_lookup_cache():
    cls.clear_cache()
    yield
    cls.clear_cache()


def _mock_response(status_code: int, json_data=None):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = json_data if json_data is not None else {}
    return resp


def test_infer_pos_from_context_syntactic_and_morphological():
    # Verb cues: modal / to / subject pronoun
    assert cls.infer_pos_from_context("book", "She will book a flight tomorrow.") == "v"
    assert cls.infer_pos_from_context("present", "I want to present this idea.") == "v"
    assert cls.infer_pos_from_context("watch", "They watch movies every weekend.") == "v"

    # Noun cues: determiner / possessive / preposition + end or non-noun follower
    assert cls.infer_pos_from_context("bank", "We sat on the river bank.") == "n"
    assert cls.infer_pos_from_context("book", "The book is on the table.") == "n"
    assert cls.infer_pos_from_context("present", "She gave me a present.") == "n"

    # Adjective cues: intensifier / det + adj + noun / morphological suffix
    assert cls.infer_pos_from_context("fast", "That is a very fast car.") == "adj"
    assert cls.infer_pos_from_context("fast", "He drives a fast car.") == "adj"
    assert cls.infer_pos_from_context("dangerous", "") == "adj"
    assert cls.infer_pos_from_context("friendly", "She is a friendly neighbor.") == "adj"

    # Adverb cues: -ly minus exceptions
    assert cls.infer_pos_from_context("quickly", "She walks quickly.") == "adv"
    assert cls.infer_pos_from_context("family", "My family lives in Hanoi.") == "n"


def test_score_sense_overlap_lesk_and_pos_weights():
    river_sense = {
        "pos": "n",
        "definition": "The sloping land beside a river or stream.",
        "example": "We walked along the river bank.",
        "synonyms": ["shore", "riverside"],
    }
    money_sense = {
        "pos": "n",
        "definition": "A financial institution that accepts deposits and lends money.",
        "example": "She deposited cash at the bank.",
        "synonyms": ["lender"],
    }
    verb_sense = {
        "pos": "v",
        "definition": "To deposit money in a financial institution.",
        "example": "I bank with a local branch.",
        "synonyms": [],
    }
    ctx = "We sat on the river bank."
    river_score = cls.score_sense_overlap(river_sense, "n", ctx, term="bank")
    money_score = cls.score_sense_overlap(money_sense, "n", ctx, term="bank")
    verb_score = cls.score_sense_overlap(verb_sense, "n", ctx, term="bank")

    assert river_score == 13  # +10 noun + 3 ("river")
    assert money_score == 10  # +10 noun
    assert verb_score == 0
    assert river_score > money_score > verb_score


@pytest.mark.asyncio
async def test_lookup_word_with_context_selects_matching_wiktionary_sense():
    wiki_extract = """== Tiếng Anh ==
=== Cách phát âm ===
IPA: /bæŋk/
=== Danh từ ===
* Ngân hàng, nhà băng.
— He works at a bank. — Anh ấy làm việc ở ngân hàng.
* Bờ sông, bờ đê.
— We sat on the river bank. — Chúng tôi ngồi trên bờ sông.
=== Động từ ===
* Gửi tiền vào ngân hàng."""

    dict_payload = [
        {
            "word": "bank",
            "phonetic": "/bæŋk/",
            "phonetics": [{"text": "/bæŋk/", "audio": "//audio.example/bank-us.mp3"}],
            "meanings": [
                {
                    "partOfSpeech": "noun",
                    "definitions": [
                        {
                            "definition": "An institution where one can place and borrow money.",
                            "example": "I went to the bank.",
                        },
                        {
                            "definition": "An edge of a river, lake, or other watercourse.",
                            "example": "We stood on the river bank.",
                        },
                    ],
                },
                {
                    "partOfSpeech": "verb",
                    "definitions": [
                        {
                            "definition": "To deal with a bank or financial institution.",
                            "example": "She banks online.",
                        }
                    ],
                },
            ],
        }
    ]

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"1": {"pageid": 1, "extract": wiki_extract}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(200, dict_payload)
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("bank", "We sat on the river bank.")
        assert res["ok"] is True
        assert res["mode"] == "word"
        assert res["posTag"] == "n"
        assert res["posLabel"] == "Danh từ"
        assert "Bờ sông" in res["meaningVi"]
        assert "river" in res["definitionEn"].lower()
        assert res["ipa"] == "/bæŋk/"
        assert res["audioUrl"] == "https://audio.example/bank-us.mp3"
        assert res["contextMatched"] is True
        assert res["dictionaryUnavailable"] is False


@pytest.mark.asyncio
async def test_lookup_word_with_context_translates_dict_sense_when_wiki_has_no_overlap():
    # Wiktionary only has financial sense in Vietnamese (no English context words),
    # while DictionaryAPI has river sense matching "river" in context.
    wiki_extract = """== Tiếng Anh ==
=== Danh từ ===
* Ngân hàng."""

    dict_payload = [
        {
            "word": "bank",
            "phonetic": "/bæŋk/",
            "meanings": [
                {
                    "partOfSpeech": "noun",
                    "definitions": [
                        {"definition": "A financial establishment.", "example": "Deposit money at the bank."},
                        {"definition": "The land alongside a river.", "example": "Fishing from the river bank."},
                    ],
                }
            ],
        }
    ]

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"1": {"pageid": 1, "extract": wiki_extract}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(200, dict_payload)
        if "mymemory.translated.net" in url:
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "Vùng đất dọc theo bờ sông"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("bank", "We sat on the river bank.")
        assert res["ok"] is True
        assert res["posTag"] == "n"
        assert "sông" in res["meaningVi"].lower()
        assert "river" in res["definitionEn"].lower()


@pytest.mark.asyncio
async def test_lookup_word_404_zero_dead_end_uses_cmudict_ipa_and_context():
    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(404, {"title": "No Definitions Found"})
        if "mymemory.translated.net" in url:
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "dấu trang"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        ctx = "I will bookmark this useful article."
        res = await cls.lookup_word_with_context("bookmark", ctx)
        assert res["ok"] is True
        assert res["mode"] == "word"
        assert res["term"] == "bookmark"
        assert res["posTag"] == "v"
        assert res["posLabel"] == "Động từ"
        assert res["ipa"].startswith("/") and res["ipa"].endswith("/") and len(res["ipa"]) > 2
        assert res["meaningVi"] == "dấu trang"
        assert res["example"] == ctx
        assert res["dictionaryUnavailable"] is True
        assert res["contextMatched"] is True


@pytest.mark.asyncio
async def test_backend_lru_cache_separates_contexts_and_hits_for_same_context():
    wiki_extract = """== Tiếng Anh ==
=== Danh từ ===
* Cuốn sách.
=== Động từ ===
* Đặt trước vé."""

    calls = []

    async def fake_get(url, **kwargs):
        calls.append(url)
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"1": {"pageid": 1, "extract": wiki_extract}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(404)
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res1 = await cls.lookup_word_with_context("book", "I will book a flight.")
        assert res1["posTag"] == "v"
        first_call_count = len(calls)
        assert first_call_count > 0

        # Same term + same context -> RAM LRU cache hit (0 new HTTP calls)
        res2 = await cls.lookup_word_with_context("book", "I will book a flight.")
        assert res2["posTag"] == "v"
        assert len(calls) == first_call_count

        # Same term + different context -> different cache key -> fresh lookup
        res3 = await cls.lookup_word_with_context("book", "The book is on the desk.")
        assert res3["posTag"] == "n"
        assert "Cuốn sách" in res3["meaningVi"]
        assert len(calls) > first_call_count


def test_lookup_context_endpoint_allows_guest_and_respects_rate_limit(auth_user):
    client = TestClient(app)
    wiki_extract = """== Tiếng Anh ==
=== Động từ ===
* Đặt trước."""

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"1": {"pageid": 1, "extract": wiki_extract}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(404)
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        # 1. Guest (no token) works
        r_guest = client.post(
            "/api/extension/lookup-context",
            json={"term": "book", "context": "I will book a ticket."},
            headers={"X-Real-IP": "198.51.100.77"},
        )
        assert r_guest.status_code == 200
        body = r_guest.json()
        assert body["ok"] is True
        assert body["posTag"] == "v"

        # 2. Validation rejects empty/punctuation-only term
        r_bad = client.post("/api/extension/lookup-context", json={"term": "   ", "context": ""})
        assert r_bad.status_code == 400

        # 3. Extension token gets higher user quota and bypasses guest IP limit
        db = SessionLocal()
        try:
            user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
            ext_token = create_extension_token(user)
        finally:
            db.close()

        r_ext = client.post(
            "/api/extension/lookup-context",
            json={"term": "book", "context": "I will book a ticket."},
            headers={"Authorization": f"Bearer {ext_token}", "X-Real-IP": "198.51.100.77"},
        )
        assert r_ext.status_code == 200

        # 4. Guest rate limit enforced (30/min)
        rl.limiter.reset()
        for _ in range(30):
            ok_resp = client.post(
                "/api/extension/lookup-context",
                json={"term": "book", "context": "I will book a ticket."},
                headers={"X-Real-IP": "198.51.100.88"},
            )
            assert ok_resp.status_code == 200
        blocked = client.post(
            "/api/extension/lookup-context",
            json={"term": "book", "context": "I will book a ticket."},
            headers={"X-Real-IP": "198.51.100.88"},
        )
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers


@pytest.mark.asyncio
async def test_dictionary_200_missing_ipa_uses_cmudict_and_lemmatizes_inflected_verb():
    dict_payload = [
        {
            "word": "acquire",
            "phonetic": "",
            "phonetics": [],
            "meanings": [
                {
                    "partOfSpeech": "verb",
                    "definitions": [
                        {
                            "definition": "To gain possession of something.",
                            "example": "She acquired strong coding skills.",
                        }
                    ],
                }
            ],
        }
    ]

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev/api/v2/entries/en/acquired" in url:
            return _mock_response(404)
        if "dictionaryapi.dev/api/v2/entries/en/acquire" in url:
            return _mock_response(200, dict_payload)
        if "mymemory.translated.net" in url:
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "có được"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("acquired", "She acquired strong coding skills.")
        assert res["ok"] is True
        assert res["lemma"] == "acquire"
        assert res["posTag"] == "v"
        assert res["ipa"].startswith("/") and res["ipa"].endswith("/") and len(res["ipa"]) > 2
        assert res["meaningVi"] == "có được"


@pytest.mark.asyncio
async def test_backend_lru_cache_eviction_and_zero_ai_dependency():
    # Verify zero paid LLM imports/references in context_lookup_service
    service_src = (Path(__file__).resolve().parents[1] / "services" / "context_lookup_service.py").read_text(encoding="utf-8")
    for forbidden in ("llm_router", "ai_service", "groq", "openai"):
        assert forbidden not in service_src.lower()

    # Verify LRU max capacity (1024)
    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"1": {"pageid": 1, "extract": "== Tiếng Anh ==\n=== Danh từ ===\n* Nghĩa mẫu."}}}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        for i in range(1030):
            await cls.lookup_word_with_context(f"term{i}", "")
        assert len(cls._lookup_cache) == cls._CACHE_CAPACITY == 1024


@pytest.mark.asyncio
async def test_transient_mymemory_failure_is_not_cached_in_ram():
    dict_payload = [
        {
            "word": "persist",
            "phonetic": "/pərˈsɪst/",
            "meanings": [
                {
                    "partOfSpeech": "verb",
                    "definitions": [{"definition": "To continue firmly in a course of action.", "example": "We persist."}],
                }
            ],
        }
    ]

    attempts = {"mymemory": 0}

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(200, dict_payload)
        if "mymemory.translated.net" in url:
            attempts["mymemory"] += 1
            if attempts["mymemory"] == 1:
                return _mock_response(429, {"responseStatus": 429, "responseDetails": "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE BANDWIDTH"})
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "kiên trì"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        # Call 1: MyMemory fails transiently (429) -> meaningVi is empty, trans_ok is False
        res1 = await cls.lookup_word_with_context("persist", "We persist.")
        assert res1["ok"] is True
        assert res1["meaningVi"] == ""
        # CRITICAL: Result with failed translation MUST NOT be cached in RAM!
        assert len(cls._lookup_cache) == 0

        # Call 2: MyMemory succeeds (200) -> meaningVi returned and cached
        res2 = await cls.lookup_word_with_context("persist", "We persist.")
        assert res2["ok"] is True
        assert res2["meaningVi"] == "kiên trì"
        assert len(cls._lookup_cache) == 1


@pytest.mark.asyncio
async def test_inflection_with_mixed_stubs_resolves_to_base_lemma():
    closed_dict = [
        {
            "word": "closed",
            "phonetic": "/kloʊzd/",
            "meanings": [
                {
                    "partOfSpeech": "adjective",
                    "definitions": [{"definition": "Having or being in a closed or shut position.", "example": "The door is closed."}],
                },
                {
                    "partOfSpeech": "verb",
                    "definitions": [{"definition": "Simple past tense and past participle of close.", "example": "She closed the door."}],
                },
            ],
        }
    ]

    close_dict = [
        {
            "word": "close",
            "phonetic": "/kloʊz/",
            "meanings": [
                {
                    "partOfSpeech": "verb",
                    "definitions": [{"definition": "To shut; to stop up; to prevent ingress or egress.", "example": "Close the door."}],
                }
            ],
        }
    ]

    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev/api/v2/entries/en/closed" in url:
            return _mock_response(200, closed_dict)
        if "dictionaryapi.dev/api/v2/entries/en/close" in url:
            return _mock_response(200, close_dict)
        if "mymemory.translated.net" in url:
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "đóng"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        # Context has inferred POS "v" ("She closed the door.")
        res = await cls.lookup_word_with_context("closed", "She closed the door.")
        assert res["ok"] is True
        # Must resolve to base lemma "close", NOT stop at the adjective or verb stub of "closed"
        assert res["lemma"] == "close"
        assert res["posTag"] == "v"
        assert "past tense" not in res["definitionEn"].lower()
        assert "shut" in res["definitionEn"].lower()


@pytest.mark.asyncio
async def test_cmudict_ipa_with_empty_meanings_returns_lookup_unavailable_without_caching():
    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(500, {})
        if "mymemory.translated.net" in url:
            return _mock_response(500, {})
        return _mock_response(500, {})

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("running", "She was running fast.")
        assert res["ok"] is False
        assert res["errorCode"] == "LOOKUP_UNAVAILABLE"
        assert res["lemma"] == "running"
        assert res["ipa"]  # CMUDict fallback still provides IPA
        assert res["example"] == "She was running fast."
        assert len(cls._lookup_cache) == 0


@pytest.mark.asyncio
async def test_dict_unavailable_keeps_clean_term_as_found_lemma():
    async def fake_get(url, **kwargs):
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "dictionaryapi.dev" in url:
            return _mock_response(404, {})
        if "mymemory.translated.net" in url:
            return _mock_response(200, {"responseStatus": 200, "responseData": {"translatedText": "đang chạy"}})
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("running", "")
        assert res["ok"] is True
        assert res["lemma"] == "running"
        assert res["meaningVi"] == "đang chạy"
        assert res["dictionaryUnavailable"] is True


@pytest.mark.asyncio
async def test_gtx_context_bracket_extracts_meaning_and_example_vi():
    dict_payload = [
        {
            "word": "run",
            "phonetic": "/rʌn/",
            "meanings": [{"partOfSpeech": "verb", "definitions": [{"definition": "To control or manage."}]}],
        }
    ]

    async def fake_get(url, **kwargs):
        if "translate.googleapis.com" in url:
            assert "%5Brun%5D" in url or "[run]" in url
            return _mock_response(200, [[["Cô ấy sẽ [điều hành] bộ phận tiếp thị.", "She will [run] the marketing department."]]])
        if "dictionaryapi.dev" in url:
            return _mock_response(200, dict_payload)
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("run", "She will run the marketing department.")
        assert res["ok"] is True
        assert res["meaningVi"] == "điều hành"
        assert res["example"] == "She will run the marketing department."
        assert res["exampleVi"] == "Cô ấy sẽ điều hành bộ phận tiếp thị."
        assert res["posTag"] == "v"
        assert res["ipa"] == "/rʌn/"


def test_stub_regex_strips_vietnamese_gerund_stub_and_to_plural_noun_pos():
    assert cls._is_stub_sense({"meaningVi": "Dạng phân từ hiện tại và danh động từ (gerund) của acquire"}) is True
    assert cls._is_stub_sense({"meaningVi": "Dạng phân từ hiện tại và danh động từ (gerund) của mitigate."}) is True
    assert cls.infer_pos_from_context("microservices", "We migrated the monolith to microservices.") == "n"


@pytest.mark.asyncio
async def test_gtx_context_with_existing_brackets_skips_injection_and_preserves_meaning():
    seen_queries = []

    async def fake_get(url, **kwargs):
        if "translate.googleapis.com" in url:
            seen_queries.append(url)
            if "q=mitigate" in url:
                return _mock_response(200, [[["giảm thiểu", "mitigate"]]])
            return _mock_response(200, [[["[1] Nhóm dùng cache để giảm thiểu độ trễ.", ""]]])
        if "dictionaryapi.dev" in url:
            return _mock_response(200, [{"word": "mitigate", "phonetic": "/ˈmɪtɪɡeɪt/", "meanings": [{"partOfSpeech": "verb", "definitions": [{"definition": "Make less severe."}]}]}])
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res = await cls.lookup_word_with_context("mitigate", "[1] Teams use caching to mitigate latency.")
        assert res["ok"] is True
        assert res["meaningVi"] == "giảm thiểu"
        assert res["exampleVi"] == "[1] Nhóm dùng cache để giảm thiểu độ trễ."
        assert not any("%5Bmitigate%5D" in u or "[mitigate]" in u for u in seen_queries)


@pytest.mark.asyncio
async def test_gtx_dropped_brackets_falls_back_to_single_word_and_echo_triggers_wiktionary():
    async def fake_get(url, **kwargs):
        if "translate.googleapis.com" in url:
            if "q=bear" in url:
                return _mock_response(200, [[["chịu đựng", "bear"]]])
            if "q=blorp" in url or "blorp" in url:
                return _mock_response(200, [[["blorp", "blorp"]]])
            return _mock_response(200, [[["Tôi không thể chịu đựng tiếng ồn.", ""]]])
        if "dictionaryapi.dev" in url:
            return _mock_response(404)
        if "vi.wiktionary.org" in url:
            return _mock_response(200, {"query": {"pages": {"-1": {"missing": ""}}}})
        if "mymemory.translated.net" in url:
            return _mock_response(500)
        return _mock_response(404)

    with patch("services.context_lookup_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=fake_get)
        mock_client.return_value = mock_http

        res1 = await cls.lookup_word_with_context("bear", "I cannot bear this noise.")
        assert res1["ok"] is True
        assert res1["meaningVi"] == "chịu đựng"
        assert res1["exampleVi"] == "Tôi không thể chịu đựng tiếng ồn."

        res2 = await cls.lookup_word_with_context("blorp", "This is a blorp test.")
        assert res2["ok"] is False
        assert res2["errorCode"] == "LOOKUP_UNAVAILABLE"
