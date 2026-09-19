import pytest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.phonetics_service import get_word_ipa, get_batch_ipa

def test_phonetics_service_single_word():
    assert get_word_ipa("adapt") == "/əˈdæpt/"
    assert get_word_ipa("amusement") == "/əmˈjuzmənt/"
    assert get_word_ipa("debtor") == "/ˈdɛtər/"

def test_phonetics_service_with_pos_and_example():
    ipa = get_word_ipa("adapt (v)\nThis movie was adapted from a famous novel.")
    assert ipa == "/əˈdæpt/"

def test_phonetics_service_batch():
    terms = ["company (n)", "cover (v)", "fortune"]
    res = get_batch_ipa(terms)
    assert "company (n)" in res
    assert res["company (n)"] == "/ˈkəmpəˌni/"
    assert res["fortune"] == "/ˈfɔrʧən/"
