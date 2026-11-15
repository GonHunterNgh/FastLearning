#!/usr/bin/env python3
"""
QuizFast Audio Warmer Tool (Pre-cache 100% âm thanh cho Trung tâm IPU)
Chạy script này để tải trước toàn bộ file MP3 của tất cả các bộ từ vào cache ổ cứng.
Đảm bảo học viên truy cập là nghe ngay lập tức 0ms, không tốn thêm bất kỳ chi phí Azure nào.
"""

import sys
import os
import json
import asyncio
from pathlib import Path

# Ensure backend directory is in python path
backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from database import SessionLocal
from models import StudySet
from services.tts_service import TTSService, clean_text_for_tts
import config

async def warm_cache_for_all_sets(voice: str = "en-GB-SoniaNeural"):
    print("=" * 65)
    print("🚀 [IPU AUDIO WARMER] BẮT ĐẦU QUÉT VÀ PRE-CACHE TOÀN BỘ ÂM THANH")
    print("=" * 65)

    db = SessionLocal()
    try:
        sets = db.query(StudySet).all()
        print(f"📦 Tìm thấy {len(sets)} học phần trong cơ sở dữ liệu.")

        all_terms = []
        for s in sets:
            if not s.cards:
                continue
            try:
                cards = json.loads(s.cards) if isinstance(s.cards, str) else s.cards
                if isinstance(cards, list):
                    for c in cards:
                        if isinstance(c, dict):
                            term = c.get("term", "").strip()
                            if term:
                                clean_term = clean_text_for_tts(term)
                                if clean_term and clean_term not in all_terms:
                                    all_terms.append(clean_term)
            except Exception as e:
                print(f"⚠️ Lỗi đọc học phần '{s.title}': {e}")

        print(f"📊 Tổng số từ vựng cần nạp âm thanh: {len(all_terms)} từ.")
        if not all_terms:
            print("ℹ️ Không có từ vựng nào cần nạp. Kết thúc.")
            return {"total": 0, "cached": 0, "synthesized": 0, "errors": 0}

        service = TTSService()
        print(f"🎙️ Giọng đọc cấu hình: {voice}")
        print("⏳ Đang kiểm tra cache và tổng hợp âm thanh từ Azure Speech...")

        res = await service.prefetch_words(
            words=all_terms,
            voice=voice,
            rate="0%",
            pitch="0%",
        )

        print("\n" + "=" * 65)
        print("✅ [HOÀN TẤT PRE-CACHE ÂM THANH]")
        print(f"   • Tổng số từ vựng: {res['total']}")
        print(f"   • Đã có sẵn trong cache (Hit): {res['cached']}")
        print(f"   • Tải mới thành công từ Azure (Synthesized): {res['synthesized']}")
        print(f"   • Số lỗi: {res['errors']}")
        print(f"   • Thư mục lưu trữ: {service.cache_dir}")
        print("=" * 65)
        return res

    finally:
        db.close()
        try:
            from services.tts_service import aclose_shared_http_client
            await aclose_shared_http_client()
        except Exception:
            pass

def main():
    from database import initialize_database
    initialize_database()
    target_voice = sys.argv[1] if len(sys.argv) > 1 else "en-GB-SoniaNeural"
    asyncio.run(warm_cache_for_all_sets(target_voice))


if __name__ == "__main__":
    main()
