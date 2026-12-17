import sys
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services import dictionary_service as ds


@pytest.fixture(autouse=True)
def _clear_dict_cache():
    ds.clear_cache()
    yield
    ds.clear_cache()


SAMPLE_PAYLOAD = [
    {
        "word": "yield",
        "meanings": [
            {"partOfSpeech": "verb", "definitions": [
                {"definition": "To give way.", "example": "Yield the right of way to pedestrians."},
                {"definition": "To surrender."},
                {"definition": "To produce.", "example": "Adding 3 and 4 yields 7."},
            ]},
            {"partOfSpeech": "noun", "definitions": [
                {"definition": "A product.", "example": "The yield this year is high."},
            ]},
        ],
    }
]


def test_parse_entries_only_senses_with_examples():
    senses = ds.parse_entries(SAMPLE_PAYLOAD)
    assert len(senses) == 3
    assert senses[0]["pos"] == "verb"
    assert senses[0]["example"].startswith("Yield the right of way")
    # Payload lỗi (404 trả object) hoặc None -> list rỗng, không raise
    assert ds.parse_entries({"title": "No Definitions Found"}) == []
    assert ds.parse_entries(None) == []


def test_pick_example_rules():
    senses = ds.parse_entries(SAMPLE_PAYLOAD)
    # Không pos + nhiều ứng viên -> không đoán sense
    assert ds.pick_example(senses, "") is None
    # pos noun -> đúng 1 sense noun có ví dụ
    picked = ds.pick_example(senses, "n")
    assert picked is not None and picked["pos"] == "noun"
    # pos verb -> 2 ứng viên -> None
    assert ds.pick_example(senses, "v") is None
    # pos không sense nào khớp -> None (không lấy ví dụ sai loại từ)
    assert ds.pick_example(senses, "adj") is None
    # Đúng 1 sense duy nhất trên toàn bộ -> lấy luôn kể cả không truyền pos
    single = [{"pos": "adjective", "definition": "d", "example": "Be polite."}]
    assert ds.pick_example(single, "") is single[0]


@pytest.mark.asyncio
async def test_get_sense_examples_caches_and_handles_404():
    ok = MagicMock()
    ok.status_code = 200
    ok.json.return_value = SAMPLE_PAYLOAD
    missing = MagicMock()
    missing.status_code = 404
    with patch("services.dictionary_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=[ok, missing])
        mock_client.return_value = mock_http

        senses = await ds.get_sense_examples("Yield")
        assert len(senses) == 3
        # Lần 2 cùng từ -> lấy cache, không gọi API nữa
        again = await ds.get_sense_examples("yield")
        assert again == senses
        assert mock_http.get.call_count == 1

        none_found = await ds.get_sense_examples("zzzznotaword")
        assert none_found == []
        assert mock_http.get.call_count == 2


@pytest.mark.asyncio
async def test_get_sense_examples_network_error_returns_empty_not_cached():
    with patch("services.dictionary_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=Exception("boom"))
        mock_client.return_value = mock_http
        assert await ds.get_sense_examples("polite") == []
        # Lỗi mạng không được cache -> lần gọi sau vẫn thử API lại
        assert await ds.get_sense_examples("polite") == []
        assert mock_http.get.call_count == 2


@pytest.mark.asyncio
async def test_get_sense_examples_retries_once_on_502():
    bad = MagicMock()
    bad.status_code = 502
    ok = MagicMock()
    ok.status_code = 200
    ok.json.return_value = SAMPLE_PAYLOAD
    with patch("services.dictionary_service.get_shared_http_client") as mock_client, \
         patch("services.dictionary_service.asyncio.sleep", new_callable=AsyncMock):
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=[bad, ok])
        mock_client.return_value = mock_http
        senses = await ds.get_sense_examples("yield")
        assert len(senses) == 3
        assert mock_http.get.call_count == 2


@pytest.mark.asyncio
async def test_get_sense_examples_502_twice_returns_empty_not_cached():
    bad = MagicMock()
    bad.status_code = 502
    ok = MagicMock()
    ok.status_code = 200
    ok.json.return_value = SAMPLE_PAYLOAD
    with patch("services.dictionary_service.get_shared_http_client") as mock_client, \
         patch("services.dictionary_service.asyncio.sleep", new_callable=AsyncMock):
        mock_http = MagicMock()
        mock_http.get = AsyncMock(side_effect=[bad, bad, ok])
        mock_client.return_value = mock_http
        # 502 hai lần liên tiếp -> rỗng ở lượt này...
        assert await ds.get_sense_examples("yield") == []
        assert mock_http.get.call_count == 2
        # ...nhưng KHÔNG bị cache, lần tra sau vẫn thử lại và thành công
        senses = await ds.get_sense_examples("yield")
        assert len(senses) == 3
        assert mock_http.get.call_count == 3


@pytest.mark.asyncio
async def test_get_sense_examples_many_dedupes_terms():
    ok = MagicMock()
    ok.status_code = 200
    ok.json.return_value = SAMPLE_PAYLOAD
    with patch("services.dictionary_service.get_shared_http_client") as mock_client:
        mock_http = MagicMock()
        mock_http.get = AsyncMock(return_value=ok)
        mock_client.return_value = mock_http
        out = await ds.get_sense_examples_many(["Yield", "yield", " "])
        assert list(out.keys()) == ["yield"]
        assert len(out["yield"]) == 3
        assert mock_http.get.call_count == 1
