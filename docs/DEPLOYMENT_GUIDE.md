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
