# Hướng dẫn chạy Mac Render Worker

Mac Air render audio MLX free, upload lên server. Server phát cho user, Azure chỉ đỡ từ đầu khi cache miss.

## 1. Chuẩn bị (1 lần)

```bash
# venv cách ly (đừng cài vào backend/venv)
/Users/nguyenthoai/.local/bin/python3.11 -m venv ~/mlx-worker-venv
~/mlx-worker-venv/bin/pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
~/mlx-worker-venv/bin/pip install "mlx>=0.27.0" transformers accelerate safetensors soundfile librosa pydub huggingface_hub
~/mlx-worker-venv/bin/pip install -e git+https://github.com/ailuntx/OmniVoice-MLX.git#egg=omnivoice --no-deps
```

Lấy worker script + token admin:

```bash
# script worker nằm ở máy dev (/tmp/mac_render_worker.py) — copy về ~/mac_render_worker.py
export SERVER_URL=https://<domain-render-cua-ban>
export RENDER_WORKER_TOKEN=$(curl -s -X POST $SERVER_URL/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"<mat-khau-admin>"}' | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")
```

KHÔNG commit token vào repo. Token là JWT admin — lộ là mất server.

## 2. Chạy

```bash
# thử 1 mẻ rồi thoát
~/mlx-worker-venv/bin/python ~/mac_render_worker.py --once --limit 5
# chạy nền, poll mỗi 10s
nohup ~/mlx-worker-venv/bin/python ~/mac_render_worker.py --interval 10 > ~/worker.log 2>&1 &
```

Kiểm tra: `GET /api/render/status` → `{"mac_online": true, "pending_jobs": N}`.

## 3. Luồng hoạt động

1. User lưu bộ từ → server enqueue từ thiếu vào `render_jobs`.
2. User nghe từ chưa có → server: free voice thì tạm phát Giọng 1 + toast; từ gốc thì Azure 1 từ (~0.3s).
3. Worker poll `/api/render/pending` → render MLX (`num_step=32`, đúng instruct của slot) → upload → server lưu disk + Postgres (`origin=free`).
4. Lần sau user nghe lại: 0ms, 0đ, giọng free.

## 4. Giới hạn đã biết

- Supabase free 500MB ≈ ~5000 từ mp3. Vượt thì chuyển R2/S3 (plan khác).
- Mac ngủ là worker dừng → job pending, user vẫn nghe được nhờ Azure fallback.
- Đừng chạy 2 worker cùng lúc (tranh job, tốn RAM).
