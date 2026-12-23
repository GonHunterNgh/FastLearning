import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import models
from auth import create_access_token, hash_password
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app
from services.ai_service import AIService, _batch_token_budget, _sentence_contains_term

client = TestClient(app)

@pytest.fixture
def auth_headers():
    token = create_access_token({"sub": "1", "username": "batch_user", "role": "user"})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def _dictionary_no_hits(monkeypatch):
    """Mặc định tắt tra từ điển & word_bank local trong các test đường AI (trả {} để hành vi
    giống trước khi có hybrid, không gọi mạng thật và không dính seed SQLite). Test hybrid/local tự
    patch lại bằng mock riêng."""
    async def _fake_many(terms):
        return {}

    monkeypatch.setattr(
        "services.dictionary_service.get_sense_examples_many", _fake_many
    )
    monkeypatch.setattr(
        "services.ai_service._lookup_local_word_bank_examples", lambda entries: {}
    )


def test_sentence_contains_term_inflections():
    # Regular inflections
    assert _sentence_contains_term("She studied hard for the test.", "study") is True
    assert _sentence_contains_term("He is reading books.", "read") is True
    assert _sentence_contains_term("They are cats.", "cat") is True
    
    # Irregular verbs
    assert _sentence_contains_term("She ran a marathon yesterday.", "run") is True
    assert _sentence_contains_term("The company went bankrupt.", "go") is True
    assert _sentence_contains_term("He took the morning train.", "take") is True
    
    # Multi-word phrasal compounds
    assert _sentence_contains_term("I look forward to meeting you.", "look forward to") is True
    
    # Negative cases
    assert _sentence_contains_term("The dog barked at the moon.", "cat") is False
    assert _sentence_contains_term("", "cat") is False


def test_batch_fill_unauthorized():
    # Without auth token, should return 401
    resp = client.post("/api/ai/batch-fill-examples", json={
        "items": [{"id": "1", "term": "resilient", "definition": "kiên cường"}]
    })
    assert resp.status_code == 401


def test_batch_fill_limit_50(auth_headers):
    # Sending more than 50 items should return 422 or 400 validation error
    oversized = [
        {"id": f"id_{i}", "term": "word", "definition": "nghĩa"}
        for i in range(51)
    ]
    resp = client.post("/api/ai/batch-fill-examples", json={"items": oversized}, headers=auth_headers)
    assert resp.status_code in (400, 422)


@pytest.mark.asyncio
async def test_batch_fill_deterministic_ipa():
    service = AIService()
    # Test items with needs_ipa=True
    items = [
        {"id": "c1", "term": "cat", "definition": "con mèo", "needs_ipa": True},
        {"id": "c2", "term": "dog", "definition": "con chó", "needs_ipa": False},
    ]
    
    # Mock groq call so it fails or returns empty, verify IPA is STILL returned for c1
    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=Exception("AI network error"))
        mock_client.return_value = mock_http
        
        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        # Since AI failed, items will be in failures, but c1 MUST have its IPA preserved!
        c1_fail = next((f for f in res["failures"] if f["id"] == "c1"), None)
        assert c1_fail is not None
        assert "/kæt/" in c1_fail.get("ipa", "")


@pytest.mark.asyncio
async def test_batch_fill_successful_mock(monkeypatch):
    monkeypatch.setattr('services.ai_service.config.GROQ_API_KEY', 'gsk-test-fixture')
    service = AIService()
    items = [
        {"id": "c1", "term": "issue", "pos": "v", "definition": "ban hành", "needs_ipa": True},
        {"id": "c2", "term": "run", "pos": "v", "definition": "điều hành", "needs_ipa": True},
    ]

    mock_ai_json = json.dumps([
        {
            "key": "k_0",
            "example": "The ministry issued a new circular regarding foreign investment yesterday.",
            "example_vi": "Bộ đã ban hành một thông tư mới liên quan đến đầu tư nước ngoài ngày hôm qua."
        },
        {
            "key": "k_1",
            "example": "She ran the family restaurant for over twenty years successfully.",
            "example_vi": "Bà ấy đã điều hành nhà hàng của gia đình hơn hai mươi năm rất thành công."
        }
    ])

    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": mock_ai_json}}]
        }
        mock_http = MagicMock()
        mock_http.post = AsyncMock(return_value=mock_resp)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        assert len(res["results"]) == 2
        
        r1 = next(r for r in res["results"] if r["id"] == "c1")
        assert "issued" in r1["example"]
        assert len(r1["ipa"]) > 0
        assert "ban hành" in r1["example_vi"]

        r2 = next(r for r in res["results"] if r["id"] == "c2")
        assert "ran" in r2["example"]
        assert len(r2["ipa"]) > 0


@pytest.mark.asyncio
async def test_batch_fill_tautological_rejection(monkeypatch):
    monkeypatch.setattr('services.ai_service.config.GROQ_API_KEY', 'gsk-test-fixture')
    service = AIService()
    items = [
        {"id": "c1", "term": "present", "definition": "món quà"}
    ]

    # Model lazily returns example_vi identical to definition
    mock_ai_json = json.dumps([
        {
            "key": "k_0",
            "example": "He gave me a birthday present this morning.",
            "example_vi": "món quà"  # Identical to definition -> must be rejected
        }
    ])

    with patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": mock_ai_json}}]
        }
        mock_http = MagicMock()
        mock_http.post = AsyncMock(return_value=mock_resp)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items)
        assert res["success"] is True
        assert len(res["results"]) == 0
        assert len(res["failures"]) == 1
        assert res["failures"][0]["reason"] == "tautological_translation"


# --- Regression: bug "thành công 0 từ" (31/10/2026) ---
# Upstream AI (Groq/Zen) trả lỗi non-200 từng bị nuốt im lặng: service trả 200 với
# 0 kết quả, frontend không retry, modal báo "thành công 0 từ". Các test dưới đây
# khóa hành vi mới: service ghi upstream_error, route đổi thành 429/502 + Retry-After.

@pytest.fixture
def approved_user():
    """User đã duyệt thật trong DB (mẫu test_ai_cost_guards) cho các test qua route."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "batch_fill_user").first()
        if user is None:
            pw_hash = hash_password("batchpass123")
            user = models.User(
                username="batch_fill_user",
                full_name="Batch Fill",
                hashed_password=pw_hash,
                role="user",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        token = create_access_token({
            "sub": str(user.id),
            "username": user.username,
            "role": user.role,
            "tv": user.token_version or 0,
        })
        return {"Authorization": f"Bearer {token}"}
    finally:
        db.close()


@pytest.mark.asyncio
async def test_batch_fill_upstream_429_recorded_not_swallowed():
    service = AIService()
    items = [{"id": "c1", "term": "cat", "definition": "con mèo"}]
    with patch("services.ai_service.get_shared_http_client") as mock_client, \
         patch("services.ai_service.asyncio.sleep", new_callable=AsyncMock):
        mock_resp = MagicMock()
        mock_resp.status_code = 429
        mock_resp.headers = {"Retry-After": "17"}
        mock_http = MagicMock()
        mock_http.post = AsyncMock(return_value=mock_resp)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test", api_key="sk_zen_test")
        assert res["results"] == []
        assert res["upstream_error"] is not None
        assert res["upstream_error"]["status"] == 429
        assert res["upstream_error"]["retry_after"] == 17


def _post_batch_with_upstream(headers, upstream_error, results=None):
    payload = {
        "success": True,
        "results": results or [],
        "failures": [] if results else [{"id": "c1", "reason": "ai_generation_failed", "ipa": ""}],
        "upstream_error": upstream_error,
    }
    with patch(
        "services.ai_service.AIService.batch_fill_examples",
        new_callable=AsyncMock,
        return_value=payload,
    ):
        return client.post(
            "/api/ai/batch-fill-examples",
            json={"items": [{"id": "c1", "term": "cat", "definition": "con mèo"}]},
            headers=headers,
        )


def test_batch_fill_route_returns_429_when_upstream_rate_limited(approved_user):
    resp = _post_batch_with_upstream(
        approved_user, {"provider": "groq", "status": 429, "retry_after": 17}
    )
    assert resp.status_code == 429
    assert resp.headers.get("Retry-After") == "17"


def test_batch_fill_route_returns_502_when_upstream_5xx(approved_user):
    resp = _post_batch_with_upstream(
        approved_user, {"provider": "groq", "status": 500, "retry_after": None}
    )
    assert resp.status_code == 502


def test_batch_fill_route_keeps_partial_results_despite_upstream_error(approved_user):
    results = [{
        "id": "c1",
        "example": "The cat sits on the mat.",
        "example_vi": "Con mèo ngồi trên thảm.",
        "ipa": "/kæt/",
    }]
    resp = _post_batch_with_upstream(
        approved_user,
        {"provider": "groq", "status": 429, "retry_after": 17},
        results=results,
    )
    assert resp.status_code == 200
    assert resp.json()["results"] == results


# --- Bấm 1 lần tạo hết: backend tự chia sub-chunk + tự retry (yêu cầu 31/10/2026) ---

@pytest.mark.asyncio
async def test_batch_fill_splits_into_subchunks_of_15():
    """16 từ chưa cache -> backend tự chia 2 đợt gọi AI (15 + 1) trong 1 lần gọi."""
    import re as _re

    service = AIService()
    items = [
        {"id": f"c{i}", "term": f"term{i}", "definition": f"nghĩa {i}"}
        for i in range(16)
    ]

    def _fake_resp(payload):
        content = payload["messages"][0]["content"]
        pairs = _re.findall(r'"key": "(k_\d+)", "term": "([^"]+)"', content)
        arr = [
            {
                "key": k,
                "example": f"The {t} matters a lot in daily life.",
                "example_vi": "Câu dịch mẫu cho từ vựng này.",
            }
            for k, t in pairs
        ]
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {"choices": [{"message": {"content": json.dumps(arr)}}]}
        return resp

    async def _fake_post(url, headers=None, json=None, timeout=None):
        return _fake_resp(json)

    with patch("services.ai_service.get_shared_http_client") as mock_client, \
         patch("services.ai_service.asyncio.sleep", new_callable=AsyncMock):
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=_fake_post)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test", api_key="sk_zen_test")
        assert len(res["results"]) == 16
        assert res["failures"] == []
        # 2 đợt gọi AI cho 16 từ (15 + 1), không phải 1 đợt 16 từ hay 16 đợt rời
        assert mock_http.post.call_count == 2


@pytest.mark.asyncio
async def test_batch_fill_retries_subchunk_once_on_429_within_same_request():
    """Đợt bị Groq + Zen cùng trả 429 -> backend tự retry trong cùng request và thành công."""
    service = AIService()
    items = [{"id": "c1", "term": "cat", "definition": "con mèo"}]

    ok_resp = MagicMock()
    ok_resp.status_code = 200
    ok_resp.json.return_value = {
        "choices": [{"message": {"content": json.dumps([{
            "key": "k_0",
            "example": "The cat sits quietly on the warm mat.",
            "example_vi": "Con mèo ngồi yên trên tấm thảm ấm.",
        }])}}]
    }
    limited = MagicMock()
    limited.status_code = 429
    limited.headers = {"Retry-After": "1"}

    with patch("services.ai_service.get_shared_http_client") as mock_client, \
         patch("services.ai_service.asyncio.sleep", new_callable=AsyncMock):
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=[limited, limited, ok_resp])
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test", api_key="sk_zen_test")
        assert len(res["results"]) == 1
        # Groq 429 + Zen 429 ở lần gọi đầu, retry gọi lại Groq -> 200
        assert mock_http.post.call_count == 3


def test_batch_token_budget_covers_reasoning():
    """Regression 01/11/2026: model reasoning (gpt-oss-20b) ăn hết ngân sách
    token vào suy luận khi ngân sách quá nhỏ (6 từ từng chỉ có 920 token,
    reasoning chiếm 918, content rỗng). Ngân sách mới phải có sàn đủ rộng."""
    assert _batch_token_budget(6) >= 3000
    assert _batch_token_budget(1) >= 3000
    assert _batch_token_budget(15) > _batch_token_budget(6)
    assert _batch_token_budget(50) <= 8000


# --- Hybrid: Free Dictionary trước, Groq dự phòng (chốt 01/11/2026) ---
from json import (
    dumps as _json_dumps,  # alias vì các fake post dùng tham số tên `json` cho payload
)


@pytest.mark.asyncio
async def test_batch_fill_dictionary_hit_skips_generation():
    """Từ điển chốt được đúng 1 sense có ví dụ -> dùng câu từ điển, AI chỉ
    tốn 1 lần gọi DỊCH (không sinh ví dụ), bằng GROQ_BATCH_MODEL."""
    import config as backend_config

    service = AIService()
    items = [{"id": "c1", "term": "polite", "pos": "adj", "definition": "lịch sự, lễ phép"}]
    dict_senses = {
        "polite": [{
            "pos": "adjective",
            "definition": "Having good manners.",
            "example": "Please be polite to the new guests.",
        }]
    }
    prompts_seen = []

    async def _fake_post(url, headers=None, json=None, timeout=None):  # json = payload
        prompts_seen.append(json["messages"][0]["content"])
        assert "groq.com" not in url or json["model"] == backend_config.GROQ_BATCH_MODEL
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {"choices": [{"message": {"content": _json_dumps([
            {"key": "k_0", "example_vi": "Hãy lịch sự với những vị khách mới."}
        ])}}]}
        return resp

    with patch(
        "services.dictionary_service.get_sense_examples_many",
        new=AsyncMock(return_value=dict_senses),
    ), patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=_fake_post)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test")
        assert len(res["results"]) == 1
        r = res["results"][0]
        assert r["example"] == "Please be polite to the new guests."
        assert r["example_vi"] == "Hãy lịch sự với những vị khách mới."
        # Đúng 1 lần gọi AI và đó là lần dịch, không phải lần sinh ví dụ
        assert mock_http.post.call_count == 1
        assert "translator" in prompts_seen[0]


@pytest.mark.asyncio
async def test_batch_fill_dictionary_ambiguous_falls_back_to_generation():
    """2 sense cùng pos đều có ví dụ -> không đoán sense, để AI sinh bám
    đúng nghĩa tiếng Việt của thẻ."""
    service = AIService()
    items = [{"id": "c1", "term": "yield", "pos": "v", "definition": "nhường đường"}]
    dict_senses = {"yield": [
        {"pos": "verb", "definition": "To give way.", "example": "Yield the right of way to pedestrians."},
        {"pos": "verb", "definition": "To produce.", "example": "Adding 3 and 4 yields a result of 7."},
    ]}
    prompts_seen = []

    async def _fake_post(url, headers=None, json=None, timeout=None):  # json = payload
        prompts_seen.append(json["messages"][0]["content"])
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {"choices": [{"message": {"content": _json_dumps([{
            "key": "k_0",
            "example": "Drivers must yield to pedestrians at this crossing.",
            "example_vi": "Tài xế phải nhường đường cho người đi bộ ở vạch sang đường này.",
        }])}}]}
        return resp

    with patch(
        "services.dictionary_service.get_sense_examples_many",
        new=AsyncMock(return_value=dict_senses),
    ), patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=_fake_post)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test")
        assert len(res["results"]) == 1
        assert "Drivers must yield" in res["results"][0]["example"]
        # Chỉ gọi AI sinh, không gọi dịch
        assert mock_http.post.call_count == 1
        assert "translator" not in prompts_seen[0]


@pytest.mark.asyncio
async def test_batch_fill_dictionary_translation_failure_falls_back_to_generation():
    """Từ điển có câu nhưng lần gọi dịch lỗi -> item rơi về đường sinh bằng AI."""
    service = AIService()
    items = [{"id": "c1", "term": "scarce", "pos": "adj", "definition": "khan hiếm"}]
    dict_senses = {"scarce": [{
        "pos": "adjective",
        "definition": "Not plentiful.",
        "example": "Water is scarce in the dry season.",
    }]}
    calls = {"translate": 0, "generate": 0}

    async def _fake_post(url, headers=None, json=None, timeout=None):  # json = payload
        prompt = json["messages"][0]["content"]
        if "translator" in prompt:
            calls["translate"] += 1
            raise Exception("translation boom")
        calls["generate"] += 1
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {"choices": [{"message": {"content": _json_dumps([{
            "key": "k_0",
            "example": "Clean water became scarce after the long drought.",
            "example_vi": "Nước sạch trở nên khan hiếm sau đợt hạn hán kéo dài.",
        }])}}]}
        return resp

    with patch(
        "services.dictionary_service.get_sense_examples_many",
        new=AsyncMock(return_value=dict_senses),
    ), patch("services.ai_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.post = AsyncMock(side_effect=_fake_post)
        mock_client.return_value = mock_http

        res = await service.batch_fill_examples(items, groq_api_key="gsk_test")
        assert len(res["results"]) == 1
        # Kết quả đến từ đường sinh AI, không phải câu từ điển chưa dịch
        assert "became scarce" in res["results"][0]["example"]
        assert calls["translate"] >= 1
        assert calls["generate"] >= 1


def test_extract_json_unwrap_and_salvage():
    from services.ai_service import _extract_json, _extract_json_list

    wrapped = '{"items": [{"key": "k_0", "example": "She tried hard.", "example_vi": "Cô ấy đã cố gắng."}]}'
    assert len(_extract_json_list(wrapped)) == 1
    assert _extract_json_list(wrapped)[0]["key"] == "k_0"

    # Regular suggestion dict with "examples" must stay a dict in _extract_json
    suggestion = '{"word": "try", "definition": "cố gắng", "examples": ["Try again."]}'
    assert isinstance(_extract_json(suggestion), dict)
    assert _extract_json(suggestion)["definition"] == "cố gắng"

    truncated = (
        '[{"key": "k_0", "example": "He stopped early.", "example_vi": "Anh ấy dừng sớm."}, '
        '{"key": "k_1", "example": "They were'
    )
    salvaged = _extract_json_list(truncated)
    assert len(salvaged) == 1
    assert salvaged[0]["key"] == "k_0"


def test_sentence_contains_term_extended_forms():
    assert _sentence_contains_term("She tried her best to win.", "try") is True
    assert _sentence_contains_term("The train stopped at the station.", "stop") is True
    assert _sentence_contains_term("He felt much better yesterday.", "feel") is True
    assert _sentence_contains_term("We left the office at six.", "leave") is True
    assert _sentence_contains_term("They took the budget into account.", "take sth into account") is True
    # Must NOT match phrase when only 1 word matches and the rest of the phrase is absent
    assert _sentence_contains_term("They took the bus home.", "take sth into account") is False


def test_definition_matches_lemma_prevents_wrong_sense():
    from services.ai_service import _definition_matches_lemma

    assert _definition_matches_lemma("nhường đường", "mang lại sản lượng", "tạo ra hoặc mang lại kết quả") is False
    assert _definition_matches_lemma("kiên cường, bền bỉ", "kiên cường", "có khả năng phục hồi nhanh") is True


@pytest.mark.asyncio
async def test_batch_fill_uses_local_word_bank_first():
    service = AIService()
    items = [{"id": "c1", "term": "resilient", "pos": "adj", "definition": "kiên cường", "needs_ipa": True}]
    local_hit = {
        "k_0": {
            "example": "Children are remarkably resilient after difficult changes.",
            "example_vi": "Trẻ em phục hồi đáng kinh ngạc sau những thay đổi khó khăn.",
            "ipa": "/rɪˈzɪl.jənt/",
        }
    }
    with patch("services.ai_service._lookup_local_word_bank_examples", return_value=local_hit), \
         patch("services.ai_service.get_shared_http_client") as mock_client:
        res = await service.batch_fill_examples(items, groq_api_key="gsk_test")
        assert len(res["results"]) == 1
        assert res["results"][0]["example"] == local_hit["k_0"]["example"]
        assert res["results"][0]["example_vi"] == local_hit["k_0"]["example_vi"]
        assert not mock_client.called
