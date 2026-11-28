#!/usr/bin/env python3
"""
Mac Apple Silicon Worker cho OmniVoice MLX Render Farm.

Su dung:
    ~/mlx-worker-venv/bin/python tools/mac_worker.py [--once] [--interval 10]
    hoac chay qua script: ./tools/run_mac_worker.sh
"""

import argparse
import base64
import io
import os
import sys
import time
from pathlib import Path
from typing import Optional

import requests
import soundfile as sf

# Them thu muc backend vao sys.path neu can dung helper
BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

try:
    from services.voice_slots import get_voice_instruct
except ImportError:
    def get_voice_instruct(voice: str) -> str:
        mapping = {
            "local-nu-anh-nhe": "female, young adult, moderate pitch, british accent",
            "local-nu-my-tre": "female, middle-aged, moderate pitch, american accent",
            "local-nam-my-teen": "male, teenager, high pitch, american accent",
            "en-GB-SoniaNeural": "female, young adult, moderate pitch, british accent",
        }
        return mapping.get(voice, "female, young adult, moderate pitch, british accent")

_model = None


def load_omnivoice_model():
    global _model
    if _model is not None:
        return _model
    print("⏳ Dang khoi tao model OmniVoiceMLX (k2-fsa/OmniVoice)...")
    t0 = time.time()
    try:
        from omnivoice.mlx import OmniVoiceMLX
        _model = OmniVoiceMLX.from_pretrained("k2-fsa/OmniVoice", dtype="float16")
        print(f"✅ Da tai model OmniVoiceMLX thanh cong sau {time.time() - t0:.2f}s!")
        return _model
    except Exception as e:
        print(f"❌ Loi khi tai OmniVoiceMLX: {e}")
        raise


def get_auth_token(server_url: str, admin_user: Optional[str], admin_pass: Optional[str]) -> Optional[str]:
    # 1. Kiem tra env var truoc
    token = os.environ.get("RENDER_WORKER_TOKEN")
    if token:
        return token

    # 2. Neu co truyen user/pass hoac lay default
    username = admin_user or os.environ.get("ADMIN_USER")
    password = admin_pass or os.environ.get("ADMIN_PASS")
    if not username or not password:
        return None

    try:
        login_url = f"{server_url.rstrip('/')}/api/auth/login"
        resp = requests.post(
            login_url,
            json={"username": username, "password": password},
            timeout=10,
        )
        if resp.status_code == 200:
            token = resp.json().get("access_token")
            return token
        else:
            print(f"❌ Dang nhap lay token that bai ({resp.status_code}): {resp.text}")
    except Exception as e:
        print(f"❌ Loi khi ket noi dang nhap toi {server_url}: {e}")
    return None


def send_heartbeat(session: requests.Session, server_url: str, token: str) -> bool:
    try:
        url = f"{server_url.rstrip('/')}/api/render/heartbeat"
        headers = {"Authorization": f"Bearer {token}"}
        resp = session.post(url, headers=headers, timeout=10)
        return resp.status_code == 200
    except Exception as e:
        print(f"⚠️ Heartbeat that bai: {e}")
        return False


def fetch_pending_jobs(session: requests.Session, server_url: str, token: str, limit: int = 5):
    try:
        url = f"{server_url.rstrip('/')}/api/render/pending?limit={limit}"
        headers = {"Authorization": f"Bearer {token}"}
        resp = session.get(url, headers=headers, timeout=10)
        if resp.status_code == 200:
            return resp.json()
        print(f"⚠️ Khong lay duoc pending jobs ({resp.status_code}): {resp.text}")
    except Exception as e:
        print(f"⚠️ Loi khi lay pending jobs: {e}")
    return []


def _speech_activity(audio) -> float:
    """Ty le khung hinh co tieng noi ( CNRS>0.02). File go ~0.2, noi that ~0.7+."""
    import numpy as _np
    a = _np.abs(_np.asarray(audio, dtype=float)).ravel()
    if a.size == 0:
        return 0.0
    frames = _np.array_split(a, min(50, a.size))
    return float(sum(f.mean() > 0.02 for f in frames) / len(frames))


def render_audio(model, text: str, voice: str, attempts: int = 3) -> bytes:
    instruct = get_voice_instruct(voice)
    kw = {
        "text": text,
        "num_step": 32,
    }
    if instruct:
        kw["instruct"] = instruct

    best, best_score = None, -1.0
    for _ in range(max(1, attempts)):
        audio = model.generate(**kw)[0]
        try:
            score = _speech_activity(audio)
        except ImportError:
            score = 1.0  # khong co numpy thi tin model
        if score > best_score:
            best, best_score = audio, score
        if best_score >= 0.5:
            break
    # Nguong 0.3: tu ngan chuan (0.4-0.6) qua, tieng go (~0.2) rot.
    if best_score < 0.3:
        raise ValueError(f"audio degenerate (activity={best_score:.2f}), bo qua upload")
    audio = best
    # Peak-normalize: stochastic energy luc to luc nho -> dua ve muc nghe on dinh.
    try:
        import numpy as _np
        peak = float(_np.abs(audio).max())
        if peak > 1e-6:
            audio = (audio / peak * 0.95).astype(audio.dtype)
    except ImportError:
        pass
    buf = io.BytesIO()
    sf.write(buf, audio, model.sampling_rate, format="MP3")
    return buf.getvalue()


def upload_job_audio(session: requests.Session, server_url: str, token: str, cache_key: str, mp3_bytes: bytes):
    """Return ('ok', 0), ('full', retry_after_sec), or ('error', 0)."""
    try:
        url = f"{server_url.rstrip('/')}/api/render/upload"
        headers = {"Authorization": f"Bearer {token}"}
        payload = {
            "cache_key": cache_key,
            "mp3_base64": base64.b64encode(mp3_bytes).decode("ascii"),
        }
        resp = session.post(url, json=payload, headers=headers, timeout=30)
        if resp.status_code == 200:
            return ("ok", 0)
        if resp.status_code == 507:
            try:
                retry_after = max(30, int(resp.headers.get("Retry-After", "300")))
            except ValueError:
                retry_after = 300
            print(f"⚠️ Audio cache VPS da day (507) cho key {cache_key}; tam nghi {retry_after}s, khong danh dau failed.")
            return ("full", retry_after)
        print(f"❌ Upload that bai cho key {cache_key} ({resp.status_code}): {resp.text}")
    except Exception as e:
        print(f"❌ Loi upload: {e}")
    return ("error", 0)


def report_job_failed(session: requests.Session, server_url: str, token: str, cache_key: str, reason: str = "") -> bool:
    try:
        url = f"{server_url.rstrip('/')}/api/render/fail"
        headers = {"Authorization": f"Bearer {token}"}
        payload = {"cache_key": cache_key, "reason": (reason or "")[:300]}
        resp = session.post(url, json=payload, headers=headers, timeout=10)
        return resp.status_code == 200
    except Exception as e:
        print(f"⚠️ Khong the bao loi job {cache_key}: {e}")
        return False


def main():
    parser = argparse.ArgumentParser(description="OmniVoice MLX Mac Worker")
    parser.add_argument("--server", default=os.environ.get("SERVER_URL", "http://localhost:8000"), help="Server base URL")
    parser.add_argument("--token", default=os.environ.get("RENDER_WORKER_TOKEN"), help="Admin JWT token")
    parser.add_argument("--admin-user", default=os.environ.get("ADMIN_USER"), help="Admin username")
    parser.add_argument("--admin-pass", default=os.environ.get("ADMIN_PASS"), help="Admin password")
    parser.add_argument("--interval", type=int, default=10, help="Polling interval in seconds (default: 10s)")
    parser.add_argument("--once", action="store_true", help="Chay 1 vong pending jobs roi thoat")
    args = parser.parse_args()

    server_url = args.server
    token = args.token or get_auth_token(server_url, args.admin_user, args.admin_pass)

    if not token:
        print("❌ Khong tim thay RENDER_WORKER_TOKEN hoac thong tin dang nhap admin.")
        print("Vui long set bien moi truong RENDER_WORKER_TOKEN hoac truyen --token / --admin-user --admin-pass")
        sys.exit(1)

    print(f"🚀 Mac Worker khoi dong ket noi toi: {server_url}")
    session = requests.Session()

    # Kiem tra ket noi & heartbeat
    if send_heartbeat(session, server_url, token):
        print("💚 Heartbeat thanh cong! Mac Worker dang online.")
    else:
        print("⚠️ Heartbeat dau tien khong phan hoi, van tiep tuc poll...")

    model = None

    while True:
        # Gui heartbeat moi chu ky
        send_heartbeat(session, server_url, token)

        # Lay jobs
        jobs = fetch_pending_jobs(session, server_url, token, limit=5)
        if jobs:
            print(f"📦 Nhan duoc {len(jobs)} jobs can render.")
            if model is None:
                model = load_omnivoice_model()

            for job in jobs:
                cache_key = job.get("cache_key")
                text = job.get("text")
                voice = job.get("voice", "local-nu-anh-nhe")
                print(f"🎙️ Dang render: '{text}' (voice: {voice})...", end=" ", flush=True)

                t0 = time.time()
                try:
                    mp3_data = render_audio(model, text, voice)
                    elapsed = time.time() - t0
                    print(f"xong trong {elapsed:.2f}s ({len(mp3_data)} bytes). Dang upload...", end=" ", flush=True)

                    upload_status, retry_after = upload_job_audio(session, server_url, token, cache_key, mp3_data)
                    if upload_status == "ok":
                        print("✅ Thanh cong!")
                    elif upload_status == "full":
                        print(f"⏸️ Tam dung batch do audio cache VPS day (nghi {retry_after}s).")
                        if not args.once:
                            time.sleep(retry_after)
                        break
                    else:
                        print("❌ Upload that bai.")
                        report_job_failed(session, server_url, token, cache_key, "upload_failed")
                except Exception as e:
                    print(f"❌ Loi khi render: {e}")
                    report_job_failed(session, server_url, token, cache_key, str(e))

        if args.once:
            print("🏁 Che do --once hoan tat. Thoat.")
            break

        time.sleep(args.interval)


if __name__ == "__main__":
    main()
