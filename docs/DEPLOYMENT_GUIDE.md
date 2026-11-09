# 🚀 Hướng Dẫn Triển Khai Toàn Diện (Deployment Guide)
### Bộ Tứ: Render + Supabase + Brevo + UptimeRobot (Free 24/7 Production)

Tài liệu này tổng hợp toàn bộ quy trình, cấu hình mẫu và các bước thực tế để đưa ứng dụng QuizFast lên môi trường internet ổn định 24/7 với chi phí **0 VNĐ**.

---

## 1. Kiến Trúc Hệ Thống (Architecture)

```
[ Người Dùng ] ──> [ Cloudflare / Render Web Service ] (FastAPI + React)
                          │           │
           ┌──────────────┴──┐     ┌──┴─────────────┐
           ▼                 ▼     ▼                ▼
     [ Supabase DB ]    [ Brevo SMTP ]    [ Azure / Groq ]
     (PostgreSQL 6543)  (Thông báo mail)    (TTS & AI)
           ▲
           │ (Ping mỗi 5 phút giữ server luôn thức)
     [ UptimeRobot ]
```

---

## 2. Các Bước Cài Đặt Chi Tiết

### Bước 1: Chuẩn bị Cơ sở dữ liệu (Supabase PostgreSQL)
1. Truy cập [Supabase](https://supabase.com) và tạo một Project mới.
2. Vào **Project Settings** → **Database** → kéo xuống mục **Connection string** → chọn **URI**.
3. Chọn chế độ **Transaction Pooler (Port 6543)**:
   ```text
   postgresql://postgres.[project-ref]:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require
   ```
   *(Lưu ý: Thay `[YOUR-PASSWORD]` bằng mật khẩu database bạn đã đặt khi tạo dự án)*.

---

### Bước 2: Cấu hình Gửi Email (Brevo HTTP API - Cổng 443 HTTPS)
> ⚠️ **LƯU Ý:** Render Free Tier chặn các cổng SMTP (587, 465, 25) nên nếu dùng SMTP sẽ bị timeout. Bắt buộc dùng **Brevo REST API (Cổng 443)**!

1. Đăng ký tài khoản tại [Brevo](https://brevo.com).
2. Vào **Senders & IP** → Bấm **Add Sender** → Nhập email cá nhân của bạn (ví dụ: `thoain.n2006@gmail.com`) và xác nhận qua liên kết gửi về hộp thư.
3. Vào **SMTP & API** → Tab **API Keys** (tab đầu tiên):
   - Bấm **Generate a new API key** → Đặt tên `Render` → Copy mã key dạng **`xkeysib-...`**.
   - *(Không cần lấy thông tin bên tab SMTP nữa).*

---

### Bước 3: Triển khai lên Render.com
1. Đăng nhập [Render Dashboard](https://dashboard.render.com).
2. Bấm **New +** → Chọn **Web Service** → Chọn repository GitHub của dự án.
3. Thiết lập thông số:
   - **Name**: `fastlearning` (hoặc tên bạn chọn)
   - **Region**: `Singapore (Southeast Asia)`
   - **Branch**: `main`
   - **Environment**: `Python 3`
   - **Build Command**:
     ```bash
     pip install -r backend/requirements.txt && npm run build --prefix frontend
     ```
   - **Start Command**:
     ```bash
     uvicorn backend.main:app --host 0.0.0.0 --port $PORT
     ```
4. Vào mục **Environment** → Bấm **Add from .env** và dán toàn bộ cấu hình mẫu bên dưới:

```env
# Database (Supabase PostgreSQL)
DATABASE_URL=postgresql://postgres.xxxx:your_password@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require

# Mật khẩu khởi tạo tài khoản admin (đặt bí mật trong Render Dashboard; không để trống)
ADMIN_INITIAL_PASSWORD=dat-mat-khau-manh-o-day

# Brevo HTTP API (Port 443 - Không bị chặn trên Render Free)
BREVO_API_KEY=xkeysib-your_api_key
MAIL_FROM=thoain.n2006@gmail.com
MAIL_FROM_NAME=QuizFast Admin Notification
ADMIN_NOTIFICATION_EMAIL=thoain.n2006@gmail.com

# External Speech & AI
SPEECH_KEY=your_azure_speech_key
SPEECH_REGION=southeastasia
SPEECH_VOICE=en-US-Nova:DragonHDLatestNeural
GROQ_API_KEY=your_groq_api_key

# Mã mời đăng ký (tùy chọn: để trống nếu muốn admin duyệt từng user; muốn mở đăng ký bằng mã mời thì đặt env INVITE_CODE)
INVITE_CODE=

# Web Push VAPID (BẮT BUỘC nếu dùng thông báo đẩy — cả 3 phải đi chung 1 cặp)
VAPID_PUBLIC_KEY=BL...87_ky_tu
VAPID_PRIVATE_KEY_B64=LS0t...304_ky_tu_1_dong
VAPID_CLAIMS_SUB=mailto:admin@quizfast.app
```

5. Bấm **Save Changes** để Render bắt đầu build và khởi chạy ứng dụng.

---

### Bước 4: Cài đặt UptimeRobot (Giữ Server Không Bị Ngủ 24/7)
Render Free tự động tắt server (vào chế độ ngủ / spin down) sau **15 phút** không có lượt truy cập. Khi có khách vào, server mất 30-50s để khởi động lại. Cài đặt UptimeRobot sẽ giải quyết triệt để vấn đề này:

1. Đăng ký tài khoản miễn phí tại [UptimeRobot](https://uptimerobot.com).
2. Bấm **+ Add New Monitor**:
   - **Monitor Type**: `HTTP(s)`
   - **Friendly Name**: `QuizFast Keep-Alive`
   - **URL (or IP)**: `https://<ten-app-cua-ban>.onrender.com/api/health`
     *(Endpoint `/api/health` siêu nhẹ, phản hồi 200 OK ngay lập tức mà không gây tốn RAM/CPU)*.
   - **Monitoring Interval**: **`5 minutes`** *(Định kỳ cứ 5 phút ping một lần, đảm bảo server không bao giờ bị rơi vào mốc 15 phút để ngủ)*.
   - **Alert Contacts**: Tích chọn email của bạn (UptimeRobot chỉ gửi email khi web bị sập DOWN hoặc sống lại UP, không spam khi web hoạt động bình thường).
3. Bấm **Save changes** / **Create Monitor**.

---

### Bước 5: Thông Báo Đẩy Web Push (VAPID — iPhone/Android/Desktop)

> Bài học xương máu 07/10/2026: thiếu/sai 3 biến này là push chết im lặng
> (`success:0`), log báo `Invalid base64` hoặc `ASN.1 parsing error`.

1. **Tạo cặp key 1 lần duy nhất** trên máy local:
   ```bash
   backend/venv/bin/vapid --gen --applicationServerKey   # in ra public key 87 ký tự
   backend/venv/bin/python -c "import base64; print(base64.b64encode(open('private_key.pem','rb').read()).decode())"
   # in ra private base64 1 dòng ~304 ký tự, decode ra phải bắt đầu -----BEGIN EC PRIVATE KEY-----
   ```
2. **Dán cả 3 biến lên Render** (tab Environment, đúng service đang chạy web):
   `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY_B64` (nguyên phần sau dấu `=`, 1 dòng,
   không `"`, không xuống dòng) + `VAPID_CLAIMS_SUB`. Hai key là 1 cặp — không trộn
   public của cặp này với private của cặp khác.
3. **BẮT BUỘC Manual Deploy** sau khi đổi env (đổi env không redeploy là server
   vẫn chạy key cũ).
4. **Verify 2 phút:**
   - `GET https://<app>.onrender.com/api/push/public-key` phải trả đúng public vừa dán.
   - iPhone: `Chia sẻ > Thêm vào Màn hình chính` (bắt buộc, iOS 16.4+), mở từ icon,
     đăng nhập, `Cài đặt > Bật thông báo` → `✅ Đã bật thành công`.
   - Máy tính (admin, F12 Console) gửi test, đọc `success`:
     ```js
     await fetch('/api/push/broadcast', {method:'POST',
       headers:{'Content-Type':'application/json','Authorization':'Bearer '+localStorage.getItem('quizfast_token_v1')},
       body: JSON.stringify({title:'Test '+new Date().toLocaleTimeString(), body:'Push sống'})})
       .then(r=>r.json()).then(d=>console.log(d));
     ```
   - Tab Logs tìm `WebPush`: hết `Invalid base64`/`ASN.1` là ăn. `400 VapidPkHashMismatch`
     lẻ tẻ = sub cũ ký key cũ, backend tự xóa (`expired_cleaned`), không cần làm gì.
5. **Đổi key về sau:** mọi sub cũ tự rớt mismatch và được dọn dần; user mở lại app
   PWA là tự đăng ký sub mới (code tự hủy sub khi server đổi key).

---

## 3. Các Lưu Ý Vận Hành Quan Trọng
- **Hạn mức 750 giờ/tháng:** Render cấp 750 giờ miễn phí mỗi tháng. Nếu tài khoản của bạn chỉ chạy **duy nhất 1 Web Service**, việc bật ping 24/7 sẽ tiêu tốn tối đa 744 giờ/tháng (vẫn nằm trong hạn mức miễn phí trọn đời).
- **Tránh lộ mật khẩu:** Không bao giờ push file `.env` chứa mật khẩu thật lên GitHub public. Luôn cấu hình trực tiếp trên mục **Environment** của Render.
- **Mật khẩu admin:** lần deploy đầu, app seed tài khoản `admin` từ biến `ADMIN_INITIAL_PASSWORD`.
  Nếu biến trống, mật khẩu ngẫu nhiên được in ra log Render MỘT LẦN — lưu lại ngay và đăng nhập đổi mật khẩu.
  Deployment đã tồn tại từ trước: admin giữ mật khẩu cũ, nên chủ động đổi mật khẩu sau khi nâng cấp.
- **Dữ liệu không bao giờ nằm trên SQLite ở production:** nếu thiếu `DATABASE_URL`, app từ chối khởi động
  (fail-fast) thay vì âm thầm ghi vào SQLite ephemeral của Render Free bị xóa mỗi redeploy.
  Luôn cấu hình `DATABASE_URL` (Supabase free — Bước 1) trong Environment của Render.
- **Audio cache trên gói Free là ephemeral:** file `cache/audio` mất sau mỗi redeploy nên phải
  phát lại Azure TTS cho đến khi cache ấm lại (chi phí rất nhỏ). Không có TTL/xóa cache theo quy tắc
  AGENTS.md 2.5. Nếu muốn cache sống qua redeploy: nâng instance trả phí + gắn disk (xem `render.yaml`)
  và đặt `AUDIO_CACHE_DIR=/var/data/cache/audio`.

---

## 4. Triển Khai Trên VPS (Máy Chủ Chính) & Cấu Hình Nginx X-Accel-Redirect (Zero-CPU Audio)

Khi sử dụng VPS làm máy chủ chính (Render làm máy chủ phụ/dự phòng), tính năng **X-Accel-Redirect** giúp chuyển toàn bộ tải phát âm thanh tĩnh từ Python sang Linux kernel của Nginx (`sendfile`), giúp server chịu tải hàng nghìn người cùng học mà không tốn CPU/RAM của backend.

### 4.1 Cấu hình file Nginx trên VPS (`/etc/nginx/sites-available/quizfast`)

```nginx
server {
    listen 80;
    server_name quizfast.nntz.tech; # Thay bằng domain của bạn hoặc _ nếu dùng IP

    # 1. Internal Location phục vụ Audio Cache (Bảo mật: chỉ Nginx nội bộ truy cập được)
    location /internal-cache/audio/ {
        internal;
        alias /var/www/FastLearning/cache/audio/; # Thay bằng đường dẫn tuyệt đối tới thư mục cache/audio
        add_header Content-Type audio/mpeg;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header X-Audio-Accel "hit-nginx";
    }

    # 2. Proxy toàn bộ request vào Backend FastAPI
    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # KÍCH HOẠT X-ACCEL-REDIRECT CHO VPS (Mục 16)
        proxy_set_header X-Accel-Support "true";

        # Tối ưu buffer proxy
        proxy_buffering on;
        proxy_buffers 8 64k;
        proxy_buffer_size 128k;
    }
}
```

### 4.2 Cấu hình `.env` trên VPS

Trên VPS, mở file `backend/.env` và bổ sung 2 dòng:
```env
# Bật X-Accel-Redirect Zero-CPU
ENABLE_X_ACCEL_REDIRECT=true
X_ACCEL_PREFIX=/internal-cache/audio
```

*(Lưu ý: Trên Render làm server phụ, KHÔNG cần thêm biến này hoặc để `false` — Backend sẽ tự động fallback sang `FileResponse` an toàn 100%).*

### 4.3 Cấu hình Systemd Service trên VPS (`/etc/systemd/system/quizfast.service`)

```ini
[Unit]
Description=QuizFast FastAPI Backend Service
After=network.target

[Service]
User=root
WorkingDirectory=/var/www/FastLearning
ExecStart=/var/www/FastLearning/backend/venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8000 --workers 2
Restart=always
RestartSec=5
EnvironmentFile=/var/www/FastLearning/backend/.env

[Install]
WantedBy=multi-user.target
```

Kích hoạt và khởi động:
```bash
sudo systemctl daemon-reload
sudo systemctl enable quizfast
sudo systemctl restart quizfast
sudo nginx -t && sudo systemctl reload nginx
```

