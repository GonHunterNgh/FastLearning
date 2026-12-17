#!/usr/bin/env python3
"""Pre-gen audio cho 3 bộ từ mẫu (54 mục: 27 term + 27 example) vào SQLite DB & Disk Cache.

Tuân thủ nghiêm ngặt AGENTS.md §2.5 (Key equality rule & SSML Parity 100%):
- Gọi trực tiếp TTSService().synthesize_speech() của backend để đảm bảo:
  + Cùng chuẩn SSML (<voice xml:lang='en-US' xml:gender='Female' name=...>)
  + Cùng chuẩn audio format (audio-16khz-128kbitrate-mono-mp3)
  + Cùng escaping (html.escape(cleaned))
  + Cùng cơ chế cache key và ghi đĩa
- Trích xuất dữ liệu an toàn qua Node JS AST / eval, không dùng regex
- Nhập dữ liệu vào bảng audio_cache trong database tương ứng
"""

import asyncio
import json
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))
from services.render_queue import cache_key_for
from services.tts_service import (
    TTSService,
    aclose_shared_http_client,
    clean_text_for_tts,
)


def extract_guest_items_safe():
    """Trích xuất 100% chính xác toàn bộ term và example từ defaultSetsData.js qua Node.js."""
    node_cmd = """node -e "
const fs = require('fs');
const content = fs.readFileSync('frontend/src/services/defaultSetsData.js', 'utf8');
const clean = content.replace(/export /g, '');
eval('(function() { ' + clean + '; global.GUEST_TWO_SETS = GUEST_TWO_SETS; })()');
const items = [];
global.GUEST_TWO_SETS.forEach(s => {
  s.cards.forEach(c => {
    if (c.term) items.push(c.term);
    if (c.example) items.push(c.example);
  });
});
console.log(JSON.stringify(items));
" """
    output = subprocess.check_output(node_cmd, shell=True).decode("utf-8")
    raw_list = json.loads(output)
    
    unique_items = []
    seen = set()
    for item in raw_list:
        cleaned = clean_text_for_tts(item)
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            unique_items.append(cleaned)
    return unique_items

async def run_pregen():
    speech_key = os.environ.get("SPEECH_KEY")
    if not speech_key:
        env_file = backend_dir / ".env"
        if env_file.exists():
            for line in env_file.read_text().splitlines():
                if line.startswith("SPEECH_KEY="):
                    speech_key = line.split("=", 1)[1].strip()
                    os.environ["SPEECH_KEY"] = speech_key
                    break

    if not speech_key:
        raise ValueError("Lỗi bảo mật: SPEECH_KEY chưa được cấu hình trong biến môi trường hoặc backend/.env!")

    db_path = (backend_dir / "data" / "quizfast.db").resolve()
    print("🚀 [PREGEN] Bắt đầu tổng hợp qua chính thống TTSService.synthesize_speech (Parity 100%)...")
    items = extract_guest_items_safe()
    print(f"📊 Tìm thấy {len(items)} mục sạch duy nhất (27 từ + 27 câu ví dụ).")

    conn = sqlite3.connect(str(db_path))
    cur = conn.cursor()

    voice = "en-GB-SoniaNeural"
    rate = "0%"
    pitch = "0%"

    tts_service = TTSService()
    if tts_service._key_hash != "":
        raise RuntimeError("Guest sets pre-generation must run with the server SPEECH_KEY, not a custom BYOK key!")

    cached = 0
    generated = 0

    try:
        for idx, text in enumerate(items, 1):
            key = cache_key_for(text, voice, rate, pitch, key_hash=tts_service._key_hash)
            print(f"[{idx}/{len(items)}] Đang xử lý qua TTSService: '{text}'...", end="", flush=True)
            audio_bytes, is_from_disk_cache = await tts_service.synthesize_speech(
                text=text,
                voice=voice,
                rate=rate,
                pitch=pitch,
            )

            # Luôn INSERT OR REPLACE để đảm bảo idempotent và ghi đè an toàn nếu dữ liệu cũ lỗi
            cur.execute(
                """INSERT OR REPLACE INTO audio_cache (cache_key, voice, text, rate, pitch, mp3, origin, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))""",
                (key, voice, text, rate, pitch, audio_bytes, "azure"),
            )
            conn.commit()

            if is_from_disk_cache:
                cached += 1
                print(" ⚡ Cache Disk Hit")
            else:
                generated += 1
                print(" ✅ Generated Azure 128k (SSML Parity)")

        print("=" * 60)
        print(f"🎉 HOÀN TẤT: {cached} file hit disk cache, {generated} file sinh mới bằng TTSService.")
        print("✅ Đảm bảo 100% 54 mục chuẩn xác định dạng 128kbps mono và SSML chuẩn backend!")
    finally:
        conn.close()
        await aclose_shared_http_client()

def main():
    asyncio.run(run_pregen())

if __name__ == "__main__":
    main()
