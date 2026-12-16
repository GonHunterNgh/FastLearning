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
│   │   ├── admin_disk.py                  # Thống kê dung lượng đĩa cache (Read-only, cache 60s)
│   │   ├── ai_routes.py                   # AI Enrich, Suggest, Dịch nghĩa song ngữ, gợi ý từ
│   │   ├── auth_routes.py                 # Đăng ký, đăng nhập, logout blacklist, duyệt thành viên, phân lớp
│   │   ├── dictionary_routes.py           # Unified Dictionary API (Level 2 — Hybrid Offline DB + Zero-AI Runtime Fallback).
│   │   ├── extension_routes.py            # Extension routes: nhận thẻ từ vựng từ extension trình duyệt QuizFast.
│   │   ├── feedback_routes.py             # Gửi feedback, báo lỗi kèm lọc HTML escape chống XSS
│   │   ├── import_routes.py               # Cào Quizlet chạy ngầm & nhập Google Sheets
│   │   ├── library_routes.py              # Built-in Vocabulary Library & Cross-Set Lemma SRS API Routes.
│   │   ├── push_routes.py                 # Web Push VAPID, subscribe, broadcast thông báo
│   │   ├── render_routes.py               # Render farm background audio synthesis
│   │   ├── report_routes.py               # Báo cáo học tập & xuất CSV tiến độ
│   │   ├── schedule_routes.py             # Lịch học phân bổ theo ngày/lớp, mock seed, time-travel GMT+7
│   │   ├── sync_routes.py                 # Đồng bộ bộ từ/thư mục lên đám mây (Delta Sync & Tombstone)
│   │   ├── tts_routes.py                  # API phát âm thanh TTS & prefetch đệm
│   │
│   ├── services/                      # Các dịch vụ xử lý nghiệp vụ độc lập
│   │   ├── activity_service.py            # Quản lý chuỗi ngày học Streak (GMT+7) và nhật ký hoạt động
│   │   ├── ai_service.py                  # Kết nối LLM bóc tách JSON chống markdown code fence
│   │   ├── audio_serve.py                 # Stream âm thanh với hỗ trợ X-Accel-Redirect Nginx
│   │   ├── content_security_policy.py     # Mô đun thành phần hệ thống
│   │   ├── context_lookup_service.py      # Context-aware English -> Vietnamese word lookup using 100% free sources.
│   │   ├── default_library.py             # Mô đun thành phần hệ thống
│   │   ├── dictionary_service.py          # Tra cứu từ điển và phát âm phụ trợ
│   │   ├── email_service.py               # Gửi email duyệt thành viên & thông báo qua Brevo SMTP
│   │   ├── import_queue.py                # Hàng đợi cào dữ liệu chạy ngầm kèm per-caller concurrency cap
│   │   ├── ipu_srs.py                     # IPU 6-Stage Spaced Repetition Engine (Backend Parity with frontend/src/services/srsEngine.js).
│   │   ├── library_taxonomy.py            # Canonical Vocabulary Library Taxonomies, Track Metadata, and Legal Attribution.
│   │   ├── llm_router.py                  # Router LLM và Cost Guard bảo vệ ngân sách
│   │   ├── phonetics_service.py           # Tự động tạo phiên âm quốc tế IPA qua CMUdict in-memory
│   │   ├── quizlet_scraper.py             # Cào Quizlet: urllib thử nhanh -> Playwright headless trích xuất __NEXT_DATA__
│   │   ├── render_queue.py                # Quản lý hàng đợi render farm âm thanh
│   │   ├── sheet_service.py               # Parser Google Sheets kèm bộ lọc kiểm tra host chống SSRF
│   │   ├── sync_revision.py               # Mô đun thành phần hệ thống
│   │   ├── tts_service.py                 # Azure Speech SSML, Disk Cache MD5 atomic write
│   │   ├── voice_slots.py                 # Danh mục canonical giọng đọc local + Azure fallback Sonia
│   │
│   ├── middleware/                    # Middleware bảo vệ
│   │   └── rate_limiter.py            # Chống Spam & DDoS (IP / Endpoint sliding-window)
│   │
│   └── tests/                         # Bộ kiểm thử tự động chính thức (Pytest & Playwright)
│       └── (Hơn 50+ test files: auth, scraper, tts, prefetch, sync, playwright)
│
├── frontend/                          # FRONTEND REACT 18 + VITE
│   ├── index.html                     # HTML Template, preconnect Google Fonts Inter
│   ├── vite.config.js                 # Cấu hình Vite & Proxy `/api` tới backend port 8000
│   │
│   └── src/
│       ├── App.jsx                    # Root App: Điều hướng chế độ học, quản lý Modals, User session
│       ├── main.jsx                   # Entry point React 18, mount DOM
│       ├── index.css                  # Toàn bộ Design System (Light theme mặc định + Dark tokens)
│       │
│       ├── components/                # UI Components chia theo chức năng (40 components)
│       │   ├── AdminModal.jsx                 # Bảng điều khiển Quản trị: Quản lý học viên, Duyệt tài khoản, Lịch học
│       │   ├── AdminWorkspace.jsx             # Workspace quản trị toàn màn hình
│       │   ├── AnalyticsModal.jsx             # Biểu đồ năng suất học tập & 30-day heatmap
│       │   ├── AppStatusBanners.jsx           # Mô đun thành phần hệ thống
│       │   ├── BackgroundImportWidget.jsx     # Widget thông báo tiến độ nhập Quizlet chạy ngầm
│       │   ├── BatchFillModal.jsx             # Modal tự động bổ sung câu ví dụ và phiên âm hàng loạt
│       │   ├── Card3DContainer.jsx            # Container thẻ 3D lật mặt trước/sau và hiệu ứng chuyển cảnh
│       │   ├── ConfirmDialog.jsx              # Hộp thoại xác nhận hành động nguy hiểm
│       │   ├── ConfirmProvider.jsx            # Context Provider hiển thị hộp thoại xác nhận toàn app
│       │   ├── CreateSetModal.jsx             # Modal tạo bộ từ thủ công (Ponytail Auto-expanding)
│       │   ├── CreateVocabModal.jsx           # Modal thêm từ vựng mới vào bộ từ hiện tại
│       │   ├── CustomTimePickerModal.jsx      # Modal chọn giờ thông báo học tập tùy chỉnh
│       │   ├── DailyDueGreetingModal.jsx      # Chào buổi sáng & Thống kê từ đến hạn SRS hôm nay
│       │   ├── DeleteFolderModal.jsx          # Xác nhận xóa thư mục, dồn từ về thư mục mặc định
│       │   ├── DictionaryView.jsx             # Mô đun thành phần hệ thống
│       │   ├── ErrorBoundary.jsx              # Bắt lỗi component React toàn cục tránh trắng trang
│       │   ├── FeedbackModal.jsx              # Modal báo lỗi & gửi phản hồi kèm chụp ngữ cảnh
│       │   ├── HandsFreeAudioModal.jsx        # Chế độ nghe rảnh tay tự động phát âm theo chu kỳ
│       │   ├── Header.jsx                     # Thanh điều hướng: Dropdown Tạo/Thêm, Selector, Icons Group
│       │   ├── HelpModal.jsx                  # Modal hướng dẫn sử dụng các phím tắt và tính năng
│       │   ├── HydrationGate.jsx              # Cổng chờ phục hồi dữ liệu IndexedDB/LocalStorage trước khi render
│       │   ├── ImportModal.jsx                # Modal nhập từ Quizlet link, Google Sheets, text thuần
│       │   ├── InstallAppCard.jsx             # Card hướng dẫn cài đặt PWA Web App lên màn hình chính
│       │   ├── LearnMode.jsx                  # Trọng tâm: Thẻ 3D Flip, nút Nghe, Star, Quick Edit, Vuốt thẻ
│       │   ├── LibraryHome.jsx                # Thư viện học phần tổ chức theo kiến trúc Folder-First
│       │   ├── LobbyDeckSelector.jsx          # Lobby chọn bộ từ vựng trước khi vào chơi mini-game
│       │   ├── MatchMode.jsx                  # Mini-game Ghép thẻ (Match Game) có 4-card guard & dedup
│       │   ├── ModeNavigation.jsx             # Segmented Switcher 4 chế độ: Học & Ôn tập, Ghép thẻ, Chính tả, Trắc nghiệm
│       │   ├── QuizMode.jsx                   # Mini-game Trắc nghiệm 4 phương án lựa chọn có 4-card guard
│       │   ├── ReminderOnboardingModal.jsx    # Modal xin quyền thông báo Web Push
│       │   ├── SRSFeedbackBar.jsx             # Thanh đánh giá mức độ ghi nhớ SRS (Dễ, Vừa, Khó, Quên)
│       │   ├── SettingsModal.jsx              # Cài đặt cá nhân: Chọn giọng đọc, tốc độ, sao lưu/phục hồi
│       │   ├── SpellingMode.jsx               # Mini-game Nghe âm thanh - gõ đúng chính tả (Spelling Game)
│       │   ├── StudyActionBar.jsx             # Thanh công cụ thao tác học: Trộn thẻ, lặp lại, phím tắt
│       │   ├── StudyModeErrorBoundary.jsx     # Bắt lỗi chuyên biệt cho các chế độ học tập
│       │   ├── StudyModeStage.jsx             # Mô đun thành phần hệ thống
│       │   ├── TermAutocompleteInput.jsx      # Ô nhập từ vựng có gợi ý từ điển & tự điền nghĩa
│       │   ├── TermsList.jsx                  # Bảng danh sách từ chi tiết bên dưới thẻ học kèm IPA và audio
│       │   ├── ToastStack.jsx                 # Hệ thống thông báo Toast nổi góc màn hình
│       │   ├── VoiceOnboardingModal.jsx       # Modal hướng dẫn và lựa chọn giọng đọc AI
│       │
│       ├── hooks/                     # Custom React Hooks
│       │   ├── useBackgroundImportQueue.js    # Mô đun thành phần hệ thống
│       │   ├── useBatchFillJob.js             # Mô đun thành phần hệ thống
│       │   ├── useCardCrudActions.js          # Mô đun thành phần hệ thống
│       │   ├── useDailyQuotaPlan.js           # Mô đun thành phần hệ thống
│       │   ├── useFolderActions.js            # Mô đun thành phần hệ thống
│       │   ├── useGlobalShortcuts.js          # Mô đun thành phần hệ thống
│       │   ├── useLibraryStudyState.js        # Mô đun thành phần hệ thống
│       │   ├── useModalGuards.js              # Mô đun thành phần hệ thống
│       │   ├── usePendingApproval.js          # Mô đun thành phần hệ thống
│       │   ├── useStudySession.js             # Mô đun thành phần hệ thống
│       │
│       └── services/                  # Business Logic & Client Services (Frontend)
│           ├── analyticsEngine.js             # Đo lường thời gian học, số lượt lật thẻ và độ chính xác
│           ├── api.js                         # Gọi REST API Backend: TTS stream, cào Quizlet, feedback, schedules
│           ├── audioEngine.js                 # Quản lý phát âm, audio priming, WebAudio pipeline
│           ├── audioPlayerEngine.js           # Trình phát âm thanh độc lập với kiểm soát luồng
│           ├── audioPrefetchManager.js        # Quản lý chiến lược tải trước âm thanh thông minh
│           ├── auth.js                        # Quản lý phiên đăng nhập: JWT, localStorage, Token revocation
│           ├── batchExampleRunner.js          # Xử lý hàng loạt bổ sung câu ví dụ chạy nền
│           ├── batchImportHelpers.js          # Mô đun thành phần hệ thống
│           ├── cardMeaningResolver.js         # Mô đun thành phần hệ thống
│           ├── chatgptPromptBuilder.js        # Trình tạo prompt chuẩn cho các yêu cầu AI
│           ├── commonVocab.js                 # Danh sách từ vựng phổ biến và tần suất sử dụng
│           ├── crashRecovery.js               # Tự động phục hồi trạng thái phiên học khi gặp sự cố crash
│           ├── defaultSetsData.js             # Dữ liệu 2 bộ từ mẫu của Khách & Toàn bộ bộ từ Test của Admin
│           ├── dictionaryApi.js               # Mô đun thành phần hệ thống
│           ├── dictionaryService.js           # Tra cứu nghĩa từ điển phụ trợ bên thứ ba
│           ├── exampleMatcher.js              # Thuật toán khớp câu ví dụ phù hợp ngữ cảnh từ vựng
│           ├── exportFolderEngine.js          # Tiện ích xuất nhập thư mục và phân loại
│           ├── extensionLaunch.js             # Mô đun thành phần hệ thống
│           ├── highlightExample.js            # Mô đun thành phần hệ thống
│           ├── importParser.js                # Bộ phân tích cú pháp dữ liệu nhập vào từ text và CSV
│           ├── indexedDbStore.js              # Wrapper thao tác IndexedDB lưu trữ tập tin và dữ liệu lớn
│           ├── installPrompt.js               # Quản lý sự kiện beforeinstallprompt PWA
│           ├── kokoroClient.js                # Giao tiếp với Web Worker Kokoro TTS on-device
│           ├── kokoroWorker.js                # Worker chạy ONNX Runtime Web model Kokoro Q4 290MB
│           ├── libraryStore.js                # Mô đun thành phần hệ thống
│           ├── localAudioStorage.js           # Bộ nhớ IndexedDB lưu audio Kokoro on-device có LRU eviction
│           ├── lruCache.js                    # Cache LRU 60 phần tử cho Blob URL
│           ├── matchEngine.js                 # Thuật toán sinh cặp thẻ & tính điểm mini-game Ghép thẻ
│           ├── notificationService.js         # Dịch vụ gửi thông báo in-app và push
│           ├── parallelModelDownloader.js     # Tải song song đa luồng tệp trọng số ONNX Kokoro
│           ├── pushNotification.js            # Quản lý đăng ký Service Worker và Web Push VAPID
│           ├── quizEngine.js                  # Thuật toán sinh câu hỏi trắc nghiệm và phương án nhiễu
│           ├── spellingEngine.js              # Thuật toán kiểm tra lỗi gõ và chuẩn hóa dấu câu
│           ├── srsEngine.js                   # Thuật toán Spaced Repetition (SRS IPU) tính ngày đến hạn ôn tập
│           ├── storage.js                     # Quản lý dữ liệu LocalStorage & F5 session persistence
│           ├── storageAdapter.js              # Adapter đồng nhất tầng lưu trữ giữa LocalStorage và Cloud
│           ├── streakService.js               # Tính chuỗi ngày học liên tục (Streak) theo GMT+7
│           ├── studyPreferences.js            # Mô đun thành phần hệ thống
│           ├── syncDiff.js                    # So sánh và phát hiện xung đột dữ liệu đồng bộ đám mây
│           ├── termParser.js                  # Tách loại từ (n, v, adj), bóc tách text thô gửi lên TTS
│           ├── toast.js                       # Bộ phát sự kiện hiển thị thông báo Toast nhanh
│           ├── wiktionaryService.js           # Tra cứu dữ liệu phát âm và nghĩa từ Wiktionary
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
| **Pháp Lý & Bảo Mật Dữ Liệu** | `public/landing-quizfast-public.html`<br>`components/PrivacyModal.jsx` | `auth.py`<br>`routes/auth_routes.py` | Điều khoản dịch vụ 5 điều cốt lõi & Tuân thủ Nghị định 13/2023/NĐ-CP; JWT 14 ngày (sliding refresh < 5 ngày); HSTS & CSP Report-Only. |
| **SEO, Sitemap & Robots** | `public/sitemap.xml`<br>`public/robots.txt` | `main.py` | File tĩnh chuẩn XML & text phục vụ sitemap.xml và robots.txt cho công cụ tìm kiếm, loại trừ endpoint nhạy cảm /api/ & /docs. |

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
5. **Scaffolding Truthfulness (B10)**:
   - **Inactive Scaffolds**: `StudySessionContext.js`, `useStudySessionCoordinator.js`, và `audioPrefetchCoordinator.js` hiện là scaffolding chưa có consumer trong production. Tuyệt đối không tuyên bố các module này cung cấp bảo đảm production khi chưa được wire-in hoàn toàn.
   - **Production Call Paths**: SRS persistence thực tế đi qua `useStudySession` -> `App.jsx.handleUpdateSetsFromLearn` -> `updateCardSRSAsync`: backup theo owner đồng bộ trước khi nhường event loop, ghi IndexedDB có kiểm tra revision; điều hướng nội bộ chờ các lần ghi đang chạy và cloud sync dùng state mới nhất. Các thay đổi không phải SRS dùng `scheduleSaveSetsAsync`. Audio prefetching được quản lý trực tiếp qua `audioPrefetchManager.js`.
   - **History & Navigation Ownership**: Được thống nhất duy nhất qua `navigation/historyAdapter.js` (xử lý push, replace, popstate, sentinel tracking, và khôi phục mode/study/library).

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
