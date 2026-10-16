# ARCHITECTURE.md — System Architecture, Directory Map & Feature Reference

> **Tài liệu tham chiếu chuẩn duy nhất về Kiến trúc hệ thống, Bản đồ thư mục & Danh mục tính năng của QuizFast (FastLearning).**
> 🧭 **Bản đồ phân rã Module & Bắt bệnh Logic (FE ⟷ BE)**: [`MODULES.md`](file:///Users/nguyenthoai/opencode/test/MODULES.md)
> 📖 **Xem tài liệu chi tiết đầy đủ tại:** [`docs/MASTER_DOCS.md`](file:///Users/nguyenthoai/opencode/test/docs/MASTER_DOCS.md)
> Cập nhật: Tháng 10/2026 (Dự án quy mô đầy đủ Backend FastAPI + Frontend React/Vite + SQLite/PostgreSQL + Azure TTS + LLM AI).

---

## 1. Tổng Quan Kiến Trúc Hệ Thống (High-Level Architecture)

```mermaid
graph TD
    User([Người dùng / Học viên / Admin]) -->|Tương tác Web Responsive| Frontend[React 18 + Vite Frontend :5173]
    
    subgraph Frontend Core [Frontend Layer]
        Header[Header.jsx: Logo, Set Selector, Dropdown Tạo/Thêm, Icon Group]
        ModeNav[ModeNavigation.jsx: Segmented Switcher]
        
        subgraph Study Modes [Chế độ học tập]
            Learn[LearnMode.jsx: Thẻ 3D Flip, Vuốt, Quick Edit, Loa, Prefetch]
            Match[MatchMode.jsx: Game Ghép Thẻ Nối Cặp Tính Giây]
            Spelling[SpellingMode.jsx: Game Gõ Chính Tả Nghe Audio]
        end
        
        subgraph State & Storage [Quản lý Dữ liệu]
            Storage[storage.js: LocalStorage + Two-Tier Blob Cache]
            DefaultSets[defaultSetsData.js: 2 Bộ Khách vs Toàn Bộ Test Sets]
            SRSEngine[srsEngine.js: Spaced Repetition SuperMemo SM-2]
            AudioPrefetch[audioPrefetchManager.js: Audio Buffer Prefetching]
        end
    end
    
    Frontend -->|REST API /api| Backend[FastAPI Backend :8000]
    
    subgraph Backend Modular Routes [Backend API Layer]
        MainRouter[main.py: App Init, CORS, TTS, Scraper, Suggestion]
        AuthRouter[routes/auth_routes.py: JWT, Register, Approval, Email OTP]
        ScheduleRouter[routes/schedule_routes.py: Study Schedules, Time-Travel, Mock Seed]
        SyncRouter[routes/sync_routes.py: Cloud Sync Sets & Folders]
        FeedbackRouter[routes/feedback_routes.py: User Feedback & Bug Reports]
    end
    
    subgraph Backend Services [Core Engine Services]
        TTSService[services/tts_service.py: Azure Speech SSML & Disk Cache]
        AIService[services/ai_service.py: OpenCode Zen / Groq / OpenAI LLM]
        ScraperService[services/quizlet_scraper.py: Fallback Playwright Anti-Bot]
        EmailService[services/email_service.py: Brevo SMTP Notifications]
        PhoneticsService[services/phonetics_service.py: CMUdict / Epitran IPA]
        QueueService[services/import_queue.py: Background Import Worker]
    end
    
    subgraph Persistence [Lưu Trữ Dữ Liệu]
        SQLite[(SQLite / PostgreSQL: quizlet.db)]
        AudioDisk[(Local MP3 Disk Cache: cache/audio/*.mp3)]
    end
    
    Backend --> SQLite
    TTSService --> AudioDisk
    TTSService -->|Miss: Azure REST API| AzureTTS[Azure Speech Cognitive Services]
    AIService -->|Enrich/Generate| OpenCodeZen[OpenCode Zen / Groq AI API]
    ScraperService -->|Anti-Detection Crawler| QuizletWeb[Quizlet.com Public Sets]
```

---

## 2. Bản Đồ Thư Mục Toàn Dự Án (Complete Directory Layout)

```
/Users/nguyenthoai/opencode/test/
├── AGENTS.md                          # Single Source of Truth: Quy tắc cốt lõi, cấm/đúng, chống vết xe đổ
├── ARCHITECTURE.md                    # Tài liệu kiến trúc, bản đồ thư mục & tính năng (File này)
├── CONVENTIONS.md                     # Quy ước lập trình, design tokens CSS, phím tắt & commands
├── DECISIONS.md                       # Nhật ký các quyết định kiến trúc quan trọng (ADR)
├── LESSONS.md                         # Nhật ký các lỗi thực tế và cách fix (Bắt buộc cập nhật)
├── ROADMAP.md                         # Lộ trình tính năng, tiến độ thực hiện
├── run.sh                             # Script khởi chạy 1-click cả Backend & Frontend
├── render.yaml                        # File cấu hình deploy tự động lên Render.com
│
├── backend/                           # BACKEND FASTAPI (PYTHON 3.12+)
│   ├── main.py                        # Entry point FastAPI, CORS, API TTS, Scraper, AI Suggestion
│   ├── auth.py                        # Bảo mật JWT: Hash mật khẩu (bcrypt), token bearer, roles RBAC
│   ├── config.py                      # Load biến môi trường từ .env (Azure, LLM, SMTP, Database)
│   ├── database.py                    # SQLAlchemy Engine & SessionLocal
│   ├── models.py                      # Database Models: User, StudySet, Folder, Schedule, Feedback...
│   ├── quizlet.db                     # SQLite Database thực tế của hệ thống
│   ├── requirements.txt               # Thư viện phụ thuộc Backend (FastAPI, SQLAlchemy, Playwright...)
│   │
│   ├── routes/                        # Các API Routers theo domain chức năng
│   │   ├── auth_routes.py             # Đăng ký, đăng nhập, duyệt thành viên, phân lớp, đổi mật khẩu
│   │   ├── schedule_routes.py         # Lịch học phân bổ theo ngày/lớp, mock seed 7 ngày, time-travel
│   │   ├── sync_routes.py             # Đồng bộ bộ từ/thư mục lên đám mây, fetch tất cả bộ từ
│   │   └── feedback_routes.py         # Gửi feedback, báo lỗi, upload screenshot kèm ngữ cảnh
│   │
│   ├── services/                      # Các dịch vụ xử lý nghiệp vụ độc lập
│   │   ├── tts_service.py             # Azure Speech Cognitive API, chuyển đổi SSML, Disk Cache MD5
│   │   ├── ai_service.py              # Kết nối OpenCode Zen / Groq / OpenAI sinh từ & ví dụ
│   │   ├── quizlet_scraper.py         # Cào Quizlet: urllib thử nhanh -> Playwright bypass Cloudflare
│   │   ├── email_service.py           # Gửi email duyệt thành viên & thông báo qua Brevo SMTP
│   │   ├── phonetics_service.py       # Tự động tạo phiên âm quốc tế IPA theo chuẩn ngữ âm
│   │   ├── import_queue.py            # Hàng đợi cào dữ liệu chạy ngầm trong background
│   │   ├── sheet_service.py           # Parser dữ liệu nhập từ Google Sheets / CSV
│   │   └── image_service.py           # Upload & xử lý ảnh chụp màn hình báo lỗi
│   │
│   ├── middleware/                    # Middleware bảo vệ
│   │   └── rate_limiter.py            # Chống Spam & DDoS (IP / Endpoint sliding-window)
│   │
│   └── tests/                         # Bộ kiểm thử tự động chính thức (Pytest & Playwright)
│       ├── test_tts.py                # Test Azure TTS & cơ chế cache MD5
│       ├── test_scraper.py            # Test parser Quizlet & Next.js script extraction
│       ├── test_study_schedules.py    # Test phân bổ lịch học, Time-travel & bảo vệ RBAC
│       ├── test_auth_and_db.py        # Test JWT, đăng ký & quyền hạn User
│       ├── test_ui_playwright.py      # Test E2E giao diện người dùng
│       └── ... (29 files kiểm thử theo domain)
│
├── frontend/                          # FRONTEND REACT 18 + VITE
│   ├── index.html                     # HTML Template, preconnect Google Fonts Inter
│   ├── vite.config.js                 # Cấu hình Vite & Proxy `/api` tới backend port 8000
│   │
│   └── src/
│       ├── App.jsx                    # Root App: Điều hướng chế độ học, quản lý Modals, User session
│       ├── index.css                  # Toàn bộ Design System Dark Quizlet tokens (không Tailwind)
│       │
│       ├── components/                # UI Components chia theo chức năng
│       │   ├── Header.jsx             # Thanh điều hướng: Dropdown Tạo/Thêm, Selector, Icons Group
│       │   ├── ModeNavigation.jsx     # Segmented Pills: [🧠 Học & Ôn tập] [⚡ Ghép thẻ] [✍️ Chính tả]
│       │   ├── LearnMode.jsx          # Trọng tâm: Thẻ 3D Flip, nút Nghe, Star, Quick Edit, Vuốt thẻ
│       │   ├── FlashcardViewer.jsx    # Lõi hiển thị thẻ lật 3D (Mặt trước Từ vựng - Mặt sau Định nghĩa)
│       │   ├── TermsList.jsx          # Bảng danh sách từ chi tiết bên dưới thẻ học
│       │   ├── MatchMode.jsx          # Mini-game Ghép thẻ (Match Game) ghép cặp từ - nghĩa
│       │   ├── SpellingMode.jsx       # Mini-game Nghe âm thanh - gõ đúng chính tả (Spelling Game)
│       │   ├── AdminModal.jsx         # Bảng điều khiển Quản trị: Quản lý học viên, Duyệt tài khoản, Lịch học
│       │   ├── FolderModal.jsx        # Quản lý Thư mục: Tạo, sửa, chọn màu, gom nhóm học phần
│       │   ├── CreateSetModal.jsx     # Modal tạo bộ từ thủ công (Ponytail Auto-expanding 1 thẻ)
│       │   ├── AiGenerateModal.jsx    # Modal tạo tự động bộ từ vựng theo chủ đề bằng AI
│       │   ├── ImportModal.jsx        # Modal nhập từ Quizlet link, Google Sheets, text thuần
│       │   ├── DailyDueGreetingModal.jsx # Chào buổi sáng & Thống kê từ đến hạn SRS hôm nay
│       │   ├── FeedbackModal.jsx      # Modal báo lỗi & gửi phản hồi kèm chụp ngữ cảnh
│       │   ├── AuthModal.jsx          # Modal Đăng nhập / Đăng ký tài khoản học viên
│       │   ├── SettingsModal.jsx      # Cài đặt cá nhân: Chọn giọng đọc Azure, tốc độ, sao lưu/phục hồi
│       │   └── BackgroundImportWidget.jsx # Widget thông báo tiến độ nhập Quizlet chạy ngầm
│       │
│       └── services/                  # Business Logic & Client Services (Frontend)
│           ├── api.js                 # Gọi REST API Backend: TTS stream, cào Quizlet, feedback, schedules
│           ├── auth.js                # Quản lý phiên đăng nhập: JWT, localStorage, API admin
│           ├── storage.js             # Quản lý dữ liệu LocalStorage & Two-Tier Audio Blob Cache
│           ├── defaultSetsData.js     # Dữ liệu 2 bộ từ mẫu của Khách & Toàn bộ bộ từ Test của Admin
│           ├── srsEngine.js           # Thuật toán Spaced Repetition (SRS) tính ngày đến hạn ôn tập
│           ├── audioPrefetchManager.js# Tự động nạp trước âm thanh từ tiếp theo để bấm nghe tức thì
│           ├── termParser.js          # Tách loại từ (n, v, adj), bóc tách text thô gửi lên TTS
│           ├── streakService.js       # Tính chuỗi ngày học liên tục (Streak)
│           ├── matchEngine.js         # Thuật toán sinh cặp thẻ & tính điểm mini-game Ghép thẻ
│           ├── spellingEngine.js      # Thuật toán kiểm tra lỗi gõ và gợi ý từ mini-game Chính tả
│           └── exportFolderEngine.js  # Tiện ích xuất nhập thư mục và phân loại
│
└── cache/                             # THƯ MỤC CACHE NỘI BỘ
    └── audio/                         # Chứa các file mp3 sinh từ Azure TTS (Key: MD5 hash)
```

---

## 3. Bản Đồ Tham Chiếu Tính Năng (Feature Matrix & File Mapping)

Khi cần đọc, sửa đổi hoặc kiểm tra một tính năng cụ thể, tham chiếu ngay bảng dưới đây để biết chính xác file nào đảm nhiệm:

| Tính Năng / Nghiệp Vụ | File Frontend Đảm Nhiệm | File Backend Đảm Nhiệm | Mô Tả & Quy Tắc Cần Nhớ |
|---|---|---|---|
| **Phát Âm Chuẩn Azure TTS** | `services/api.js`<br>`services/termParser.js` | `services/tts_service.py`<br>`main.py` | Bắt buộc chạy qua `cleanTextForTTS` loại bỏ `(v)`, `(n)` trước khi gửi lên API. Cố định 4 giọng chất lượng cao. |
| **Two-Tier Audio Cache** | `services/storage.js`<br>`services/audioPrefetchManager.js` | `services/tts_service.py`<br>`cache/audio/` | Tier 1: Client In-Memory Blob URL (`0ms`). Tier 2: Server Local Disk MD5 MP3 file. |
| **Học Thẻ 3D (Learn Mode)** | `components/LearnMode.jsx`<br>`components/FlashcardViewer.jsx` | - | Lật thẻ 3D, cử chỉ vuốt thẻ (Swipe) Thuộc / Chưa thuộc. Không dùng `vw > 100vw`. Chặn event lan truyền nút con. |
| **Ghép Thẻ (Match Game)** | `components/MatchMode.jsx`<br>`services/matchEngine.js` | - | Nối cặp từ - định nghĩa, tính thời gian hoàn thành, hiệu ứng âm thanh chiming. Có Lobby chọn bộ từ. |
| **Chính Tả (Spelling Game)** | `components/SpellingMode.jsx`<br>`services/spellingEngine.js` | - | Nghe audio tự động, gõ từ vựng tiếng Anh. Bỏ qua ký hiệu loại từ trong kiểm tra chính tả. |
| **Phân Bổ Lịch Học (Schedule)** | `components/Header.jsx`<br>`components/AdminModal.jsx` | `routes/schedule_routes.py`<br>`models.py` (StudySchedule) | Admin tạo lịch theo lớp hoặc `all`. Bộ từ đến lịch tự động raise lên đầu danh sách, có Hero Banner phát sáng. |
| **Giả Lập Ngày (Time-Travel)** | `components/Header.jsx`<br>`components/AdminModal.jsx` | `routes/schedule_routes.py` (`date=YYYY-MM-DD`) | Cho phép giáo viên / tester du hành thời gian thử nghiệm lịch học và SRS ngày mai, tuần tới. |
| **Khách vs Admin Isolation** | `services/defaultSetsData.js`<br>`services/storage.js`<br>`App.jsx` | `routes/sync_routes.py` | Khách (Guest) **CHỈ ĐƯỢC THẤY ĐÚNG 2 BỘ TỪ VUI VẺ**, tuyệt đối không có từ IELTS. Admin thấy toàn bộ. |
| **Cào Dữ Liệu Quizlet** | `components/ImportModal.jsx` | `services/quizlet_scraper.py`<br>`services/import_queue.py` | Thử nhanh qua urllib; tự động fallback sang Playwright Chromium headless trích xuất `__NEXT_DATA__`. |
| **Trợ Lý AI Sinh Từ Vựng** | `components/AiGenerateModal.jsx` | `services/ai_service.py` | Gọi OpenCode Zen / Groq / OpenAI sinh từ, định nghĩa tiếng Việt, câu ví dụ và phiên âm IPA. |
| **Tự Động Sinh Phiên Âm IPA** | `components/TermsList.jsx`<br>`components/LearnMode.jsx` | `services/phonetics_service.py` | Click nút tạo IPA trên từng thẻ hoặc hàng loạt khi từ chưa có phiên âm. |
| **Hệ Thống Auth & RBAC** | `components/AuthModal.jsx`<br>`services/auth.js` | `routes/auth_routes.py`<br>`auth.py`, `models.py` (User) | JWT Bearer Authentication. 2 Vai trò: `admin` (Quản trị viên) và `student` (Học viên). Phê duyệt qua Email. |
| **Email Thông Báo (Brevo)** | - | `services/email_service.py` | Gửi email khi có học viên đăng ký mới kèm nút "Phê duyệt 1 chạm", email cấp lại mật khẩu. |
| **Quản Lý Thư Mục (Folders)** | `components/FolderModal.jsx`<br>`services/exportFolderEngine.js` | `routes/sync_routes.py`<br>`models.py` (Folder) | Gom nhóm học phần theo môn / khối lớp, gán màu sắc nhận diện, lọc danh sách theo thư mục. |
| **Báo Lỗi & Feedback** | `components/FeedbackModal.jsx` | `routes/feedback_routes.py`<br>`services/image_service.py` | Cho phép người học chụp màn hình, đính kèm ngữ cảnh bộ từ đang học gửi trực tiếp cho Admin. |
| **Thông Báo Đẩy (Web Push)** | `services/pushNotification.js`<br>`public/sw.js`<br>`public/manifest.json` | `routes/push_routes.py`<br>`models.py` (PushSubscription) | Chuẩn Web Push VAPID W3C hỗ trợ iPhone (iOS 16.4+ qua Add to Home Screen) & Android nhắc học khi giáo viên giao bài mới. |

---

## 4. Các Quy Tắc Nhận Diện File "Đúng" vs File "Lỗi Thời" (Sanity Guardrails)

1. **Bộ từ mặc định**:
   - **ĐÚNG**: `GUEST_TWO_SETS` trong `defaultSetsData.js` chứa đúng 2 bộ: `set-guest-trial` và `set-guest-fun-daily`.
   - **SAI / CẤM**: Không gán `DEFAULT_GUEST_SETS = ALL_TEST_SETS` (sẽ làm lộ bài IELTS cho khách).
2. **Thanh Header**:
   - **ĐÚNG**: Gộp chức năng tạo thành 1 dropdown duy nhất `[ ⊕ Tạo / Thêm  ⌵ ]`, gộp các icon tiện ích vào `header-utility-group`. Đã xoá sạch Bảng xếp hạng (`LeaderboardWidget`).
   - **SAI / CẤM**: Không thêm lại nút Leaderboard hoặc để 3 nút tạo từ vựng tách rời làm tràn Header.
3. **Admin Workspace**:
   - **ĐÚNG trên Main**: Sử dụng modal quản trị `AdminModal.jsx`.
   - **LƯU Ý**: Giao diện toàn màn hình `AdminWorkspace.jsx` được lưu trữ riêng trên nhánh `development`, không xuất hiện trên nhánh `main`.
4. **Script Kiểm Thử (Rule 2.13)**:
   - **ĐÚNG**: Các file kiểm thử chính thức của repository luôn nằm ở dạng `backend/tests/test_*.py`.
   - **CẤM**: Không để lại các script chạy thử ad-hoc (`verify_*.py`, `tmp_*.py`) trong repository sau khi hoàn thành kiểm thử.

---

## 5. Lệnh Vận Hành & Kiểm Tra Nhanh (Command Cheat Sheet)

```bash
# 1. Khởi động toàn bộ dự án (Backend :8000 + Frontend :5173)
./run.sh

# 2. Chạy toàn bộ Unit Tests Backend
backend/venv/bin/pytest backend/tests -v

# 3. Kiểm thử phân bổ lịch học & Time-travel
backend/venv/bin/pytest backend/tests/test_study_schedules.py -v

# 4. Kiểm thử âm thanh Azure TTS & Cache
backend/venv/bin/pytest backend/tests/test_tts.py -v

# 5. Build kiểm tra Frontend bundle không có lỗi cú pháp
npm run build --prefix frontend
```
