import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.phonetics_service import get_batch_ipa, get_word_ipa


def test_phonetics_service_single_word():
    assert get_word_ipa("adapt") == "/əˈdæpt/"
    assert get_word_ipa("amusement") == "/əˈmjuz.mənt/"
    assert get_word_ipa("debtor") == "/ˈdɛt.ər/"

def test_phonetics_service_with_pos_and_example():
    ipa = get_word_ipa("adapt (v)\nThis movie was adapted from a famous novel.")
    assert ipa == "/əˈdæpt/"

def test_phonetics_service_batch():
    terms = ["company (n)", "cover (v)", "fortune"]
    res = get_batch_ipa(terms)
    assert "company (n)" in res
    assert res["company (n)"] == "/ˈkəm.pə.ni/"
    assert res["fortune"] == "/ˈfɔr.tʃən/"

def test_phonetics_service_multi_word():
    assert get_word_ipa("take off") == "/teɪk ɔf/"
    assert get_word_ipa("break down (phrasal verb)") == "/breɪk daʊn/"
    assert get_word_ipa("in spite of") == "/ɪn spaɪt əv/"

def test_phonetics_service_abbreviations():
    ipa_sb = get_word_ipa("look after sb")
    assert "lʊk ˈæf.tər" in ipa_sb
    assert "səm" in ipa_sb or "sʌm" in ipa_sb

def test_phonetics_service_full_pos_tags():
    assert get_word_ipa("abandon (noun)") == "/əˈbæn.dən/"
    assert get_word_ipa("concentrate (verb)") == "/ˈkɑn.sənˌtreɪt/"
    assert get_word_ipa("extraordinary (adjective)") == "/ˌɛk.strəˈɔr.dəˌnɛr.i/"

def test_phonetics_service_with_inline_quotes_example():
    assert get_word_ipa('balance (n) "I checked my bank balance online."') == "/ˈbæl.əns/"

def test_phonetics_service_with_inline_unquoted_sentence_after_pos():
    assert get_word_ipa('balance (n) I checked my bank balance online.') == "/ˈbæl.əns/"

def test_normalize_single_card_multiline_and_ipa_brackets():
    from services.quizlet_scraper import normalize_single_card
    
    # 1. BT18 multiline term with example
    c1 = {
        "term": "adapt (v)\nThis movie was adapted from a famous novel.",
        "ipa": "/əˈdæpt/",
        "definition": "chuyển thể",
        "example": ""
    }
    res1, mod1 = normalize_single_card(c1)
    assert mod1 is True
    assert res1["term"] == "adapt (v)"
    assert res1["example"] == "This movie was adapted from a famous novel."
    assert res1["pos"]["tag"] == "v"
    
    # 2. Bracketed, curly, or parenthesized IPA in term
    c2 = {
        "term": "phenomenon [fəˈnɑməˌnɑn] (n)",
        "ipa": "",
        "definition": "hiện tượng"
    }
    res2, mod2 = normalize_single_card(c2)
    assert mod2 is True
    assert res2["ipa"] == "/fəˈnɑməˌnɑn/"
    assert res2["term"] == "phenomenon (n)"
    
    # 3. Vietnamese slashes in definition must NOT be treated as IPA
    c3 = {
        "term": "aunt",
        "ipa": "/ænt/",
        "definition": "gái dì/cô/bác"
    }
    res3, _mod3 = normalize_single_card(c3)
    assert res3["definition"] == "gái dì/cô/bác"
    assert res3["ipa"] == "/ænt/"

    # 4. Definition with embedded English example, VN translation, POS, and IPA
    c4 = {
        "term": "hit",
        "ipa": "/hɪt/",
        "definition": "đánh; đấm; đập The ball hit the window. Quả bóng đập vào cửa (v) /hɪt/",
        "example": ""
    }
    res4, mod4 = normalize_single_card(c4)
    assert mod4 is True
    assert res4["definition"] == "đánh; đấm; đập"
    assert res4["example"] == "The ball hit the window."
    assert res4["example_vi"] == "Quả bóng đập vào cửa"
    assert res4["pos"]["tag"] == "v"
    
    # 5. Whole question sentence should not have sentence-wide IPA
    c5 = {
        "term": "Which of the following is NOT an example of symbiosis?",
        "ipa": "/wɪʧ əv ðə ˈfɑloʊɪŋ ɪz nɑt ən ɪgˈzæmpəl əv ˌsɪmbaɪˈoʊsəs/",
        "definition": "microbes passing across the placenta"
    }
    res5, mod5 = normalize_single_card(c5)
    assert mod5 is True
    assert res5["ipa"] == ""


def test_phonetics_service_strips_inline_ipa_and_oov_returns_empty():
    from services.phonetics_service import clean_term_for_phonetics
    from services.quizlet_scraper import decompose_definition

    # Bracketed and slash-enclosed IPA must not pollute get_word_ipa into duplicate tokens
    assert get_word_ipa("phenomenon [fəˈnɑməˌnɑn] (n)") == "/fəˈnɑ.məˌnɑn/"
    assert get_word_ipa("fluid [ˈfluːɪd] (n)") == "/flu.ɪd/"
    assert get_word_ipa("fluid /ˈfluːɪd/ (n)") == "/flu.ɪd/"

    # OOV words must return empty string "", never wrap raw English word as "/electroreception/"
    assert get_word_ipa("electroreception (n)") == ""

    # Legitimate slash compounds like "and/or" must survive clean_term_for_phonetics
    assert clean_term_for_phonetics("and/or") == "and or"

    # decompose_definition must not treat Vietnamese slash-separated meanings as IPA
    d_vn = decompose_definition("nhựa cây / chất lỏng / dung dịch", "fluid")
    assert d_vn["ipa"] is None
    assert "chất lỏng" in d_vn["definition"]


def test_phonetics_cache_shared_across_pos_and_no_sqlite_leaks(monkeypatch):
    import sqlite3

    from services import phonetics_service

    # Trigger initial load if lazy, then ensure subsequent lookups never open sqlite3.connect
    get_word_ipa("warm")
    if hasattr(phonetics_service, "get_word_ipa") and hasattr(phonetics_service.get_word_ipa, "cache_clear"):
        phonetics_service.get_word_ipa.cache_clear()

    def _forbid_sqlite(*args, **kwargs):
        raise AssertionError("sqlite3.connect must not be called during phonetics lookups")

    monkeypatch.setattr(sqlite3, "connect", _forbid_sqlite)

    assert get_word_ipa("adapt (v)") == "/əˈdæpt/"
    assert get_word_ipa("adapt (n)") == "/əˈdæpt/"
    assert get_word_ipa("ADAPT") == "/əˈdæpt/"

    info = phonetics_service.get_word_ipa.cache_info()
    assert info.currsize == 1, f"Expected single shared cache entry across POS variants, got currsize={info.currsize}"
    assert info.hits >= 2


def test_phonetics_batch_rejects_overlong_terms():
    from fastapi.testclient import TestClient
    from main import app

    overlong = "a" * 201
    res_map = get_batch_ipa(["adapt", overlong])
    assert res_map["adapt"] == "/əˈdæpt/"
    assert res_map[overlong] == ""

    tc = TestClient(app)
    resp = tc.post("/api/phonetics/batch", json={"terms": [overlong]})
    assert resp.status_code == 422


def test_phonetics_cmu_dict_preloaded_and_batch_ignores_non_str():
    """#14: Canary check that _CMU_DICT & private eng_to_ipa path work without SQLite fallback and get_batch_ipa handles non-str."""
    from services import phonetics_service

    assert phonetics_service._CMU_DICT is not None and len(phonetics_service._CMU_DICT) > 1000
    assert phonetics_service._ipa_cached("hello") != ""
    res = get_batch_ipa(["adapt", 123, {"unhashable": True}, None])
    assert res == {"adapt": "/əˈdæpt/"}


