# ⚡ QuizFast — Next-Gen Spaced Repetition & Neural AI Voice Flashcards

> **Ứng dụng học từ vựng tiếng Anh hiện đại, kết hợp phát âm đa tầng (Server-side Kokoro-82M VPS + Nginx Zero-CPU, tùy chọn Kokoro On-Device Offline & Azure fallback), thuật toán lặp lại ngắt quãng Spaced Repetition (SRS/IPU), 5 chế độ luyện tập (Thẻ ghi nhớ, Trắc nghiệm, Ghép thẻ, Chính tả, Luyện nói Shadowing), từ điển tích hợp và trang Lỗi & Góp ý cộng đồng trên Web & PWA.**

[![Status](https://img.shields.io/badge/Status-Production%20Ready-success?style=for-the-badge)](https://quizfast.nntz.tech)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-quizfast.nntz.tech-blue?style=for-the-badge&logo=google-chrome)](https://quizfast.nntz.tech)
[![React 18](https://img.shields.io/badge/React-18.3-61DAFB?style=for-the-badge&logo=react)](https://react.dev/)
[![Vite 8](https://img.shields.io/badge/Vite-8.4-646CFF?style=for-the-badge&logo=vite)](https://vitejs.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-009688?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=for-the-badge&logo=python)](https://www.python.org/)
[![Kokoro-TTS](https://img.shields.io/badge/Kokoro--82M-VPS%20%2B%20Offline-FF6F00?style=for-the-badge&logo=webassembly)](https://github.com/hexgrad/kokoro)
[![Tests](https://img.shields.io/badge/Tests-487%20Passed-brightgreen?style=for-the-badge&logo=node.js)](#-kiểm-thử--tiêu-chuẩn-chất-lượng-testing)
[![PWA Ready](https://img.shields.io/badge/PWA-Installable%20Offline-5A0FC8?style=for-the-badge&logo=pwa)](#-mobile-engine-60120fps--pwa-công-thái-học)

---

## 🧭 Điều Hướng Nhanh Tài Liệu Dự Án

| Tài liệu | Mô tả & Nội dung cốt lõi |
|---|---|
| 🌐 **[Live Production Server](https://quizfast.nntz.tech)** | Địa chỉ triển khai thực tế qua Cloudflare Proxy + VPS Oracle Cloud, SSL tự động qua Let's Encrypt. |
| 🏗️ **[`ARCHITECTURE.md`](./ARCHITECTURE.md)** | Bản vẽ kiến trúc tổng thể, luồng dữ liệu FE ⟷ BE, sơ đồ cơ sở dữ liệu và bản đồ phân tầng. |
| 🧭 **[`MODULES.md`](./MODULES.md)** | Phân rã 8 module chức năng và cẩm nang truy vết gốc rễ lỗi (Root-cause debugging). |
| 🛡️ **[`AGENTS.md`](./AGENTS.md)** | Single Source of Truth cho AI & Dev: Quy tắc cốt lõi, bảng CẤM vs ĐÚNG chống vết xe đổ. |
| 🎨 **[`CONVENTIONS.md`](./CONVENTIONS.md)** | Quy chuẩn lập trình, token màu Glassmorphism, phím tắt và checklist Conventional Commits. |
| 📝 **[`LESSONS.md`](./LESSONS.md)** | Nhật ký bài học kinh nghiệm từ các bug thực tế được lưu vết theo thời gian thực. |
| 🗺️ **[`ROADMAP.md`](./ROADMAP.md)** | Tiến độ tính năng, kế hoạch cập nhật và các hạng mục mở rộng tiếp theo. |

---

## ✨ Điểm Nổi Bật & Công Nghệ Cốt Lõi (Core Features)

### 1. 🎙️ On-Device Neural TTS (Kokoro-TTS 82M WebAssembly)
- **Chạy trực tiếp trên trình duyệt**: Sử dụng thư viện `kokoro-js` kết hợp ONNX Runtime Web (`ort-wasm-simd-threaded.wasm`) chạy trong Web Worker đa luồng.
- **Hoạt động 100% Offline**: Sau khi tải trọng số Q4 (~82M parameters), giọng đọc hoạt động hoàn toàn độc lập với máy chủ, độ trễ phản hồi gần như tức thì và 0đ chi phí API.
- **Multi-Tier Audio Fallback Engine**:
  ```mermaid
  graph LR
      Start[Yêu cầu phát âm] --> T1{Tier 1: On-Device Wasm?}
      T1 -- Có sẵn --> Kokoro[Kokoro-TTS Neural Audio]
      T1 -- Đang tải / Không hỗ trợ --> T2{Tier 2: RAM Blob Cache?}
      T2 -- Trúng Cache --> RAM[Phát ngay từ RAM]
      T2 -- Hụt Cache --> T3{Tier 3: IndexedDB Cache?}
      T3 -- Trúng Cache --> IDB[Phát từ IndexedDB LRU]
      T3 -- Hụt Cache --> T4{Tier 4: Server Disk Cache?}
      T4 -- File MD5.mp3 --> ServerDisk[Phát từ Nginx Server Cache]
      T4 -- Chưa có --> T5[Tier 5: Fallback Azure / Edge TTS API]
  ```

### 2. 📱 Mobile Engine 60–120fps & PWA Công Thái Học
- **Zero-Render Touch Swiping**: Cử chỉ vuốt thẻ trên điện thoại can thiệp trực tiếp vào thuộc tính `style.transform` của DOM thông qua `dragOffsetRef`, đạt chuẩn **0 lần React re-render** trong khi ngón tay di chuyển.
- **Triệt tiêu GPU Lag**: Loại bỏ thuộc tính nặng `backdrop-filter: blur` trên màn hình di động (`<= 768px`) nhằm loại bỏ hoàn toàn drop-frame trên WebKit (iOS Safari) và Blink (Android Chrome), giữ trọn vẹn hiệu ứng kính lỏng (Liquid Glass) trên màn hình máy tính.
- **Công thái học chuẩn Apple HIG & Material Design**:
  - `viewport-fit=cover`: Hỗ trợ hoàn hảo tai thỏ (Notch), Dynamic Island và Home Indicator bar.
  - Phím bấm và thanh điều hướng ngón tay cái (Thumb zone) đạt kích thước chuẩn `>= 48px`.
  - Ép font chữ input `16px` chống Safari tự động zoom in khi gõ phím.
  - Tích hợp `content-visibility: auto` tối ưu hóa render danh sách từ vựng dài hàng trăm thẻ.

### 3. 🎭 Sân Khấu Stageshow Trực Quan Trên Trang Chủ (`/`)
- **Trình diễn bài học tương tác sống động**: Tích hợp trực tiếp tại giao diện chính (`/`) với sân khấu 3D lật thẻ, hiển thị sóng âm thanh khi phát âm, tăng chuỗi streak động từ 7 lên 8 và trượt sang thẻ tiếp theo.
- **Hiệu năng & Tiết kiệm tài nguyên**:
  - Xây dựng hoàn toàn bằng Vanilla HTML/CSS/JS (0KB React bundle tại landing page).
  - Tự động tạm dừng hoạt họa khi cuộn ra ngoài màn hình nhờ `IntersectionObserver` và khi tab ở trạng thái ẩn (`visibilitychange`).
  - Âm thanh mẫu chất lượng cao chỉ kích hoạt khi người dùng chủ động tương tác.

### 4. 🧠 Thuật Toán Spaced Repetition (SRS / IPU)
- **Phân loại 3 ngăn nhớ theo thời gian thực (IPU)**:
  - `Immediate` (Cần ôn tập ngay): Từ vựng mới hoặc đánh giá chưa thuộc.
  - `Pending` (Đang củng cố): Đã trả lời đúng nhưng cần kiểm chứng lại ở vòng lặp sau.
  - `Upcoming` (Đã ghi nhớ sâu): Hoàn thành chu kỳ ghi nhớ, chuyển sang lịch ôn tập dài hạn.
- **Cơ chế lưu trữ tin cậy**: Lưu đệm bộ nhớ RAM giúp hiển thị tức thì, áp dụng debounce 150ms ghi xuống LocalStorage và tự động flush đồng bộ khi người dùng thoát ứng dụng hoặc chuyển tab.

### 5. 🎮 4 Chế Độ Học & Gamification Toàn Diện
1. **Learn Mode (Học thông minh)**: Lật thẻ 3D, đánh giá độ nhớ, tích hợp chế độ đọc rảnh tay (Hands-Free Audio Autoplay), ghim từ sao quan trọng và chỉnh sửa nhanh từ vựng ngay khi học.
2. **Quiz Mode (Trắc nghiệm 4 lựa chọn)**: Tự động tráo câu hỏi và đáp án nhiễu thông minh, hiển thị thanh tiến trình trực quan, tính chuỗi đúng liên tiếp và hiệu ứng pháo hoa khi hoàn thành.
3. **Match Mode (Ghép thẻ nối cặp)**: Trò chơi ghép từ vựng - định nghĩa chạy đua với thời gian, tích hợp bộ chọn Deck Selector và cơ chế kiểm soát an toàn tối thiểu 4 thẻ (`< 4 cards guard`).
4. **Spelling Mode (Gõ chính tả)**: Nghe phát âm chuẩn từ máy bản xứ và gõ lại từ vựng, hỗ trợ tự động chuẩn hóa ký tự, phím tắt tra cứu gợi ý và thống kê lỗi sai.

### 6. 📥 Nhập Liệu Đa Năng 4-Trong-1 & Đồng Bộ Thông Minh
- **Cào tự động từ Quizlet**: Sử dụng Playwright Chromium headless giả lập User-Agent của ứng dụng iOS, vượt qua lớp phòng thủ Cloudflare để lấy toàn bộ danh sách thẻ công khai.
- **Nhập từ bảng tính & file thô**: Hỗ trợ định dạng CSV, TSV, văn bản phân cách bằng Tab/Phẩy và liên kết Google Sheets (được kiểm soát an toàn chống SSRF).
- **Làm giàu từ vựng bằng AI (OpenCode Zen / Groq LLM)**: Tự động tra cứu ký hiệu phiên âm IPA chuẩn xác, sinh định nghĩa tiếng Việt ngắn gọn, từ loại và câu ví dụ ngữ cảnh thực tế.
- **Chia sẻ bộ thẻ tức thì qua liên kết**: Mã hóa Base64 nén bộ thẻ vào tham số `?share=...`, tự động nạp vào thư viện người nhận và dọn sạch URL an toàn.

---

## 🏗️ Kiến Trúc Hệ Thống (Architecture Overview)

```mermaid
graph TD
    User([Người dùng: Web / iOS PWA / Android]) -->|Truy cập qua HTTPS / CDN| Nginx[Nginx Reverse Proxy :443]
    
    subgraph Client Layer [Frontend Client: React 18 + Vite :5173]
        Landing[Landing Page: / - Stageshow 3D Demo]
        AppUI[React Single Page App: /index.html]
        
        subgraph On-Device Engines [Động cơ trên thiết bị]
            KokoroWorker[kokoroWorker.js: ONNX Runtime Web Q4 Wasm]
            RAMCache[(RAM Session Memory Cache)]
            IndexedDBCache[(IndexedDB LRU Audio Storage)]
            LocalStore[(LocalStorage: Sets, Folders, SRS Progress)]
        end
        
        subgraph Interaction Modes [Chế độ học tập]
            LearnView[LearnMode: Vuốt Thẻ 0-Render, SRS IPU, Hands-Free]
            QuizView[QuizMode: Trắc nghiệm 4 lựa chọn]
            MatchView[MatchMode: Ghép thẻ tính thời gian]
            SpellingView[SpellingMode: Luyện nghe chính tả]
        end
    end
    
    Nginx -->|Static Files Pre-Gzipped| ClientLayer
    Nginx -->|Reverse Proxy /api| BackendApp[FastAPI Backend :8000]
    
    subgraph Server Layer [Backend Layer: Python 3.12 + FastAPI]
        Main[main.py: App Lifespan & Background Workers]
        
        subgraph Modular Routers [API Endpoints]
            Auth[auth_routes.py: JWT & RBAC]
            Sync[sync_routes.py: Folder-First Cloud Sync]
            AI[ai_routes.py: AI Enrich & Context Generator]
            Import[import_routes.py: Scraper & Sheet Pipelines]
            TTS[tts_routes.py: Multi-Voice TTS Fallback]
            Push[push_routes.py: Web Push VAPID Notifications]
        end
        
        subgraph Core Services [Dịch vụ nền tảng]
            ScraperService[quizlet_scraper.py: Playwright Chromium Headless]
            TTSService[tts_service.py: SSML Engine & MD5 Cache]
            AIService[ai_service.py: OpenCode Zen / Groq LLM Gateway]
            PhoneticsService[phonetics_service.py: In-Memory IPA Phonetics]
        end
        
        subgraph Storage Layer [Cơ sở dữ liệu & Cache]
            Database[(SQLite / PostgreSQL / TiDB)]
            DiskAudioCache[(Disk MP3 Cache: cache/audio/*.mp3)]
        end
    end
    
    BackendApp --> Database
    TTSService --> DiskAudioCache
    TTSService -.->|Fallback khi chưa cache| Azure[Azure Cognitive Speech API]
    AIService -.->|Sinh nghĩa & ví dụ| LLMProvider[OpenCode Zen / Groq API]
    ScraperService -.->|Cào bộ thẻ công khai| QuizletWeb[Quizlet.com]
```

---

## ⚡ Bắt Đầu Nhanh (Quickstart & Local Development)

### 1. Yêu Cầu Môi Trường
- **Node.js**: Phiên bản 18.0 trở lên (khuyên dùng Node 20 LTS).
- **Python**: Phiên bản 3.12 trở lên.
- **Trình duyệt**: Hỗ trợ WebAssembly và Web Audio API (Chrome, Edge, Safari, Firefox).

### 2. Cài Đặt & Khởi Động

#### Bước 1: Clone kho mã nguồn
```bash
git clone https://github.com/nguyenthoai/quizlet-app.git
cd quizlet-app
```

#### Bước 2: Cài đặt và build phụ thuộc
```bash
chmod +x build.sh
./build.sh
```
*Script tự động cài đặt các gói frontend, biên dịch asset Vite, cài đặt thư viện Python trong virtualenv và tải trình duyệt Playwright Chromium.*

#### Bước 3: Cấu hình biến môi trường
Tạo file cấu hình `backend/.env`:
```env
# Azure Cognitive Speech (Tùy chọn: Dùng làm tầng fallback dự phòng nếu không dùng On-Device TTS)
SPEECH_KEY=your_azure_speech_key
SPEECH_REGION=southeastasia
SPEECH_VOICE=en-US-Nova:DragonHDLatestNeural

# AI Enrichment Gateway (Tự động sinh IPA, định nghĩa tiếng Việt & ví dụ)
OPENCODE_ZEN_BASE_URL=https://opencode.ai/zen/v1
OPENCODE_API_KEY=your_api_key

# Database Connection (Mặc định dùng SQLite cục bộ, hoặc PostgreSQL / TiDB)
DATABASE_URL=sqlite:///./quizlet.db

# JWT & Bảo mật xác thực
JWT_SECRET=your_super_secret_jwt_key
ACCESS_TOKEN_EXPIRE_MINUTES=43200
```

#### Bước 4: Khởi chạy môi trường phát triển cục bộ
- **Chạy Backend**:
  ```bash
  python3 -m venv backend/venv
  source backend/venv/bin/activate
  uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
  ```
- **Chạy Frontend**:
  ```bash
  cd frontend
  npm run dev
  ```

Truy cập hệ thống:
- **Giao diện Web**: [http://localhost:5173](http://localhost:5173)
- **Tài liệu Swagger API**: [http://localhost:8000/docs](http://localhost:8000/docs)

---

## 🧪 Kiểm Thử & Tiêu Chuẩn Chất Lượng (Testing & QA)

Dự án áp dụng quy chuẩn kiểm thử nghiêm ngặt theo **Senior Engineer Mode** và **Test Economy (Scoped Gates)**:

```bash
# 1. Chạy toàn bộ 487 Unit & Integration Tests của Frontend (Node native test runner)
cd frontend
npm test

# 2. Kiểm tra chất lượng biên dịch Production của Frontend
npm run build --prefix frontend

# 3. Chạy kiểm thử Backend (Pytest)
pytest backend/tests/ -v
```

> **Ghi chú**: Toàn bộ 86 tệp kiểm thử với 487 ca test của Frontend đều phải đạt trạng thái **100% PASSED** trước khi bất kỳ thay đổi nào được đẩy lên nhánh `main`.

---

## 🚀 Triển Khai Thực Tế (Production Deployment)

Dự án hiện đang vận hành chính thức trên máy chủ đám mây **Oracle Cloud VPS** phía sau Cloudflare Proxy ([`https://quizfast.nntz.tech`](https://quizfast.nntz.tech)).

### 1. Kiến Trúc Triển Khai VPS
- **Nginx**: Đóng vai trò Reverse Proxy, quản lý SSL/TLS và phục vụ file tĩnh đã được nén trước (`.gz` pre-compression).
- **Systemd**: Quản lý dịch vụ nền `quizfast.service` chạy FastAPI dưới Uvicorn workers đa luồng (`uvloop` + `httptools`).
- **Tự Động Deploy Theo CI/CD (2 Chế Độ Song Song)**:
  1. **VPS Pull-Cron (Khuyên dùng — không cần mở port SSH hay lưu SSH key trên GitHub)**: Cài đặt một lần bằng `sudo bash deploy/install-vps-cron.sh`. Cron chạy mỗi 5 phút (`deploy/vps-auto-deploy.sh`), kiểm tra commit mới trên `origin/main`, đối chiếu trạng thái GitHub Actions CI (`Pre-Deploy Build & Test` = `success`), tự cập nhật dependencies, build frontend + `.gz`, restart `quizfast.service`, kiểm tra `/api/health` và tự động rollback về commit cũ nếu lỗi.
  2. **GitHub Actions Push + Cron 30 phút (`.github/workflows/deploy-vps.yml` & `.github/workflows/cron-vps-sync.yml`)**: Tự động chạy Ruff + Pytest + Frontend test + Vite build khi `main` cập nhật; nếu cấu hình đủ GitHub Secrets (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`, `VPS_APP_DIR`) sẽ tự động SSH triển khai ngay và đồng bộ định kỳ mỗi 30 phút.

### 2. File Dịch Vụ Systemd Mẫu (`/etc/systemd/system/quizfast.service`)
```ini
[Unit]
Description=QuizFast (FastAPI backend + built React frontend)
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/quizfast/app
# Trust only the local Nginx hop (127.0.0.1) on the VPS. Render scopes
# FORWARDED_ALLOW_IPS in render.yaml to loopback + RFC1918/CGNAT proxy ranges (never "*").
ExecStart=/opt/quizfast/venv/bin/uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --loop uvloop --http httptools --workers 2 --limit-concurrency 600 --backlog 512 --timeout-keep-alive 10 --proxy-headers --forwarded-allow-ips=127.0.0.1
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
```

---

## ⌨️ Bảng Phím Tắt Điều Khiển (Keyboard Shortcuts)

| Phím bấm | Chế độ | Hành động thực hiện |
|:---:|:---:|---|
| <kbd>Space</kbd> | Learn Mode | Lật mặt thẻ Flashcard (Flip front/back) |
| <kbd>→</kbd> / <kbd>←</kbd> | Learn Mode | Chuyển sang thẻ Kế tiếp / Thẻ trước đó |
| <kbd>S</kbd> | Learn / Spelling | Phát âm thanh từ vựng hiện tại (Play Audio) |
| <kbd>X</kbd> | Learn Mode | Đánh dấu sao từ vựng quan trọng (Star word) |
| <kbd>1</kbd> | Learn Mode | Đánh giá **Chưa thuộc** (Cần học lại) |
| <kbd>2</kbd> | Learn Mode | Đánh giá **Đã thuộc** (Ghi nhận tiến trình) |
| <kbd>1</kbd> - <kbd>4</kbd> | Quiz Mode | Chọn câu trả lời tương ứng từ A đến D |
| <kbd>Enter</kbd> | Spelling Mode | Gửi kết quả gõ chính tả để kiểm tra |
| <kbd>Esc</kbd> | Toàn bộ | Đóng các modal thoại hoặc hủy bỏ thao tác |

---

## 📂 Sơ Đồ Cấu Trúc Mã Nguồn (Repository Layout)

```
quizlet-app/
├── frontend/                              # ỨNG DỤNG FRONTEND (REACT 18 + VITE 5)
│   ├── public/                            # Tài nguyên tĩnh, âm thanh mẫu & Landing page
│   │   ├── landing-quizfast-public.html   # Sân khấu Stageshow 3D interactive công khai tại /
│   │   ├── audio/demo-persist-nova.mp3    # File âm thanh demo chất lượng cao
│   │   └── manifest.json                  # Cấu hình PWA cài đặt ứng dụng
│   ├── src/
│   │   ├── components/                    # Các thành phần giao diện (Learn, Match, Quiz, Spelling...)
│   │   ├── hooks/                         # React hooks (useStudySession, useAudio, useSwipe...)
│   │   ├── services/                      # storage.js, srsEngine.js, kokoroWorker.js
│   │   ├── App.jsx                        # Điều phối luồng chính, URL router & nạp chia sẻ
│   │   └── index.css                      # Hệ thống Design Tokens Glassmorphism & Mobile CSS
│   ├── tests/                             # 86 tệp kiểm thử tự động với 487 ca test
│   └── package.json
│
├── backend/                               # MÁY CHỦ BACKEND (PYTHON 3.12 + FASTAPI)
│   ├── routes/                            # Modular Routers (Auth, AI, Sync, Import, TTS, Push...)
│   ├── services/                          # Business Services (Scraper, TTS, AI Gateway, Phonetics...)
│   ├── main.py                            # Entrypoint FastAPI, CORS & background tasks
│   ├── auth.py                            # Quản lý phiên đăng nhập JWT & mã hóa mật khẩu
│   ├── models.py                          # Cấu trúc bảng SQLAlchemy
│   ├── database.py                        # Kết nối DB engine & session
│   ├── tests/                             # Bộ kiểm thử Pytest cho backend
│   └── requirements.txt
│
├── build.sh                               # Script cài đặt và build toàn diện 1-click
├── AGENTS.md                              # Single Source of Truth cho AI & Dev
├── ARCHITECTURE.md                        # Tài liệu đặc tả kiến trúc hệ thống
├── CONVENTIONS.md                         # Quy chuẩn kỹ thuật & định dạng commit
├── DECISIONS.md                           # Nhật ký quyết định kiến trúc (ADR)
├── LESSONS.md                             # Sổ tay vết xe đổ và bài học sửa lỗi
└── README.md                              # Tài liệu hướng dẫn sử dụng & tổng quan hệ thống (File này)
```

---

## 📄 Bản Quyền & Giấy Phép (License)

Dự án được phát triển và duy trì bởi **NguyenThoai** ([24110342@student.hcmute.edu.vn](mailto:24110342@student.hcmute.edu.vn)).  
Phát hành dưới giấy phép mã nguồn mở phục vụ mục đích nghiên cứu, học tập và phát triển cộng đồng.
