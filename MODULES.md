# MODULES.md — Bản Đồ Phân Rã Module & Hướng Dẫn Truy Vết Lỗi Hệ Thống

> **Tài liệu tham chiếu phân rã kiến trúc liên kết Frontend & Backend của QuizFast (FastLearning).**  
> Mục đích: Giúp lập trình viên dễ dàng định vị mã nguồn, hiểu luồng dữ liệu hai chiều (FE ⟷ BE), và **bắt mạch / khoanh vùng lỗi logic (bug detection)** tức thì khi hệ thống có trục trặc.

---

## 🗺️ 1. Bản Đồ Tổng Thể Mối Quan Hệ Giữa Các Module

```mermaid
graph TD
    User([Người dùng / Học viên / Admin]) --> FE_App[Frontend React 18: App.jsx]

    subgraph Module_Map [Phân Hệ Chức Năng 2 Chiều FE ⟷ BE]
        M1["🔐 M1: Auth & User RBAC<br/>(Đăng nhập, Phân quyền, Duyệt TV)"]
        M2["📚 M2: Vocabulary & Scraper Pipeline<br/>(CRUD Set, Cào Quizlet/Sheet, Cloud Sync)"]
        M3["🧠 M3: Study Engine & SRS<br/>(Lật thẻ 3D, Spaced Repetition, Lịch học)"]
        M4["🔊 M4: Audio & Azure TTS<br/>(SSML, 2-Tier Cache, Prefetch, Quota)"]
        M5["🎮 M5: Interactive Mini-Games<br/>(Ghép thẻ Match, Chính tả Spelling, Quiz)"]
        M6["🤖 M6: AI Enrich & Phonetics<br/>(LLM Suggest, CMUdict IPA, Tra từ)"]
        M7["🔔 M7: Notification & Streaks<br/>(Web Push VAPID, Daily Streaks, Log)"]
        M8["⚙️ M8: Admin & Operations<br/>(Workspace, Quản lý rác, Feedback)"]
    end

    FE_App --> M1
    FE_App --> M2
    FE_App --> M3
    FE_App --> M4
    FE_App --> M5
    FE_App --> M6
    FE_App --> M7
    FE_App --> M8

    M3 -->|Phát âm thẻ| M4
    M3 -->|Lấy từ vựng & Lưu SRS| M2
    M5 -->|Dùng từ vựng & âm thanh| M2
    M5 -->|Dùng âm thanh| M4
    M6 -->|Tự động điền thẻ| M2
    M7 -->|Ghi nhận giờ học| M3
    M8 -->|Giám sát & Quản lý| M1
    M8 -->|Quản trị dữ liệu| M2
```

---

## 📑 Danh Mục Chi Tiết 8 Module Chức Năng

---

### 🔐 MODULE 1: Authentication, Authorization & User Profile (Xác Thực & Phân Quyền)

#### 1. Mục đích & Phạm vi nghiệp vụ
Chịu trách nhiệm quản lý danh tính người dùng, cấp phát token JWT, mã hoá mật khẩu, phân quyền vai trò (Guest, Learner, Admin), xử lý trạng thái tài khoản chờ duyệt (`pending_approval`) và luồng cấp lại mật khẩu qua email OTP.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/AuthModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AuthModal.jsx) | Modal Đăng nhập / Đăng ký / Quên mật khẩu / Nhập OTP |
| **Frontend State** | [`frontend/src/services/auth.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js) | Lưu token/user vào `localStorage`, interceptor đính kèm Authorization Header |
| **Frontend Storage** | `quizfast_user_v1`, `quizfast_token_v1` | Key lưu phiên đăng nhập cục bộ |
| **Backend Router** | [`backend/routes/auth_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/auth_routes.py) | API endpoints: `/api/auth/register`, `/api/auth/login`, `/api/auth/verify-otp`, `/api/auth/profile` |
| **Backend Core** | [`backend/auth.py`](file:///Users/nguyenthoai/opencode/test/backend/auth.py) | Tạo/giải mã JWT (`create_access_token`), hash bcrypt (`get_password_hash`), dependency `get_current_user` |
| **Backend Service**| [`backend/services/email_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/email_service.py) | Gửi OTP & email thông báo duyệt tài khoản qua Brevo SMTP |
| **Database Model** | `User` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng `users`: username, email, hashed_password, role, status (`active`/`pending`), classroom_id |

#### 3. Luồng dữ liệu (Data Flow)
1. Người dùng submit form tại `AuthModal.jsx` $\rightarrow$ gọi hàm `login()` trong `auth.js`.
2. Gửi request `POST /api/auth/login` $\rightarrow$ `auth_routes.py` đối chiếu bcrypt hash từ bảng `users`.
3. Nếu thành công: Trả về JWT token + user object $\rightarrow$ lưu vào `localStorage`. Các request tiếp theo tự đính kèm header `Authorization: Bearer <token>`.
4. Nếu tài khoản có `status == "pending"`: Bị chặn đăng nhập kèm thông báo *"Chờ quản trị viên phê duyệt"*.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Đăng nhập báo thành công nhưng F5 lại bị văng ra chế độ Khách (Guest).
  * *Nguyên nhân*: Key `quizfast_token_v1` bị lệch hoặc `App.jsx` không đọc được state khởi tạo từ `auth.js`.
  * *Soi ngay*: `frontend/src/services/auth.js` (hàm `getCurrentUser()`) và `frontend/src/App.jsx` (useEffect khởi động).
* **Triệu chứng 2**: Gọi API Backend luôn dính lỗi `401 Unauthorized`.
  * *Nguyên nhân*: Header `Authorization` bị thiếu tiền tố `Bearer ` hoặc token JWT hết hạn (`ACCESS_TOKEN_EXPIRE_MINUTES`).
  * *Soi ngay*: `frontend/src/services/api.js` (hàm `getAuthHeaders()`) và `backend/auth.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_auth_and_db.py backend/tests/test_email_approval_and_password.py -v
  ```

---

### 📚 MODULE 2: Vocabulary Sets, Folders & Import/Export Pipeline (Quản Lý Thẻ & Cào Dữ Liệu)

#### 1. Mục đích & Phạm vi nghiệp vụ
Quản lý vòng đời bộ thẻ từ vựng (Tạo, Sửa, Xoá, Gom thư mục), nhập liệu hàng loạt từ Quizlet / Google Sheets / Text thô, cào dữ liệu vượt Cloudflare/PerimeterX, và đồng bộ dữ liệu đám mây (Cloud Sync).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/CreateSetModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/CreateSetModal.jsx)<br/>[`frontend/src/components/ImportModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ImportModal.jsx)<br/>[`frontend/src/components/BackgroundImportWidget.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/BackgroundImportWidget.jsx)<br/>[`frontend/src/components/TermsList.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/TermsList.jsx) | Modal tạo/sửa bộ từ (auto-expanding card); Modal cào Quizlet / Sheets; Widget hiển thị tiến độ import chạy ngầm; Bảng danh sách thuật ngữ |
| **Frontend Logic** | [`frontend/src/services/storage.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js)<br/>[`frontend/src/services/importParser.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/importParser.js)<br/>[`frontend/src/services/exportFolderEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/exportFolderEngine.js)<br/>[`frontend/src/services/syncDiff.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/syncDiff.js) | Đọc/ghi sets & folders; Bóc tách text thô (tab/newline); Xuất file zip/json; Giải quyết xung đột Cloud vs Local |
| **Backend Router** | [`backend/routes/sync_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/sync_routes.py)<br/>[`backend/routes/import_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/import_routes.py) | API: `/api/sync/sets`, `/api/sync/folders`, `/api/scrape-quizlet`, `/api/import-quizlet/enqueue`, `/api/import-quizlet/status/{job_id}`, `/api/parse-google-sheet` |
| **Backend Services**| [`backend/services/quizlet_scraper.py`](file:///Users/nguyenthoai/opencode/test/backend/services/quizlet_scraper.py)<br/>[`backend/services/sheet_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/sheet_service.py)<br/>[`backend/services/import_queue.py`](file:///Users/nguyenthoai/opencode/test/backend/services/import_queue.py) | Thử nhanh qua urllib $\rightarrow$ fallback Playwright Chromium anti-detection cào script `__NEXT_DATA__`; Bóc tách tab Google Sheet; Hàng đợi worker chạy ngầm |
| **Database Model** | `StudySet`, `Folder`, `Card`, `QuizletCache` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Lưu cấu trúc cây thư mục, thẻ học, và bảng đệm cào Quizlet |

#### 3. Luồng dữ liệu (Data Flow)
1. Người dùng dán link Quizlet vào `ImportModal.jsx` $\rightarrow$ gọi `POST /api/import-quizlet/enqueue`.
2. `import_queue.py` nhận job, kiểm tra bảng `QuizletCache`. Nếu trúng cache $\rightarrow$ hoàn thành ngay.
3. Nếu trượt cache $\rightarrow$ kích hoạt `quizlet_scraper.py`. Đầu tiên thử `urllib`. Nếu dính lỗi `403 Cloudflare` $\rightarrow$ khởi động Chromium Playwright headless với cờ anti-detection để đọc JSON `__NEXT_DATA__`.
4. Trả kết quả về Frontend $\rightarrow$ `BackgroundImportWidget.jsx` polling cập nhật tiến độ $\rightarrow$ gộp thẻ vào `storage.js` và đồng bộ lên `sync_routes.py`.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Nhập link Quizlet quay đều rồi báo lỗi 403 hoặc Timeout.
  * *Nguyên nhân*: Cloudflare nâng cấp cơ chế chặn, Playwright chưa cài browser hoặc cờ anti-bot bị lộ.
  * *Soi ngay*: `backend/services/quizlet_scraper.py` (hàm `scrape_quizlet_playwright`) và log console backend.
* **Triệu chứng 2**: Thêm từ mới trên máy tính nhưng mở điện thoại lên không thấy (hoặc bị ghi đè mất từ mới).
  * *Nguyên nhân*: Cơ chế Sync conflict resolver (hàm `mergeSets` trong `syncDiff.js`) bị sai timestamp hoặc token người dùng không đồng nhất.
  * *Soi ngay*: `frontend/src/services/syncDiff.js` và `backend/routes/sync_routes.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_ai_and_scraper.py backend/tests/test_sync_delta.py backend/tests/test_import_queue.py -v
  ```

---

### 🧠 MODULE 3: Study Engine & Spaced Repetition (Thuật Toán Ôn Luyện & Trải Nghiệm Thẻ)

#### 1. Mục đích & Phạm vi nghiệp vụ
Điều khiển toàn bộ trải nghiệm học thẻ Flashcard: Lật 3D 2 mặt, thao tác vuốt cảm ứng trên di động (Mobile Swipe Gesture), thuật toán lặp lại ngắt quãng (SRS SuperMemo SM-2), phân tách chế độ "Học Tự Do" và "Ôn Hôm Nay Theo Lịch", cơ chế chèn lại thẻ chưa thuộc vào hàng đợi.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/LearnMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/LearnMode.jsx)<br/>[`frontend/src/components/ModeNavigation.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ModeNavigation.jsx)<br/>[`frontend/src/components/DailyDueGreetingModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/DailyDueGreetingModal.jsx) | Giao diện thẻ 3D lật, nút đánh dấu sao, Quick Edit thẻ inline, thanh chọn chế độ học, popup chào ngày mới báo số thẻ đến hạn |
| **Frontend Hook & Engine** | [`frontend/src/hooks/useStudySession.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/hooks/useStudySession.js)<br/>[`frontend/src/services/srsEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/srsEngine.js)<br/>[`frontend/src/services/termParser.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/termParser.js) | Quản lý state phiên học, queue thẻ lặp lại; Thuật toán tính ngày đến hạn SuperMemo SM-2 (`calcNextReview`); Bóc tách loại từ POS badge `(v), (n)` và câu ví dụ |
| **Backend Router** | [`backend/routes/schedule_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/schedule_routes.py) | API: `/api/schedules`, `/api/schedules/due`, `/api/schedules/time-travel` (phục vụ test mô phỏng bước nhảy thời gian) |
| **Database Model** | `StudySchedule` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng lịch học phân bổ theo ngày cho từng lớp/học viên |

#### 3. Luồng dữ liệu (Data Flow)
1. Người dùng bấm `[ 🧠 Học tập ]` $\rightarrow$ `LearnMode.jsx` nạp bộ từ từ `storage.js` hoặc gọi `srsEngine.getDueCards()` nếu bấm `[ 🔥 Ôn hôm nay ]`.
2. Khi lật thẻ xem đáp án và chọn "Chưa thuộc" $\rightarrow$ `useStudySession.js` đưa thẻ lùi lại 2-10 vị trí trong hàng đợi hiện tại mà **không phạt hạ cấp độ SRS ngay**.
3. Khi chọn "Đã thuộc" $\rightarrow$ `srsEngine.js` tính toán `interval` mới (1 ngày $\rightarrow$ 3 ngày $\rightarrow$ 7 ngày $\rightarrow$ 14 ngày) và cập nhật `nextReviewDate` vào LocalStorage / Cloud.
4. Cuối phiên: Kích hoạt confetti ăn mừng (`particleCount: 80, ticks: 60`), lưu `recentLearnedCards` để học sinh có thể ôn lại ngay.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Vuốt thẻ trên điện thoại bị giật cục, trang bị cuộn nhảy lung tung xuống danh sách từ bên dưới.
  * *Nguyên nhân*: Vi phạm quy tắc Viewport Containment — dùng `120vw` thay vì `105%`, hoặc thiếu `touchmove` non-passive preventDefault (xem mục 2.7 trong `AGENTS.md`).
  * *Soi ngay*: `frontend/src/components/LearnMode.jsx` (class `.card-perspective-box` và hook touch handlers).
* **Triệu chứng 2**: Bấm loa hoặc bấm nút sửa nhanh (Quick Edit) trong thẻ thì thẻ lại tự động lật úp/ngửa ngoài ý muốn.
  * *Nguyên nhân*: Thiếu chặn lan truyền sự kiện `e.stopPropagation()` trên cả `onClick` và `onTouchStart` (quy tắc 2.8).
  * *Soi ngay*: Các icon button con bên trong `frontend/src/components/LearnMode.jsx`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_study_schedules.py backend/tests/test_card_front_side_playwright.py backend/tests/test_learn_mode_ipa_sync.py -v
  ```

---

### 🔊 MODULE 4: Audio Engine & Azure Cognitive TTS (Âm Thanh & Giọng Đọc Chuẩn Native)

#### 1. Mục đích & Phạm vi nghiệp vụ
Chuyển đổi văn bản thẻ học thành âm thanh giọng chuẩn bản xứ (US/UK) sử dụng Azure Speech Cognitive Services; Triển khai bộ đệm âm thanh 2 tầng (Two-Tier Cache) để phát tức thì 0ms; Cơ chế prefetch đón đầu thẻ tiếp theo; Bảo vệ hạn mức quota chống cạn kiệt tài khoản Azure.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/HandsFreeAudioModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/HandsFreeAudioModal.jsx) | Modal học rảnh tay tự động phát âm lần lượt từng từ và định nghĩa theo vòng lặp |
| **Frontend Engines**| [`frontend/src/services/audioEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js)<br/>[`frontend/src/services/audioPlayerEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioPlayerEngine.js)<br/>[`frontend/src/services/audioPrefetchManager.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioPrefetchManager.js)<br/>[`frontend/src/services/prefetchWords.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/prefetchWords.js)<br/>[`frontend/src/services/lruCache.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/lruCache.js) | Điều phối âm thanh; Quản lý Tier-1 Cache (LRU 60 Blob URL); Tải trước audio thẻ kế tiếp trong background; Cắt tỉa text làm sạch trước khi phát |
| **Backend Router** | [`backend/routes/tts_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/tts_routes.py) | API: `POST /api/tts` (phát audio), `POST /api/tts/prefetch` (tải đệm trước hàng loạt), Rate limiter quota 45wpm/10wpm |
| **Backend Services**| [`backend/services/tts_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/tts_service.py)<br/>[`backend/services/local_tts_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/local_tts_service.py)<br/>[`backend/services/voice_slots.py`](file:///Users/nguyenthoai/opencode/test/backend/services/voice_slots.py) | Xây dựng SSML chuẩn XML; Ghi đĩa atomic (`.tmp` $\rightarrow$ `.mp3`); Quản lý 4 giọng cố định chất lượng cao (`en-US-Nova:DragonHDLatestNeural`, `en-US-ChristopherNeural`, `en-GB-SoniaNeural`, `en-GB-RyanNeural`) |
| **Local Disk Cache**| `cache/audio/<md5>.mp3` | Tier-2 Disk Cache lưu vĩnh viễn không thời hạn (No TTL) |

#### 3. Luồng dữ liệu (Data Flow)
```mermaid
sequenceDiagram
    participant FE as Frontend (LearnMode)
    participant Tier1 as Tier-1 (LRU Blob Cache)
    participant BE as Backend (/api/tts)
    participant Tier2 as Tier-2 (Disk cache/audio/*.mp3)
    participant Azure as Azure Speech REST API

    FE->>Tier1: Kiểm tra Blob URL bộ nhớ?
    alt Đã có trong Tier-1
        Tier1-->>FE: Trả về Blob URL (Phát ngay 0ms)
    else Chưa có trong Tier-1
        FE->>BE: POST /api/tts {text: cleanText, voice, rate}
        BE->>Tier2: Kiểm tra file MD5(voice:rate:text).mp3?
        alt Đã có trong Tier-2
            Tier2-->>BE: Đọc file mp3
            BE-->>FE: FileResponse (audio/mpeg)
        else Trượt cả 2 Tier
            BE->>Azure: Gửi SSML Request qua REST API
            Azure-->>BE: Dữ liệu nhị phân MP3
            BE->>Tier2: Ghi atomic file (.tmp -> .mp3)
            BE-->>FE: FileResponse (audio/mpeg)
        end
        FE->>Tier1: Lưu vào LRU Blob Cache
        FE->>FE: HTML5 Audio play()
    end
```

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Giọng đọc phát ra cả câu *"abandon open parenthesis v close parenthesis"* rất khó chịu.
  * *Nguyên nhân*: Vi phạm quy tắc 2.2 — gửi nguyên text thô của thẻ lên API mà không qua bộ lọc `cleanTextForTTS(text)` trong `termParser.js`.
  * *Soi ngay*: `frontend/src/services/audioEngine.js` và `backend/services/tts_service.py` (hàm `clean_text_for_tts`).
* **Triệu chứng 2**: Nhấn loa nhưng không nghe thấy tiếng, tab Network báo lỗi `429 Too Many Requests`.
  * *Nguyên nhân*: Người học bấm spam loa hoặc prefetch vượt quá giới hạn Rate Limiter (45 từ/phút cho user, 10 từ/phút cho khách).
  * *Soi ngay*: `backend/routes/tts_routes.py` (hàm `check_tts_quota`).
* **Triệu chứng 3**: Prefetch tải thành công nhưng khi bấm vào thẻ lại gửi request mạng mới (không trúng cache).
  * *Nguyên nhân*: Vi phạm "Key Equality Rule" — text gửi lên prefetch khác text gửi khi play (ví dụ: một bên có dấu cách thừa hoặc tag POS chưa bóc).
  * *Soi ngay*: So sánh cache key giữa `frontend/src/services/prefetchWords.js` và `frontend/src/services/audioEngine.js`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_tts_prefetch_guard.py -v
  ```

---

### 🎮 MODULE 5: Interactive Learning Mini-Games (Trò Chơi Tương Tác Củng Cố Từ Vựng)

#### 1. Mục đích & Phạm vi nghiệp vụ
Cung cấp các chế độ mini-game giúp người học củng cố trí nhớ ngắn và dài hạn thông qua tương tác nhanh: Ghép thẻ nối cặp từ-nghĩa tính giây (Match Mode), Luyện gõ chính tả nghe âm thanh (Spelling Mode), và Kiểm tra trắc nghiệm 4 lựa chọn (Quiz Mode).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/MatchMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/MatchMode.jsx)<br/>[`frontend/src/components/SpellingMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/SpellingMode.jsx)<br/>[`frontend/src/components/QuizMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/QuizMode.jsx) | Giao diện lưới ô ghép cặp, hiệu ứng rung khi chọn sai; Giao diện gõ từ kèm phím bấm nghe loa; Giao diện trắc nghiệm tính điểm |
| **Frontend Engines**| [`frontend/src/services/matchEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/matchEngine.js)<br/>[`frontend/src/services/spellingEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/spellingEngine.js)<br/>[`frontend/src/services/quizEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/quizEngine.js) | Sinh ma trận thẻ xáo trộn (shuffle); Tính toán đồng hồ bấm giờ (timer); Chuẩn hoá chuỗi so khớp đáp án (bỏ dấu cách thừa, không phân biệt hoa thường); Sinh 3 đáp án nhiễu logic |

#### 3. Luồng dữ liệu (Data Flow)
1. Người học vào sảnh chờ (Lobby) $\rightarrow$ **Deck Selector** cho phép chọn: Bộ hiện tại, Từ vừa học gần nhất (`recentLearnedCards`), hoặc Toàn bộ thư mục.
2. `matchEngine.js` bốc ngẫu nhiên 6 thẻ $\rightarrow$ tách thành 12 mảnh (6 Term, 6 Definition) $\rightarrow$ xáo trộn vị trí.
3. Người chơi click chọn 2 ô:
   - Khớp: Ẩn 2 ô, cộng điểm, phát âm thanh chúc mừng nhẹ.
   - Sai: Rung đỏ 0.4s, cộng 1 giây phạt vào đồng hồ.
4. Khi hoàn thành: Lưu kỷ lục thời gian tốt nhất (Best Record) vào `storage.js` để học sinh thi đua.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Ô ghép thẻ chọn đúng nhưng hệ thống vẫn báo sai và rung đỏ.
  * *Nguyên nhân*: Định nghĩa chứa ký tự ẩn (newline `\n` hoặc khoảng trắng thừa ở cuối) khiến phép so sánh `id` hoặc chuỗi bị lệch.
  * *Soi ngay*: `frontend/src/services/matchEngine.js` (hàm kiểm tra `checkMatch(tile1, tile2)`).
* **Triệu chứng 2**: Chế độ chính tả học sinh gõ đúng nhưng bị chấm sai vì viết hoa/viết thường.
  * *Nguyên nhân*: Hàm đối chiếu chưa gọi `.trim().toLowerCase()` hoặc không loại bỏ dấu câu bao quanh từ.
  * *Soi ngay*: `frontend/src/services/spellingEngine.js` (hàm `validateSpelling`).

---

### 🤖 MODULE 6: AI Generation & Linguistic Enrichment (Trợ Lý AI & Phiên Âm Ngữ Âm)

#### 1. Mục đích & Phạm vi nghiệp vụ
Sử dụng LLM (OpenCode Zen / Groq / OpenAI) để tự động sinh định nghĩa, ví dụ ngữ cảnh song ngữ Anh-Việt; Tự động tra cứu từ điển offline; Sinh phiên âm quốc tế chuẩn IPA (International Phonetic Alphabet) qua CMUdict và Epitran.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/TermAutocompleteInput.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/TermAutocompleteInput.jsx) | Ô nhập thông minh tự gợi ý từ vựng khi đang gõ |
| **Frontend Services**| [`frontend/src/services/dictionaryService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/dictionaryService.js)<br/>[`frontend/src/services/wiktionaryService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/wiktionaryService.js)<br/>[`frontend/src/services/commonVocab.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/commonVocab.js)<br/>[`frontend/src/services/exampleMatcher.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/exampleMatcher.js) | Kho 3000+ từ vựng phổ biến offline; Tra cứu định nghĩa tức thì không tốn request mạng; Khớp ví dụ mẫu theo từ loại |
| **Backend Router** | [`backend/routes/ai_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/ai_routes.py) | API: `/api/ai/enrich` (sinh định nghĩa + ví dụ), `/api/ai/suggest` (gợi ý từ liên quan) |
| **Backend Services**| [`backend/services/ai_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/ai_service.py)<br/>[`backend/services/llm_router.py`](file:///Users/nguyenthoai/opencode/test/backend/services/llm_router.py)<br/>[`backend/services/phonetics_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/phonetics_service.py)<br/>[`backend/services/image_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/image_service.py) | Router chuyển mạch LLM thông minh; Kiểm soát chi phí Token (Cost Guard); Tạo phiên âm IPA bằng CMU Pronouncing Dictionary |

#### 3. Luồng dữ liệu (Data Flow)
1. Trong form tạo thẻ hoặc sửa nhanh: Người dùng gõ từ $\rightarrow$ `TermAutocompleteInput.jsx` tra cứu trong `commonVocab.js` (phản hồi < 5ms).
2. Nếu người dùng bấm icon "AI Magic" $\rightarrow$ gọi `POST /api/ai/enrich`.
3. `llm_router.py` chọn nhà cung cấp còn quota (OpenCode Zen $\rightarrow$ Groq $\rightarrow$ OpenAI) $\rightarrow$ gửi prompt yêu cầu trả JSON định dạng nghiêm ngặt `{pos, definition_vi, example_en, example_vi}`.
4. Song song đó, `phonetics_service.py` tra bảng CMUdict để lấy IPA (ví dụ: `/əˈbændən/`) gắn vào thẻ.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Bấm nút AI sinh ví dụ thì spinner quay mãi rồi báo lỗi 500 hoặc rỗng.
  * *Nguyên nhân*: LLM trả về markdown bọc trong \`\`\`json\`\`\` khiến `json.loads()` bị crash, hoặc API Key bị hết hạn/rate limit.
  * *Soi ngay*: `backend/services/ai_service.py` (hàm trích xuất regex JSON) và `backend/.env`.
* **Triệu chứng 2**: Thẻ hiển thị lỗi ký tự lạ ở phần phiên âm IPA.
  * *Nguyên nhân*: Thư viện CMUdict không có từ đó (từ ghép hoặc từ mới) và hàm fallback chưa xử lý ký tự đặc biệt.
  * *Soi ngay*: `backend/services/phonetics_service.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_ai_and_scraper.py backend/tests/test_llm_router.py backend/tests/test_phonetics.py -v
  ```

---

### 🔔 MODULE 7: Push Notifications, Streaks & Activity Tracking (Thông Báo Nhắc Nhở & Điểm Danh)

#### 1. Mục đích & Phạm vi nghiệp vụ
Duy trì thói quen học tập hàng ngày của học viên thông qua thông báo đẩy trình duyệt (Web Push API VAPID); Ghi nhận chuỗi ngày học liên tục (Daily Streaks); Thống kê số phút học và số thẻ đã ôn tập để hiển thị biểu đồ tiến độ.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/ReminderOnboardingModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ReminderOnboardingModal.jsx)<br/>[`frontend/src/components/AnalyticsModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AnalyticsModal.jsx) | Modal xin quyền bật thông báo giờ học mỗi ngày; Modal hiển thị biểu đồ năng suất học tập |
| **Frontend Services**| [`frontend/src/services/pushNotification.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/pushNotification.js)<br/>[`frontend/src/services/notificationService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/notificationService.js)<br/>[`frontend/src/services/streakService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/streakService.js)<br/>[`frontend/src/services/analyticsEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/analyticsEngine.js) | Đăng ký Service Worker; Gửi subscription endpoint lên BE; Tính toán chuỗi ngày học (`currentStreak`, `longestStreak`); Ghi nhật ký học cục bộ |
| **Backend Router** | [`backend/routes/push_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/push_routes.py)<br/>[`backend/routes/report_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/report_routes.py) | API: `/api/push/subscribe`, `/api/push/test`, `/api/push/schedule`, `/api/reports/activity` |
| **Backend Services**| [`backend/services/activity_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/activity_service.py) | Quản lý tiến trình gửi push định kỳ (Non-blocking worker); Lưu vết hoạt động học viên |
| **Database Model** | `PushSubscription`, `ActivityLog` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng lưu VAPID endpoints và nhật ký thời gian học |

#### 3. Luồng dữ liệu (Data Flow)
1. Học viên đăng nhập $\rightarrow$ `ReminderOnboardingModal.jsx` đề xuất giờ nhắc nhở (ví dụ: 20:00 hàng ngày).
2. Trình duyệt xin quyền `Notification.requestPermission()`.
3. Nếu được cấp: Service Worker tạo Subscription object chứa khoá công khai $\rightarrow$ gửi `POST /api/push/subscribe`.
4. Backend lưu vào bảng `push_subscriptions`. Hàng ngày worker kiểm tra giờ hẹn và gửi payload WebPush tới trình duyệt người học kể cả khi tắt tab ứng dụng.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Học liên tục 3 ngày nhưng chuỗi Streak vẫn bị reset về 0 hoặc 1.
  * *Nguyên nhân*: Lệch múi giờ UTC so với Local Time (GMT+7) khi tính toán khoảng cách giữa `lastStudyDate` và `today`.
  * *Soi ngay*: `frontend/src/services/streakService.js` (hàm `calculateStreak`).
* **Triệu chứng 2**: Nhấn "Bật thông báo" nhưng trình duyệt im lặng không hiện gì.
  * *Nguyên nhân*: Trang chạy trên HTTP không an toàn (Web Push bắt buộc HTTPS hoặc `localhost`), hoặc VAPID keys trong `.env` chưa được cấu hình.
  * *Soi ngay*: `frontend/src/services/pushNotification.js` và `backend/config.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_push_routes.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_activity_service.py -v
  ```

---

### ⚙️ MODULE 8: Administration, System Operations & Feedback (Quản Trị Hệ Thống & Vận Hành)

#### 1. Mục đích & Phạm vi nghiệp vụ
Bảng điều khiển dành riêng cho Quản trị viên (Admin Workspace): Phê duyệt thành viên mới, phân bổ học sinh vào lớp học (`classroom_id`), giám sát dung lượng đĩa và bộ nhớ cache, gửi phản hồi báo lỗi kèm ảnh chụp màn hình (Feedback & Bug Report), tích hợp công cụ kiểm thử Render.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm chính |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/AdminWorkspace.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AdminWorkspace.jsx)<br/>[`frontend/src/components/AdminModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AdminModal.jsx)<br/>[`frontend/src/components/FeedbackModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/FeedbackModal.jsx) | Giao diện quản trị thành viên, gán lớp, khoá tài khoản; Quản lý dung lượng đĩa cache; Modal gửi báo cáo lỗi kèm screenshot |
| **Backend Router** | [`backend/routes/auth_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/auth_routes.py) (phần admin)<br/>[`backend/routes/admin_disk.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/admin_disk.py)<br/>[`backend/routes/feedback_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/feedback_routes.py)<br/>[`backend/routes/render_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/render_routes.py) | API: `/api/admin/users`, `/api/admin/approve-user`, `/api/admin/assign-class`, `/api/admin/disk-usage`, `/api/feedback`, `/api/render/deploy` |
| **Backend Services**| [`backend/services/render_queue.py`](file:///Users/nguyenthoai/opencode/test/backend/services/render_queue.py) | Quản lý tác vụ render ngầm |
| **Database Model** | `Feedback`, `User` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng lưu ý kiến đóng góp của người học và thông tin quyền hạn |

#### 3. Luồng dữ liệu (Data Flow)
1. Admin mở tab Quản trị $\rightarrow$ Frontend kiểm tra `currentUser.role === 'admin'`. Nếu không phải admin $\rightarrow$ hiển thị lỗi 403 Forbidden.
2. Gửi request `GET /api/admin/users` $\rightarrow$ hiển thị danh sách người dùng kèm trạng thái `pending` / `active`.
3. Admin bấm "Phê duyệt" $\rightarrow$ `POST /api/admin/approve-user` $\rightarrow$ Cập nhật database và gọi `email_service.py` gửi email chào mừng tự động cho học viên.
4. Khi học viên gửi Feedback tại `FeedbackModal.jsx` $\rightarrow$ upload payload kèm log trình duyệt $\rightarrow$ lưu vào bảng `feedbacks` cho admin theo dõi.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Tài khoản Admin đăng nhập nhưng không thấy nút "Quản trị" hoặc bấm vào bị báo lỗi 403.
  * *Nguyên nhân*: Cột `role` trong bảng `users` ở database chưa được gán giá trị `"admin"`.
  * *Soi ngay*: Kiểm tra bảng `users` trong `backend/quizlet.db` hoặc chạy lệnh seed admin.
* **Triệu chứng 2**: Lỡ tay bấm dọn cache làm mất file audio đã trả phí Azure.
  * *Nguyên nhân*: Vi phạm quy tắc 2.5 — cache audio phải giữ vĩnh viễn không có TTL.
  * *Soi ngay*: Đảm bảo không gọi bất kỳ lệnh xoá nào vào thư mục `cache/audio/`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_admin_kick.py backend/tests/test_admin_seed.py backend/tests/test_feedback_and_security.py -v
  ```

---

## 🛠️ 3. Quy Trình 3 Bước Khoanh Vùng Nhanh Khi Gặp Lỗi Bất Kỳ

Mỗi khi hệ thống xuất hiện lỗi (bị đơ, phát âm sai, không lưu được từ, lỗi giao diện...), hãy thực hiện theo đúng 3 bước:

```mermaid
flowchart TD
    Step1["Bước 1: Xác định Triệu chứng & Đối chiếu Module<br/>(Tra cứu Bảng Matrix ở trên để tìm Module tương ứng)"]
    Step2["Bước 2: Phân lập Tầng gây lỗi (FE hay BE?)<br/>(Mở F12 DevTools Network + Terminal Backend)"]
    Step3["Bước 3: Chạy đúng Test Suite của Module đó<br/>(Chạy lệnh pytest tương ứng, KHÔNG chạy tràn lan)"]

    Step1 --> Step2 --> Step3
```

1. **Bước 1 — Xác định Module chịu trách nhiệm**:
   - Lỗi âm thanh / giọng đọc $\rightarrow$ **Module 4 (Audio & TTS)**.
   - Lỗi cào link / mất bộ từ / tạo thẻ mới $\rightarrow$ **Module 2 (Vocabulary & Scraper)**.
   - Lỗi đăng nhập / quên mật khẩu / quyền hạn $\rightarrow$ **Module 1 (Auth & RBAC)**.
   - Lỗi lật thẻ / vuốt di động / ngày ôn tập $\rightarrow$ **Module 3 (Study & SRS)**.
   - Lỗi game ghép từ / chính tả $\rightarrow$ **Module 5 (Mini-Games)**.
   - Lỗi gợi ý từ / sinh ví dụ $\rightarrow$ **Module 6 (AI & Phonetics)**.
   - Lỗi streak / thông báo $\rightarrow$ **Module 7 (Notification & Streaks)**.
   - Lỗi tài khoản pending / admin $\rightarrow$ **Module 8 (Admin & Operations)**.

2. **Bước 2 — Phân lập Frontend hay Backend**:
   - Mở **F12 DevTools $\rightarrow$ Network tab**:
     - Nếu API trả về `4xx` hoặc `5xx` $\rightarrow$ Lỗi nằm ở **Backend Route / Service / Database** của module đó.
     - Nếu API trả về `200 OK` nhưng giao diện không render hoặc crash màn hình trắng $\rightarrow$ Lỗi nằm ở **Frontend Component / Hook** của module đó.
     - Nếu không có request mạng nào được gửi đi $\rightarrow$ Lỗi nằm ở **Event Handler / Form validation** tại UI component.

3. **Bước 3 — Chạy Scoped Test để tái hiện và kiểm chứng**:
   - Tuân thủ nghiêm ngặt quy tắc 2.18 (Test kinh tế): Chỉ chạy test của module bị ảnh hưởng, không chạy lại toàn bộ 58 file test để tiết kiệm thời gian.
   - Sau khi sửa xong, ghi nhận bài học vào [`LESSONS.md`](file:///Users/nguyenthoai/opencode/test/LESSONS.md).

---

## 📎 4. Bảng Tra Cứu Nhanh File Theo Module

| Module | Files Frontend Trọng Tâm | Files Backend Trọng Tâm | Test Command Trọng Tâm |
| :--- | :--- | :--- | :--- |
| **M1: Auth** | `AuthModal.jsx`, `services/auth.js` | `auth_routes.py`, `auth.py`, `models.py` | `pytest backend/tests/test_auth_and_db.py` |
| **M2: Vocab & Scraper** | `CreateSetModal.jsx`, `ImportModal.jsx`, `storage.js` | `sync_routes.py`, `quizlet_scraper.py`, `import_queue.py` | `pytest backend/tests/test_ai_and_scraper.py` |
| **M3: Study & SRS** | `LearnMode.jsx`, `useStudySession.js`, `srsEngine.js` | `schedule_routes.py`, `models.py` | `pytest backend/tests/test_study_schedules.py` |
| **M4: Audio & TTS** | `audioEngine.js`, `audioPlayerEngine.js`, `prefetchWords.js` | `tts_routes.py`, `tts_service.py`, `voice_slots.py` | `pytest backend/tests/test_tts.py` |
| **M5: Mini-Games** | `MatchMode.jsx`, `SpellingMode.jsx`, `matchEngine.js` | `models.py` (StudySet), Audio endpoints | `pytest backend/tests/test_match_engine.py` (nếu có) |
| **M6: AI & Phonetics** | `TermAutocompleteInput.jsx`, `dictionaryService.js` | `ai_routes.py`, `ai_service.py`, `phonetics_service.py` | `pytest backend/tests/test_llm_router.py` |
| **M7: Push & Streaks** | `pushNotification.js`, `streakService.js` | `push_routes.py`, `activity_service.py` | `pytest backend/tests/test_push_routes.py` |
| **M8: Admin & Ops** | `AdminWorkspace.jsx`, `FeedbackModal.jsx` | `auth_routes.py`, `admin_disk.py`, `feedback_routes.py` | `pytest backend/tests/test_admin_seed.py` |
