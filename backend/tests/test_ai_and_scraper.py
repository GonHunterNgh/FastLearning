import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.ai_service import parse_ai_json_response
from services.quizlet_scraper import QuizletScrapeResult, parse_quizlet_html


def test_parse_quizlet_json_ld():
    mock_html = """
    <html>
      <head>
        <title>TOEIC 500 Words Flashcards | Quizlet</title>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "QuizletStudySet",
          "name": "TOEIC 500 Words",
          "hasPart": [
            {
              "@type": "Flashcard",
              "text": "abundant",
              "definition": "dồi dào, nhiều"
            },
            {
              "@type": "Flashcard",
              "text": "commute",
              "definition": "đi lại (đi làm)"
            }
          ]
        }
        </script>
      </head>
      <body></body>
    </html>
    """
    result = parse_quizlet_html(mock_html)
    assert isinstance(result, QuizletScrapeResult)
    assert result.title == "TOEIC 500 Words"
    assert len(result.terms) == 2
    assert result.terms[0]["term"] == "abundant"
    assert result.terms[0]["definition"] == "dồi dào, nhiều"

def test_parse_quizlet_next_data():
    mock_data = {
        "props": {
            "pageProps": {
                "set": {
                    "title": "Academic Vocabulary",
                    "terms": [
                        {"word": "crucial", "definition": "cực kỳ quan trọng"},
                        {"word": "elaborate", "definition": "tỉ mỉ, chi tiết"}
                    ]
                }
            }
        }
    }
    mock_html = f"""
    <html>
      <body>
        <script id="__NEXT_DATA__" type="application/json">
          {json.dumps(mock_data)}
        </script>
      </body>
    </html>
    """
    result = parse_quizlet_html(mock_html)
    assert result.title == "Academic Vocabulary"
    assert len(result.terms) == 2
    assert result.terms[0]["term"] == "crucial"

def test_parse_ai_json_response():
    raw_llm_output = """
    ```json
    [
      {
        "term": "perseverance",
        "ipa": "/ˌpɜː.sɪˈvɪə.rəns/",
        "definition": "sự kiên trì, bền bỉ",
        "example": "Through hard work and perseverance, she succeeded.",
        "example_vi": "Bằng sự chăm chỉ và kiên trì, cô ấy đã thành công."
      }
    ]
    ```
    """
    cards = parse_ai_json_response(raw_llm_output)
    assert len(cards) == 1
    assert cards[0]["term"] == "perseverance"
    assert cards[0]["ipa"] == "/ˌpɜː.sɪˈvɪə.rəns/"
    assert "kiên trì" in cards[0]["definition"]

@pytest.mark.asyncio
async def test_generate_sense_examples_mock():
    from auth import create_access_token
    from fastapi.testclient import TestClient
    from main import app
    client = TestClient(app)
    token = create_access_token({"sub": "1", "username": "scraper_tester", "role": "user"})
    headers = {"Authorization": f"Bearer {token}"}

    # Test endpoint rejects empty word/senses
    res = client.post("/api/ai/sense-examples", json={"word": "", "senses": []}, headers=headers)
    assert res.status_code == 422

    # Test endpoint handles valid payload
    res = client.post("/api/ai/sense-examples", json={
        "word": "mentor",
        "senses": [{"id": "s1", "definition": "người cố vấn"}]
    }, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert isinstance(data["examples"], list)
    if data["examples"]:
        assert data["examples"][0]["id"] == "s1"
        assert "en" in data["examples"][0]
        assert "vi" in data["examples"][0]

def test_incomplete_cache_guard_and_purge():
    from database import SessionLocal
    from fastapi.testclient import TestClient
    from main import app
    from models import QuizletCache
    from services.quizlet_scraper import (
        QuizletScrapeResult,
        get_cached_quizlet_set,
        save_cached_quizlet_set,
    )

    client = TestClient(app)
    qid = "999999999"

    # Clean up first
    db = SessionLocal()
    try:
        db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
        db.commit()
    finally:
        db.close()

    # 1. Guard against truncated set
    truncated_res = QuizletScrapeResult(
        title="1000 Từ Vựng Cốt Lõi",
        terms=[{"term": f"word_{i}", "definition": f"def_{i}"} for i in range(100)],
        total_declared=1000
    )
    save_cached_quizlet_set(qid, truncated_res)
    # Should NOT be in cache
    assert get_cached_quizlet_set(qid) is None

    # 2. Complete set can be saved
    full_res = QuizletScrapeResult(
        title="1000 Từ Vựng Cốt Lõi",
        terms=[{"term": f"word_{i}", "definition": f"def_{i}"} for i in range(100)],
        total_declared=100
    )
    save_cached_quizlet_set(qid, full_res)
    cached = get_cached_quizlet_set(qid)
    assert cached is not None
    assert len(cached.terms) == 100

    # 3. Purge endpoint deletes it (requires admin token)
    from auth import create_access_token
    from models import User
    db = SessionLocal()
    try:
        admin_user = db.query(User).filter(User.role == "admin", User.is_approved == True).first()
        if not admin_user:
            admin_user = User(username="admin_scraper_test", hashed_password="pw", role="admin", is_approved=True)
            db.add(admin_user)
            db.commit()
            db.refresh(admin_user)
        admin_token = create_access_token({"sub": str(admin_user.id), "username": admin_user.username, "role": "admin", "tv": admin_user.token_version or 0})
    finally:
        db.close()
    del_res = client.delete(f"/api/import-quizlet/cache/{qid}", headers={"Authorization": f"Bearer {admin_token}"})
    assert del_res.status_code == 200
    assert del_res.json()["deleted_count"] == 1
    assert get_cached_quizlet_set(qid) is None

def test_decompose_definition_and_create_parsed_term():
    from services.quizlet_scraper import create_parsed_term

    # Case 1: Standard card with POS, IPA, example
    raw_defn = "một (art) /ə/ hoặc /eɪ/, /ən/ | Ví dụ: A mouse is eating an apple."
    res = create_parsed_term("a/an", raw_defn)
    assert res is not None
    assert res["term"] == "a/an"
    assert res["definition"] == "một"
    assert res["pos"] == "art"
    assert "/ə/" in res["ipa"]
    assert res["example"] == "A mouse is eating an apple."

    # Case 2: Card with translation following example
    raw_defn2 = "về (prep) /əˈbaʊt/ | Ví dụ: Tell me about your job. Kể cho tôi về công việc"
    res2 = create_parsed_term("about", raw_defn2)
    assert res2 is not None
    assert res2["definition"] == "về"
    assert res2["pos"] == "prep"
    assert res2["example"] == "Tell me about your job."
    assert "Kể cho tôi" in res2["example_vi"]

    # Case 3: Embedded sentence without "| Ví dụ:" delimiter
    raw_defn3 = "đánh; đấm; đập The ball hit the window. Quả bóng đập vào cửa (v) /hɪt/"
    res3 = create_parsed_term("hit", raw_defn3)
    assert res3 is not None
    assert res3["definition"] == "đánh; đấm; đập"
    assert res3["pos"] == "v"
    assert res3["example"] == "The ball hit the window."
    assert "Quả bóng" in res3["example_vi"]



def test_parse_quizlet_html_does_not_false_block_valid_next_data_with_turnstile_script():
    from services.quizlet_scraper import QuizletBlockedException, parse_quizlet_html

    valid_html_with_cf_script = """
    <html>
    <head>
        <title>Extra Scripts Flashcards | Quizlet</title>
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>
    </head>
    <body>
        <script id="__NEXT_DATA__" type="application/json">
        {
            "props": {
                "pageProps": {
                    "setTitle": "Extra scripts",
                    "set": {
                        "terms": [
                            {"word": "just a moment", "definition": "chờ một chút"},
                            {"word": "client", "definition": "khách hàng"}
                        ]
                    }
                }
            }
        }
        </script>
    </body>
    </html>
    """
    res = parse_quizlet_html(valid_html_with_cf_script)
    assert res.title == "Extra scripts"
    assert len(res.terms) == 2
    assert res.terms[1]["term"] == "client"

    blocked_html = "<html><head><title>Chờ một chút...</title></head><body>cf-turnstile</body></html>"
    with pytest.raises(QuizletBlockedException):
        parse_quizlet_html(blocked_html)


def test_scraperapi_rotates_past_http_500_to_next_key(monkeypatch):
    import io
    import urllib.error
    import urllib.request

    from services.quizlet_scraper import _fetch_via_scraperapi

    calls = []

    class _FakeResp:
        def __init__(self, payload: bytes):
            self._payload = payload
        def read(self, amt=None):
            return self._payload if amt is None else self._payload[:amt]
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False

    def _fake_urlopen(req, timeout=30):
        calls.append(req.full_url)
        if len(calls) == 1:
            raise urllib.error.HTTPError(
                req.full_url, 500, "Internal Server Error", hdrs=None, fp=io.BytesIO(b"Request failed, try again")
            )
        return _FakeResp(b"<html>ok</html>")

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)
    html_out = _fetch_via_scraperapi(
        "https://quizlet.com/vn/840233614/extra-scripts-flash-cards/?i=523vfq&x=1jqt",
        api_keys=["key_first_111111", "key_second_222222"],
    )
    assert html_out == "<html>ok</html>"
    assert len(calls) == 2
    assert "api_key=key_first_111111" in calls[0]
    assert "api_key=key_second_222222" in calls[1]
    assert "%3Fi%3D523vfq%26x%3D1jqt" in calls[0]


def _build_next_data_html(
    *,
    redux_count: int = 0,
    page_props_set_num_terms: int | None = None,
    page_props_terms_count: int = 0,
    title: str = "Big Quizlet Set",
) -> str:
    import json
    studiable_items = [
        {
            "cardSides": [
                {"label": "word", "media": [{"plainText": f"word{i}"}]},
                {"label": "definition", "media": [{"plainText": f"nghia {i}"}]},
            ]
        }
        for i in range(redux_count)
    ]
    page_props: dict = {"setTitle": title}
    if redux_count > 0:
        page_props["dehydratedReduxStateKey"] = json.dumps(
            {"studyModesCommon": {"studiableData": {"studiableItems": studiable_items}}}
        )
    if page_props_set_num_terms is not None:
        page_props["set"] = {"title": title, "numTerms": page_props_set_num_terms}
    if page_props_terms_count > 0:
        page_props["terms"] = [
            {"word": f"word{i}", "definition": f"nghia {i}"}
            for i in range(page_props_terms_count)
        ]
    payload = json.dumps({"props": {"pageProps": page_props}})
    return f'<html><head><title>{title}</title></head><body><script id="__NEXT_DATA__" type="application/json">{payload}</script></body></html>'


@pytest.mark.asyncio
async def test_scrape_quizlet_url_expands_print_for_pageprops_numterms_and_unknown_preview(monkeypatch):
    from services import quizlet_scraper as qs

    url = "https://quizlet.com/vn/999888777/big-set-flash-cards/"
    monkeypatch.setattr(qs, "get_cached_quizlet_set", lambda _qid: None)
    monkeypatch.setattr(qs, "_fetch_html_sync", lambda _u: (_ for _ in ()).throw(qs.QuizletBlockedException("403")))

    async def _fail_pw(_u):
        raise qs.QuizletBlockedException("cf")

    monkeypatch.setattr(qs, "_fetch_html_playwright", _fail_pw)
    monkeypatch.setattr(qs, "get_scraper_api_keys", lambda: ["fake_key_123456"])
    monkeypatch.setattr(qs, "_enrich_terms_with_ipa", lambda terms: terms)

    persisted = []

    async def _fake_persist(qid, res, force_refetch):
        persisted.append((qid, len(res.terms), res.total_declared))

    monkeypatch.setattr(qs, "_persist_scrape_cache", _fake_persist)

    # Case A: Redux has 100 preview cards, total 200 lives in pageProps.set.numTerms -> must detect is_truncated & expand via /print
    std_html_a = _build_next_data_html(redux_count=100, page_props_set_num_terms=200)
    print_html_200 = _build_next_data_html(page_props_terms_count=200, page_props_set_num_terms=200)
    parsed_a = qs.parse_quizlet_html(std_html_a)
    assert parsed_a.total_declared == 200
    assert parsed_a.is_truncated is True

    calls = []

    def _fake_scraper_a(target_url, keys):
        calls.append(target_url)
        return print_html_200 if target_url.endswith("/print") else std_html_a

    monkeypatch.setattr(qs, "_fetch_via_scraperapi", _fake_scraper_a)
    res_a = await qs.scrape_quizlet_url(url)
    assert len(res_a.terms) == 200
    assert any(u.endswith("/999888777/print") for u in calls)
    assert persisted[-1] == ("999888777", 200, 200)

    # Case B: Preview returns 100 cards with NO numTerms metadata (total_declared=None) -> must try /print and get 200
    std_html_b = _build_next_data_html(redux_count=100, page_props_set_num_terms=None)
    calls.clear()

    def _fake_scraper_b(target_url, keys):
        calls.append(target_url)
        return print_html_200 if target_url.endswith("/print") else std_html_b

    monkeypatch.setattr(qs, "_fetch_via_scraperapi", _fake_scraper_b)
    res_b = await qs.scrape_quizlet_url(url)
    assert len(res_b.terms) == 200
    assert any(u.endswith("/999888777/print") for u in calls)

    # Case C: Preview returns 100 cards with total_declared=None AND /print fails -> returns 100 cards WITHOUT caching as complete
    persisted.clear()

    def _fake_scraper_c(target_url, keys):
        if target_url.endswith("/print"):
            raise RuntimeError("print blocked")
        return std_html_b

    monkeypatch.setattr(qs, "_fetch_via_scraperapi", _fake_scraper_c)
    res_c = await qs.scrape_quizlet_url(url)
    assert len(res_c.terms) == 100
    assert persisted == []


@pytest.mark.asyncio
async def test_scrape_quizlet_url_falls_back_to_print_on_standard_error_or_empty(monkeypatch):
    from services import quizlet_scraper as qs

    url = "https://quizlet.com/vn/999888778/fallback-set-flash-cards/"
    monkeypatch.setattr(qs, "get_cached_quizlet_set", lambda _qid: None)
    monkeypatch.setattr(qs, "_fetch_html_sync", lambda _u: (_ for _ in ()).throw(qs.QuizletBlockedException("403")))

    async def _fail_pw(_u):
        raise qs.QuizletBlockedException("cf")

    monkeypatch.setattr(qs, "_fetch_html_playwright", _fail_pw)
    monkeypatch.setattr(qs, "get_scraper_api_keys", lambda: ["fake_key_123456"])
    monkeypatch.setattr(qs, "_enrich_terms_with_ipa", lambda terms: terms)

    persisted = []

    async def _fake_persist(qid, res, force_refetch):
        persisted.append((qid, len(res.terms)))

    monkeypatch.setattr(qs, "_persist_scrape_cache", _fake_persist)
    print_html_200 = _build_next_data_html(page_props_terms_count=200, page_props_set_num_terms=200)

    # Case 1: Standard URL raises fetch/parse error -> /print fallback still succeeds with 200 terms
    def _scraper_std_raises(target_url, keys):
        if target_url.endswith("/print"):
            return print_html_200
        raise RuntimeError("standard URL 500")

    monkeypatch.setattr(qs, "_fetch_via_scraperapi", _scraper_std_raises)
    res_err = await qs.scrape_quizlet_url(url)
    assert len(res_err.terms) == 200
    assert persisted[-1] == ("999888778", 200)

    # Case 2: Standard URL parses 0 terms -> /print fallback still succeeds with 200 terms
    empty_html = "<html><head><title>Empty</title></head><body><div>no cards</div></body></html>"

    def _scraper_std_empty(target_url, keys):
        if target_url.endswith("/print"):
            return print_html_200
        return empty_html

    monkeypatch.setattr(qs, "_fetch_via_scraperapi", _scraper_std_empty)
    res_empty = await qs.scrape_quizlet_url(url)
    assert len(res_empty.terms) == 200
    assert persisted[-1] == ("999888778", 200)


@pytest.mark.asyncio
async def test_scrape_quizlet_url_preserves_known_total_when_print_incomplete(monkeypatch):
    from services import quizlet_scraper as qs

    url = "https://quizlet.com/vn/999888779/partial-print-flash-cards/"
    monkeypatch.setattr(qs, "get_cached_quizlet_set", lambda _qid: None)
    monkeypatch.setattr(qs, "_fetch_html_sync", lambda _u: (_ for _ in ()).throw(qs.QuizletBlockedException("403")))

    async def _fail_pw(_u):
        raise qs.QuizletBlockedException("cf")

    monkeypatch.setattr(qs, "_fetch_html_playwright", _fail_pw)
    monkeypatch.setattr(qs, "get_scraper_api_keys", lambda: ["fake_key_123456"])
    monkeypatch.setattr(qs, "_enrich_terms_with_ipa", lambda terms: terms)

    persisted = []

    async def _fake_persist(qid, res, force_refetch):
        persisted.append((qid, len(res.terms), res.total_declared, res.is_truncated))

    monkeypatch.setattr(qs, "_persist_scrape_cache", _fake_persist)

    # Case 1: Standard returns 100/200, /print returns same 100 with no total -> must preserve total=200, is_truncated=True, NOT cache
    std_100_of_200 = _build_next_data_html(redux_count=100, page_props_set_num_terms=200)
    print_100_no_total = _build_next_data_html(page_props_terms_count=100, page_props_set_num_terms=None)

    monkeypatch.setattr(
        qs,
        "_fetch_via_scraperapi",
        lambda target_url, keys: print_100_no_total if target_url.endswith("/print") else std_100_of_200,
    )
    res_same = await qs.scrape_quizlet_url(url)
    assert len(res_same.terms) == 100
    assert res_same.total_declared == 200
    assert res_same.is_truncated is True
    assert persisted == []

    # Case 2: Standard returns 100/300, /print returns 200 with no total -> adopts 200 terms, preserves total=300, is_truncated=True, NOT cache
    std_100_of_300 = _build_next_data_html(redux_count=100, page_props_set_num_terms=300)
    print_200_no_total = _build_next_data_html(page_props_terms_count=200, page_props_set_num_terms=None)

    monkeypatch.setattr(
        qs,
        "_fetch_via_scraperapi",
        lambda target_url, keys: print_200_no_total if target_url.endswith("/print") else std_100_of_300,
    )
    res_more_but_partial = await qs.scrape_quizlet_url(url)
    assert len(res_more_but_partial.terms) == 200
    assert res_more_but_partial.total_declared == 300
    assert res_more_but_partial.is_truncated is True
    assert persisted == []


@pytest.mark.asyncio
async def test_scrape_quizlet_url_skips_print_fallback_on_scraperapi_protected_500(monkeypatch):
    import io
    import urllib.error
    import urllib.request

    from services import quizlet_scraper as qs

    url = "https://quizlet.com/vn/999888780/protected-set-flash-cards/"
    monkeypatch.setattr(qs, "get_cached_quizlet_set", lambda _qid: None)
    monkeypatch.setattr(qs, "_fetch_html_sync", lambda _u: (_ for _ in ()).throw(qs.QuizletBlockedException("403")))

    async def _fail_pw(_u):
        raise qs.QuizletBlockedException("cf")

    monkeypatch.setattr(qs, "_fetch_html_playwright", _fail_pw)
    monkeypatch.setattr(qs, "get_scraper_api_keys", lambda: ["fake_key_protected"])

    urlopen_calls = []

    def _fake_urlopen(req, timeout=30):
        urlopen_calls.append(req.full_url)
        raise urllib.error.HTTPError(
            req.full_url,
            500,
            "Internal Server Error",
            hdrs=None,
            fp=io.BytesIO(
                b"Request failed. For protected domains please enable premium=true or ultra_premium=true."
            ),
        )

    monkeypatch.setattr(urllib.request, "urlopen", _fake_urlopen)

    with pytest.raises(qs.QuizletBlockedException):
        await qs.scrape_quizlet_url(url)

    assert len(urlopen_calls) == 1
    assert "%2Fprint" not in urlopen_calls[0]

