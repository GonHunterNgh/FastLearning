"""Verification tests for canonical QuizFast Vocabulary Library seed data."""

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.library_taxonomy import ESSENTIAL_1000_TOPICS, IELTS_TOPICS, TOEIC_LESSONS
from tools.vocab_pipeline.validators import (
    contains_banned_trademark,
    contains_cjk,
    validate_lemma_record,
    validate_library_set,
)

SEED_DIR = BACKEND_DIR / "data" / "library_seed"


def _load_seed():
    bank_path = SEED_DIR / "word_bank.jsonl"
    sets_path = SEED_DIR / "library_sets.json"
    assert bank_path.exists(), "word_bank.jsonl missing"
    assert sets_path.exists(), "library_sets.json missing"
    bank = {}
    for line in bank_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rec = json.loads(line)
            bank[rec["lemma_id"]] = rec
    sets = json.loads(sets_path.read_text(encoding="utf-8"))
    return bank, sets


def test_priority_common_words_use_curated_pos_and_examples():
    bank, _ = _load_seed()
    expected_pos = {
        "the": "det",
        "be": "v",
        "of": "prep",
        "to": "prep",
        "a": "det",
        "have": "v",
        "you": "pron",
        "he": "pron",
        "for": "prep",
        "we": "pron",
        "this": "det",
        "i": "pron",
        "do": "v",
        "at": "prep",
        "she": "pron",
        "will": "v",
        "would": "v",
        "who": "pron",
        "not": "adv",
        "what": "pron",
        "no": "det",
        "could": "v",
        "then": "adv",
        "only": "adv",
        "where": "adv",
        "how": "adv",
        "may": "v",
        "here": "adv",
        "first": "adj",
        "well": "adv",
        "while": "conj",
        "might": "v",
        "whether": "conj",
    }
    by_word = {rec["word"]: rec for rec in bank.values()}

    for word, expected in expected_pos.items():
        rec = by_word[word]
        assert rec["pos"] == expected, f"Unexpected POS for {word}: {rec['pos']}"
        assert "understanding the term" not in rec["example_en"].lower(), word
        assert rec["meaning_vi"].strip(), word
        assert rec["example_vi"].strip(), word
        assert rec["source_attribution"]["en_source"] == "QuizFast Original", word

    # Keep these legacy keys stable so existing cross-set progress and stars remain reachable.
    for word in ("the", "a", "at", "we", "he", "i"):
        assert f"{word}__n" in bank
        assert by_word[word]["lemma_id"] == f"{word}__n"

    assert "mạo từ" in by_word["the"]["meaning_vi"].lower()
    assert "đại từ" in by_word["we"]["meaning_vi"].lower()
    assert "đại từ" in by_word["he"]["meaning_vi"].lower()
    assert "chữ cái" not in by_word["a"]["meaning_vi"].lower()
    assert "kip" not in by_word["at"]["meaning_vi"].lower()
    assert "của tôi" not in by_word["we"]["meaning_vi"].lower()
    assert "chữ cái" not in by_word["i"]["meaning_vi"].lower()


def test_seed_matches_all_curated_function_word_overrides():
    from tools.vocab_pipeline.curated_overrides import load_curated_overrides

    bank, _ = _load_seed()
    overrides = load_curated_overrides(SEED_DIR / "curated_overrides.json")
    by_word = {rec["word"]: rec for rec in bank.values()}

    assert len(overrides) == 33
    for word, override in overrides.items():
        rec = by_word[word]
        for field, value in override.items():
            assert rec[field] == value, f"Seed is out of sync for {word}.{field}"
        assert rec["source_attribution"]["en_source"] == "QuizFast Original"
        assert rec["source_attribution"]["vi_source"] == "QuizFast Original"
        assert "understanding the term" not in rec["example_en"].lower()


def test_seed_legal_hygiene_and_hard_qa_gate():
    bank, sets = _load_seed()
    assert len(bank) >= 1000
    assert len(sets) >= 40

    valid_ids = set(bank.keys())
    for lid, rec in bank.items():
        hard, _ = validate_lemma_record(rec)
        assert not hard, f"Hard QA error on {lid}: {hard}"
        for field in ("word", "meaning_vi", "meaning_en", "example_en", "example_vi", "ipa"):
            assert not contains_cjk(rec.get(field)), f"CJK leaked in {lid}.{field}"

    for s in sets:
        errs = validate_library_set(s, valid_ids)
        assert not errs, f"Set QA error on {s['id']}: {errs}"
        assert not contains_banned_trademark(s["title"])
        assert not contains_banned_trademark(s.get("description", ""))


def test_essential_1000_structure_and_16_topics():
    bank, sets = _load_seed()
    e1000 = [s for s in sets if s["track"] == "essential_1000"]
    assert len(e1000) == 40
    assert all(len(s["lemma_ids"]) == 25 for s in e1000)

    e1000_lids = {lid for s in e1000 for lid in s["lemma_ids"]}
    assert len(e1000_lids) == 1000

    for topic in ESSENTIAL_1000_TOPICS:
        tid = topic["id"]
        matched = [lid for lid in e1000_lids if tid in (bank[lid].get("topic_tags") or [])]
        assert len(matched) > 0, f"Essential 1000 topic {tid} has 0 words"


def test_cross_set_overlap_and_all_six_tracks_unconditional():
    bank, sets = _load_seed()
    assert len(bank) == 5586
    assert len(sets) == 355

    tracks = {s["track"] for s in sets}
    assert tracks == {
        "essential_1000",
        "toeic_lesson",
        "toeic_core",
        "essential_3000",
        "academic_nawl",
        "ielts_topic",
    }

    tl = [s for s in sets if s["track"] == "toeic_lesson"]
    assert len(tl) == len(TOEIC_LESSONS) == 50
    assert all(len(s["lemma_ids"]) == 12 for s in tl)

    tc = [s for s in sets if s["track"] == "toeic_core"]
    assert len(tc) == 42
    tc_lids = {lid for s in tc for lid in s["lemma_ids"]}
    assert len(tc_lids) >= 1200

    e1000_lids = {lid for s in sets if s["track"] == "essential_1000" for lid in s["lemma_ids"]}
    e3000 = [s for s in sets if s["track"] == "essential_3000"]
    e3000_lids = {lid for s in e3000 for lid in s["lemma_ids"]}
    assert len(e3000) == 94
    assert len(e3000_lids) == 2809
    # Exact cross-set lemma_id reuse between 1000 Essential and 3000 Essential
    assert e1000_lids.issubset(e3000_lids)

    nawl = [s for s in sets if s["track"] == "academic_nawl"]
    assert len(nawl) == 33
    nawl_lids = {lid for s in nawl for lid in s["lemma_ids"]}
    assert len(nawl_lids) >= 960

    ielts = [s for s in sets if s["track"] == "ielts_topic"]
    assert len(ielts) == 96
    covered_topics = {s["topic_tag"] for s in ielts}
    expected_topics = {t["id"] for t in IELTS_TOPICS}
    assert expected_topics == covered_topics
