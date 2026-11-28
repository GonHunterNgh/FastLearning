import json
from pathlib import Path
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from database import Base
from models import LibrarySet, User, UserLemmaProgress, WordBankLemma
from auth import hash_password
from tools.vocab_pipeline.validators import (
    contains_banned_trademark,
    contains_cjk,
    make_lemma_id,
    normalize_pos,
    validate_lemma_record,
    validate_library_set,
)
from tools.vocab_pipeline.ingest_sources import compute_overlap_matrix
from tools.vocab_pipeline.seed_library import seed_library_from_dir


def test_curated_override_preserves_identity_and_non_content_metadata():
    from tools.vocab_pipeline.curated_overrides import apply_curated_override

    original = {
        "lemma_id": "the__n",
        "word": "the",
        "pos": "n",
        "meaning_en": "wrong cached sense",
        "meaning_vi": "nghĩa sai",
        "example_en": "Understanding the term 'the' helps you communicate clearly in everyday situations.",
        "example_vi": "Ví dụ sai.",
        "frequency_rank": 1,
        "ipa": "/ðə/",
        "list_tags": ["NGSL", "ESSENTIAL_1000"],
        "topic_tags": ["core_actions_connectors"],
        "source_attribution": {
            "list_source": "NGSL 1.2",
            "license": "CC BY-SA 4.0",
            "en_source": "ECDICT (MIT)",
            "vi_source": "QuizFast Original",
        },
    }
    overrides = {
        "the": {
            "pos": "det",
            "meaning_en": "The definite article used before a noun to identify a specific person or thing.",
            "meaning_vi": "Mạo từ xác định, dùng trước danh từ để chỉ người hoặc vật cụ thể.",
            "example_en": "Please close the door before you leave the room.",
            "example_vi": "Vui lòng đóng cửa trước khi bạn rời khỏi phòng.",
        }
    }

    updated = apply_curated_override(original, overrides)

    assert updated["lemma_id"] == "the__n"
    assert updated["pos"] == "det"
    assert updated["meaning_vi"] == overrides["the"]["meaning_vi"]
    assert updated["example_en"] == overrides["the"]["example_en"]
    assert updated["frequency_rank"] == original["frequency_rank"]
    assert updated["ipa"] == original["ipa"]
    assert updated["list_tags"] == original["list_tags"]
    assert updated["topic_tags"] == original["topic_tags"]
    assert updated["source_attribution"]["list_source"] == "NGSL 1.2"
    assert updated["source_attribution"]["license"] == "CC BY-SA 4.0"
    assert updated["source_attribution"]["en_source"] == "QuizFast Original"
    assert original["pos"] == "n"


def test_validators_block_cjk_and_trademarks():
    assert contains_cjk("合同 contract") is True
    assert contains_cjk("hợp đồng (n)") is False
    assert contains_banned_trademark("Oxford 3000 Core") is True
    assert contains_banned_trademark("Barron's 600 TOEIC") is True
    assert contains_banned_trademark("Essential 3000 · Bộ 01") is False
    assert normalize_pos("n:70/v:30") == "n"
    assert normalize_pos("v:80/n:20") == "v"
    assert make_lemma_id("Contract ", "noun") == "contract__n"

    bad_rec = {
        "lemma_id": "contract__n",
        "word": "contract",
        "pos": "n",
        "meaning_vi": "合同 hợp đồng",
        "example_en": "Sign the contract today.",
        "example_vi": "Ký hợp đồng hôm nay.",
        "source_attribution": {"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"},
    }
    hard, _ = validate_lemma_record(bad_rec)
    assert "cjk_character_in_meaning_vi" in hard

    good_rec = {
        "lemma_id": "contract__n",
        "word": "contract",
        "pos": "n",
        "ipa": "/ˈkɒntrækt/",
        "meaning_en": "a written legal agreement",
        "meaning_vi": "hợp đồng, giao kèo",
        "example_en": "Both companies signed the contract before the deadline.",
        "example_vi": "Cả hai công ty đã ký hợp đồng trước hạn chót.",
        "source_attribution": {"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"},
    }
    hard2, soft2 = validate_lemma_record(good_rec)
    assert hard2 == []
    assert soft2 == []

    set_errs = validate_library_set(
        {"id": "s1", "slug": "s1", "title": "Oxford 3000 Set 1", "track": "essential_1000", "lemma_ids": ["contract__n"]},
        {"contract__n"},
    )
    assert any("banned_trademark" in e for e in set_errs)
    assert any("essential_1000_size_mismatch" in e for e in set_errs)


def test_overlap_matrix_and_idempotent_seed_preserves_srs(tmp_path):
    m = compute_overlap_matrix(["a", "b", "c"], ["c", "d"], ["b", "e"])
    assert m["ngsl_nawl_overlap"] == 1
    assert m["ngsl_tsl_overlap"] == 1
    assert m["total_unique_headwords"] == 5

    seed_dir = tmp_path / "seed"
    seed_dir.mkdir()
    word_bank_file = seed_dir / "word_bank.jsonl"
    sets_file = seed_dir / "library_sets.json"

    rec1 = {
        "lemma_id": "contract__n",
        "word": "contract",
        "pos": "n",
        "ipa": "/ˈkɒntrækt/",
        "meaning_en": "a formal agreement",
        "meaning_vi": "hợp đồng",
        "example_en": "Please read the contract carefully before signing.",
        "example_vi": "Vui lòng đọc kỹ hợp đồng trước khi ký.",
        "source_attribution": {"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"},
        "status": "published",
    }
    word_bank_file.write_text(json.dumps(rec1, ensure_ascii=False) + "\n", encoding="utf-8")
    sets_file.write_text(
        json.dumps(
            [
                {
                    "id": "lib-test-01",
                    "slug": "test-01",
                    "title": "Essential Test 01",
                    "track": "essential_1000",
                    "order_index": 1,
                    "lemma_ids": ["contract__n"],
                }
            ]
        ),
        encoding="utf-8",
    )

    eng = create_engine(f"sqlite:///{tmp_path / 'seed.db'}", connect_args={"check_same_thread": False})
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    db = SessionLocal()
    try:
        res1 = seed_library_from_dir(db, seed_dir=seed_dir)
        assert res1 == {"lemmas_inserted": 1, "lemmas_updated": 0, "sets_inserted": 1, "sets_updated": 0}

        # Add user + SRS progress on contract__n
        u = User(username="u1", full_name="U1", hashed_password=hash_password("pw"), is_approved=True)
        db.add(u)
        db.commit()
        db.refresh(u)
        db.add(UserLemmaProgress(user_id=u.id, lemma_id="contract__n", stage=4, state="learning", due_date="2026-12-01"))
        db.commit()

        # Re-seed unchanged -> 0 updates, content_version stays 1
        res2 = seed_library_from_dir(db, seed_dir=seed_dir)
        assert res2 == {"lemmas_inserted": 0, "lemmas_updated": 0, "sets_inserted": 0, "sets_updated": 0}
        assert db.get(WordBankLemma, "contract__n").content_version == 1

        # Update meaning_vi -> content_version bumps to 2, set version bumps to 2, UserLemmaProgress stays stage 4!
        rec1["meaning_vi"] = "hợp đồng, bản giao kèo"
        word_bank_file.write_text(json.dumps(rec1, ensure_ascii=False) + "\n", encoding="utf-8")
        res3 = seed_library_from_dir(db, seed_dir=seed_dir)
        assert res3["lemmas_updated"] == 1
        assert res3["sets_updated"] == 1
        assert db.get(WordBankLemma, "contract__n").content_version == 2
        assert db.get(UserLemmaProgress, (u.id, "contract__n")).stage == 4
        assert db.get(LibrarySet, "lib-test-01").version == 2
    finally:
        db.close()
        eng.dispose()


def test_concurrent_seed_serialized_by_schema_lock(tmp_path):
    import threading
    from database import schema_initialization_lock

    seed_dir = tmp_path / "seed_concurrent"
    seed_dir.mkdir()
    rec = {
        "lemma_id": "a__n",
        "word": "a",
        "pos": "det",
        "ipa": "/ə/",
        "meaning_en": "indefinite article",
        "meaning_vi": "mạo từ không xác định",
        "example_en": "She bought a notebook for class.",
        "example_vi": "Cô ấy mua một quyển vở cho lớp học.",
        "source_attribution": {"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"},
        "status": "published",
    }
    (seed_dir / "word_bank.jsonl").write_text(json.dumps(rec, ensure_ascii=False) + "\n", encoding="utf-8")
    (seed_dir / "library_sets.json").write_text(
        json.dumps([
            {
                "id": "lib-conc-01",
                "slug": "conc-01",
                "title": "Concurrent Seed 01",
                "track": "essential_1000",
                "order_index": 1,
                "lemma_ids": ["a__n"],
            }
        ]),
        encoding="utf-8",
    )

    eng = create_engine(f"sqlite:///{tmp_path / 'concurrent.db'}", connect_args={"check_same_thread": False})
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    barrier = threading.Barrier(3)
    errors = []
    results = []

    def worker():
        try:
            barrier.wait()
            with schema_initialization_lock(eng):
                s = SessionLocal()
                try:
                    results.append(seed_library_from_dir(s, seed_dir=seed_dir))
                finally:
                    s.close()
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    eng.dispose()
    assert errors == []
    assert len(results) == 3
    assert sum(r["lemmas_inserted"] for r in results) == 1
    assert sum(r["sets_inserted"] for r in results) == 1
