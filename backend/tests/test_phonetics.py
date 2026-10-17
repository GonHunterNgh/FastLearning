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

def test_phonetics_service_multi_word():
    assert get_word_ipa("take off") == "/teɪk ɔf/"
    assert get_word_ipa("break down (phrasal verb)") == "/breɪk daʊn/"
    assert get_word_ipa("in spite of") == "/ɪn spaɪt əv/"

def test_phonetics_service_abbreviations():
    ipa_sb = get_word_ipa("look after sb")
    assert "lʊk ˈæftər" in ipa_sb
    assert "səm" in ipa_sb or "sʌm" in ipa_sb

def test_phonetics_service_full_pos_tags():
    assert get_word_ipa("abandon (noun)") == "/əˈbændən/"
    assert get_word_ipa("concentrate (verb)") == "/ˈkɑnsənˌtreɪt/"
    assert get_word_ipa("extraordinary (adjective)") == "/ˌɛkstrəˈɔrdəˌnɛri/"

def test_phonetics_service_with_inline_quotes_example():
    assert get_word_ipa('balance (n) "I checked my bank balance online."') == "/ˈbæləns/"

def test_phonetics_service_with_inline_unquoted_sentence_after_pos():
    assert get_word_ipa('balance (n) I checked my bank balance online.') == "/ˈbæləns/"

