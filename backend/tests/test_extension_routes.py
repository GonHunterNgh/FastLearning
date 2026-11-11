"""Test thuần cho helper của extension routes (không cần DB/FastAPI app).

Chạy: cd backend && python -m pytest tests/test_extension_routes.py -q
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from routes.extension_routes import ExtensionCardRequest, build_card, find_duplicate


def _payload(**kw):
    base = dict(term="acquire", definition="có được", pos="v")
    base.update(kw)
    return ExtensionCardRequest(**base)


def test_build_card_shape_matches_frontend():
    card = build_card(_payload(ipa="/əˈkwaɪə(r)/", example="They acquire skills."), 123)
    assert card["id"] == "card-123-0"
    assert card["term"] == "acquire"
    assert card["pos"] == "v" and isinstance(card["pos"], str)  # pos phai la CHUOI (bai hoc muc 38)
    assert card["ipa"] == "/əˈkwaɪə(r)/"
    assert card["definition"] == "có được"
    assert card["example"] == "They acquire skills."
    assert card["example_vi"] == ""
    assert card["isLoadingAi"] is False
    assert card["aiOptions"] == {"definitions": [], "examples": []}
    assert card["senses"] == [] and card["matchedExamples"] == []


def test_build_card_unknown_pos_falls_back_other():
    assert build_card(_payload(pos="weird"), 1)["pos"] == "other"
    assert build_card(_payload(pos="n"), 1)["pos"] == "n"


def test_find_duplicate_case_insensitive():
    cards = [{"term": "Acquire"}, "not-a-dict", {"term": "  "}]
    assert find_duplicate(cards, "acquire") is True
    assert find_duplicate(cards, " ACQUIRE ") is True
    assert find_duplicate(cards, "obtain") is False
    assert find_duplicate(cards, "   ") is False
