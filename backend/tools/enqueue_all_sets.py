#!/usr/bin/env python3
"""Enqueue TOÀN BỘ từ vựng trên server vào render queue (1 giọng local duy nhất).

Dùng:
    ~/mlx-worker-venv/bin/python backend/tools/enqueue_all_sets.py \\
        --server https://fastlearning.onrender.com --admin-user admin --admin-pass 123123
    Thêm --dry-run để chỉ đếm, không enqueue.
"""

import argparse
import sys
import time
from pathlib import Path

import requests

backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))
from services.render_queue import clean_for_tts  # reuse logic key-equality với server


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--server", default="https://fastlearning.onrender.com")
    p.add_argument("--admin-user", required=True)
    p.add_argument("--admin-pass", required=True)
    p.add_argument("--voice", default="local-nu-anh-nhe")
    p.add_argument("--dry-run", action="store_true")
    a = p.parse_args()

    s = requests.Session()
    r = s.post(f"{a.server.rstrip('/')}/api/auth/login",
               json={"username": a.admin_user, "password": a.admin_pass}, timeout=20)
    r.raise_for_status()
    token = r.json()["access_token"]
    h = {"Authorization": f"Bearer {token}"}

    resp = s.get(f"{a.server.rstrip('/')}/api/sync/all-system-sets",
                 params={"limit": 500, "offset": 0}, headers=h, timeout=60)
    resp.raise_for_status()
    data = resp.json()
    print(f"📦 Server có {data.get('total')} bộ (lấy {data.get('count')}).")

    seen, words = set(), []
    for st in data.get("sets", []):
        for c in st.get("cards", []) or []:
            w = clean_for_tts((c.get("term") or ""))
            if w and len(w) <= 300 and w not in seen:
                seen.add(w)
                words.append(w)
    print(f"📊 {len(words)} từ unique sau clean (voice={a.voice}).")
    if a.dry_run or not words:
        return

    queued_total = 0
    for i in range(0, len(words), 30):
        batch = words[i:i + 30]
        er = s.post(f"{a.server.rstrip('/')}/api/render/enqueue",
                    json={"words": batch, "voice": a.voice}, headers=h, timeout=30)
        if er.status_code == 429:
            print("⏳ Dính rate limit, nghỉ 65s rồi tiếp...")
            time.sleep(65)
            er = s.post(f"{a.server.rstrip('/')}/api/render/enqueue",
                        json={"words": batch, "voice": a.voice}, headers=h, timeout=30)
        er.raise_for_status()
        q = er.json().get("queued", 0)
        queued_total += q
        preview = ", ".join(f"'{w}'" for w in batch[:5])
        print(f"  batch {i // 30 + 1}: +{q} jobs | {preview}{'...' if len(batch) > 5 else ''}", flush=True)
        time.sleep(3.5)  # nới dưới limit 20 req/phút
    print(f"✅ Xong: {queued_total} jobs mới vào hàng đợi.")


if __name__ == "__main__":
    main()
