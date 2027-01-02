"""Tests for Phase 1: Dictionary Level 2 schema, monotonic seed guard, Unified API,
secure heteronym TTS, and shared/linguistics.js sync invariant.
"""

import hashlib
import json
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import Base, apply_schema_migrations, get_db
from main import app
from models import DictMiss, WordBankLemma
from routes.dictionary_routes import invalidate_suggest_cache
from services.tts_service import (
    build_tts_cache_input,
    normalize_for_cache,
    sanitize_server_ipa,
)
from tools.vocab_pipeline.seed_library import (
    seed_library_from_dir,
    write_dataset_manifest,
)


@pytest.fixture()
def dict_db(tmp_path):
    db_file = tmp_path / "dict_test.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    apply_schema_migrations(target_engine=eng)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    db = Session()
    try:
        # Seed two heteronym senses for "record" + one normal word "acquire"
        db.add_all([
            WordBankLemma(
                lemma_id="record__n",
                word="record",
                pos="n",
                ipa="/ˈrekɔːd/",
                ipa_us="/ˈrekərd/",
                cefr="B1",
                frequency_rank=300,
                meaning_en="a written account or best achievement",
                meaning_vi="bản ghi chép; kỷ lục",
                example_en="She broke the world record.",
                example_vi="Cô ấy đã phá kỷ lục thế giới.",
                collocations='["break a record", "keep a record"]',
                word_family='["recorder", "recording"]',
                synonyms='["document", "archive"]',
                antonyms="[]",
                confusables='[{"word": "record (v)", "note_vi": "động từ nhấn âm 2 /rɪˈkɔːd/"}]',
                register="neutral",
                source_kind="base_ai_verified",
                field_sources='{"meaning":"base","examples":"base_ai_verified","relations":"base_ai_verified"}',
                dataset_version="2026.11.29-r1",
                status="published",
            ),
            WordBankLemma(
                lemma_id="record__v",
                word="record",
                pos="v",
                ipa="/rɪˈkɔːd/",
                ipa_us="/rɪˈkɔːrd/",
                cefr="B1",
                frequency_rank=420,
                meaning_en="to capture sound or information",
                meaning_vi="ghi âm; ghi lại",
                example_en="We need to record the meeting.",
                example_vi="Chúng ta cần ghi âm cuộc họp.",
                collocations='["record a video"]',
                word_family='["recording"]',
                synonyms='["capture", "log"]',
                antonyms='["erase"]',
                confusables="[]",
                register="neutral",
                source_kind="base_ai",
                field_sources='{"meaning":"base","examples":"base_ai","relations":"base_ai"}',
                dataset_version="2026.11.29-r1",
                status="published",
            ),
            WordBankLemma(
                lemma_id="acquire__v",
                word="acquire",
                pos="v",
                ipa="/əˈkwaɪə(r)/",
                ipa_us="/əˈkwaɪər/",
                cefr="B2",
                frequency_rank=1100,
                meaning_en="to gain or obtain",
                meaning_vi="đạt được; tiếp thu",
                example_en="Students acquire new skills quickly.",
                example_vi="Học sinh tiếp thu kỹ năng mới rất nhanh.",
                collocations='["acquire skills"]',
                word_family='["acquisition", "acquired"]',
                synonyms='["obtain", "gain"]',
                antonyms='["lose"]',
                confusables='[{"word": "inquire", "note_vi": "hỏi thăm, điều tra"}]',
                register="formal",
                source_kind="curated",
                field_sources='{"meaning":"curated","examples":"curated","relations":"curated"}',
                reviewed_by="human:thoai",
                dataset_version="2026.11.29-r1",
                status="published",
            ),
        ])
        db.commit()
        invalidate_suggest_cache()
        yield db
    finally:
        db.close()
        invalidate_suggest_cache()


@pytest.fixture()
def client(dict_db):
    def _override_db():
        yield dict_db

    app.dependency_overrides[get_db] = _override_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_lookup_exact_and_context_pos_ranking(client):
    # Without context: higher frequency noun comes first
    r1 = client.get("/api/dict/lookup", params={"term": "record"})
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["found"] is True
    assert body1["degraded"] is False
    assert body1["primary_lemma_id"] == "record__n"
    assert len(body1["entries"]) == 2
    assert body1["entries"][0]["synonyms"] == ["document", "archive"]

    # With verb context ("to record"): verb sense should be promoted first
    r2 = client.get("/api/dict/lookup", params={"term": "record", "context": "We want to record the song."})
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["primary_lemma_id"] == "record__v"


def test_lookup_inflected_form_matches_base_lemma(client):
    r = client.get("/api/dict/lookup", params={"term": "acquiring"})
    assert r.status_code == 200
    data = r.json()
    assert data["found"] is True
    assert data["primary_lemma_id"] == "acquire__v"
    assert data["source_kind"] == "curated"


def test_lookup_context_pos_mismatch_falls_back_to_live_context_sense(client, dict_db):
    dict_db.add(WordBankLemma(
        lemma_id="book__n",
        word="book",
        pos="n",
        ipa="/bʊk/",
        ipa_us="/bʊk/",
        cefr="A1",
        frequency_rank=200,
        meaning_en="a set of printed pages",
        meaning_vi="quyển sách",
        short_meaning_vi="quyển sách",
        status="published",
    ))
    dict_db.commit()
    fake_verb = {
        "ok": True,
        "term": "book",
        "lemma": "book",
        "posTag": "v",
        "posLabel": "Động từ",
        "ipa": "/bʊk/",
        "meaningVi": "đặt chỗ, đặt phòng",
        "definitionEn": "to arrange to have a seat or room at a particular time",
        "example": "I want to book a room.",
        "exampleVi": "Tôi muốn đặt một căn phòng.",
    }
    with patch("routes.dictionary_routes.lookup_word_with_context", new=AsyncMock(return_value=fake_verb)):
        r = client.get("/api/dict/lookup", params={"term": "book", "context": "I want to book a room."})
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["reason"] == "context_pos_fallback"
    assert body["entries"][0]["pos"] == "v"
    assert body["entries"][0]["meaning_vi"] == "đặt chỗ, đặt phòng"
    # WordBank noun entry is preserved as secondary entry
    assert len(body["entries"]) == 2
    assert body["entries"][1]["lemma_id"] == "book__n"


def test_lookup_ves_plurals_and_possessives(client, dict_db):
    dict_db.add(WordBankLemma(
        lemma_id="knife__n",
        word="knife",
        pos="n",
        ipa="/naɪf/",
        ipa_us="/naɪf/",
        cefr="A2",
        frequency_rank=900,
        meaning_en="a cutting tool",
        meaning_vi="con dao",
        short_meaning_vi="con dao",
        status="published",
    ))
    dict_db.commit()
    r1 = client.get("/api/dict/lookup", params={"term": "knives"})
    assert r1.status_code == 200
    assert r1.json()["found"] is True
    assert r1.json()["primary_lemma_id"] == "knife__n"

    r2 = client.get("/api/dict/lookup", params={"term": "knife's"})
    assert r2.status_code == 200
    assert r2.json()["found"] is True
    assert r2.json()["primary_lemma_id"] == "knife__n"


def test_suggest_matches_vietnamese_meanings(client):
    r = client.get("/api/dict/suggest", params={"q": "kỷ lục"})
    assert r.status_code == 200
    items = r.json()["items"]
    assert any(it["term"] == "record" for it in items)

    # Secondary POS (record__v) Vietnamese meaning must also be searchable
    r_v = client.get("/api/dict/suggest", params={"q": "ghi âm"})
    assert r_v.status_code == 200
    assert any(it["term"] == "record" for it in r_v.json()["items"])

    # Pure ASCII query must NOT leak Vietnamese-only substring matches
    r_en = client.get("/api/dict/suggest", params={"q": "ba"})
    assert r_en.status_code == 200
    assert all("ba" in it["term"].lower() for it in r_en.json()["items"])


def test_lookup_vietnamese_query_matches_wordbank_without_logging_miss(client, dict_db):
    r = client.get("/api/dict/lookup", params={"term": "kỷ lục"})
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["matched_word"] == "record"
    assert dict_db.query(DictMiss).filter(DictMiss.term_norm == "kỷ lục").first() is None

    # Vietnamese words with acute on 'e' (bé, xé) must NOT pollute dict_misses
    r_be = client.get("/api/dict/lookup", params={"term": "bé"})
    assert r_be.status_code == 200
    assert r_be.json()["found"] is False
    assert dict_db.query(DictMiss).filter(DictMiss.term_norm == "bé").first() is None

    # LIKE wildcards (%, _) in Vietnamese query must be escaped
    r_wild = client.get("/api/dict/lookup", params={"term": "%á%"})
    assert r_wild.status_code == 200
    assert r_wild.json()["found"] is False

    # Multi-word English accented loanwords must NOT be treated as Vietnamese
    from routes.dictionary_routes import _has_vietnamese_diacritics
    assert _has_vietnamese_diacritics("déjà vu") is False
    assert _has_vietnamese_diacritics("café au lait") is False
    assert _has_vietnamese_diacritics("résumé writing") is False
    assert _has_vietnamese_diacritics("quán café") is True


def test_lookup_vietnamese_exact_short_meaning_not_cutoff_by_high_freq_substrings(client, dict_db):
    # Insert 55 high-frequency substring matches (> limit 50) and 1 low-frequency part-exact match
    for i in range(55):
        dict_db.add(WordBankLemma(
            lemma_id=f"subword{i}__n",
            word=f"subword{i}",
            pos="n",
            frequency_rank=10 + i,
            short_meaning_vi=f"một kiểu đẹp lòng thứ {i}",
            meaning_vi=f"một kiểu đẹp lòng thứ {i}",
            status="published",
        ))
    dict_db.add(WordBankLemma(
        lemma_id="beautiful__adj",
        word="beautiful",
        pos="adj",
        frequency_rank=8500,
        short_meaning_vi="xinh / đẹp / tốt",
        meaning_vi="xinh / đẹp / tốt",
        status="published",
    ))
    dict_db.commit()

    r = client.get("/api/dict/lookup", params={"term": "đẹp"})
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["matched_word"] == "beautiful"

    # Suggest must ALSO rank exact Vietnamese short-meaning part ahead of high-freq substrings
    from routes.dictionary_routes import _suggest_cache
    _suggest_cache.invalidate()
    rs = client.get("/api/dict/suggest", params={"q": "đẹp", "limit": 5})
    assert rs.status_code == 200
    assert rs.json()["items"][0]["term"] == "beautiful"


def test_backend_lemma_candidates_ambiguous_and_uk_us_inflected():
    from services.context_lookup_service import lemma_candidates
    bases = lemma_candidates("bases")
    assert bases[0] == "bases"
    assert bases.index("base") < bases.index("basis")
    assert "color" in lemma_candidates("colours")
    assert "center" in lemma_candidates("centres")
    assert "organize" in lemma_candidates("organised")
    assert "flors" not in lemma_candidates("flours")
    assert "contors" not in lemma_candidates("contours")
    assert "curriculum" in lemma_candidates("curricula")


def test_lookup_pos_alias_normalization_in_wordbank(client, dict_db):
    dict_db.add(WordBankLemma(
        lemma_id="sprint__verb",
        word="sprint",
        pos="verb",
        ipa="/sprɪnt/",
        ipa_us="/sprɪnt/",
        cefr="B1",
        frequency_rank=3000,
        meaning_en="run at full speed",
        meaning_vi="chạy nước rút",
        short_meaning_vi="chạy nước rút",
        status="published",
    ))
    dict_db.commit()
    mock_fb = AsyncMock(return_value={"ok": False})
    with patch("routes.dictionary_routes.lookup_word_with_context", new=mock_fb):
        r = client.get("/api/dict/lookup", params={"term": "sprint", "context": "I want to sprint fast."})
    assert r.status_code == 200
    assert r.json()["primary_lemma_id"] == "sprint__verb"
    mock_fb.assert_not_awaited()


def test_lookup_context_pos_mismatch_keeps_wordbank_when_fallback_pos_still_wrong(client, dict_db):
    dict_db.add(WordBankLemma(
        lemma_id="book__n",
        word="book",
        pos="n",
        ipa="/bʊk/",
        ipa_us="/bʊk/",
        cefr="A1",
        frequency_rank=200,
        meaning_en="a set of printed pages",
        meaning_vi="quyển sách",
        short_meaning_vi="quyển sách",
        status="published",
    ))
    dict_db.commit()
    wrong_pos_fb = {
        "ok": True,
        "term": "book",
        "lemma": "book",
        "posTag": "n",
        "posLabel": "Danh từ",
        "ipa": "/bʊk/",
        "meaningVi": "sách",
        "definitionEn": "a book",
    }
    with patch("routes.dictionary_routes.lookup_word_with_context", new=AsyncMock(return_value=wrong_pos_fb)):
        r = client.get("/api/dict/lookup", params={"term": "book", "context": "I want to book a room."})
    assert r.status_code == 200
    body = r.json()
    assert body["degraded"] is False
    assert body["primary_lemma_id"] == "book__n"


def test_lookup_strips_trailing_pos_parens(client):
    r = client.get("/api/dict/lookup", params={"term": "acquire (v.)"})
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["primary_lemma_id"] == "acquire__v"
    assert body["degraded"] is False


def test_lookup_and_ipa_ignore_unpublished_lemmas(client, dict_db):
    dict_db.add(WordBankLemma(
        lemma_id="secretword__n",
        word="secretword",
        pos="n",
        ipa="/ˈsiːkrət/",
        meaning_vi="từ nháp chưa xuất bản",
        status="draft",
    ))
    dict_db.commit()
    with patch("routes.dictionary_routes.lookup_word_with_context", new=AsyncMock(return_value={"ok": False, "errorCode": "LOOKUP_UNAVAILABLE"})):
        r = client.get("/api/dict/lookup", params={"term": "secretword"})
    assert r.status_code == 200
    assert r.json()["found"] is False
    assert r.json()["reason"] == "LOOKUP_UNAVAILABLE"

    r_ipa = client.get("/api/dict/ipa", params={"term": "secretword"})
    assert r_ipa.status_code == 200
    assert r_ipa.json()["ipaUk"] is None


def test_lookup_miss_logs_dict_misses_and_maps_camelcase_fallback(client, dict_db):
    # Matches real camelCase contract of services.context_lookup_service.lookup_word_with_context
    fake_fb = {
        "ok": True,
        "term": "Serendipity",
        "lemma": "serendipity",
        "posTag": "n",
        "posLabel": "Danh từ",
        "ipa": "/ˌserənˈdɪpəti/",
        "meaningVi": "sự tình cờ may mắn",
        "definitionEn": "happy chance",
        "example": "Finding that book was pure serendipity.",
        "exampleVi": "Tìm thấy cuốn sách đó là sự tình cờ may mắn.",
    }
    with patch("routes.dictionary_routes.lookup_word_with_context", new=AsyncMock(return_value=fake_fb)):
        r = client.get("/api/dict/lookup", params={"term": "Serendipity"})
    assert r.status_code == 200
    body = r.json()
    assert body["found"] is True
    assert body["degraded"] is True
    assert body["reason"] == "fallback_live"
    assert body["source_kind"] == "fallback"
    entry = body["entries"][0]
    assert entry["word"] == "serendipity"
    assert entry["pos"] == "n"
    assert entry["meaning_vi"] == "sự tình cờ may mắn"
    assert entry["meaning_en"] == "happy chance"
    assert entry["example_en"] == "Finding that book was pure serendipity."
    assert entry["example_vi"] == "Tìm thấy cuốn sách đó là sự tình cờ may mắn."

    miss = dict_db.query(DictMiss).filter(DictMiss.term_norm == "serendipity").first()
    assert miss is not None
    assert miss.hit_count == 1

    # Error dict {"ok": False} MUST return found=False
    with patch(
        "routes.dictionary_routes.lookup_word_with_context",
        new=AsyncMock(return_value={"ok": False, "errorCode": "LOOKUP_UNAVAILABLE"}),
    ):
        r_err = client.get("/api/dict/lookup", params={"term": "zzzzunknownword"})
    assert r_err.status_code == 200
    assert r_err.json()["found"] is False
    assert r_err.json()["degraded"] is True
    assert r_err.json()["reason"] == "LOOKUP_UNAVAILABLE"


def test_suggest_prefix_and_dataset_version_reload(client, dict_db):
    r = client.get("/api/dict/suggest", params={"q": "rec"})
    assert r.status_code == 200
    items = r.json()["items"]
    assert any(it["term"] == "record" for it in items)

    # Simulate a new seed version in DB + expire TTL check
    dict_db.add(WordBankLemma(
        lemma_id="recommend__v",
        word="recommend",
        pos="v",
        ipa="/ˌrekəˈmend/",
        meaning_vi="đề xuất; khuyên dùng",
        dataset_version="2026.11.29-r2",
        status="published",
    ))
    dict_db.commit()
    from routes.dictionary_routes import _suggest_cache

    _suggest_cache._last_checked = (
        time.monotonic() - _suggest_cache.TTL_SECONDS - 1.0
    )  # force TTL expiry check

    r2 = client.get("/api/dict/suggest", params={"q": "rec"})
    terms = [it["term"] for it in r2.json()["items"]]
    assert "recommend" in terms


def test_ipa_and_random_endpoints(client):
    r_ipa = client.get("/api/dict/ipa", params={"term": "record"})
    assert r_ipa.status_code == 200
    assert r_ipa.json()["ipaUk"] == "/ˈrekɔːd/"
    assert r_ipa.json()["ipaUs"] == "/ˈrekərd/"

    r_rand = client.get("/api/dict/random", params={"cefr": "B1", "limit": 1})
    assert r_rand.status_code == 200
    assert len(r_rand.json()["items"]) == 1
    assert r_rand.json()["items"][0]["cefr"] == "B1"

    r_bad = client.get("/api/dict/random", params={"cefr": "Z9"})
    assert r_bad.status_code == 400


def test_monotonic_field_group_seed_guard_and_intentional_override(dict_db, tmp_path):
    # Attempt to downgrade curated `acquire__v` with lower-rank `base` -> must be blocked
    bank_path = tmp_path / "word_bank.jsonl"
    sets_path = tmp_path / "library_sets.json"
    sets_path.write_text("[]", encoding="utf-8")

    downgrade_rec = {
        "lemma_id": "acquire__v",
        "word": "acquire",
        "pos": "v",
        "meaning_vi": "BỊ GHI ĐÈ SAI",
        "example_en": "Bad generic example.",
        "source_kind": "base",
    }
    bank_path.write_text(json.dumps(downgrade_rec, ensure_ascii=False) + "\n", encoding="utf-8")

    res = seed_library_from_dir(dict_db, seed_dir=tmp_path)
    row = dict_db.query(WordBankLemma).filter(WordBankLemma.lemma_id == "acquire__v").first()
    assert row.meaning_vi == "đạt được; tiếp thu"
    assert res["lemmas_skipped_guard"] == 1

    # Field-group upgrade on `record__v`: meaning is `base`, examples is `base_ai` ->
    # incoming `base` meaning fix SHOULD update meaning without downgrading `base_ai` examples!
    partial_rec = {
        "lemma_id": "record__v",
        "word": "record",
        "pos": "v",
        "ipa": "/rɪˈkɔːd/",
        "ipa_us": "/rɪˈkɔːrd/",
        "cefr": "B1",
        "meaning_en": "to capture sound or data",
        "meaning_vi": "ghi âm; ghi hình; ghi lại",
        "example_en": "Generic fallback example",
        "example_vi": "Ví dụ generic",
        "source_kind": "base",
        "field_sources": {"meaning": "base", "examples": "base", "relations": "base"},
    }
    bank_path.write_text(json.dumps(partial_rec, ensure_ascii=False) + "\n", encoding="utf-8")
    seed_library_from_dir(dict_db, seed_dir=tmp_path)
    rec_v = dict_db.query(WordBankLemma).filter(WordBankLemma.lemma_id == "record__v").first()
    assert rec_v.meaning_vi == "ghi âm; ghi hình; ghi lại"
    assert rec_v.example_en == "We need to record the meeting."  # protected by examples=base_ai!

    # Intentional curated override with newer dataset_version + reviewed_by MUST succeed
    override_rec = {
        "lemma_id": "acquire__v",
        "word": "acquire",
        "pos": "v",
        "meaning_vi": "đạt được; lĩnh hội (đã duyệt r2)",
        "example_en": "She acquired fluency in English.",
        "example_vi": "Cô ấy đã đạt được sự trôi chảy tiếng Anh.",
        "source_kind": "curated",
        "reviewed_by": "human:thoai",
        "dataset_version": "2026.11.29-r2",
    }
    bank_path.write_text(json.dumps(override_rec, ensure_ascii=False) + "\n", encoding="utf-8")
    manifest = write_dataset_manifest(seed_dir=tmp_path, dataset_version="2026.11.29-r2")
    assert manifest["dataset_version"] == "2026.11.29-r2"
    assert manifest["source_kind_counts"]["curated"] == 1

    seed_library_from_dir(dict_db, seed_dir=tmp_path)
    row2 = dict_db.query(WordBankLemma).filter(WordBankLemma.lemma_id == "acquire__v").first()
    assert row2.meaning_vi == "đạt được; lĩnh hội (đã duyệt r2)"
    assert row2.dataset_version == "2026.11.29-r2"

    # Incoming `curated` WITHOUT reviewed_by or with OLDER version MUST NOT overwrite existing curated
    unauthorized_curated = {
        "lemma_id": "acquire__v",
        "word": "acquire",
        "pos": "v",
        "meaning_vi": "BỊ ĐÈ KHÔNG CÓ REVIEWED_BY",
        "source_kind": "curated",
        "dataset_version": "2026.11.29-r1",
    }
    bank_path.write_text(json.dumps(unauthorized_curated, ensure_ascii=False) + "\n", encoding="utf-8")
    seed_library_from_dir(dict_db, seed_dir=tmp_path)
    row3 = dict_db.query(WordBankLemma).filter(WordBankLemma.lemma_id == "acquire__v").first()
    assert row3.meaning_vi == "đạt được; lĩnh hội (đã duyệt r2)"

    # Numeric version comparison: r10 > r2 MUST succeed (even though "r10" < "r2" lexicographically)
    r10_curated = {
        "lemma_id": "acquire__v",
        "word": "acquire",
        "pos": "v",
        "meaning_vi": "đạt được; lĩnh hội (r10)",
        "source_kind": "curated",
        "reviewed_by": "human:thoai",
        "dataset_version": "2026.11.29-r10",
    }
    bank_path.write_text(json.dumps(r10_curated, ensure_ascii=False) + "\n", encoding="utf-8")
    seed_library_from_dir(dict_db, seed_dir=tmp_path)
    row4 = dict_db.query(WordBankLemma).filter(WordBankLemma.lemma_id == "acquire__v").first()
    assert row4.meaning_vi == "đạt được; lĩnh hội (r10)"
    assert row4.dataset_version == "2026.11.29-r10"


def test_tts_resolve_server_ipa_and_ssml_phoneme(dict_db, tmp_path):
    import asyncio

    from routes.tts_routes import _resolve_server_ipa
    from services.tts_service import TTSService

    # Matching word + lemma_id resolves UK/US IPA from DB
    assert _resolve_server_ipa(dict_db, "record__n", "record", "en-GB-SoniaNeural") == "ˈrekɔːd"
    assert _resolve_server_ipa(dict_db, "record__n", "record", "en-US-JennyNeural") == "ˈrekərd"
    assert _resolve_server_ipa(dict_db, "record__v", "record", "en-GB-SoniaNeural") == "rɪˈkɔːd"
    # Mismatched word MUST be rejected (returns None)
    assert _resolve_server_ipa(dict_db, "record__n", "acquire", "en-GB-SoniaNeural") is None
    assert _resolve_server_ipa(dict_db, "record__n", "record a song", "en-GB-SoniaNeural") is None

    # Verify TTSService embeds <phoneme alphabet='ipa'> in SSML when resolved_ipa is provided
    captured = {}

    class _FakeResp:
        status_code = 200
        content = b"ID3fake-mp3"
        text = ""

    class _FakeClient:
        async def post(self, url, headers=None, content=None):
            captured["ssml"] = content.decode("utf-8")
            return _FakeResp()

    svc = TTSService(speech_key="dummy-key", speech_region="southeastasia", cache_dir=str(tmp_path))
    with patch("services.tts_service.get_shared_http_client", return_value=_FakeClient()):
        audio, cached = asyncio.run(
            svc.synthesize_speech("record", voice="en-GB-SoniaNeural", resolved_ipa="/ˈrekɔːd/")
        )
    assert audio == b"ID3fake-mp3"
    assert cached is False
    assert "<phoneme alphabet='ipa' ph='ˈrekɔːd'>record</phoneme>" in captured["ssml"]


def test_tu_dien_spa_route_serves_html(client):
    dist_index = REPO_ROOT / "frontend" / "dist" / "index.html"
    if not dist_index.exists():
        pytest.skip("frontend/dist not built")
    r = client.get("/tu-dien")
    assert r.status_code == 200
    assert "text/html" in r.headers.get("content-type", "")


def test_tts_ipa_sanitization_and_cache_key_separation():
    # Valid IPA passes
    assert sanitize_server_ipa("/ˈrekɔːd/") == "ˈrekɔːd"
    assert sanitize_server_ipa("/əˈkwaɪə(r)/") == "əˈkwaɪə"
    # XML / SSML injection attempts are rejected
    assert sanitize_server_ipa("rek'><break time='5s'/>") is None
    assert sanitize_server_ipa("<script>alert(1)</script>") is None
    assert sanitize_server_ipa("a" * 80) is None

    # Different heteronym IPAs produce distinct cache keys for the same word
    k_noun = normalize_for_cache(build_tts_cache_input("record", "0%", "0%", "/ˈrekɔːd/"), "en-GB-SoniaNeural")
    k_verb = normalize_for_cache(build_tts_cache_input("record", "0%", "0%", "/rɪˈkɔːd/"), "en-GB-SoniaNeural")
    k_plain = normalize_for_cache(build_tts_cache_input("record", "0%", "0%", None), "en-GB-SoniaNeural")
    assert len({k_noun, k_verb, k_plain}) == 3


def test_shared_linguistics_synced_with_extension():
    src = REPO_ROOT / "shared" / "linguistics.js"
    dst = REPO_ROOT / "extension" / "src" / "linguistics.js"
    assert src.exists() and dst.exists()
    h1 = hashlib.sha256(src.read_bytes()).hexdigest()
    h2 = hashlib.sha256(dst.read_bytes()).hexdigest()
    assert h1 == h2, "shared/linguistics.js and extension/src/linguistics.js drifted; run scripts/sync-shared-extension.sh"


def test_lookup_include_senses_splits_distinct_english_meanings(client):
    from routes.dictionary_routes import (
        _attach_distinct_english_senses,
        _is_similar_sense,
    )

    # Distinct short senses sharing a common word ("not soft" vs "not easy") must not collapse
    assert not _is_similar_sense("not soft", "not easy")

    # POS alias normalization ("verb" == "v") and target_word scoping
    alias_entries = [
        {"word": "record", "pos": "verb", "meaning_en": "to capture sound or information"},
        {"word": "other", "pos": "v", "meaning_en": "unrelated word"},
    ]
    _attach_distinct_english_senses(
        alias_entries,
        [{"pos": "v", "definition": "to set down officially in writing", "example": "Record the minutes."}],
        target_word="record",
    )
    assert len(alias_entries[0].get("english_senses") or []) == 2
    assert "english_senses" not in alias_entries[1]

    mock_senses = [
        {"pos": "n", "definition": "a written account of events or best achievement", "example": ""},
        {"pos": "n", "definition": "a thin plastic disc on which music is stored", "example": "She bought a vinyl record."},
        {"pos": "v", "definition": "to set down in writing or capture audio", "example": "Record the lecture."},
    ]
    with patch("routes.dictionary_routes.get_all_senses", new=AsyncMock(return_value=mock_senses)):
        r = client.get("/api/dict/lookup", params={"term": "record", "include_senses": "1"})
    assert r.status_code == 200
    body = r.json()
    assert not body.get("senses_degraded")
    noun_entry = next(e for e in body["entries"] if e["lemma_id"] == "record__n")
    senses = noun_entry.get("english_senses") or []
    assert len(senses) == 2
    assert senses[0]["definition"] == "a written account or best achievement"
    assert "plastic disc" in senses[1]["definition"]
    assert senses[1]["example"] == "She bought a vinyl record."

    # Upstream failure marks senses_degraded=True while still returning WordBank entries
    with patch("routes.dictionary_routes.get_all_senses", new=AsyncMock(return_value=None)):
        r_deg = client.get("/api/dict/lookup", params={"term": "record", "include_senses": "1"})
    assert r_deg.status_code == 200
    assert r_deg.json().get("senses_degraded") is True
    assert len(r_deg.json()["entries"]) >= 1


def test_rich_entry_validation_and_sanitization():
    from services.dict_rich_service import (
        _extract_json_object,
        validate_and_normalize_rich_entry,
    )

    # Strips <think> reasoning blocks and fenced JSON
    raw_with_think = '<think>reasoning...</think>\n```json\n{"primary_meaning_vi": "ngân hàng", "parts_of_speech": []}\n```'
    assert _extract_json_object(raw_with_think)["primary_meaning_vi"] == "ngân hàng"

    # Rejects CJK pollution
    cjk_payload = {
        "parts_of_speech": [{"pos": "noun", "senses": [{"meaning_vi": "ngân hàng 银行", "gloss_en": "a bank"}]}]
    }
    assert validate_and_normalize_rich_entry(cjk_payload, "bank") is None

    # Rejects non-string meaning_vi (dict/list/int) instead of stringifying into cache
    bad_type_payload = {
        "parts_of_speech": [{"pos": "noun", "senses": [{"meaning_vi": {"vi": "ngân hàng"}, "gloss_en": "a bank"}]}]
    }
    assert validate_and_normalize_rich_entry(bad_type_payload, "bank") is None

    # Normalizes POS aliases, dedupes senses, strips headword from word_family, derives primary_meaning_vi
    valid_payload = {
        "overview_vi": '"Bank" là danh từ chỉ ngân hàng hoặc bờ sông.',
        "parts_of_speech": [
            {
                "pos": "noun",
                "senses": [
                    {
                        "meaning_vi": "ngân hàng",
                        "gloss_en": "a financial institution",
                        "example_en": "I went to the bank.",
                        "example_vi": "Tôi đến ngân hàng.",
                        "synonyms": [{"word": "bank", "gloss_vi": "self"}, {"word": "lender", "gloss_vi": "bên cho vay"}],
                    },
                    {
                        "meaning_vi": "ngân hàng",
                        "gloss_en": "duplicate vi",
                    },
                    {
                        "meaning_vi": "bờ sông",
                        "gloss_en": "land beside a river",
                        "example_en": "We sat on the river bank.",
                        "example_vi": "Chúng tôi ngồi trên bờ sông.",
                    },
                ],
            },
            {
                "pos": "verb",
                "senses": [
                    {
                        "meaning_vi": "gửi tiền vào ngân hàng",
                        "gloss_en": "to deposit money",
                        "example_en": "She banks her wages.",
                        "example_vi": "Cô ấy gửi tiền lương vào ngân hàng.",
                    }
                ],
            },
        ],
        "word_family": [
            {"word": "bank", "pos": "n", "gloss_vi": "self should be filtered"},
            {"word": "banker", "pos": "noun", "gloss_vi": "chủ ngân hàng"},
        ],
        "collocations": [
            {"phrase": "bank account", "meaning_vi": "tài khoản ngân hàng"},
        ],
    }
    norm = validate_and_normalize_rich_entry(valid_payload, "bank")
    assert norm is not None
    assert norm["primary_meaning_vi"] == "ngân hàng"
    assert [g["pos"] for g in norm["parts_of_speech"]] == ["n", "v"]
    assert len(norm["parts_of_speech"][0]["senses"]) == 2
    assert norm["parts_of_speech"][0]["senses"][0]["synonyms"] == [{"word": "lender", "gloss_vi": "bên cho vay"}]
    assert norm["word_family"] == [{"word": "banker", "pos": "n", "gloss_vi": "chủ ngân hàng"}]
    assert norm["collocations"] == [{"phrase": "bank account", "meaning_vi": "tài khoản ngân hàng"}]


def test_lookup_include_rich_caches_permanently_and_gracefully_falls_back(client, dict_db):
    from models import DictRichCache
    from services.dict_rich_service import clear_rich_runtime_state

    clear_rich_runtime_state()

    mock_rich = {
        "schema_version": 1,
        "word": "record",
        "primary_meaning_vi": "kỷ lục",
        "overview_vi": '"Record" là danh từ chỉ kỷ lục hoặc bản ghi, còn động từ nghĩa là ghi âm, ghi hình.',
        "parts_of_speech": [
            {
                "pos": "n",
                "senses": [
                    {
                        "meaning_vi": "kỷ lục",
                        "gloss_en": "the best achievement ever reached",
                        "example_en": "She broke the world record.",
                        "example_vi": "Cô ấy phá kỷ lục thế giới.",
                    }
                ],
            },
            {
                "pos": "v",
                "senses": [
                    {
                        "meaning_vi": "ghi âm, ghi hình",
                        "gloss_en": "to capture sound or video",
                        "example_en": "They recorded a new album.",
                        "example_vi": "Họ đã thu âm một album mới.",
                    }
                ],
            },
        ],
        "word_family": [{"word": "recording", "pos": "n", "gloss_vi": "bản thu âm"}],
        "collocations": [{"phrase": "break a record", "meaning_vi": "phá kỷ lục"}],
    }

    gen_mock = AsyncMock(return_value=(mock_rich, "test-model"))
    with patch("services.dict_rich_service.generate_rich_entry_from_llm", new=gen_mock):
        # Default lookup (extension path) must NEVER trigger LLM
        r0 = client.get("/api/dict/lookup", params={"term": "record"})
        assert r0.status_code == 200
        assert "rich_entry" not in r0.json()
        assert gen_mock.await_count == 0

        # First rich lookup triggers LLM once and persists to dict_rich_cache
        r1 = client.get("/api/dict/lookup", params={"term": "record", "include_rich": "1"})
        assert r1.status_code == 200
        b1 = r1.json()
        assert b1["rich_entry"]["primary_meaning_vi"] == "kỷ lục"
        assert len(b1["rich_entry"]["parts_of_speech"]) == 2
        assert not b1.get("rich_degraded")
        assert gen_mock.await_count == 1
        assert dict_db.query(DictRichCache).filter(DictRichCache.word_norm == "record").first() is not None

        # Second rich lookup serves from DB cache with 0 LLM calls
        r2 = client.get("/api/dict/lookup", params={"term": "record", "include_rich": "1"})
        assert r2.status_code == 200
        assert r2.json()["rich_entry"]["primary_meaning_vi"] == "kỷ lục"
        assert gen_mock.await_count == 1

    # LLM failure on uncached word marks rich_degraded=True, preserves WordBank entries, does not cache failure
    # and enters short negative cooldown so immediate retries do not hammer LLM
    fail_mock = AsyncMock(return_value=(None, ""))
    with patch("services.dict_rich_service.generate_rich_entry_from_llm", new=fail_mock):
        r_fail = client.get("/api/dict/lookup", params={"term": "acquire", "include_rich": "1"})
        assert r_fail.status_code == 200
        bf = r_fail.json()
        assert bf.get("rich_degraded") is True
        assert "rich_entry" not in bf
        assert len(bf["entries"]) >= 1
        assert dict_db.query(DictRichCache).filter(DictRichCache.word_norm == "acquire").first() is None
        assert fail_mock.await_count == 1

        r_cool = client.get("/api/dict/lookup", params={"term": "acquire", "include_rich": "1"})
        assert r_cool.status_code == 200
        assert r_cool.json().get("rich_degraded") is True
        assert fail_mock.await_count == 1
    clear_rich_runtime_state()


def test_lookup_rich_degraded_falls_back_to_include_senses(client):
    from services.dict_rich_service import clear_rich_runtime_state

    clear_rich_runtime_state()
    try:
        mock_senses = [
            {"pos": "n", "definition": "a written account of events or best achievement", "example": ""},
            {"pos": "n", "definition": "a thin plastic disc on which music is stored", "example": "She bought a vinyl record."},
        ]
        with (
            patch("services.dict_rich_service.generate_rich_entry_from_llm", new=AsyncMock(return_value=(None, ""))),
            patch("routes.dictionary_routes.get_all_senses", new=AsyncMock(return_value=mock_senses)),
        ):
            r = client.get(
                "/api/dict/lookup",
                params={"term": "record", "include_rich": "1", "include_senses": "1"},
            )
        assert r.status_code == 200
        body = r.json()
        assert body.get("rich_degraded") is True
        noun_entry = next(e for e in body["entries"] if e["lemma_id"] == "record__n")
        senses = noun_entry.get("english_senses") or []
        assert len(senses) == 2
        assert "plastic disc" in senses[1]["definition"]
    finally:
        clear_rich_runtime_state()


def test_rich_cache_revalidates_corrupt_schema_word_mismatch_and_idempotency(dict_db):
    from models import DictRichCache
    from services.dict_rich_service import (
        get_cached_rich_entry_sync,
        validate_and_normalize_rich_entry,
    )

    # PK column must not declare a redundant standalone index
    assert not any(
        [c.name for c in idx.columns] == ["word_norm"]
        for idx in DictRichCache.__table__.indexes
    )

    # Structurally invalid cached JSON (parts_of_speech is a string, not a list) must be rejected
    dict_db.add(
        DictRichCache(
            word_norm="corruptword",
            schema_version=1,
            payload_json=json.dumps({"word": "corruptword", "parts_of_speech": "n"}),
            model_used="llm_router",
        )
    )
    # Valid schema but mismatched word identity must be rejected
    dict_db.add(
        DictRichCache(
            word_norm="mismatchword",
            schema_version=1,
            payload_json=json.dumps({
                "word": "banana",
                "primary_meaning_vi": "quả chuối",
                "overview_vi": "Quả chuối.",
                "parts_of_speech": [{"pos": "n", "senses": [{"meaning_vi": "quả chuối", "gloss_en": "a yellow fruit"}]}],
            }),
            model_used="llm_router",
        )
    )
    dict_db.commit()
    assert get_cached_rich_entry_sync(dict_db, "corruptword") is None
    assert get_cached_rich_entry_sync(dict_db, "mismatchword") is None

    # Re-validation must be idempotent even when primary_meaning_vi falls back from a >80-char meaning_vi
    long_meaning = "một định nghĩa tiếng Việt rất dài vượt quá tám mươi ký tự để kiểm tra tính ổn định khi đọc lại từ cache"
    first_pass = validate_and_normalize_rich_entry(
        {"parts_of_speech": [{"pos": "n", "senses": [{"meaning_vi": long_meaning, "gloss_en": "long sense"}]}]},
        word="longword",
    )
    assert first_pass is not None
    assert len(first_pass["primary_meaning_vi"]) <= 80
    second_pass = validate_and_normalize_rich_entry(first_pass, word=first_pass["word"])
    assert second_pass == first_pass


def test_rich_semaphore_wait_respects_hard_timeout_and_single_flight(dict_db, monkeypatch):
    import asyncio

    import services.dict_rich_service as drs

    drs.clear_rich_runtime_state()
    try:
        monkeypatch.setattr(drs, "_MAX_CONCURRENT_LLM", 1)
        monkeypatch.setattr(drs, "_LLM_HARD_TIMEOUT_SECONDS", 0.08)

        sample_rich = {
            "schema_version": 1,
            "word": "beta",
            "primary_meaning_vi": "beta",
            "overview_vi": "test",
            "parts_of_speech": [{"pos": "n", "senses": [{"meaning_vi": "beta", "gloss_en": "second letter", "example_en": "", "example_vi": ""}]}],
            "word_family": [],
            "collocations": [],
        }

        queue_llm_calls = 0

        async def fast_llm(word, seed_entries=None):
            nonlocal queue_llm_calls
            queue_llm_calls += 1
            return {**sample_rich, "word": word}, "llm_router"

        async def _run_semaphore_timeout_then_retry():
            # Hold the single semaphore slot directly so beta MUST time out waiting on semaphore
            sem = drs._get_llm_semaphore()
            async with sem:
                t0 = time.monotonic()
                res_timeout = await drs._generate_and_persist("beta", "beta", bind=dict_db.get_bind())
                elapsed = time.monotonic() - t0
            # Semaphore is now free: beta must NOT be blocked by 120s LLM failure cooldown
            assert not drs._is_in_failed_cooldown("beta")
            res_retry = await drs._generate_and_persist("beta", "beta", bind=dict_db.get_bind())
            return res_timeout, elapsed, res_retry

        with patch("services.dict_rich_service.generate_rich_entry_from_llm", side_effect=fast_llm):
            res_timeout, elapsed, res_retry = asyncio.run(_run_semaphore_timeout_then_retry())
        assert res_timeout is None
        assert elapsed < 0.20, f"Semaphore wait bypassed hard timeout ({elapsed:.3f}s)"
        assert res_retry is not None and res_retry["word"] == "beta"
        assert queue_llm_calls == 1

        # Single-flight: 2 concurrent requests for the same uncached word call LLM exactly once
        drs.clear_rich_runtime_state()
        monkeypatch.setattr(drs, "_LLM_HARD_TIMEOUT_SECONDS", 2.0)
        call_count = 0

        async def counted_llm(word, seed_entries=None):
            nonlocal call_count
            call_count += 1
            await asyncio.sleep(0.03)
            return {**sample_rich, "word": word}, "llm_router"

        async def _run_single_flight():
            from sqlalchemy.orm import sessionmaker

            factory = sessionmaker(autocommit=False, autoflush=False, bind=dict_db.get_bind())
            s1, s2 = factory(), factory()
            try:
                return await asyncio.gather(
                    drs.get_or_generate_rich_entry(s1, "gamma"),
                    drs.get_or_generate_rich_entry(s2, "gamma"),
                )
            finally:
                s1.close()
                s2.close()

        with patch("services.dict_rich_service.generate_rich_entry_from_llm", side_effect=counted_llm):
            r_a, r_b = asyncio.run(_run_single_flight())
        assert call_count == 1
        assert r_a is not None and r_b is not None
    finally:
        drs.clear_rich_runtime_state()


def test_rich_generation_rate_limit_caps_guest_user_and_admin():
    import uuid

    from routes.dictionary_routes import (
        _RICH_GEN_LIMITS_PER_MINUTE,
        _allow_rich_llm_generation,
    )
    from starlette.requests import Request

    suffix = uuid.uuid4().hex[:8]

    def _make_req(ip: str = "10.99.0.99") -> Request:
        return Request({"type": "http", "headers": [], "client": (ip, 12345)})

    guest_ip = f"10.99.{int(suffix[:2], 16)}.{int(suffix[2:4], 16)}"
    with patch("routes.dictionary_routes.get_authenticated_user_payload", return_value=None):
        assert all(_allow_rich_llm_generation(_make_req(guest_ip)) for _ in range(_RICH_GEN_LIMITS_PER_MINUTE["guest"]))
        assert _allow_rich_llm_generation(_make_req(guest_ip)) is False

    with patch("routes.dictionary_routes.get_authenticated_user_payload", return_value={"sub": f"u-{suffix}", "role": "user"}):
        assert all(_allow_rich_llm_generation(_make_req()) for _ in range(_RICH_GEN_LIMITS_PER_MINUTE["user"]))
        assert _allow_rich_llm_generation(_make_req()) is False

    with patch("routes.dictionary_routes.get_authenticated_user_payload", return_value={"sub": f"a-{suffix}", "role": "admin"}):
        assert all(_allow_rich_llm_generation(_make_req()) for _ in range(_RICH_GEN_LIMITS_PER_MINUTE["admin"]))
        assert _allow_rich_llm_generation(_make_req()) is False


def test_generate_rich_entry_records_llm_router_model_name():
    import asyncio

    from services.dict_rich_service import generate_rich_entry_from_llm

    fake_json = json.dumps({
        "primary_meaning_vi": "kỷ lục",
        "overview_vi": "Test",
        "parts_of_speech": [{"pos": "n", "senses": [{"meaning_vi": "kỷ lục", "gloss_en": "best achievement"}]}],
    })
    with patch("services.dict_rich_service.llm_router.generate_chat_completion", new=AsyncMock(return_value=fake_json)):
        normalized, model_used = asyncio.run(generate_rich_entry_from_llm("record"))
    assert normalized is not None
    assert model_used == "llm_router"


def test_rich_cache_db_failure_degrades_gracefully_and_drops_unknown_word_family_pos(client, dict_db):
    from unittest.mock import MagicMock

    from models import DictRichCache
    from services.dict_rich_service import (
        get_cached_rich_entry_sync,
        validate_and_normalize_rich_entry,
    )

    # 1. DB error in get_cached_rich_entry_sync rolls back and returns None instead of crashing
    broken_db = MagicMock()
    broken_db.query.side_effect = RuntimeError("table dict_rich_cache missing")
    assert get_cached_rich_entry_sync(broken_db, "record") is None
    broken_db.rollback.assert_called_once()

    # 2. Unexpected error inside get_or_generate_rich_entry degrades to rich_degraded=True (HTTP 200, not 500)
    with patch("routes.dictionary_routes.get_or_generate_rich_entry", new=AsyncMock(side_effect=RuntimeError("boom"))):
        res = client.get("/api/dict/lookup?term=record&include_rich=1")
    assert res.status_code == 200
    body = res.json()
    assert body["found"] is True
    assert body["entries"]
    assert body.get("rich_degraded") is True
    assert "rich_entry" not in body

    # 3. Word family item with unknown POS must be dropped instead of defaulting to "n"
    validated = validate_and_normalize_rich_entry(
        {
            "primary_meaning_vi": "nhanh",
            "overview_vi": "Nhanh.",
            "parts_of_speech": [{"pos": "adj", "senses": [{"meaning_vi": "nhanh", "gloss_en": "fast"}]}],
            "word_family": [
                {"word": "quickly", "pos": "???", "gloss_vi": "nhanh chóng"},
                {"word": "quickness", "pos": "n", "gloss_vi": "sự nhanh nhẹn"},
            ],
        },
        word="quick",
    )
    assert validated is not None
    assert [wf["word"] for wf in validated["word_family"]] == ["quickness"]

    # 4. Admin purge endpoint removes cached rich entry
    dict_db.add(
        DictRichCache(
            word_norm="purgeword",
            schema_version=1,
            payload_json=json.dumps({"word": "purgeword"}),
            model_used="llm_router",
        )
    )
    dict_db.commit()
    from auth import get_admin_user
    from main import app
    app.dependency_overrides[get_admin_user] = lambda: MagicMock(id=1, role="admin")
    try:
        purge_res = client.delete("/api/dict/admin/rich-cache/PurgeWord")
        assert purge_res.status_code == 200
        assert purge_res.json()["deleted"] == 1
        assert dict_db.query(DictRichCache).filter(DictRichCache.word_norm == "purgeword").first() is None
    finally:
        app.dependency_overrides.pop(get_admin_user, None)


def test_lookup_rejects_echo_only_gibberish_fallback_and_suitcase_seed_is_vali(client):
    echo_fallback = {
        "ok": True,
        "term": "xyzabc123",
        "lemma": "xyzabc123",
        "meaningVi": "xyzabc123",
        "definitionEn": "",
        "ipa": "",
    }
    with patch("routes.dictionary_routes.lookup_word_with_context", new=AsyncMock(return_value=echo_fallback)):
        res = client.get("/api/dict/lookup", params={"term": "xyzabc123"})
    assert res.status_code == 200
    body = res.json()
    assert body["found"] is False
    assert body["entries"] == []
    assert body["reason"] == "not_found"

    # Verify suitcase__n seed entry does not contain mistranslated "hồ sơ kiện tụng"
    wb_path = BACKEND_DIR / "data" / "library_seed" / "word_bank.jsonl"
    suitcase_row = None
    for line in wb_path.read_text(encoding="utf-8").splitlines():
        if '"suitcase__n"' in line:
            suitcase_row = json.loads(line)
            break
    assert suitcase_row is not None
    assert suitcase_row["short_meaning_vi"] == "vali"
    assert "kiện tụng" not in suitcase_row["short_meaning_vi"]

