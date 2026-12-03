"""Tests for short_meaning_vi schema, validator, seeder lock, and API serialization (PR 1)."""

import json
import sys
from pathlib import Path

from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import Base, apply_schema_migrations
from models import WordBankLemma
from routes.dictionary_routes import _serialize_lemma
from routes.library_routes import _hydrate_card
from tools.vocab_pipeline.seed_library import seed_library_from_dir
from tools.vocab_pipeline.short_meaning_backfill import apply_tier1_short_meanings
from tools.vocab_pipeline.validators import validate_short_meaning_vi


def test_validate_short_meaning_vi_rules():
    assert validate_short_meaning_vi("khách hàng", "client", "một người trả tiền cho các dịch vụ chuyên nghiệp")[0] is True
    assert validate_short_meaning_vi("từ bỏ, bỏ rơi", "abandon", "Để lại một ai đó mà không có ý định quay lại.")[0] is True
    assert validate_short_meaning_vi("tích cực", "positive", "Tốt hoặc có ích; mang lại tác dụng tốt.")[0] is True

    # Reject long/generic/echo/CJK/trademark candidates
    assert validate_short_meaning_vi("một người trả tiền cho các dịch vụ chuyên nghiệp", "client", "")[0] is False
    assert validate_short_meaning_vi("client", "client", "")[0] is False
    assert validate_short_meaning_vi("customer", "client", "")[0] is False
    assert validate_short_meaning_vi("khách hàng 客户", "client", "")[0] is False
    assert validate_short_meaning_vi("Oxford 3000 khách", "client", "")[0] is False


def test_apply_schema_migrations_and_seed_only_short_meanings_respects_human_verified(tmp_path):
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    apply_schema_migrations(target_engine=engine)

    cols = {c["name"] for c in inspect(engine).get_columns("word_bank")}
    assert {"short_meaning_vi", "short_meaning_status", "short_meaning_version"}.issubset(cols)

    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        seed_dir = tmp_path / "seed"
        seed_dir.mkdir()
        initial_rows = [
            {
                "lemma_id": "client__n",
                "word": "client",
                "pos": "n",
                "ipa": "/ˈklaɪənt/",
                "meaning_en": "someone who pays for professional services",
                "meaning_vi": "một người trả tiền cho các dịch vụ chuyên nghiệp",
                "example_en": "She met her client.",
                "example_vi": "Cô ấy gặp khách hàng của mình.",
                "status": "published",
            },
            {
                "lemma_id": "positive__adj",
                "word": "positive",
                "pos": "adj",
                "ipa": "/ˈpɑːzətɪv/",
                "meaning_en": "good or useful",
                "meaning_vi": "Tốt hoặc có ích; mang lại tác dụng tốt.",
                "example_en": "Stay positive.",
                "example_vi": "Hãy luôn tích cực.",
                "status": "published",
            },
        ]
        (seed_dir / "word_bank.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in initial_rows) + "\n",
            encoding="utf-8",
        )
        (seed_dir / "library_sets.json").write_text(
            json.dumps([{"id": "s1", "slug": "s1", "title": "Set 1", "track": "essential_1000", "lemma_ids": ["client__n", "positive__adj"]}]),
            encoding="utf-8",
        )

        seed_library_from_dir(db, seed_dir=seed_dir)
        # Lock positive__adj as human_verified
        pos_row = db.get(WordBankLemma, "positive__adj")
        pos_row.short_meaning_vi = "tích cực"
        pos_row.short_meaning_status = "human_verified"
        db.commit()

        # Now update word_bank.jsonl with auto short meanings for both
        initial_rows[0]["short_meaning_vi"] = "khách hàng"
        initial_rows[0]["short_meaning_status"] = "auto"
        initial_rows[0]["short_meaning_version"] = 2
        initial_rows[1]["short_meaning_vi"] = "lạc quan"
        initial_rows[1]["short_meaning_status"] = "auto"
        initial_rows[1]["short_meaning_version"] = 2
        (seed_dir / "word_bank.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in initial_rows) + "\n",
            encoding="utf-8",
        )

        summary = seed_library_from_dir(db, seed_dir=seed_dir, only_short_meanings=True)
        assert summary["lemmas_updated"] == 1
        assert summary["lemmas_skipped_guard"] == 1

        client_row = db.get(WordBankLemma, "client__n")
        pos_row = db.get(WordBankLemma, "positive__adj")
        assert client_row.short_meaning_vi == "khách hàng"
        assert client_row.short_meaning_status == "auto"
        assert pos_row.short_meaning_vi == "tích cực"
        assert pos_row.short_meaning_status == "human_verified"

        # Check API serializers expose short_meaning_vi / shortMeaningVi
        hydrated = _hydrate_card(client_row, progress_row=None, is_starred=False, today_str="2026-12-03")
        assert hydrated["shortMeaningVi"] == "khách hàng"
        assert hydrated["meaningVi"] == "một người trả tiền cho các dịch vụ chuyên nghiệp"
        assert hydrated["meaningEn"] == "someone who pays for professional services"

        serialized = _serialize_lemma(client_row)
        assert serialized["short_meaning_vi"] == "khách hàng"
    finally:
        db.close()


def test_apply_tier1_short_meanings_promotes_only_concise_entries():
    rows = [
        {"lemma_id": "cat__n", "word": "cat", "meaning_vi": "con mèo"},
        {"lemma_id": "client__n", "word": "client", "meaning_vi": "một người trả tiền cho các dịch vụ chuyên nghiệp"},
    ]
    hits, already = apply_tier1_short_meanings(rows)
    assert hits == 1
    assert already == 0
    assert rows[0]["short_meaning_vi"] == "con mèo"
    assert rows[0]["short_meaning_status"] == "auto_tier1"
    assert "short_meaning_vi" not in rows[1]


def test_curated_reseed_without_short_meaning_preserves_human_verified_and_only_short_preserves_sets(tmp_path):
    from models import LibrarySet, LibrarySetItem

    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    apply_schema_migrations(target_engine=engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        seed_dir = tmp_path / "seed"
        seed_dir.mkdir()
        rows = [
            {
                "lemma_id": "client__n",
                "word": "client",
                "pos": "n",
                "ipa": "/ˈklaɪənt/",
                "meaning_en": "someone who pays for professional services",
                "meaning_vi": "một người trả tiền cho các dịch vụ chuyên nghiệp",
                "example_en": "She met her client.",
                "example_vi": "Cô ấy gặp khách hàng.",
                "source_kind": "curated",
                "reviewed_by": "editor1",
                "dataset_version": "2026.12.01-r1",
                "short_meaning_vi": "khách hàng",
                "short_meaning_status": "human_verified",
                "short_meaning_version": 2,
                "status": "published",
            },
            {
                "lemma_id": "bird__n",
                "word": "bird",
                "pos": "n",
                "ipa": "/bɜːd/",
                "meaning_en": "an animal with wings",
                "meaning_vi": "một loài động vật có cánh",
                "example_en": "A bird sang.",
                "example_vi": "Một con chim hót.",
                "status": "published",
            },
        ]
        (seed_dir / "word_bank.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
            encoding="utf-8",
        )
        (seed_dir / "library_sets.json").write_text(
            json.dumps([
                {
                    "id": "s1",
                    "slug": "s1",
                    "title": "Original set",
                    "track": "essential_1000",
                    "lemma_ids": ["client__n", "bird__n"],
                }
            ]),
            encoding="utf-8",
        )
        seed_library_from_dir(db, seed_dir=seed_dir)

        # Finding #3: curated reseed with newer dataset_version + reviewed_by but OMITTING short_meaning fields
        reseed_rows = [
            {
                "lemma_id": "client__n",
                "word": "client",
                "pos": "n",
                "ipa": "/ˈklaɪənt/",
                "meaning_en": "someone who pays for professional services",
                "meaning_vi": "người sử dụng dịch vụ chuyên nghiệp",
                "example_en": "She met her client.",
                "example_vi": "Cô ấy gặp khách hàng.",
                "source_kind": "curated",
                "reviewed_by": "editor2",
                "dataset_version": "2026.12.03-r2",
                "status": "published",
            },
            rows[1],
        ]
        (seed_dir / "word_bank.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in reseed_rows) + "\n",
            encoding="utf-8",
        )
        seed_library_from_dir(db, seed_dir=seed_dir, force_override=False)
        client_row = db.get(WordBankLemma, "client__n")
        assert client_row.short_meaning_vi == "khách hàng"
        assert client_row.short_meaning_status == "human_verified"
        assert client_row.short_meaning_version == 2

        # Finding #4: only_short_meanings=True must NOT alter existing set title/track/membership
        rows[1]["short_meaning_vi"] = "con chim"
        rows[1]["short_meaning_status"] = "auto"
        rows[1]["short_meaning_version"] = 2
        (seed_dir / "word_bank.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
            encoding="utf-8",
        )
        (seed_dir / "library_sets.json").write_text(
            json.dumps([
                {
                    "id": "s1",
                    "slug": "s1",
                    "title": "Mutated Title Should Be Ignored",
                    "track": "toeic_core",
                    "lemma_ids": ["client__n"],
                }
            ]),
            encoding="utf-8",
        )
        v_before = db.get(LibrarySet, "s1").version
        summary = seed_library_from_dir(db, seed_dir=seed_dir, only_short_meanings=True)
        assert summary["lemmas_updated"] == 1
        assert summary["sets_updated"] == 1

        s1 = db.get(LibrarySet, "s1")
        assert s1.title == "Original set"
        assert s1.track == "essential_1000"
        assert s1.version == v_before + 1
        members = [
            r[0]
            for r in db.query(LibrarySetItem.lemma_id)
            .filter(LibrarySetItem.set_id == "s1")
            .order_by(LibrarySetItem.position.asc())
            .all()
        ]
        assert members == ["client__n", "bird__n"]
    finally:
        db.close()
