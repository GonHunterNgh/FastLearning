"""Verification tests for canonical QuizFast Vocabulary Library seed data."""

import json
from pathlib import Path
import sys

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


def test_cross_set_overlap_and_tracks_when_present():
    bank, sets = _load_seed()
    tracks = {s["track"] for s in sets}

    if "toeic_lesson" in tracks:
        tl = [s for s in sets if s["track"] == "toeic_lesson"]
        assert len(tl) == len(TOEIC_LESSONS) == 50
        assert all(len(s["lemma_ids"]) == 12 for s in tl)

    if "toeic_core" in tracks:
        tc = [s for s in sets if s["track"] == "toeic_core"]
        assert len(tc) >= 38
        tc_lids = {lid for s in tc for lid in s["lemma_ids"]}
        assert len(tc_lids) >= 1150

    if "essential_3000" in tracks:
        e1000_lids = {lid for s in sets if s["track"] == "essential_1000" for lid in s["lemma_ids"]}
        e3000 = [s for s in sets if s["track"] == "essential_3000"]
        e3000_lids = {lid for s in e3000 for lid in s["lemma_ids"]}
        assert len(e3000) == 94
        assert len(e3000_lids) >= 2800
        # Exact cross-set lemma_id reuse between 1000 Essential and 3000 Essential
        assert e1000_lids.issubset(e3000_lids)

    if "academic_nawl" in tracks:
        nawl = [s for s in sets if s["track"] == "academic_nawl"]
        assert len(nawl) >= 32
        nawl_lids = {lid for s in nawl for lid in s["lemma_ids"]}
        assert len(nawl_lids) >= 950

    if "ielts_topic" in tracks:
        ielts = [s for s in sets if s["track"] == "ielts_topic"]
        assert len(ielts) >= 72
        covered_topics = {s["topic_tag"] for s in ielts}
        expected_topics = {t["id"] for t in IELTS_TOPICS}
        assert expected_topics.issubset(covered_topics)
