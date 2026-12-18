#!/usr/bin/env python3
"""
scripts/sync_user_sets.py

Công cụ kiểm tra và đồng bộ bộ từ vựng giữa 2 tài khoản QuizFast / FastLearning.
Hỗ trợ cả Supabase PostgreSQL (Production) và SQLite (Local/Test).

Cách dùng:
  1. Kiểm tra tài khoản và số bộ từ (Read-only):
     DATABASE_URL="postgresql://..." python3 scripts/sync_user_sets.py --source hoang_minh --target dautennn05@gmail.com --check

  2. Thực hiện đồng bộ (Dry-run trước):
     DATABASE_URL="postgresql://..." python3 scripts/sync_user_sets.py --source hoang_minh --target dautennn05@gmail.com --dry-run

  3. Thực hiện đồng bộ thật:
     DATABASE_URL="postgresql://..." python3 scripts/sync_user_sets.py --source hoang_minh --target dautennn05@gmail.com --execute
"""

import os
import sys
import json
import argparse
from pathlib import Path
from datetime import datetime, timezone
from sqlalchemy import create_engine, func
from sqlalchemy.orm import sessionmaker

# Setup path to backend models
backend_dir = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(backend_dir))

try:
    from dotenv import load_dotenv
    load_dotenv(backend_dir / ".env")
except ImportError:
    pass

from models import User, StudySet, Folder, UserActivityLog


def get_db_session(database_url: str):
    clean_url = database_url.strip()
    if clean_url.startswith("postgres://"):
        clean_url = clean_url.replace("postgres://", "postgresql+psycopg2://", 1)
    elif clean_url.startswith("postgresql://") and not clean_url.startswith("postgresql+"):
        clean_url = clean_url.replace("postgresql://", "postgresql+psycopg2://", 1)

    connect_args = {}
    if clean_url.startswith("sqlite"):
        connect_args["check_same_thread"] = False

    engine = create_engine(
        clean_url,
        connect_args=connect_args,
        pool_pre_ping=True if not clean_url.startswith("sqlite") else False,
    )
    Session = sessionmaker(bind=engine)
    return Session()


def find_user(db, identifier: str):
    if not identifier:
        return None
    term = str(identifier).strip()
    # 1. Nếu là số nguyên, tìm theo user_id
    if term.isdigit():
        user = db.query(User).filter(User.id == int(term)).first()
        if user:
            return user

    term_lower = term.lower()
    # 2. Khớp chính xác username hoặc email (case-insensitive)
    user = db.query(User).filter(
        (func.lower(User.username) == term_lower) | (func.lower(User.email) == term_lower)
    ).first()
    return user


def get_user_stats(db, user: User):
    sets = db.query(StudySet).filter(StudySet.user_id == user.id).all()
    folders = db.query(Folder).filter(Folder.user_id == user.id).all()
    activity_count = db.query(UserActivityLog).filter(UserActivityLog.user_id == user.id).count()

    set_details = []
    total_cards = 0
    for s in sets:
        try:
            cards = json.loads(s.cards or "[]")
            card_count = len(cards) if isinstance(cards, list) else 0
        except Exception:
            card_count = 0
        total_cards += card_count
        set_details.append({
            "id": s.id,
            "title": s.title,
            "card_count": card_count,
            "created_at": s.created_at.strftime("%Y-%m-%d %H:%M") if s.created_at else "N/A",
        })

    return {
        "user_id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "email": user.email,
        "role": user.role,
        "auth_provider": user.auth_provider,
        "is_approved": user.is_approved,
        "total_sets": len(sets),
        "total_cards": total_cards,
        "total_folders": len(folders),
        "total_activities": activity_count,
        "set_details": set_details,
    }


def migrate_data(db, source_user: User, target_user: User, dry_run: bool = True):
    print(f"\n🔄 BẮT ĐẦU ĐỒNG BỘ: [{source_user.username} (ID: {source_user.id})] ➔ [{target_user.username} (ID: {target_user.id})]")
    if dry_run:
        print("⚠️ CHẾ ĐỘ DRY-RUN: Không có dữ liệu nào bị thay đổi trong database.\n")

    source_sets = db.query(StudySet).filter(StudySet.user_id == source_user.id).all()
    source_folders = db.query(Folder).filter(Folder.user_id == source_user.id).all()

    moved_sets = 0
    merged_sets = 0
    for s in source_sets:
        target_existing = db.query(StudySet).filter(
            StudySet.id == s.id, StudySet.user_id == target_user.id
        ).first()

        if not target_existing:
            if not dry_run:
                s.user_id = target_user.id
            moved_sets += 1
            print(f"  + [Bộ từ] Chuyển nguyên vẹn: '{s.title}' (ID: {s.id})")
        else:
            merged_sets += 1
            print(f"  * [Bộ từ] Trùng ID '{s.id}', hợp nhất thẻ vào bộ đích '{target_existing.title}'")
            if not dry_run:
                try:
                    target_cards = json.loads(target_existing.cards or "[]")
                    src_cards = json.loads(s.cards or "[]")
                    existing_card_ids = {c.get("id") for c in target_cards if isinstance(c, dict)}
                    new_cards = [c for c in src_cards if isinstance(c, dict) and c.get("id") not in existing_card_ids]
                    if new_cards:
                        target_existing.cards = json.dumps(target_cards + new_cards, ensure_ascii=False)
                    db.delete(s)
                except Exception as e:
                    print(f"    ❌ Lỗi hợp nhất cards: {e}")

    moved_folders = 0
    merged_folders = 0
    for f in source_folders:
        target_f_existing = db.query(Folder).filter(
            Folder.id == f.id, Folder.user_id == target_user.id
        ).first()

        if not target_f_existing:
            if not dry_run:
                f.user_id = target_user.id
            moved_folders += 1
            print(f"  + [Thư mục] Chuyển nguyên vẹn: '{f.name}' (ID: {f.id})")
        else:
            merged_folders += 1
            print(f"  * [Thư mục] Trùng ID '{f.id}', hợp nhất danh sách bộ từ")
            if not dry_run:
                try:
                    target_sids = set(json.loads(target_f_existing.set_ids or "[]"))
                    src_sids = set(json.loads(f.set_ids or "[]"))
                    target_f_existing.set_ids = json.dumps(list(target_sids | src_sids), ensure_ascii=False)
                    db.delete(f)
                except Exception as e:
                    print(f"    ❌ Lỗi hợp nhất folders: {e}")

    # Chuyển lịch sử hoạt động học (Streak & Logs) — gộp số đếm nếu trùng ngày để tuân thủ UNIQUE(user_id, activity_date)
    source_logs = db.query(UserActivityLog).filter(UserActivityLog.user_id == source_user.id).all()
    act_count = len(source_logs)
    merged_act_count = 0
    if not dry_run and act_count > 0:
        target_logs_by_date = {
            row.activity_date: row
            for row in db.query(UserActivityLog).filter(UserActivityLog.user_id == target_user.id).all()
        }
        for lg in source_logs:
            target_lg = target_logs_by_date.get(lg.activity_date)
            if target_lg is not None:
                target_lg.cards_studied = int(target_lg.cards_studied or 0) + int(lg.cards_studied or 0)
                target_lg.reviews_count = int(target_lg.reviews_count or 0) + int(lg.reviews_count or 0)
                target_lg.correct_count = int(target_lg.correct_count or 0) + int(lg.correct_count or 0)
                target_lg.incorrect_count = int(target_lg.incorrect_count or 0) + int(lg.incorrect_count or 0)
                target_lg.study_seconds = int(target_lg.study_seconds or 0) + int(lg.study_seconds or 0)
                target_lg.tts_count = int(target_lg.tts_count or 0) + int(lg.tts_count or 0)
                target_lg.ai_count = int(target_lg.ai_count or 0) + int(lg.ai_count or 0)
                db.delete(lg)
                merged_act_count += 1
            else:
                lg.user_id = target_user.id
                target_logs_by_date[lg.activity_date] = lg
    print(f"  + [Hoạt động] Chuyển {act_count} bản ghi lịch sử học tập & streak (Gộp trùng ngày: {merged_act_count})")

    if not dry_run:
        db.commit()
        print("\n✅ ĐÃ HOÀN TẤT ĐỒNG BỘ VÀ LƯU VÀO DATABASE THÀNH CÔNG!")
    else:
        print("\n🔎 KẾT QUẢ DỰ KIẾN KHI CHẠY THẬT:")

    print(f"   - Số bộ từ chuyển mới: {moved_sets}")
    print(f"   - Số bộ từ hợp nhất: {merged_sets}")
    print(f"   - Số thư mục chuyển: {moved_folders} (Hợp nhất: {merged_folders})")
    print(f"   - Lịch sử học tập: {act_count} records")


def main():
    parser = argparse.ArgumentParser(description="Kiểm tra & Đồng bộ bộ từ vựng QuizFast")
    parser.add_argument("--source", required=True, help="Tài khoản nguồn (username / email / user_id)")
    parser.add_argument("--target", required=True, help="Tài khoản đích (username / email / user_id)")
    parser.add_argument("--check", action="store_true", help="Chỉ kiểm tra thông tin, không làm gì cả")
    parser.add_argument("--dry-run", action="store_true", help="Mô phỏng đồng bộ mà không ghi DB")
    parser.add_argument("--execute", action="store_true", help="Thực hiện đồng bộ thật vào DB")
    parser.add_argument(
        "--yes", "--confirm",
        action="store_true",
        dest="confirm",
        help="Bỏ qua bước hỏi xác nhận interactive (bắt buộc khi chạy script không có TTY)",
    )
    args = parser.parse_args()

    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        print("⚠️ Không tìm thấy biến môi trường DATABASE_URL!")
        print("👉 Vui lòng chạy lệnh kèm DATABASE_URL từ Render:")
        print("   DATABASE_URL=\"postgresql://...\" python3 scripts/sync_user_sets.py --source hoang_minh --target dautennn05@gmail.com --check")
        sys.exit(1)

    db = get_db_session(db_url)

    print("=" * 60)
    print("🔍 KIỂM TRA THÔNG TIN TÀI KHOẢN QUIZFAST")
    print("=" * 60)

    # 1. Tìm source user
    source_user = find_user(db, args.source)
    if not source_user:
        print(f"❌ Không tìm thấy tài khoản nguồn với từ khóa: '{args.source}'")
        sys.exit(1)

    src_stats = get_user_stats(db, source_user)
    print(f"\n👤 TÀI KHOẢN NGUỒN: @{src_stats['username']}")
    print(f"   - Họ và tên: {src_stats['full_name']}")
    print(f"   - Email: {src_stats['email'] or '(Chưa gắn email)'}")
    print(f"   - Quyền: {src_stats['role']} | Duyệt: {src_stats['is_approved']}")
    print(f"   - Tổng số bộ từ: {src_stats['total_sets']} bộ ({src_stats['total_cards']} thẻ từ)")
    print(f"   - Tổng số thư mục: {src_stats['total_folders']}")
    print(f"   - Bản ghi hoạt động/streak: {src_stats['total_activities']}")

    if src_stats['set_details']:
        print("\n📚 DANH SÁCH BỘ TỪ CHI TIẾT:")
        for idx, s in enumerate(src_stats['set_details'], 1):
            print(f"   {idx}. {s['title']} ({s['card_count']} thẻ) [ID: {s['id']}] - Tạo lúc: {s['created_at']}")

    # 2. Tìm target user
    target_user = find_user(db, args.target)
    if not target_user:
        print(f"\n⚠️ TÀI KHOẢN ĐÍCH: Chưa tìm thấy '{args.target}' trên hệ thống!")
        print(f"   👉 Học viên cần đăng nhập ít nhất 1 lần vào https://fastlearning.onrender.com bằng Google ({args.target}) để tạo tài khoản trước khi đồng bộ.")
        if not args.check:
            sys.exit(1)
        return

    if source_user.id == target_user.id:
        print("\n❌ Lỗi: Tài khoản nguồn và đích trùng nhau! Không thể đồng bộ dữ liệu vào chính nó.")
        sys.exit(1)

    tgt_stats = get_user_stats(db, target_user)
    print(f"\n👤 TÀI KHOẢN ĐÍCH: @{tgt_stats['username']} (ID: {tgt_stats['user_id']})")
    print(f"   - Họ và tên: {tgt_stats['full_name']}")
    print(f"   - Email: {tgt_stats['email']}")
    print(f"   - Quyền: {tgt_stats['role']} | Duyệt: {tgt_stats['is_approved']}")
    print(f"   - Hiện có: {tgt_stats['total_sets']} bộ từ ({tgt_stats['total_cards']} thẻ từ)")

    # 3. Thực hiện đồng bộ
    if args.execute:
        if not args.confirm:
            if sys.stdin.isatty():
                prompt_msg = (
                    f"\n⚠️  CẢNH BÁO NGUY HIỂM: Bạn sắp chuyển toàn bộ {src_stats['total_sets']} bộ từ và {src_stats['total_activities']} "
                    f"hoạt động từ @{source_user.username} (ID: {source_user.id}) sang @{target_user.username} (ID: {target_user.id})!\n"
                    f"Gõ 'CONFIRM' hoặc 'yes' để xác nhận thực thi: "
                )
                try:
                    user_resp = input(prompt_msg).strip()
                except (EOFError, KeyboardInterrupt):
                    print("\n❌ Đã hủy thao tác.")
                    sys.exit(0)
                if user_resp.upper() != "CONFIRM" and user_resp.lower() != "yes":
                    print("❌ Xác nhận không khớp. Đã hủy thao tác. Dữ liệu chưa bị thay đổi.")
                    sys.exit(0)
            else:
                print("\n❌ Lỗi: Khi chạy ở môi trường không có TTY (non-interactive), cờ --execute bắt buộc phải đi kèm --yes hoặc --confirm.")
                sys.exit(1)
        migrate_data(db, source_user, target_user, dry_run=False)
    elif args.dry_run:
        migrate_data(db, source_user, target_user, dry_run=True)
    elif args.check:
        print("\n✅ Đã kiểm tra xong. Dùng flag --dry-run để xem trước hoặc --execute để tiến hành đồng bộ.")
    else:
        print("\nℹ️  Chưa chỉ định hành động. Mặc định chỉ KIỂM TRA THÔNG TIN (--check).")
        print("👉 Thêm cờ --dry-run để xem trước thay đổi, hoặc --execute để chạy thật.")


if __name__ == "__main__":
    main()
