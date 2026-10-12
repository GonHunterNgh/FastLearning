#!/usr/bin/env python3
"""Dashboard theo dõi tiến độ render farm (localhost, stdlib only).

Mở: http://localhost:8765 — tự refresh 5s, hiện:
  còn lại trong hàng đợi (server) | đã render xong (log worker) | lỗi | từ vừa add/vừa xong.
Dùng:
    backend/venv/bin/python tools/monitor_server.py --admin-user admin --admin-pass 123123
"""

import argparse
import glob
import json
import os
import re
import signal
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib import request as urlreq

ROOT = Path(__file__).resolve().parent.parent
WORKER_LOG = ROOT / "logs" / "mac_worker.log"

WORKER_OK = re.compile(r"Dang render: '([^']+)'.*xong trong ([\d.]+)s \((\d+) bytes\)\. Dang upload\.\.\. ✅ Thanh cong!")
WORKER_FAIL = re.compile(r"Dang render: '([^']+)'.*❌ Loi khi render: (.*)")
ENQ_BATCH = re.compile(r"batch (\d+): \+(\d+) jobs \| (.*)")

state = {"server": "", "user": "", "pass": "", "token": None,
         "worker_log": "logs/mac_worker.log", "enqueue_log": "logs/enqueue.log"}


def api(path):
    def call(token):
        req = urlreq.Request(f"{state['server'].rstrip('/')}{path}",
                             headers={"Authorization": f"Bearer {token}"}, method="GET")
        with urlreq.urlopen(req, timeout=30) as r:
            return json.load(r), r.status
    try:
        return call(state["token"])[0]
    except Exception:
        req = urlreq.Request(f"{state['server'].rstrip('/')}/api/auth/login",
                             data=json.dumps({"username": state["user"],
                                              "password": state["pass"]}).encode(),
                             headers={"Content-Type": "application/json"}, method="POST")
        with urlreq.urlopen(req, timeout=30) as r:
            state["token"] = json.load(r)["access_token"]
        return call(state["token"])[0]


def tail(path, n=400):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().splitlines()[-n:]
    except FileNotFoundError:
        return []


def tail_all(pattern, n=400):
    lines = []
    for p in sorted(glob.glob(pattern)):
        lines += tail(p, n)
    return lines


def worker_pids():
    try:
        out = subprocess.run(["pgrep", "-f", "tools/mac_worker.py"],
                             capture_output=True, text=True, timeout=5).stdout
        return [int(x) for x in out.split() if x.strip()]
    except Exception:
        return []


def worker_start():
    if worker_pids():
        return True
    logf = open(WORKER_LOG, "a", encoding="utf-8")
    subprocess.Popen(
        ["./tools/run_mac_worker.sh", "--server", state["server"],
         "--admin-user", state["user"], "--admin-pass", state["pass"],
         "--interval", "10"],
        cwd=ROOT, stdout=logf, stderr=subprocess.STDOUT, start_new_session=True)
    return True


def worker_stop():
    for pid in worker_pids():
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    return False


def progress():
    try:
        st = api("/api/render/status")
    except Exception as e:
        st = {"mac_online": False, "pending_jobs": -1, "error": str(e)}
    done, failed, recent = [], [], []
    for line in tail_all("logs/mac_worker*.log"):
        m = WORKER_OK.search(line)
        if m:
            done.append({"text": m.group(1), "secs": m.group(2), "bytes": int(m.group(3))})
            recent.append("✅ " + m.group(1))
            continue
        m = WORKER_FAIL.search(line)
        if m:
            failed.append({"text": m.group(1), "err": m.group(2)})
            recent.append("❌ " + m.group(1))
    enq_batches, enq_total, enq_recent = 0, 0, []
    for line in tail(state["enqueue_log"]):
        m = ENQ_BATCH.search(line)
        if m:
            enq_batches += 1
            enq_total += int(m.group(2))
            enq_recent.append(f"batch {m.group(1)}: +{m.group(2)} | {m.group(3)}")
    return {"pending": st.get("pending_jobs"), "mac_online": st.get("mac_online"),
            "worker_running": bool(worker_pids()),
            "done_count": len(done),
            "done_bytes": sum(d["bytes"] for d in done),
            "failed": failed[-20:], "recent_done": [d["text"] for d in done[-15:]][::-1],
            "enq_batches": enq_batches, "enq_total": enq_total,
            "enq_recent": enq_recent[-10:][::-1], "log_tail": recent[-10:][::-1]}


PAGE = """<!doctype html><html lang=vi><head><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<title>Render Farm Monitor</title>
<style>body{background:#0a092d;color:#fff;font-family:system-ui;margin:0;padding:16px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}
.card{background:#2e3856;border-radius:12px;padding:14px;text-align:center}
.card b{font-size:28px;display:block}.ok{color:#23c289}.err{color:#ff6b6b}
h2{font-size:15px;color:#939bb4;margin:18px 0 6px}ul{list-style:none;margin:0;padding:0;
background:#2e3856;border-radius:12px;padding:10px 14px;max-height:260px;overflow:auto}
li{padding:5px 0;border-bottom:1px solid #ffffff14;font-size:14px;word-break:break-word}
li:last-child{border:0}.warn{background:#3a2f12;border-radius:12px;padding:10px 14px}</style>
</head><body><h1>🎙️ Render Farm — <span id=st>…</span></h1>
<button id=toggle onclick="toggleWorker()">…</button>
<style>#toggle{font-size:17px;padding:12px 26px;border:0;border-radius:12px;cursor:pointer;
font-weight:700;color:#fff;background:#23c289}
#toggle.off{background:#4255ff}</style>
<div class=cards>
<div class=card>Còn lại<b id=pending>…</b></div>
<div class=card>Đã xong<b class=ok id=done>…</b></div>
<div class=card>Dung lượng<b id=mb>…</b></div>
<div class=card>Lỗi<b class=err id=fail>…</b></div>
</div>
<h2>🆕 Vừa render xong (log worker)</h2><ul id=recent></ul>
<h2>📦 Vừa add vào hàng đợi (log enqueue)</h2><ul id=enq></ul>
<h2>❌ Lỗi render</h2><ul id=fails></ul>
<script>async function toggleWorker(){
const p=await (await fetch('/api/progress')).json();
await fetch(p.worker_running?'/api/worker/stop':'/api/worker/start',{method:'POST'});}
setInterval(async()=>{
try{const p=await (await fetch('/api/progress')).json();
pending.textContent=p.pending; done.textContent=p.done_count;
mb.textContent=(p.done_bytes/1048576).toFixed(1)+' MB';
fail.textContent=p.failed.length;
st.textContent=p.mac_online?'🟢 worker online':'🔴 worker offline';
const b=toggle;b.textContent=p.worker_running?'⏹ Tắt worker':'▶ Chạy worker';
b.className=p.worker_running?'':'off';
recent.innerHTML=p.recent_done.map(t=>`<li>✅ ${t}</li>`).join('')||'<li>…</li>';
enq.innerHTML=p.enq_recent.map(t=>`<li>${t}</li>`).join('')||'<li>…</li>';
fails.innerHTML=p.failed.map(f=>`<li>❌ ${f.text} — ${f.err}</li>`).join('')||'<li>không có</li>';
}catch(e){st.textContent='⚠️ mất kết nối monitor';}},5000)</script>
</body></html>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        if self.path == "/api/worker/start":
            running = worker_start()
        elif self.path == "/api/worker/stop":
            running = worker_stop()
        else:
            self.send_response(404)
            self.end_headers()
            return
        body = json.dumps({"worker_running": running}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/progress":
            body = json.dumps(progress(), ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
        else:
            body = PAGE.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--server", default="https://fastlearning.onrender.com")
    p.add_argument("--admin-user", required=True)
    p.add_argument("--admin-pass", required=True)
    a = p.parse_args()
    state.update({"server": a.server, "user": a.admin_user, "pass": a.admin_pass})
    print(f"📊 Monitor: http://localhost:{a.port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
