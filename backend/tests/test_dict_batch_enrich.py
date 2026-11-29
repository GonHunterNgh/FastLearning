"""Tests for Phase 2: Adaptive Batch Enrich Pipeline, Formal Validator, Checkpoint Resume,
and Base-AI vs Verified Governance.
"""

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from tools.vocab_pipeline.dict_batch_enrich import (  # noqa: E402
    append_checkpoint,
    apply_enrichment_to_record,
    build_adaptive_batches,
    load_checkpoint,
    needs_wave1,
    needs_wave2,
    run_golden_set_check,
    select_adaptive_batch_size,
)
from tools.vocab_pipeline.validators import (  # noqa: E402
    is_generic_placeholder_example,
    validate_dict_enrichment,
)


def _sample_base_rec(**overrides):
    rec = {
        "lemma_id": "record__v",
        "word": "record",
        "pos": "v",
        "ipa": "/rɪˈkɔːd/",
        "ipa_us": "/rɪˈkɔːrd/",
        "cefr": "B1",
        "frequency_rank": 400,
        "meaning_en": "to capture sound or information",
        "meaning_vi": "ghi âm; ghi lại",
        "example_en": "Understanding the term 'record' helps you communicate clearly.",
        "example_vi": "Hiểu rõ thuật ngữ 'record' giúp bạn giao tiếp rõ ràng.",
        "collocations": [],
        "word_family": [],
        "source_attribution": {"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"},
        "source_kind": "base",
    }
    rec.update(overrides)
    return rec


def test_adaptive_batch_sizes_follow_consensus_rules():
    multi_pos = {"record", "present"}
    r_poly = _sample_base_rec(word="record", frequency_rank=400)
    r_mono = _sample_base_rec(lemma_id="acquire__v", word="acquire", frequency_rank=1500)

    assert select_adaptive_batch_size(1, r_poly, multi_pos) == 10
    assert select_adaptive_batch_size(2, r_poly, multi_pos) == 3
    assert select_adaptive_batch_size(2, r_mono, multi_pos) == 5

    batches = build_adaptive_batches([r_poly] * 4 + [r_mono] * 6, wave=2, multi_pos_words=multi_pos)
    assert sum(len(b) for b in batches) == 10
    assert all(len(b) <= 5 for b in batches)
    for b in batches:
        if any(x["word"] == "record" for x in b):
            assert len(b) <= 3


def test_validator_rejects_placeholders_including_vietnamese_variants():
    assert is_generic_placeholder_example("Understanding the term 'a' helps you.") is True
    assert is_generic_placeholder_example("Hiểu rõ thuật ngữ 'a' giúp bạn giao tiếp.") is True
    assert is_generic_placeholder_example("Hiểu được thuật ngữ này rất hữu ích.") is True
    assert is_generic_placeholder_example("She recorded the lecture on her phone.") is False

    bad = _sample_base_rec(confusables=[{"word": "recall", "note_vi": ""}])
    hard, _ = validate_dict_enrichment(bad)
    assert "generic_placeholder_example_en" in hard
    assert "generic_placeholder_example_vi" in hard
    assert "confusables_invalid_schema" in hard


def test_apply_enrichment_provenance_examples_and_curated_lock():
    base = _sample_base_rec()
    assert needs_wave1(base) is True
    assert needs_wave2(base) is True

    enriched_payload = {
        "lemma_id": "record__v",
        "example_en": "Please record the meeting so we can review it later.",
        "example_vi": "Vui lòng ghi âm cuộc họp để chúng ta xem lại sau.",
        "collocations": ["record a meeting", "record data"],
        "word_family": ["recording", "recorder", "record"],
        "synonyms": ["capture", "document", "record"],
        "antonyms": ["erase"],
        "confusables": [{"word": "recall", "note_vi": "nhớ lại, hồi tưởng"}],
        "register": "neutral",
    }
    merged, errs = apply_enrichment_to_record(base, enriched_payload, dataset_version="2026.11.29-r1")
    assert errs == []
    assert merged is not None
    assert merged["source_kind"] == "base_ai"
    assert merged["field_sources"]["examples"] == "base_ai"
    assert merged["field_sources"]["relations"] == "base_ai"
    assert "record" not in merged["synonyms"]
    assert "record" not in merged["word_family"]

    # When base already had a real non-generic example, fs["examples"] MUST stay "base" (no fake rank bump)
    base_with_real_ex = _sample_base_rec(
        example_en="She recorded the whole concert.",
        example_vi="Cô ấy đã thu âm toàn bộ buổi hòa nhạc.",
    )
    merged2, errs2 = apply_enrichment_to_record(base_with_real_ex, enriched_payload, dataset_version="2026.11.29-r1")
    assert errs2 == []
    assert merged2["field_sources"]["examples"] == "base"
    assert merged2["field_sources"]["relations"] == "base_ai"

    # Curated records must NEVER be overwritten
    curated = _sample_base_rec(source_kind="curated")
    out_cur, errs_cur = apply_enrichment_to_record(curated, enriched_payload, dataset_version="2026.11.29-r1")
    assert out_cur is None
    assert "curated_locked" in errs_cur


def test_checkpoint_append_and_resume(tmp_path):
    ckpt = tmp_path / "ckpt.jsonl"
    append_checkpoint([{"lemma_id": "a__n", "word": "a"}, {"lemma_id": "b__n", "word": "b"}], ckpt)
    append_checkpoint([{"lemma_id": "a__n", "word": "a_updated"}], ckpt)
    loaded = load_checkpoint(ckpt)
    assert set(loaded.keys()) == {"a__n", "b__n"}
    assert loaded["a__n"]["word"] == "a_updated"


def test_golden_set_catches_banned_meaning(tmp_path):
    golden = tmp_path / "golden.json"
    golden.write_text(
        json.dumps([{"lemma_id": "at__prep", "banned_meaning_substrings": ["astatine"]}]),
        encoding="utf-8",
    )
    bad_bank = {
        "at__prep": _sample_base_rec(
            lemma_id="at__prep",
            word="at",
            pos="prep",
            meaning_vi="nguyên tố astatine",
            example_en="We will meet at the station.",
            example_vi="Chúng ta sẽ gặp nhau ở nhà ga.",
        )
    }
    fails = run_golden_set_check(bad_bank, golden_path=golden)
    assert any("golden_banned_meaning:at__prep" in f for f in fails)


def test_apply_enrichment_preserves_existing_collocations_and_word_family():
    base = _sample_base_rec(
        example_en="She always arrives on time.",
        example_vi="Cô ấy luôn đến đúng giờ.",
        collocations=["almost always", "as always"],
        word_family=["always_keep"],
    )
    enriched_payload = {
        "lemma_id": "record__v",
        "collocations": ["always on", "always going"],
        "word_family": ["bad_override"],
        "synonyms": ["constantly"],
        "antonyms": ["never"],
        "confusables": [],
        "register": "neutral",
    }
    merged, errs = apply_enrichment_to_record(base, enriched_payload, dataset_version="2026.11.29-r2")
    assert errs == []
    assert merged["collocations"] == ["almost always", "as always"]
    assert merged["word_family"] == ["always_keep"]
    assert merged["synonyms"] == ["constantly"]


def test_needs_wave1_skips_enriched_function_words_with_empty_word_family():
    # Already-enriched function word with empty word_family must NOT loop forever in Wave 1
    enriched_fn = _sample_base_rec(
        lemma_id="because__conj",
        word="because",
        pos="conj",
        example_en="We stayed inside because it rained all afternoon.",
        example_vi="Chúng tôi ở trong nhà vì trời mưa cả buổi chiều.",
        collocations=["because of"],
        word_family=[],
        source_kind="base_ai",
        field_sources={"meaning": "base", "examples": "base_ai", "relations": "base_ai"},
    )
    assert needs_wave1(enriched_fn) is False

    # Base function word with real example & collocations but empty word_family also skipped
    base_fn = _sample_base_rec(
        lemma_id="by__prep",
        word="by",
        pos="prep",
        example_en="She travels to work by train every morning.",
        example_vi="Cô ấy đi làm bằng tàu hỏa mỗi sáng.",
        collocations=["by train", "by chance"],
        word_family=[],
        source_kind="base",
    )
    assert needs_wave1(base_fn) is False


def test_run_pipeline_retries_after_429_backoff(tmp_path):
    import asyncio
    from unittest.mock import AsyncMock, patch
    from tools.vocab_pipeline.dict_batch_enrich import run_pipeline

    seed_dir = tmp_path / "seed"
    seed_dir.mkdir()
    rec = _sample_base_rec(lemma_id="acquire__v", word="acquire", pos="v")
    (seed_dir / "word_bank.jsonl").write_text(json.dumps(rec, ensure_ascii=False) + "\n", encoding="utf-8")
    (seed_dir / "library_sets.json").write_text("[]", encoding="utf-8")
    ckpt = tmp_path / "ckpt.jsonl"

    call_count = {"n": 0}

    async def fake_batch_call(batch, wave):
        call_count["n"] += 1
        if call_count["n"] == 1:
            return {}  # simulate 429 empty result on first attempt
        return {
            "acquire__v": {
                "lemma_id": "acquire__v",
                "example_en": "Students acquire practical skills through real projects.",
                "example_vi": "Học sinh tiếp thu kỹ năng thực tế qua các dự án thật.",
                "collocations": ["acquire skills", "acquire knowledge"],
                "word_family": ["acquisition", "acquired"],
                "synonyms": ["obtain", "gain"],
                "antonyms": ["lose"],
                "confusables": [{"word": "inquire", "note_vi": "hỏi thăm, điều tra"}],
                "register": "formal",
            }
        }

    sleep_mock = AsyncMock(return_value=None)
    with patch("tools.vocab_pipeline.dict_batch_enrich.enrich_batch_call", side_effect=fake_batch_call), \
         patch("tools.vocab_pipeline.dict_batch_enrich.asyncio.sleep", new=sleep_mock), \
         patch("tools.vocab_pipeline.dict_batch_enrich.run_golden_set_check", return_value=[]):
        res = asyncio.run(
            run_pipeline(
                wave=1,
                limit=10,
                dataset_version="2026.11.29-r2",
                seed_dir=seed_dir,
                checkpoint_path=ckpt,
                apply_to_db=False,
            )
        )

    assert call_count["n"] == 2
    assert res["enriched_ok"] == 1
    assert res["enriched_fail"] == 0
    assert sleep_mock.await_count >= 1
    assert sleep_mock.await_args_list[0].args == (15.0,)

