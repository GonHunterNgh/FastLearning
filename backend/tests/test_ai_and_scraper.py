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
    client = TestClient(app)
    # Test endpoint rejects empty word/senses
    res = client.post("/api/ai/sense-examples", json={"word": "", "senses": []})
    assert res.status_code == 422

    # Test endpoint handles valid payload
    res = client.post("/api/ai/sense-examples", json={
        "word": "mentor",
        "senses": [{"id": "s1", "definition": "người cố vấn"}]
    })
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

    # 3. Purge endpoint deletes it
    del_res = client.delete(f"/api/import-quizlet/cache/{qid}")
    assert del_res.status_code == 200
    assert del_res.json()["deleted_count"] == 1
    assert get_cached_quizlet_set(qid) is None
