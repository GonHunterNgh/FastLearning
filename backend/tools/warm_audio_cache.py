#!/usr/bin/env python3
"""
QuizFast Audio Warmer Tool (Pre-cache 100% âm thanh cho Trung tâm IPU)
Chạy script này để tải trước toàn bộ file MP3 của tất cả các bộ từ vào cache ổ cứng.
Đảm bảo học viên truy cập là nghe ngay lập tức 0ms, không tốn thêm bất kỳ chi phí Azure nào.
"""

import sys
import os
import re
import json
import asyncio
from pathlib import Path

# Ensure backend directory is in python path
backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from database import SessionLocal
from models import StudySet
from services.tts_service import TTSService
import config

POS_TAG_REGEX = re.compile(
    r"\s*[\(\[\{]?(?:noun|verb|adjective|adverb|pronoun|preposition|conjunction|interjection|idiom|phrase|phr\.?v\.?|collocation|[nva]|adj|adv|prep|conj|int|phr)[\)\]\}]?\s*",
    re.IGNORECASE,
)

def clean_text_for_tts(text: str) -> str:
    """Loại bỏ các ký hiệu loại từ (POS) như (v), (n), (adj) trước khi gửi TTS."""
    if not text:
        return ""
    clean = POS_TAG_REGEX.sub(" ", text)
    # Loại bỏ dấu ngoặc đơn và ký tự đặc biệt thừa
    clean = re.sub(r"[\(\)\[\]\{\}]", "", clean)
    clean = re.sub(r"\s+", " ", clean).strip()
    return clean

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
                for c in cards:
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
            return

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

    finally:
        db.close()

if __name__ == "__main__":
    target_voice = sys.argv[1] if len(sys.argv) > 1 else "en-GB-SoniaNeural"
    asyncio.run(warm_cache_for_all_sets(target_voice))
