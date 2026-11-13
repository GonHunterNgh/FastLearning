"""Unit test cho scripts/sync_user_sets.py (find_user, migrate_data, safety guards).

Chạy: backend/venv/bin/pytest tests/test_sync_user_sets.py -q
"""
import sys
import json
from pathlib import Path

# Thêm đường dẫn backend và scripts
backend_dir = Path(__file__).resolve().parents[1]
repo_dir = backend_dir.parent
sys.path.insert(0, str(backend_dir))
sys.path.insert(0, str(repo_dir / "scripts"))

from database import SessionLocal
import models
from sync_user_sets import find_user, migrate_data, get_user_stats


def test_find_user_exact_match_and_rejection():
    db = SessionLocal()
    # Tạo user test
    try:
        db.query(models.User).filter(models.User.username.in_(["test_sync_alice", "test_sync_al"])).delete()
        db.commit()

        u1 = models.User(
            username="test_sync_alice",
            email="alice@test.vn",
            full_name="Alice Nguyen",
            hashed_password="fake",
            role="user",
            is_approved=True,
        )
        u2 = models.User(
            username="test_sync_al",
            email="al@test.vn",
            full_name="Al Tran",
            hashed_password="fake",
            role="user",
            is_approved=True,
        )
        db.add_all([u1, u2])
        db.commit()

        # 1. Tìm chính xác username (kể cả hoa thường)
        assert find_user(db, "test_sync_alice").id == u1.id
        assert find_user(db, "TEST_SYNC_ALICE").id == u1.id
        assert find_user(db, "test_sync_al").id == u2.id

        # 2. Tìm chính xác email
        assert find_user(db, "alice@test.vn").id == u1.id
        assert find_user(db, "ALICE@TEST.VN").id == u1.id

        # 3. Tìm theo ID
        assert find_user(db, str(u1.id)).id == u1.id

        # 4. Prefix hoặc Substring PHẢI BỊ TỪ CHỐI (không được khớp LIKE)
        assert find_user(db, "test_sync") is None
        assert find_user(db, "alice") is None
        assert find_user(db, "Alice Nguyen") is None
        assert find_user(db, "non_existent") is None

    finally:
        db.query(models.User).filter(models.User.username.in_(["test_sync_alice", "test_sync_al"])).delete()
        db.commit()
        db.close()


def test_migrate_data_dry_run_vs_execute():
    db = SessionLocal()
    try:
        # Dọn dẹp
        db.query(models.User).filter(models.User.username.in_(["u_src", "u_tgt"])).delete()
        db.commit()

        src = models.User(username="u_src", email="src@test.vn", hashed_password="fake")
        tgt = models.User(username="u_tgt", email="tgt@test.vn", hashed_password="fake")
        db.add_all([src, tgt])
        db.commit()

        set1 = models.StudySet(
            id="set-src-1",
            user_id=src.id,
            title="Bộ từ test 1",
            cards=json.dumps([{"id": "c1", "term": "hello", "definition": "xin chào"}]),
        )
        folder1 = models.Folder(
            id="f-src-1",
            user_id=src.id,
            name="Thư mục test 1",
            set_ids=json.dumps(["set-src-1"]),
        )
        db.add_all([set1, folder1])
        db.commit()

        # 1. Chạy Dry-Run: không được thay đổi DB
        migrate_data(db, src, tgt, dry_run=True)
        assert db.query(models.StudySet).filter_by(id="set-src-1").first().user_id == src.id
        assert db.query(models.Folder).filter_by(id="f-src-1").first().user_id == src.id

        # 2. Chạy Execute thật: user_id chuyển sang tgt
        migrate_data(db, src, tgt, dry_run=False)
        assert db.query(models.StudySet).filter_by(id="set-src-1").first().user_id == tgt.id
        assert db.query(models.Folder).filter_by(id="f-src-1").first().user_id == tgt.id

    finally:
        db.query(models.StudySet).filter(models.StudySet.id == "set-src-1").delete()
        db.query(models.Folder).filter(models.Folder.id == "f-src-1").delete()
        db.query(models.User).filter(models.User.username.in_(["u_src", "u_tgt"])).delete()
        db.commit()
        db.close()
