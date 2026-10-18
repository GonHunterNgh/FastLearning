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
        Header[Header.jsx: Logo, Folder/Set Selector, Dropdown Tạo/Thêm, Icon Group]
        ModeNav[ModeNavigation.jsx: Segmented Switcher]
        
        subgraph Study Modes [Chế độ học tập]
            Learn[LearnMode.jsx: Thẻ 3D Flip, Vuốt Mobile, Quick Edit, Loa, Kokoro Prefetch]
            Match[MatchMode.jsx: Game Ghép Thẻ Nối Cặp Tính Giây & 4-Card Guard]
            Spelling[SpellingMode.jsx: Game Gõ Chính Tả Nghe Audio & Chuẩn Hóa Ký Tự]
            Quiz[QuizMode.jsx: Game Trắc Nghiệm 4 Lựa Chọn]
        end
        
        subgraph State & Storage [Quản lý Dữ liệu & On-Device Engine]
            Storage[storage.js: LocalStorage + IndexedDB localAudioStorage.js]
            DefaultSets[defaultSetsData.js: 2 Bộ Khách vs Toàn Bộ Test Sets]
            SRSEngine[srsEngine.js: Spaced Repetition IPU + F5 Persistence]
            KokoroWorker[kokoroWorker.js: In-Browser ONNX Q4 290MB TTS Primary]
            AudioPrefetch[audioEngine.js: Priority Queue + WebAudio Priming]
        end
    end
    
    Frontend -->|REST API /api| Backend[FastAPI Backend :8000]
    
    subgraph Backend Modular Routes [Backend API Layer]
        MainRouter[main.py: App Init, CORS, Background Cron Workers]
        AuthRouter[routes/auth_routes.py: JWT, Logout Blacklist, Approval, Email OTP]
        SyncRouter[routes/sync_routes.py: Cloud Sync Folder-First & Tombstone Delta]
        ScheduleRouter[routes/schedule_routes.py: Study Schedules, Time-Travel GMT+7]
        PushRouter[routes/push_routes.py: Web Push VAPID & Subscriptions]
        AIRouter[routes/ai_routes.py: AI Enrich, Suggestions & Delimiters Guard]
        ImportRouter[routes/import_routes.py: Scraper & Sheet Import Pipelines]
        FeedbackRouter[routes/feedback_routes.py: User Feedback & XSS Escaping]
        AdminDiskRouter[routes/admin_disk.py: Disk Usage Cache 60s]
        RenderRouter[routes/render_routes.py: Render Farm Jobs & Workers]
    end
    
    subgraph Backend Services [Core Engine Services]
        TTSService[services/tts_service.py: SSML, Disk Cache MD5 & Voice Slots]
        AIService[services/ai_service.py: OpenCode Zen / Groq / OpenAI LLM Router]
        ScraperService[services/quizlet_scraper.py: Playwright Chromium Headless]
        SheetService[services/sheet_service.py: Google Sheets Importer with SSRF Guard]
        EmailService[services/email_service.py: Brevo SMTP Notifications]
        PhoneticsService[services/phonetics_service.py: CMUdict in-memory IPA]
        QueueService[services/import_queue.py: Per-caller Rate Limited Queue]
        ActivityService[services/activity_service.py: GMT+7 Streaks & Analytics]
    end
    
    subgraph Persistence [Lưu Trữ Dữ Liệu]
        SQLite[(SQLite / PostgreSQL: quizlet.db)]
        AudioDisk[(Local MP3 Disk Cache: cache/audio/*.mp3 No TTL)]
        IndexedDBClient[(Client IndexedDB: localAudioStorage.js LRU)]
    end
    
    Frontend --> IndexedDBClient
    Backend --> SQLite
    TTSService --> AudioDisk
    TTSService -->|Fallback Miss: Azure REST API| AzureTTS[Azure Speech Cognitive Services]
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
├── MODULES.md                         # Phân rã 8 Module chi tiết & hướng dẫn truy vết lỗi
├── module.md                          # Kho Prompt Review Code Mù chuyên biệt
├── run.sh                             # Script khởi chạy 1-click cả Backend & Frontend
├── render.yaml                        # File cấu hình deploy tự động lên Render.com
│
├── backend/                           # BACKEND FASTAPI (PYTHON 3.12+)
│   ├── main.py                        # Entry point FastAPI, CORS, Worker định kỳ 60s
│   ├── auth.py                        # Bảo mật JWT, Token Revocation in-memory set, hash bcrypt, RBAC
│   ├── config.py                      # Load biến môi trường từ .env (Azure, LLM, SMTP, VAPID, DB)
│   ├── database.py                    # SQLAlchemy Engine & SessionLocal
│   ├── models.py                      # Database Models: User, StudySet, Folder, Schedule, Feedback, AudioCache...
│   ├── quizlet.db                     # SQLite Database thực tế của hệ thống
│   ├── requirements.txt               # Thư viện phụ thuộc Backend (FastAPI, SQLAlchemy, Playwright...)
│   │
│   ├── routes/                        # Các API Routers theo domain chức năng
│   │   ├── auth_routes.py             # Đăng ký, đăng nhập, logout blacklist, duyệt thành viên, phân lớp
│   │   ├── sync_routes.py             # Đồng bộ bộ từ/thư mục lên đám mây (Delta Sync & Tombstone)
│   │   ├── schedule_routes.py         # Lịch học phân bổ theo ngày/lớp, mock seed, time-travel GMT+7
│   │   ├── push_routes.py             # Web Push VAPID, subscribe, broadcast thông báo
│   │   ├── ai_routes.py               # AI Enrich, Suggest, Dịch nghĩa song ngữ
│   │   ├── import_routes.py           # Cào Quizlet chạy ngầm & nhập Google Sheets
│   │   ├── tts_routes.py              # API phát âm thanh TTS & prefetch đệm
│   │   ├── render_routes.py           # Render farm background audio synthesis
│   │   ├── feedback_routes.py         # Gửi feedback, báo lỗi kèm lọc HTML escape chống XSS
│   │   ├── admin_disk.py              # Thống kê dung lượng đĩa cache (Read-only, cache 60s)
│   │   └── report_routes.py           # Báo cáo học tập & xuất CSV
│   │
│   ├── services/                      # Các dịch vụ xử lý nghiệp vụ độc lập
│   │   ├── tts_service.py             # Azure Speech SSML, Disk Cache MD5 atomic write
│   │   ├── voice_slots.py             # Danh mục canonical giọng đọc local + Azure fallback Sonia
│   │   ├── ai_service.py              # Kết nối LLM bóc tách JSON chống markdown code fence
│   │   ├── llm_router.py              # Router LLM và Cost Guard bảo vệ ngân sách
│   │   ├── quizlet_scraper.py         # Cào Quizlet: urllib thử nhanh -> Playwright headless kèm safe close
│   │   ├── sheet_service.py           # Parser Google Sheets kèm bộ lọc kiểm tra host chống SSRF
│   │   ├── email_service.py           # Gửi email duyệt thành viên & thông báo qua Brevo SMTP
│   │   ├── phonetics_service.py       # Tự động tạo phiên âm quốc tế IPA qua CMUdict in-memory
│   │   ├── import_queue.py            # Hàng đợi cào dữ liệu chạy ngầm kèm per-caller concurrency cap
│   │   ├── activity_service.py        # Quản lý chuỗi ngày học Streak (GMT+7) và nhật ký hoạt động
│   │   ├── render_queue.py            # Quản lý hàng đợi render farm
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
│       ├── test_admin_kick.py         # Test bảo vệ Admin tự khóa hoặc tự xóa chính mình
│       ├── test_sync_delta.py         # Test đồng bộ vi sai & tombstone delete
│       ├── test_sheet_importer.py     # Test bộ nhập Google Sheets & chặn SSRF
│       ├── test_ui_playwright.py      # Test E2E giao diện người dùng
│       └── ... (Các file kiểm thử theo module)
│
├── frontend/                          # FRONTEND REACT 18 + VITE
│   ├── index.html                     # HTML Template, preconnect Google Fonts Inter
│   ├── vite.config.js                 # Cấu hình Vite & Proxy `/api` tới backend port 8000
│   │
│   └── src/
│       ├── App.jsx                    # Root App: Điều hướng chế độ học, quản lý Modals, User session
│       ├── index.css                  # Toàn bộ Design System (Light theme mặc định + Dark tokens)
│       │
│       ├── components/                # UI Components chia theo chức năng
│       │   ├── Header.jsx             # Thanh điều hướng: Dropdown Tạo/Thêm, Selector, Icons Group
│       │   ├── LibraryHome.jsx         # Thư viện học phần tổ chức theo kiến trúc Folder-First
│       │   ├── ModeNavigation.jsx     # Segmented Pills: [🧠 Học & Ôn tập] [⚡ Ghép thẻ] [✍️ Chính tả] [🎯 Trắc nghiệm]
│       │   ├── LearnMode.jsx          # Trọng tâm: Thẻ 3D Flip, nút Nghe, Star, Quick Edit, Vuốt thẻ
│       │   ├── FlashcardViewer.jsx    # Lõi hiển thị thẻ lật 3D (Mặt trước Từ vựng - Mặt sau Định nghĩa)
│       │   ├── TermsList.jsx          # Bảng danh sách từ chi tiết bên dưới thẻ học
│       │   ├── MatchMode.jsx          # Mini-game Ghép thẻ (Match Game) có 4-card guard & dedup
│       │   ├── SpellingMode.jsx       # Mini-game Nghe âm thanh - gõ đúng chính tả (Spelling Game)
│       │   ├── QuizMode.jsx           # Mini-game Trắc nghiệm 4 phương án lựa chọn
│       │   ├── AdminModal.jsx         # Bảng điều khiển Quản trị: Quản lý học viên, Duyệt tài khoản, Lịch học
│       │   ├── AdminWorkspace.jsx     # Workspace quản trị toàn màn hình
│       │   ├── FolderModal.jsx        # Quản lý Thư mục: Tạo, sửa, xóa an toàn chuyển về thư mục mặc định
│       │   ├── CreateSetModal.jsx     # Modal tạo bộ từ thủ công (Ponytail Auto-expanding 1 thẻ)
│       │   ├── AiGenerateModal.jsx    # Modal tạo tự động bộ từ vựng theo chủ đề bằng AI
│       │   ├── ImportModal.jsx        # Modal nhập từ Quizlet link, Google Sheets, text thuần
│       │   ├── DailyDueGreetingModal.jsx # Chào buổi sáng & Thống kê từ đến hạn SRS hôm nay
│       │   ├── FeedbackModal.jsx      # Modal báo lỗi & gửi phản hồi kèm chụp ngữ cảnh
│       │   ├── AuthModal.jsx          # Modal Đăng nhập / Đăng ký tài khoản học viên / Logout
│       │   ├── ReminderOnboardingModal.jsx # Modal xin quyền thông báo Web Push
│       │   ├── AnalyticsModal.jsx     # Biểu đồ năng suất học tập & 30-day heatmap
│       │   ├── SettingsModal.jsx      # Cài đặt cá nhân: Chọn giọng đọc, tốc độ, sao lưu/phục hồi
│       │   ├── HandsFreeAudioModal.jsx # Chế độ nghe rảnh tay tự động phát âm theo chu kỳ
│       │   └── BackgroundImportWidget.jsx # Widget thông báo tiến độ nhập Quizlet chạy ngầm
│       │
│       └── services/                  # Business Logic & Client Services (Frontend)
│           ├── api.js                 # Gọi REST API Backend: TTS stream, cào Quizlet, feedback, schedules
│           ├── auth.js                # Quản lý phiên đăng nhập: JWT, localStorage, Token revocation
│           ├── storage.js             # Quản lý dữ liệu LocalStorage & F5 session persistence
│           ├── localAudioStorage.js   # Bộ nhớ IndexedDB lưu audio Kokoro on-device có LRU eviction
│           ├── kokoroClient.js        # Giao tiếp với Web Worker Kokoro TTS
│           ├── kokoroWorker.js        # Worker chạy ONNX Runtime Web model Kokoro Q4 290MB
│           ├── audioEngine.js         # Quản lý phát âm, audio priming, WebAudio pipeline
│           ├── prefetchWords.js       # Tải trước âm thanh từ tiếp theo theo hàng đợi ưu tiên
│           ├── lruCache.js            # Cache LRU 60 phần tử cho Blob URL
│           ├── defaultSetsData.js     # Dữ liệu 2 bộ từ mẫu của Khách & Toàn bộ bộ từ Test của Admin
│           ├── srsEngine.js           # Thuật toán Spaced Repetition (SRS IPU) tính ngày đến hạn ôn tập
│           ├── termParser.js          # Tách loại từ (n, v, adj), bóc tách text thô gửi lên TTS
│           ├── streakService.js       # Tính chuỗi ngày học liên tục (Streak) theo GMT+7
│           ├── matchEngine.js         # Thuật toán sinh cặp thẻ & tính điểm mini-game Ghép thẻ
│           ├── spellingEngine.js      # Thuật toán kiểm tra lỗi gõ và chuẩn hóa dấu câu
│           ├── quizEngine.js          # Thuật toán sinh câu hỏi trắc nghiệm và phương án nhiễu
│           ├── pushNotification.js    # Quản lý đăng ký Service Worker và Web Push VAPID
│           └── exportFolderEngine.js  # Tiện ích xuất nhập thư mục và phân loại
│
└── cache/                             # THƯ MỤC CACHE NỘI BỘ
    └── audio/                         # Chứa các file mp3 sinh từ Azure TTS (Key: MD5 hash, No TTL)
```

---

## 3. Bản Đồ Tham Chiếu Tính Năng (Feature Matrix & File Mapping)

Khi cần đọc, sửa đổi hoặc kiểm tra một tính năng cụ thể, tham chiếu ngay bảng dưới đây để biết chính xác file nào đảm nhiệm:

| Tính Năng / Nghiệp Vụ | File Frontend Đảm Nhiệm | File Backend Đảm Nhiệm | Mô Tả & Quy Tắc Cần Nhớ |
|---|---|---|---|
| **Phát Âm Chuẩn Kokoro & Azure Fallback** | `services/audioEngine.js`<br>`services/kokoroClient.js`<br>`services/termParser.js` | `services/tts_service.py`<br>`services/voice_slots.py` | Kokoro Q4 290MB Web Worker on-device primary (0đ cost, 0ms), Azure fallback Sonia (`en-GB-SoniaNeural`). Bắt buộc qua `cleanTextForTTS` loại bỏ `(v)`, `(n)`. |
| **Multi-Tier Audio Cache** | `services/localAudioStorage.js`<br>`services/lruCache.js`<br>`services/audioEngine.js` | `services/tts_service.py`<br>`cache/audio/` | Cấp 1: IndexedDB client có LRU eviction. Cấp 2: Client In-Memory Blob URL (`0ms`). Cấp 3: Server Local Disk MD5 MP3 file (No TTL). |
| **Học Thẻ 3D (Learn Mode)** | `components/LearnMode.jsx`<br>`components/FlashcardViewer.jsx` | - | Lật thẻ 3D, cử chỉ vuốt thẻ (Swipe) Thuộc / Chưa thuộc. Không dùng `vw > 100vw`. Chặn event lan truyền nút con. F5 Session persistence. |
| **Ghép Thẻ (Match Game)** | `components/MatchMode.jsx`<br>`services/matchEngine.js` | - | Nối cặp từ - định nghĩa, tính thời gian hoàn thành, hiệu ứng âm thanh chiming. Có Lobby chọn bộ từ, 4-card guard & dedup. |
| **Chính Tả (Spelling Game)** | `components/SpellingMode.jsx`<br>`services/spellingEngine.js` | - | Nghe audio tự động, gõ từ vựng tiếng Anh. Bỏ qua ký hiệu loại từ trong kiểm tra chính tả, chuẩn hóa dấu câu và dấu nháy. |
| **Trắc Nghiệm (Quiz Game)** | `components/QuizMode.jsx`<br>`services/quizEngine.js` | - | Chọn 1 trong 4 đáp án nghĩa tiếng Việt, sinh phương án nhiễu logic từ các thẻ khác, 4-card guard chống crash. |
| **Phân Bổ Lịch Học (Schedule)** | `components/Header.jsx`<br>`components/AdminModal.jsx` | `routes/schedule_routes.py`<br>`models.py` (StudySchedule) | Admin tạo lịch theo lớp hoặc `all`. Bộ từ đến lịch tự động raise lên đầu danh sách, có Hero Banner phát sáng theo GMT+7. |
| **Giả Lập Ngày (Time-Travel)** | `components/Header.jsx`<br>`components/AdminModal.jsx` | `routes/schedule_routes.py` (`date=YYYY-MM-DD`) | Cho phép giáo viên / tester du hành thời gian thử nghiệm lịch học và SRS ngày mai, tuần tới. |
| **Khách vs Admin Isolation** | `services/defaultSetsData.js`<br>`services/storage.js`<br>`App.jsx` | `routes/sync_routes.py` | Khách (Guest) **CHỈ ĐƯỢC THẤY ĐÚNG 2 BỘ TỪ VUI VẺ**, tuyệt đối không có từ IELTS. Admin thấy toàn bộ. |
| **Cào Dữ Liệu Quizlet** | `components/ImportModal.jsx` | `services/quizlet_scraper.py`<br>`services/import_queue.py` | Thử nhanh qua urllib; tự động fallback sang Playwright Chromium headless trích xuất `__NEXT_DATA__` kèm safe browser close. |
| **Nhập Google Sheets An Toàn (SSRF)** | `components/ImportModal.jsx` | `services/sheet_service.py` | Bóc tách sheet công khai, kiểm tra host whitelist `docs.google.com` chặn IP nội bộ và loopback. |
| **Trợ Lý AI Sinh Từ Vựng** | `components/AiGenerateModal.jsx` | `services/ai_service.py`<br>`services/llm_router.py` | Gọi LLM Router sinh từ, định nghĩa tiếng Việt, câu ví dụ và phiên âm IPA; bóc tách regex JSON chống markdown code fence; Cost Guard. |
| **Tự Động Sinh Phiên Âm IPA** | `components/TermsList.jsx`<br>`components/LearnMode.jsx` | `services/phonetics_service.py` | Tra cứu phiên âm quốc tế IPA từ CMUdict in-memory nạp 1 lần lúc boot. |
| **Hệ Thống Auth & RBAC** | `components/AuthModal.jsx`<br>`services/auth.js` | `routes/auth_routes.py`<br>`auth.py`, `models.py` (User) | JWT Bearer Authentication, Token Revocation blacklist on logout, Admin self-lockout guard, phê duyệt qua Email. |
| **Email Thông Báo (Brevo)** | - | `services/email_service.py` | Gửi email khi có học viên đăng ký mới kèm nút "Phê duyệt 1 chạm", email cấp lại mật khẩu. |
| **Kiến Trúc Thư Mục Dẫn Đầu (Folder-First)** | `components/FolderModal.jsx`<br>`components/LibraryHome.jsx`<br>`services/exportFolderEngine.js` | `routes/sync_routes.py`<br>`models.py` (Folder) | Gom nhóm học phần theo môn / khối lớp, gán màu sắc nhận diện. Xóa thư mục tự động chuyển học phần con sang default folder kèm Toast Undo. |
| **Báo Lỗi & Feedback** | `components/FeedbackModal.jsx` | `routes/feedback_routes.py`<br>`services/image_service.py` | Chụp màn hình, đính kèm ngữ cảnh bộ từ đang học, lọc escape HTML chống Stored XSS. |
| **Thông Báo Đẩy (Web Push)** | `services/pushNotification.js`<br>`public/sw.js`<br>`public/manifest.json` | `routes/push_routes.py`<br>`models.py` (PushSubscription) | Chuẩn Web Push VAPID W3C hỗ trợ iPhone (iOS 16.4+) & Android nhắc học; non-blocking worker `asyncio.to_thread` 60s; dọn subscription chết. |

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
   - **ĐÚNG**: Các file kiểm thử chính thức của repository luôn nằm ở dạng `backend/tests/test_*.py` và `frontend/tests/*.test.js`.
   - **CẤM**: Không để lại các script chạy thử ad-hoc (`verify_*.py`, `tmp_*.py`) trong repository sau khi hoàn thành kiểm thử.

---

## 5. Lệnh Vận Hành & Kiểm Tra Nhanh (Command Cheat Sheet)

```bash
# 1. Khởi động toàn bộ dự án (Backend :8000 + Frontend :5173)
./run.sh

# 2. Chạy toàn bộ Unit Tests Backend
backend/venv/bin/pytest backend/tests -v

# 3. Chạy toàn bộ Unit Tests Frontend
node --test frontend/tests/*.test.js

# 4. Kiểm thử phân bổ lịch học & Time-travel
backend/venv/bin/pytest backend/tests/test_study_schedules.py -v

# 5. Kiểm thử âm thanh Azure TTS & Cache
backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py -v

# 6. Build kiểm tra Frontend bundle không có lỗi cú pháp
npm run build --prefix frontend
```
