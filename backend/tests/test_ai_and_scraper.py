import pytest
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.quizlet_scraper import parse_quizlet_html, QuizletScrapeResult
from services.ai_service import AIService, parse_ai_json_response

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
    from main import app
    from fastapi.testclient import TestClient
    from auth import create_access_token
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
    from main import app
    from fastapi.testclient import TestClient
    from services.quizlet_scraper import QuizletScrapeResult, save_cached_quizlet_set, get_cached_quizlet_set
    from database import SessionLocal
    from models import QuizletCache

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
    from services.quizlet_scraper import decompose_definition, create_parsed_term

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
    from services.quizlet_scraper import parse_quizlet_html, QuizletBlockedException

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
        def read(self):
            return self._payload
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
