# MODULES.md — Bản Đồ Phân Rã Module & Hướng Dẫn Truy Vết Lỗi Hệ Thống

> **Tài liệu Single Source of Truth phân rã kiến trúc liên kết Frontend & Backend của QuizFast (FastLearning).**  
> Đối chiếu chuẩn xác 100% với mã nguồn thực tế: ORM Models, API Routes, Services, Audio Engine & Trình kiểm thử.  
> Mục đích: Giúp AI Agent và Lập trình viên định vị mã nguồn tức thì, hiểu luồng dữ liệu hai chiều (FE ⟷ BE), và **quét lỗi / bắt mạch khoanh vùng sự cố** không lệch một dòng code nào.  
> 🎯 **Kho Prompt Review Code Mù Chuyên Biệt**: Xem ngay tại [`module.md`](./module.md).

---

## 🗺️ 1. Bản Đồ Tổng Thể Mối Quan Hệ Giữa Các Module

```mermaid
graph TD
    User([Người dùng / Học viên / Admin]) --> FE_App[Frontend React 18: App.jsx]

    subgraph Module_Map [Phân Hệ Chức Năng 2 Chiều FE ⟷ BE]
        M1["🔐 M1: Auth & User RBAC<br/>(JWT, Token Revocation, Dict Payload, Phê duyệt 1-Click Email, Phân lớp)"]
        M2["📚 M2: Vocabulary & Scraper Pipeline<br/>(Folder-First, Composite PK, Tombstone Delta Sync, Sheet SSRF Guard)"]
        M3["🧠 M3: Study Engine & SRS<br/>(Thẻ 3D Flip, Two-Flag Retry Cap, IPU Spaced Repetition, F5 Session Persistence)"]
        M4["🔊 M4: Audio & TTS Engine<br/>(Kokoro On-Device Q4 290MB Primary, Word-Example Pairs, Azure Fallback Sonia, Eviction)"]
        M5["🎮 M5: Interactive Mini-Games<br/>(Ghép thẻ Match Dedup, Chính tả Spelling chuẩn hoá dấu câu, Trắc nghiệm Quiz Min-4 Thẻ)"]
        M6["🤖 M6: AI Enrich & Phonetics<br/>(LLM Router Cost Guard, Markdown-Resistant JSON Parse, Prompt Injection Delimiters, CMUdict in-memory)"]
        M7["🔔 M7: Notification & Streaks<br/>(Web Push VAPID, Non-blocking Worker 60s, GMT+7 Streaks & 30-Day Heatmap, Dead Sub Prune)"]
        M8["⚙️ M8: Admin & Operations<br/>(Workspace, Quản trị user chống self-demote, Feedback Stored XSS Escaping, Disk 60s Cache)"]
    end

    FE_App --> M1
    FE_App --> M2
    FE_App --> M3
    FE_App --> M4
    FE_App --> M5
    FE_App --> M6
    FE_App --> M7
    FE_App --> M8

    M3 -->|Phát âm từ vựng| M4
    M3 -->|Lấy từ & Lưu tiến độ SRS| M2
    M5 -->|Dùng từ vựng & âm thanh| M2
    M5 -->|Dùng âm thanh| M4
    M6 -->|Tự động sinh thẻ & phiên âm IPA| M2
    M7 -->|Ghi nhận nhật ký học| M3
    M8 -->|Phê duyệt & Giám sát| M1
    M8 -->|Báo cáo & Lên lịch học| M2
```

---

## 📑 Danh Mục Chi Tiết 8 Module Chức Năng (Chuẩn Xác 100% Theo Code)

---

### 🔐 MODULE 1: Authentication, Authorization & User Profile (Xác Thực & Phân Quyền)

#### 1. Mục đích & Phạm vi nghiệp vụ
Quản lý danh tính người dùng qua JWT bearer token (hỗ trợ cả payload string và dict, kiểm tra `token.get("sub")`), mật khẩu mã hoá Bcrypt một chiều; Cơ chế đăng ký xét duyệt (`is_approved = False`), phê duyệt 1-click qua email của Quản trị viên (Brevo SMTP); Phân quyền vai trò (`role = "admin"` | `"user"`), phân lớp học viên (`class_name`), cài đặt giờ nhắc học cá nhân (`reminder_time`); Cơ chế thu hồi token (Token Revocation / Blacklist trên bộ nhớ với cơ chế tự động dọn dẹp expired token); Chống Admin tự hạ quyền hoặc tự xóa chính mình (Self-lockout guard).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/AuthModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AuthModal.jsx) | Modal Đăng nhập / Đăng ký (nhập username, password, full_name, invite_code) / Quên mật khẩu |
| **Frontend State** | [`frontend/src/services/auth.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js) | Hàm `login()`, `logout()`, `register()`, `checkApprovalStatus()`, `forgotPassword()`, `getAuthToken()`, `getCurrentUser()`, `setAuthSession()`, `clearAuthSession()` |
| **Frontend Storage** | `localStorage`: `quizfast_user_v1`, `quizfast_token_v1`<br/>`sessionStorage`: `quizfast_pending_user`, `quizfast_pending_banner_dismissed`, `quizfast_guest_banner_dismissed` | Lưu trữ phiên đăng nhập và trạng thái chờ duyệt |
| **Backend Router** | [`backend/routes/auth_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/auth_routes.py) | Endpoints auth & admin users |
| **Backend Core** | [`backend/auth.py`](file:///Users/nguyenthoai/opencode/test/backend/auth.py) | Hàm `hash_password`, `verify_password`, `create_access_token`, `revoke_token`, `is_token_revoked`, `clean_expired_revoked_tokens`, `create_approval_token`, `decode_approval_token`, dependency `get_current_user`, `get_current_approved_user`, `get_admin_user` |
| **Backend Service**| [`backend/services/email_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/email_service.py) | `send_new_user_notification_sync`, `send_password_reset_request_notification_sync` gửi thông báo tới email Admin qua Brevo SMTP |
| **Database Model** | Model `User` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng `users`: `id`, `username`, `hashed_password`, `full_name`, `role` (`"admin"`\|`"user"`), `is_approved` (Boolean), `class_name` (mặc định `"Lớp A"`), `reminder_time` (mặc định `"20:00"`), `created_at` |

#### 3. Danh sách Endpoints thực tế
- `POST /api/auth/register`: Đăng ký tài khoản mới (`username`, `password`, `full_name`, `invite_code`). Nếu có invite_code hợp lệ có thể tự duyệt, ngược lại `is_approved = False` và bắn email thông báo cho Admin.
- `POST /api/auth/login`: Xác thực đăng nhập trả về `access_token` và `user`. Bị chặn 403 nếu `is_approved == False`.
- `POST /api/auth/logout`: Đăng xuất và đưa Bearer token hiện tại vào blacklist thu hồi (Token Revocation).
- `GET /api/auth/me`: Lấy thông tin user hiện tại qua Bearer token.
- `GET /api/auth/approval-status?username=...`: Khách/Học viên kiểm tra tài khoản đã được duyệt hay chưa.
- `PUT /api/auth/reminder-time`: Cập nhật giờ hẹn nhận thông báo ôn tập (HH:MM).
- `POST /api/auth/forgot-password`: Học viên gửi yêu cầu cấp lại mật khẩu $\rightarrow$ gửi email cho Admin kèm thông tin tài khoản.
- `GET /api/admin/approve-by-token?token=...`: Magic link trong email giúp Admin click 1 phát duyệt ngay tài khoản mà không cần mở website.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Học viên đăng ký xong báo thành công nhưng không đăng nhập được.
  * *Bản chất*: Tài khoản mới mặc định `is_approved = False`. `POST /api/auth/login` sẽ trả về lỗi `403 Forbidden` yêu cầu đợi duyệt.
  * *Soi ngay*: Bảng `users` trong database, kiểm tra cột `is_approved`. Hoặc check email admin xem có nhận được link duyệt từ `email_service.py` không.
* **Triệu chứng 2**: Gọi API báo `401 Unauthorized` liên tục dù vừa mới đăng nhập.
  * *Nguyên nhân*: Token trong `localStorage` bị thu hồi (đã gọi logout) hoặc payload JWT format bị lệch (`dict` vs `str` subject).
  * *Soi ngay*: F12 Application $\rightarrow$ Local Storage $\rightarrow$ `quizfast_token_v1` và console log `auth.py` (`is_token_revoked`).
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_auth_and_db.py backend/tests/test_email_approval_and_password.py backend/tests/test_email_notification.py backend/tests/test_admin_kick.py -v
  ```

---

### 📚 MODULE 2: Vocabulary Sets, Folders & Import/Export Pipeline (Quản Lý Thẻ & Cào Dữ Liệu)

#### 1. Mục đích & Phạm vi nghiệp vụ
Kiến trúc Thư mục dẫn đầu (Folder-First Architecture): Mọi học phần đều thuộc về một thư mục, loại bỏ ô gốc "All Sets" gây nhầm lẫn; Xóa thư mục an toàn bằng cách chuyển các học phần con sang thư mục mặc định kèm thông báo Toast có nút Hoàn tác (Undo); Thẻ học lưu trữ dưới dạng mảng JSON bên trong cột `cards` của bảng `study_sets`; Khóa chính phức hợp Composite Primary Key `(id, user_id)` bảo vệ quyền riêng tư; Cào dữ liệu Quizlet đa tầng (thử `urllib` $\rightarrow$ fallback Chromium Playwright anti-detection trích xuất script `__NEXT_DATA__`, tự giải phóng browser an toàn trong `finally`); Nhập Google Sheets có bộ lọc bảo vệ chống SSRF (chỉ chấp nhận domain `docs.google.com`); Giới hạn hàng đợi cào ngầm theo từng người gọi (Per-caller import concurrency cap); Đồng bộ đám mây hai chiều (Cloud Sync) theo cơ chế snapshot delta với tombstone (`deleted_set_ids`, `deleted_folder_ids`) chống hồi sinh học phần đã xóa.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/CreateSetModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/CreateSetModal.jsx)<br/>[`frontend/src/components/ImportModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ImportModal.jsx)<br/>[`frontend/src/components/FolderModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/FolderModal.jsx)<br/>[`frontend/src/components/BackgroundImportWidget.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/BackgroundImportWidget.jsx)<br/>[`frontend/src/components/TermsList.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/TermsList.jsx)<br/>[`frontend/src/components/LibraryHome.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/LibraryHome.jsx) | Modal tạo/sửa bộ từ (auto-expanding card 1 thẻ khởi tạo); Modal nhập Quizlet / Sheets / Raw text; Modal quản lý thư mục; Widget polling tiến độ cào dữ liệu; Danh sách từ vựng & Thư viện Folder-First |
| **Frontend Logic** | [`frontend/src/services/storage.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js)<br/>[`frontend/src/services/importParser.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/importParser.js)<br/>[`frontend/src/services/exportFolderEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/exportFolderEngine.js)<br/>[`frontend/src/services/syncDiff.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/syncDiff.js) | Quản lý Sets & Folders local; Parser text phân tách tab/newline; Xử lý xuất nhập phân bổ thư mục; Thuật toán `buildSyncDelta` so khớp dirty sets & tombstones |
| **Backend Router** | [`backend/routes/sync_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/sync_routes.py)<br/>[`backend/routes/import_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/import_routes.py) | API đồng bộ đám mây và toàn bộ pipeline nhập liệu |
| **Backend Services**| [`backend/services/quizlet_scraper.py`](file:///Users/nguyenthoai/opencode/test/backend/services/quizlet_scraper.py)<br/>[`backend/services/sheet_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/sheet_service.py)<br/>[`backend/services/import_queue.py`](file:///Users/nguyenthoai/opencode/test/backend/services/import_queue.py) | Scraper 2 tầng (urllib $\rightarrow$ Playwright Chromium headless cào thẻ `__NEXT_DATA__` kèm safe browser close); Parser Google Sheets bảo vệ chống SSRF; Hàng đợi `import_queue_manager` xử lý job ngầm kèm giới hạn concurrency per-caller |
| **Database Model** | `StudySet`, `Folder`, `QuizletCache` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | - `StudySet`: `(id, user_id)` PK, `title`, `description`, `cards` (Text JSON), `created_at`, `updated_at`<br/>- `Folder`: `(id, user_id)` PK, `name`, `color`, `set_ids` (Text JSON), `created_at`<br/>- `QuizletCache`: `quizlet_id` PK, `title`, `terms` (Text JSON) |

#### 3. Danh sách Endpoints thực tế
- `GET /api/sync/data`: Tải toàn bộ Sets và Folders của user đã duyệt từ server.
- `POST /api/sync/data`: Đồng bộ ghi đè toàn bộ dữ liệu Sets/Folders lên server.
- `POST /api/sync/delta`: Đồng bộ vi sai tiết kiệm băng thông (chỉ gửi các set bị thay đổi và danh sách ID đã xoá: `dirty_sets`, `deleted_set_ids`, `deleted_folder_ids`).
- `GET /api/sync/all-system-sets`: (Admin) Lấy danh sách toàn bộ học phần trong hệ thống để quản trị hoặc chia sẻ.
- `GET /api/sync/shared-set/{set_id}`: Tải bộ thẻ công khai được chia sẻ qua link.
- `POST /api/scrape-quizlet`: Cào Quizlet đồng bộ (thử urllib trước).
- `POST /api/import-quizlet/enqueue`: Thêm job cào link Quizlet vào hàng đợi chạy ngầm (trả về `job_id`).
- `GET /api/import-quizlet/status/{job_id}`: Polling tiến độ cào (`queued`, `processing`, `done`, `failed`).
- `POST /api/import-quizlet/cancel/{job_id}`: Hủy job đang chạy.
- `DELETE /api/import-quizlet/cache/{quizlet_id}`: Xóa cache cào của 1 link Quizlet.
- `POST /api/parse-google-sheet`: Bóc tách bảng từ Google Sheet qua URL công khai (kiểm tra SSRF host hợp lệ).

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Nhập link Quizlet báo lỗi 403 Forbidden hoặc xoay vô hạn.
  * *Bản chất*: Cloudflare TLS JA3 chặn `urllib`. Cần kiểm tra xem Playwright đã cài đặt Chromium chưa (`playwright install chromium`) và cờ anti-detection trong `quizlet_scraper.py` có bị vô hiệu hóa không.
  * *Soi ngay*: `backend/services/quizlet_scraper.py` (hàm `scrape_quizlet_playwright`).
* **Triệu chứng 2**: Xóa một học phần trên máy tính nhưng F5 hoặc mở điện thoại lên vẫn thấy set đó hồi sinh.
  * *Bản chất*: Lỗi cơ chế Delta Sync không truyền danh sách `deleted_set_ids` (tombstone) lên endpoint `/api/sync/delta`.
  * *Soi ngay*: `frontend/src/services/syncDiff.js` (hàm `buildSyncDelta`) và `backend/routes/sync_routes.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_sync_delta.py backend/tests/test_sync_delete.py backend/tests/test_sync_non_destructive.py backend/tests/test_ai_and_scraper.py backend/tests/test_import_queue.py backend/tests/test_sheet_importer.py -v
  ```

---

### 🧠 MODULE 3: Study Engine & Spaced Repetition (Thuật Toán Ôn Luyện & Trải Nghiệm Thẻ)

#### 1. Mục đích & Phạm vi nghiệp vụ
Điều khiển toàn bộ trải nghiệm học thẻ Flashcard: Lật 3D hai mặt; Thao tác vuốt cảm ứng trên di động (Mobile Swipe Gesture) chống tràn canvas và giữ nguyên mặt sau khi vuốt; Thuật toán lặp lại ngắt quãng IPU Spaced Repetition 6 cấp cố định (`calculateNextReviewIPU`: `1 → 2 → 4 → 7 → 14 → 28 ngày`, lưu `dueDate`); Cơ chế củng cố Hai Cờ (Two-Flag Relearning: thẻ bấm "Chưa thuộc" bắt buộc phải bấm "Thuộc" 2 lần liên tiếp `masteryFlags: 2/2` mới tốt nghiệp phiên học); Giới hạn số lần học lại Relearning Retry Cap (khống chế tối đa 3 lần học lại để chống kẹt vòng lặp vô tận khi học sinh chưa thuộc); Cơ chế F5 Session Persistence lưu và khôi phục bền vững `remainingCardIds`, `studiedCardIds`, `forgottenCardIds`, `masteryFlagsById` với TTL 7 ngày; Nút "Học lại toàn bộ" nạp lại 100% thẻ gốc của học phần; Quản lý lịch phân bổ học tập theo lớp học của Admin (`StudySchedule`) theo múi giờ Việt Nam (UTC+7).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/LearnMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/LearnMode.jsx)<br/>[`frontend/src/components/ModeNavigation.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ModeNavigation.jsx)<br/>[`frontend/src/components/DailyDueGreetingModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/DailyDueGreetingModal.jsx)<br/>[`frontend/src/components/TermsList.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/TermsList.jsx) | Giao diện thẻ 3D lật mặt; Nút gắn sao; Quick Edit thẻ inline; Bóc tách loại từ badge `(v), (n)` và câu ví dụ pre-line; Chặn lan truyền `onTouchStart` trên loa và dịch câu ví dụ; Modal chào ngày mới; Danh sách từ vựng chi tiết |
| **Frontend Hook & Engine** | [`frontend/src/hooks/useStudySession.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/hooks/useStudySession.js)<br/>[`frontend/src/services/srsEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/srsEngine.js)<br/>[`frontend/src/services/termParser.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/termParser.js) | Quản lý hàng đợi phiên học, Two-Flag Relearning, Relearning Retry Cap (<= 3), chèn thẻ chưa thuộc lùi lại 2-10 vị trí; Thuật toán IPU tính `dueDate`, `stage` (1-6); Parser thẻ |
| **Backend Router** | [`backend/routes/schedule_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/schedule_routes.py) | API lịch phân bổ học tập cho học viên tính theo múi giờ Việt Nam (UTC+7, hỗ trợ query param `?date=YYYY-MM-DD` cho time-travel) |
| **Database Model** | `StudySchedule` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng `study_schedules`: `id`, `set_id`, `set_title`, `class_name` (`"all"`\|`"Lớp A"`), `scheduled_date` (`"YYYY-MM-DD"`), `note`, `created_by`, `created_at` |

#### 3. Danh sách Endpoints thực tế
- `GET /api/schedules/today?date=YYYY-MM-DD`: Học viên lấy danh sách các học phần được giao học cho lớp của mình trong ngày hôm nay (hoặc ngày giả lập).
- `GET /api/admin/schedules`: Admin xem toàn bộ danh sách phân bổ lịch học của các lớp.
- `POST /api/admin/schedules`: Admin tạo lịch phân bổ học phần cho lớp vào ngày chỉ định (`set_id`, `set_title`, `class_name`, `scheduled_date`, `note`).
- `DELETE /api/admin/schedules/{schedule_id}`: Admin xoá một lịch học đã lên.
- `DELETE /api/admin/schedules-clear-all`: Admin xoá sạch toàn bộ lịch học phân bổ.
- `POST /api/admin/schedules/mock-seed`: Seed lịch học mẫu phục vụ kiểm thử.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Vuốt thẻ trên điện thoại bị giật cục, trang bị cuộn nhảy lung tung xuống danh sách từ bên dưới.
  * *Bản chất*: Vi phạm quy tắc Viewport Containment — dùng `120vw` thay vì `105%`, hoặc thiếu `touchmove` non-passive `preventDefault()` (xem mục 2.7 trong `AGENTS.md`).
  * *Soi ngay*: `frontend/src/components/LearnMode.jsx` (class `.card-perspective-box` và hook touch handlers).
* **Triệu chứng 2**: Bấm icon loa phát âm câu ví dụ hoặc nút gắn sao thì thẻ lại tự động lật úp/ngửa ngoài ý muốn.
  * *Bản chất*: Thiếu chặn lan truyền sự kiện `e.stopPropagation()` trên cả `onClick` và `onTouchStart` (quy tắc 2.8).
  * *Soi ngay*: Các icon button con bên trong `frontend/src/components/LearnMode.jsx`.
* **Triệu chứng 3**: Bấm "Học lại toàn bộ" nhưng số lượng thẻ bị ít hơn tổng số thẻ của học phần.
  * *Bản chất*: `App.jsx` cắt cụt `cards = activeSetDueCards` trước khi truyền xuống `LearnMode`. Cần truyền nguyên vẹn `activeSet` để `useStudySession` tự lọc theo scope.
  * *Soi ngay*: `frontend/src/App.jsx` và hàm `computeBaseList()` trong `frontend/src/hooks/useStudySession.js`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_study_schedules.py backend/tests/test_card_front_side_playwright.py backend/tests/test_learn_mode_ipa_sync.py backend/tests/test_edit_card_flow.py -v
  node --test frontend/tests/test_session_progress.test.js frontend/tests/test_srs_engine.test.js
  ```

---

### 🔊 MODULE 4: Audio Engine & Multi-Tier TTS (Âm Thanh Đa Tầng, Kokoro & Azure Fallback)

#### 1. Mục đích & Phạm vi nghiệp vụ
Chuyển đổi văn bản thẻ học thành giọng đọc bản xứ tự nhiên; Kiến trúc âm thanh đa tầng kết hợp: In-browser Kokoro TTS (ONNX Web Worker INT4 ~290MB) làm engine phát âm chính (Primary, 0đ cloud cost), phát tức thì qua WebAudio/HTML5 Audio priming; Giọng Azure Speech fallback đơn vị duy nhất (`en-GB-SoniaNeural`) khi Kokoro chưa tải xong hoặc gặp lỗi; Bộ đệm âm thanh đa tầng (IndexedDB `localAudioStorage.js` có dọn rác LRU, In-memory Blob/PCM cache, và Server Disk Cache vĩnh viễn không TTL + SQLite `AudioCache`); Hàng đợi ưu tiên (Priority Queue) sinh từ vựng chính trước câu ví dụ; Quota rate limit chống cạn kiệt tài khoản Azure (Guest 10 wpm, User 45 wpm, Admin miễn trừ); Hàng đợi Render Farm cho tác vụ tổng hợp âm thanh nền.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/HandsFreeAudioModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/HandsFreeAudioModal.jsx) | Modal học rảnh tay tự động phát âm lần lượt từng từ và định nghĩa theo vòng lặp |
| **Frontend Engine**| [`frontend/src/services/audioEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js)<br/>[`frontend/src/services/kokoroClient.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/kokoroClient.js)<br/>[`frontend/src/services/kokoroWorker.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/kokoroWorker.js)<br/>[`frontend/src/services/localAudioStorage.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/localAudioStorage.js)<br/>[`frontend/src/services/prefetchWords.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/prefetchWords.js)<br/>[`frontend/src/services/lruCache.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/lruCache.js) | Điều phối âm thanh; Quản lý `audioBufferCache` (PCM) và `blobCache` (LRU 60 Blob URL); Tổng hợp giọng Kokoro in-browser qua Web Worker ONNX Q4 290MB; Lưu trữ IndexedDB với LRU eviction; Tải trước audio thẻ kế tiếp theo hàng đợi ưu tiên |
| **Backend Router** | [`backend/routes/tts_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/tts_routes.py)<br/>[`backend/routes/render_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/render_routes.py) | API: `POST /api/tts` (phát audio), `POST /api/tts/prefetch` (tải đệm trước hàng loạt), API hàng đợi render farm (`/api/render/*`) |
| **Backend Services**| [`backend/services/tts_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/tts_service.py)<br/>[`backend/services/voice_slots.py`](file:///Users/nguyenthoai/opencode/test/backend/services/voice_slots.py)<br/>[`backend/services/render_queue.py`](file:///Users/nguyenthoai/opencode/test/backend/services/render_queue.py)<br/>[`backend/services/audio_serve.py`](file:///Users/nguyenthoai/opencode/test/backend/services/audio_serve.py)<br/>[`backend/services/local_tts_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/local_tts_service.py) | Xây dựng SSML chuẩn XML; Ghi đĩa atomic (`.tmp` $\rightarrow$ `.mp3`); Tra cứu DB `lookup_db`; Danh mục canonical 3 giọng local + 1 Azure fallback Sonia |
| **Database & Cache**| `cache/audio/<md5>.mp3`<br/>Model `AudioCache`, `RenderJob` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | - Disk cache lưu vĩnh viễn không thời hạn (No TTL)<br/>- `AudioCache`: `cache_key` PK, `voice`, `text`, `rate`, `pitch`, `mp3` (LargeBinary), `origin`<br/>- `RenderJob`: `cache_key` PK, `text`, `voice`, `status`, `attempts` |

#### 3. Bảng Giọng Đọc Canonical trong `voice_slots.py` & Kokoro
1. `kokoro-v1.0-onnx-q4`: Giọng đọc On-Device chính (Web Worker in-browser, không tốn cloud cost)
2. `local-nu-anh-nhe`: Giọng Local 1 (Nữ Anh nhẹ, kind="local")
3. `local-nu-my-tre`: Giọng Local 2 (Nữ Mỹ trẻ, kind="local")
4. `local-nam-my-teen`: Giọng Local 3 (Nam Mỹ teen, kind="local")
5. `en-GB-SoniaNeural`: Giọng Azure Fallback (Nữ Anh chuẩn - khi giọng local/kokoro chưa kịp tải, kind="azure")

#### 4. Danh sách Endpoints thực tế
- `POST /api/tts`: Phát âm văn bản (kiểm tra disk cache $\rightarrow$ DB cache $\rightarrow$ Azure fallback synthesize $\rightarrow$ ghi atomic vào cache).
- `POST /api/tts/prefetch`: Tải trước audio hàng loạt (tối đa 30 từ/lần gọi) vào cache ổ cứng dưới nền kèm kiểm tra rate limit cho mọi caller.
- `POST /api/render/enqueue`: Đưa danh sách từ cần sinh giọng local vào hàng đợi RenderJob.
- `GET /api/render/pending`: Worker lấy danh sách job đang chờ xử lý.
- `POST /api/render/upload`: Worker tải file MP3 đã render lên server để lưu vào `AudioCache` và ổ đĩa.
- `POST /api/render/fail`: Worker báo cáo render thất bại kèm lý do.
- `GET /api/render/status`: Kiểm tra trạng thái hàng đợi render.
- `GET /api/render/worker-online`: Kiểm tra máy tính worker có đang online hay không.

#### 5. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Giọng đọc phát ra cả câu *"abandon open parenthesis v close parenthesis"*.
  * *Bản chất*: Vi phạm quy tắc 2.2 — gửi nguyên text thô của thẻ lên API mà không qua bộ lọc `cleanTextForTTS(text)` trong `termParser.js`.
  * *Soi ngay*: `frontend/src/services/termParser.js` và `backend/services/tts_service.py` (hàm `clean_text_for_tts`).
* **Triệu chứng 2**: Nhấn loa nhưng không nghe thấy tiếng, tab Network báo lỗi `429 Too Many Requests`.
  * *Bản chất*: Người học bấm spam loa hoặc prefetch vượt quá giới hạn Rate Limiter (45 từ/phút cho user, 10 từ/phút cho khách).
  * *Soi ngay*: `backend/routes/tts_routes.py` (hàm `check_tts_rate_limit`).
* **Triệu chứng 3**: Prefetch tải thành công nhưng khi bấm vào thẻ lại gửi request mạng mới (không trúng cache).
  * *Bản chất*: Vi phạm "Key Equality Rule" — text gửi lên prefetch khác text gửi khi play (ví dụ: một bên có dấu cách thừa hoặc tag POS chưa bóc).
  * *Soi ngay*: Đối chiếu chuỗi text sinh key giữa `frontend/src/services/prefetchWords.js` và `frontend/src/services/audioEngine.js`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_tts_prefetch_guard.py backend/tests/test_voice_slots.py backend/tests/test_render_farm.py -v
  node --test frontend/tests/audioPrefetchManager.test.js frontend/tests/prefetchWords.test.js
  ```

---

### 🎮 MODULE 5: Interactive Learning Mini-Games (Trò Chơi Tương Tác Củng Cố Từ Vựng)

#### 1. Mục đích & Phạm vi nghiệp vụ
Cung cấp các chế độ mini-game tương tác nhanh củng cố trí nhớ ngắn và dài hạn: Ghép thẻ nối cặp từ-nghĩa tính giây (Match Mode), Luyện gõ chính tả nghe âm thanh (Spelling Mode), và Kiểm tra trắc nghiệm 4 lựa chọn (Quiz Mode); Sảnh chờ Lobby tích hợp Deck Selector cho phép ôn bộ hiện tại, từ vừa học (`recentLearnedCards`), hoặc toàn bộ thư mục; Cơ chế lọc trùng lặp thẻ (Card Deduplication) và kiểm tra tối thiểu 4 thẻ (4-Card Guard) để chống treo vòng lặp vô tận khi bộ từ quá ngắn.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/MatchMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/MatchMode.jsx)<br/>[`frontend/src/components/SpellingMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/SpellingMode.jsx)<br/>[`frontend/src/components/QuizMode.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/QuizMode.jsx) | Giao diện lưới ô ghép cặp, hiệu ứng rung khi chọn sai; Giao diện gõ từ kèm phím nghe loa; Giao diện trắc nghiệm tính điểm; Cảnh báo khi bộ thẻ dưới 4 từ |
| **Frontend Engines**| [`frontend/src/services/matchEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/matchEngine.js)<br/>[`frontend/src/services/spellingEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/spellingEngine.js)<br/>[`frontend/src/services/quizEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/quizEngine.js) | Sinh ma trận ô xáo trộn; Khử trùng lặp ID thẻ; Tính toán đồng hồ bấm giờ (timer); Chuẩn hoá chuỗi so khớp đáp án (bỏ khoảng trắng, chuẩn hoá dấu câu và dấu nháy); Sinh 3 đáp án nhiễu logic |

#### 3. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Ô ghép thẻ chọn đúng nhưng hệ thống vẫn báo sai và rung đỏ.
  * *Nguyên nhân*: Định nghĩa chứa ký tự ẩn (newline `\n` hoặc khoảng trắng thừa ở cuối) khiến phép so sánh `id` hoặc chuỗi bị lệch.
  * *Soi ngay*: `frontend/src/services/matchEngine.js` (hàm kiểm tra `checkMatch(tile1, tile2)`).
* **Triệu chứng 2**: Chế độ chính tả học sinh gõ đúng từ nhưng bị chấm sai.
  * *Nguyên nhân*: Hàm đối chiếu chưa gọi `.trim().toLowerCase()` hoặc không loại bỏ dấu câu / dấu nháy bao quanh từ.
  * *Soi ngay*: `frontend/src/services/spellingEngine.js` (hàm `validateSpelling`).
* **Triệu chứng 3**: Mini-game bị đơ hoặc xoay vô hạn khi mở bộ từ chỉ có 1-3 thẻ.
  * *Nguyên nhân*: Thiếu 4-card guard, thuật toán sinh câu hỏi trắc nghiệm không đủ phương án nhiễu.
  * *Soi ngay*: `frontend/src/services/quizEngine.js` và `frontend/src/components/QuizMode.jsx`.
* **Bộ test kiểm chứng**:
  ```bash
  node --test frontend/tests/test_match_engine.test.js frontend/tests/test_spelling_engine.test.js
  pytest backend/tests/test_ui_playwright.py -v
  ```

---

### 🤖 MODULE 6: AI Generation & Linguistic Enrichment (Trợ Lý AI & Phiên Âm Ngữ Âm)

#### 1. Mục đích & Phạm vi nghiệp vụ
Sử dụng LLM (OpenCode Zen / Groq / OpenAI) qua LLM Router để tự động sinh định nghĩa, ví dụ ngữ cảnh song ngữ Anh-Việt; Cơ chế phân tích cú pháp JSON linh hoạt (Markdown JSON resilience) bóc tách JSON an toàn khi model trả về markdown code fence; Phân tách delimiters để ngăn chặn Prompt Injection; Tra cứu từ điển offline tức thì (3000+ từ vựng phổ biến trong `commonVocab.js`); Tự động sinh phiên âm quốc tế chuẩn IPA (International Phonetic Alphabet) qua CMU Pronouncing Dictionary nạp 1 lần vào bộ nhớ (`phonetics_service.py`).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/TermAutocompleteInput.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/TermAutocompleteInput.jsx) | Ô nhập thông minh tự gợi ý từ vựng và tự điền khi người dùng đang gõ |
| **Frontend Services**| [`frontend/src/services/dictionaryService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/dictionaryService.js)<br/>[`frontend/src/services/wiktionaryService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/wiktionaryService.js)<br/>[`frontend/src/services/commonVocab.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/commonVocab.js)<br/>[`frontend/src/services/exampleMatcher.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/exampleMatcher.js) | Kho 3000+ từ vựng offline; Tra cứu định nghĩa tức thì không tốn request mạng; Khớp ví dụ mẫu theo từ loại |
| **Backend Router** | [`backend/routes/ai_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/ai_routes.py)<br/>[`backend/routes/import_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/import_routes.py) | Endpoints sinh nội dung AI và phiên âm IPA |
| **Backend Services**| [`backend/services/ai_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/ai_service.py)<br/>[`backend/services/llm_router.py`](file:///Users/nguyenthoai/opencode/test/backend/services/llm_router.py)<br/>[`backend/services/phonetics_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/phonetics_service.py)<br/>[`backend/services/image_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/image_service.py) | Router chuyển mạch LLM; Cost Guard kiểm soát token; Cách ly delimiters chống Prompt Injection; Tạo phiên âm IPA bằng CMUdict in-memory |

#### 3. Danh sách Endpoints thực tế
- `POST /api/ai/enrich`: Sinh định nghĩa và câu ví dụ song ngữ cho danh sách từ vựng.
- `POST /api/ai/suggest`: Gợi ý danh sách các từ vựng liên quan theo chủ đề.
- `POST /api/ai/sense-examples`: Sinh câu ví dụ chuẩn theo ngữ nghĩa cụ thể của từ.
- `POST /api/ai/translate-example`: Dịch câu ví dụ sang tiếng Việt.
- `POST /api/phonetics/batch`: Tra cứu phiên âm IPA hàng loạt cho danh sách từ vựng.
- `GET /api/phonetics?word=...`: Tra cứu IPA cho một từ đơn lẻ.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Bấm nút AI sinh ví dụ thì spinner quay mãi rồi báo lỗi 500 hoặc nội dung rỗng.
  * *Bản chất*: LLM trả về markdown bọc trong \`\`\`json\`\`\` khiến parser bị crash, hoặc API Key bị hết hạn/rate limit.
  * *Soi ngay*: `backend/services/ai_service.py` (hàm bóc tách regex JSON an toàn) và `backend/.env`.
* **Triệu chứng 2**: Thẻ hiển thị lỗi ký tự lạ ở phần phiên âm IPA.
  * *Bản chất*: Từ điển CMUdict không có từ đó (từ ghép hoặc từ mới) và hàm fallback chưa xử lý ký tự đặc biệt.
  * *Soi ngay*: `backend/services/phonetics_service.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_ai_and_scraper.py backend/tests/test_llm_router.py backend/tests/test_phonetics.py backend/tests/test_ai_cost_guards.py -v
  ```

---

### 🔔 MODULE 7: Push Notifications, Streaks & Activity Tracking (Thông Báo Nhắc Nhở & Điểm Danh)

#### 1. Mục đích & Phạm vi nghiệp vụ
Duy trì thói quen học tập hàng ngày qua Web Push API VAPID chuẩn; Worker chạy ngầm mỗi 60 giây trong `main.py` (`periodic_due_reminders_worker`) quét học viên có `reminder_time` trùng phút hiện tại và có thẻ tới hạn để bắn thông báo; Chạy webpush bất đồng bộ qua `asyncio.to_thread` để không chặn Event Loop; Tự động dọn rác các subscription chết (`_send_and_prune` dọn 404/410 Gone); Ghi nhận chuỗi ngày học liên tục (`calculateStreak`) và biểu đồ hoạt động 30 ngày (30-day heatmap) theo múi giờ địa phương GMT+7; Lưu vết hoạt động học tập (`UserActivityLog`) phục vụ báo cáo tiến độ.

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/ReminderOnboardingModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/ReminderOnboardingModal.jsx)<br/>[`frontend/src/components/AnalyticsModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AnalyticsModal.jsx) | Modal xin quyền bật thông báo giờ học mỗi ngày; Modal hiển thị biểu đồ thống kê năng suất học tập và heatmap 30 ngày |
| **Frontend Services**| [`frontend/src/services/pushNotification.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/pushNotification.js)<br/>[`frontend/src/services/notificationService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/notificationService.js)<br/>[`frontend/src/services/streakService.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/streakService.js)<br/>[`frontend/src/services/analyticsEngine.js`](file:///Users/nguyenthoai/opencode/test/frontend/src/services/analyticsEngine.js) | Đăng ký Service Worker; Gửi subscription endpoint lên BE; Tính toán chuỗi ngày học (`currentStreak`, `longestStreak`) theo GMT+7; Ghi nhật ký học cục bộ |
| **Backend Router** | [`backend/routes/push_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/push_routes.py)<br/>[`backend/routes/report_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/report_routes.py)<br/>[`backend/routes/sync_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/sync_routes.py) | API push notifications, báo cáo học tập và đồng bộ activity log |
| **Backend Services**| [`backend/services/activity_service.py`](file:///Users/nguyenthoai/opencode/test/backend/services/activity_service.py)<br/>`backend/main.py` (`periodic_due_reminders_worker`) | Quản lý tiến trình gửi push định kỳ (Non-blocking worker trong `asyncio.to_thread`); Dọn rác subscription lỗi; Lưu vết và tổng hợp hoạt động học viên |
| **Database Model** | `PushSubscription`, `UserActivityLog` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | - `PushSubscription`: `id`, `user_id`, `endpoint` (Unique Text), `p256dh`, `auth`, `user_agent`, `created_at`<br/>- `UserActivityLog`: `id`, `user_id`, `activity_date` (`"YYYY-MM-DD"`), `cards_studied`, `reviews_count`, `correct_count`, `incorrect_count`, `study_seconds`, `tts_count`, `ai_count`, `created_at`, `updated_at` |

#### 3. Danh sách Endpoints thực tế
- `GET /api/push/public-key`: Lấy khoá công khai VAPID public key cho trình duyệt tạo subscription.
- `POST /api/push/subscribe`: Lưu thông tin subscription của trình duyệt người học vào bảng `push_subscriptions`.
- `POST /api/push/broadcast`: (Admin) Bắn thông báo đẩy hàng loạt tới toàn bộ người dùng trong hệ thống.
- `POST /api/push/send-due-reminders`: Kích hoạt lượt quét gửi thông báo các từ vựng đến hạn hôm nay.
- `POST /api/push/send-student-reminder`: (Admin) Gửi thông báo nhắc nhở riêng cho 1 học viên cụ thể.
- `POST /api/push/send-broadcast-reminder`: (Admin) Gửi thông báo tới toàn bộ học viên thuộc 1 lớp học.
- `POST /api/sync/activity`: Đồng bộ nhật ký học tập (số thẻ, thời gian học, số lượt phát âm) từ client lên server.
- `GET /api/admin/reports/learning`: (Admin) Xem báo cáo tổng hợp tiến độ học tập theo ngày, tuần, tháng.
- `GET /api/admin/reports/export-csv`: (Admin) Xuất file CSV báo cáo kết quả học tập của học viên.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Học liên tục 3 ngày nhưng chuỗi Streak vẫn bị reset về 0 hoặc 1.
  * *Bản chất*: Lệch múi giờ UTC so với Local Time (GMT+7) khi tính toán khoảng cách giữa `lastStudyDate` và ngày hiện tại.
  * *Soi ngay*: `frontend/src/services/streakService.js` (hàm `calculateStreak`) và `backend/services/activity_service.py`.
* **Triệu chứng 2**: Nhấn "Bật thông báo" nhưng trình duyệt im lặng không có popup hỏi quyền.
  * *Bản chất*: Trang đang chạy trên HTTP không an toàn (Web Push bắt buộc HTTPS hoặc `localhost`), hoặc biến `VAPID_PUBLIC_KEY` trong `backend/.env` chưa được điền.
  * *Soi ngay*: `frontend/src/services/pushNotification.js` và `backend/config.py`.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_push_routes.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_activity_service.py backend/tests/test_activity_sync.py backend/tests/test_report_routes.py -v
  ```

---

### ⚙️ MODULE 8: Administration, System Operations & Feedback (Quản Trị Hệ Thống & Vận Hành)

#### 1. Mục đích & Phạm vi nghiệp vụ
Bảng điều khiển dành riêng cho Quản trị viên (Admin Workspace): Phê duyệt thành viên mới, thu hồi quyền, chuyển đổi vai trò (`toggle-role`), phân bổ học sinh vào lớp học (`class_name`), reset mật khẩu học viên; Cơ chế chống Admin tự hạ quyền hoặc tự xóa chính mình (Self-lockout guard); Giám sát dung lượng đĩa và bộ nhớ cache audio với bộ đệm cache 60 giây (tránh đọc đĩa liên tục); Tiếp nhận và xử lý phản hồi báo lỗi từ người dùng (Feedback & Bug Report) có lọc escape HTML chống Stored XSS; Quản lý hàng đợi tổng hợp âm thanh (Render Farm).

#### 2. Thành phần mã nguồn liên kết
| Tầng (Layer) | File & Đường dẫn | Trách nhiệm thực tế trong code |
| :--- | :--- | :--- |
| **Frontend UI** | [`frontend/src/components/AdminWorkspace.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AdminWorkspace.jsx)<br/>[`frontend/src/components/AdminModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/AdminModal.jsx)<br/>[`frontend/src/components/FeedbackModal.jsx`](file:///Users/nguyenthoai/opencode/test/frontend/src/components/FeedbackModal.jsx) | Giao diện quản trị thành viên, phân lớp, đổi mật khẩu; Quản lý dung lượng đĩa cache; Modal gửi báo cáo lỗi kèm thông tin trình duyệt |
| **Backend Router** | [`backend/routes/auth_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/auth_routes.py) (nhóm admin)<br/>[`backend/routes/feedback_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/feedback_routes.py)<br/>[`backend/routes/admin_disk.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/admin_disk.py)<br/>[`backend/routes/render_routes.py`](file:///Users/nguyenthoai/opencode/test/backend/routes/render_routes.py) | Toàn bộ endpoints phục vụ quản trị và vận hành |
| **Backend Services**| [`backend/services/render_queue.py`](file:///Users/nguyenthoai/opencode/test/backend/services/render_queue.py) | Quản lý tác vụ render ngầm |
| **Database Model** | `Feedback`, `User` trong [`backend/models.py`](file:///Users/nguyenthoai/opencode/test/backend/models.py) | Bảng `feedbacks`: `id`, `user_id`, `feedback_type`, `card_id`, `card_term`, `set_title`, `message`, `context_info` (JSON), `status` (`"open"`\|`"resolved"`), `created_at` |

#### 3. Danh sách Endpoints thực tế
- `GET /api/admin/users`: Lấy danh sách toàn bộ người dùng kèm thông tin lớp, trạng thái duyệt `is_approved`, vai trò `role`.
- `POST /api/admin/users/{user_id}/approve`: Duyệt tài khoản cho phép đăng nhập.
- `POST /api/admin/users/{user_id}/revoke`: Thu hồi quyền truy cập của tài khoản (chặn tự thu hồi chính mình).
- `POST /api/admin/users/{user_id}/toggle-role`: Chuyển đổi giữa quyền `admin` và `user` (chặn tự hạ quyền chính mình).
- `POST /api/admin/users/{user_id}/class`: Phân bổ học viên vào lớp học (`class_name`).
- `POST /api/admin/users/{user_id}/reset-password`: Reset mật khẩu học viên về mật khẩu chỉ định (mặc định "123456").
- `DELETE /api/admin/users/{user_id}`: Xoá vĩnh viễn tài khoản học viên và toàn bộ dữ liệu kèm theo (cascade, chặn tự xoá chính mình).
- `GET /api/admin/class-progress?class_name=...`: Xem tiến độ học tập chi tiết của từng lớp.
- `GET /admin/disk`: Kiểm tra số lượng file MP3 cache, dung lượng byte cache và dung lượng trống của ổ đĩa (Read-only, cache 60s).
- `POST /api/feedback`: Học viên gửi phản hồi góp ý hoặc báo lỗi thẻ (bọc escape HTML).
- `GET /api/admin/feedbacks`: Admin xem danh sách góp ý của học viên.
- `POST /api/admin/feedbacks/{feedback_id}/status`: Đổi trạng thái feedback (`open` $\rightarrow$ `resolved`).
- `DELETE /api/admin/feedbacks/{feedback_id}`: Xóa feedback.

#### 4. Kỹ thuật bắt bệnh & phát hiện lỗi logic (Debug Matrix)
* **Triệu chứng 1**: Đăng nhập bằng tài khoản admin nhưng không thấy nút "Quản trị" hoặc gọi API admin dính 403.
  * *Bản chất*: Giá trị cột `role` của user trong database không phải là chuỗi `"admin"`.
  * *Soi ngay*: Chạy lại hàm `seed_admin_user()` trong `main.py` hoặc kiểm tra database `backend/quizlet.db`.
* **Triệu chứng 2**: Lỡ tay xoá mất file audio trong `cache/audio/`.
  * *Bản chất*: Vi phạm quy tắc 2.5 trong `AGENTS.md` — cache audio là tài sản vĩnh viễn không được xoá (No TTL).
  * *Soi ngay*: Kiểm tra xem có script nào gọi xoá trong thư mục `cache/audio/` hay không.
* **Bộ test kiểm chứng**:
  ```bash
  pytest backend/tests/test_admin_kick.py backend/tests/test_admin_seed.py backend/tests/test_feedback_and_security.py backend/tests/test_security_and_audit.py -v
  ```

---

## 🛠️ 3. Quy Trình 3 Bước Khoanh Vùng Nhanh Khi Gặp Lỗi Bất Kỳ

Mỗi khi hệ thống xuất hiện lỗi (bị đơ, phát âm sai, không lưu được từ, lỗi giao diện...), hãy thực hiện theo đúng 3 bước:

```mermaid
flowchart TD
    Step1["Bước 1: Xác định Triệu chứng & Đối chiếu Module<br/>(Tra cứu Bảng Matrix ở trên để tìm Module tương ứng)"]
    Step2["Bước 2: Phân lập Tầng gây lỗi (FE hay BE?)<br/>(Mở F12 DevTools Network + Terminal Backend)"]
    Step3["Bước 3: Chạy đúng Scoped Test của Module đó<br/>(Chạy lệnh pytest tương ứng, TUYỆT ĐỐI KHÔNG chạy bừa bãi)"]

    Step1 --> Step2 --> Step3
```

1. **Bước 1 — Xác định Module chịu trách nhiệm**:
   - Lỗi âm thanh / giọng đọc / prefetch $\rightarrow$ **Module 4 (Audio & TTS)**.
   - Lỗi cào link / mất bộ từ / tạo thẻ mới / sync $\rightarrow$ **Module 2 (Vocabulary & Scraper)**.
   - Lỗi đăng nhập / quên mật khẩu / duyệt tài khoản $\rightarrow$ **Module 1 (Auth & RBAC)**.
   - Lỗi lật thẻ / vuốt di động / lịch học của lớp $\rightarrow$ **Module 3 (Study & SRS)**.
   - Lỗi game ghép từ / chính tả / trắc nghiệm $\rightarrow$ **Module 5 (Mini-Games)**.
   - Lỗi gợi ý từ / sinh ví dụ AI / phiên âm IPA $\rightarrow$ **Module 6 (AI & Phonetics)**.
   - Lỗi streak / thông báo push / thống kê giờ học $\rightarrow$ **Module 7 (Notification & Streaks)**.
   - Lỗi quản trị thành viên / đổi pass / feedback / disk $\rightarrow$ **Module 8 (Admin & Operations)**.

2. **Bước 2 — Phân lập Frontend hay Backend**:
   - Mở **F12 DevTools $\rightarrow$ Network tab**:
     - Nếu API trả về `4xx` hoặc `5xx` $\rightarrow$ Lỗi nằm ở **Backend Route / Service / Database** của module đó.
     - Nếu API trả về `200 OK` nhưng giao diện không render hoặc crash màn hình trắng $\rightarrow$ Lỗi nằm ở **Frontend Component / Hook** của module đó.
     - Nếu không có request mạng nào được gửi đi $\rightarrow$ Lỗi nằm ở **Event Handler / Form validation** tại UI component.

3. **Bước 3 — Chạy Scoped Test để tái hiện và kiểm chứng**:
   - Tuân thủ nghiêm ngặt quy tắc 2.18 trong `AGENTS.md` (Test kinh tế): Chỉ chạy test của module bị ảnh hưởng, không chạy lại toàn bộ 58 file test để tiết kiệm thời gian và token.
   - Sau khi sửa xong, ghi nhận bài học vào [`LESSONS.md`](file:///Users/nguyenthoai/opencode/test/LESSONS.md).

---

## 📎 4. Bảng Tra Cứu Nhanh File & Test Theo Module

| Module | Files Frontend Trọng Tâm | Files Backend Trọng Tâm | Test Command Trọng Tâm (Chạy Ngay) |
| :--- | :--- | :--- | :--- |
| **M1: Auth** | `AuthModal.jsx`, `services/auth.js` | `auth_routes.py`, `auth.py`, `models.py` (`User`), `email_service.py` | `pytest backend/tests/test_auth_and_db.py backend/tests/test_email_approval_and_password.py backend/tests/test_admin_kick.py -v` |
| **M2: Vocab & Scraper** | `CreateSetModal.jsx`, `ImportModal.jsx`, `FolderModal.jsx`, `TermsList.jsx`, `storage.js`, `syncDiff.js`, `exportFolderEngine.js` | `sync_routes.py`, `import_routes.py`, `quizlet_scraper.py`, `sheet_service.py`, `import_queue.py`, `models.py` (`StudySet`) | `pytest backend/tests/test_sync_delta.py backend/tests/test_sync_delete.py backend/tests/test_import_queue.py backend/tests/test_sheet_importer.py -v` |
| **M3: Study & SRS** | `LearnMode.jsx`, `useStudySession.js`, `srsEngine.js`, `termParser.js`, `TermsList.jsx` | `schedule_routes.py`, `models.py` (`StudySchedule`) | `pytest backend/tests/test_study_schedules.py backend/tests/test_card_front_side_playwright.py -v`<br/>`node --test frontend/tests/test_session_progress.test.js frontend/tests/test_srs_engine.test.js` |
| **M4: Audio & TTS** | `audioEngine.js`, `kokoroClient.js`, `kokoroWorker.js`, `localAudioStorage.js`, `prefetchWords.js`, `HandsFreeAudioModal.jsx` | `tts_routes.py`, `tts_service.py`, `voice_slots.py`, `render_queue.py`, `render_routes.py` | `pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_tts_prefetch_guard.py -v`<br/>`node --test frontend/tests/audioPrefetchManager.test.js frontend/tests/prefetchWords.test.js` |
| **M5: Mini-Games** | `MatchMode.jsx`, `SpellingMode.jsx`, `QuizMode.jsx`, `matchEngine.js`, `spellingEngine.js`, `quizEngine.js` | `models.py` (`StudySet`), Audio endpoints | `node --test frontend/tests/test_match_engine.test.js frontend/tests/test_spelling_engine.test.js`<br/>`pytest backend/tests/test_ui_playwright.py -v` |
| **M6: AI & Phonetics** | `TermAutocompleteInput.jsx`, `dictionaryService.js`, `commonVocab.js` | `ai_routes.py`, `ai_service.py`, `phonetics_service.py`, `llm_router.py` | `pytest backend/tests/test_llm_router.py backend/tests/test_phonetics.py backend/tests/test_ai_cost_guards.py -v` |
| **M7: Push & Streaks** | `pushNotification.js`, `streakService.js`, `AnalyticsModal.jsx` | `push_routes.py`, `activity_service.py`, `report_routes.py`, `models.py` (`UserActivityLog`) | `pytest backend/tests/test_push_routes.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_activity_service.py -v` |
| **M8: Admin & Ops** | `AdminWorkspace.jsx`, `FeedbackModal.jsx`, `AdminModal.jsx` | `auth_routes.py` (admin), `admin_disk.py`, `feedback_routes.py`, `render_routes.py` | `pytest backend/tests/test_admin_seed.py backend/tests/test_admin_kick.py backend/tests/test_feedback_and_security.py -v` |

---

## 🤖 5. Khung Prompt Chuẩn Cho AI Agent Quét Toàn Diện Hệ Thống (Agent Audit Prompt Template)

Copy prompt dưới đây gửi cho Agent (Antigravity hoặc OpenCode) mỗi khi cần rà soát toàn bộ dự án để phát hiện lỗi logic, lệch contract hoặc nguy cơ tiềm ẩn:

```markdown
Bạn là Senior Lead Engineer & QA Auditor của dự án QuizFast. Hãy tiến hành quét toàn bộ hệ thống (Toàn bộ 8 Modules trong MODULES.md) để bắt lỗi, phát hiện sai lệch giữa Frontend và Backend, và kiểm tra tính toàn vẹn của mã nguồn.

### YÊU CẦU QUÉT THEO 5 BƯỚC:

1. **Kiểm tra Đối chiếu Hợp đồng API (API Contract Alignment)**:
   - Đọc các hàm gọi API trong `frontend/src/services/api.js`, `frontend/src/services/auth.js`, và các Component.
   - Đối chiếu với các Router trong `backend/routes/` (`auth_routes.py`, `sync_routes.py`, `tts_routes.py`, `schedule_routes.py`, `push_routes.py`, `ai_routes.py`, `import_routes.py`, `feedback_routes.py`, `report_routes.py`, `admin_disk.py`, `render_routes.py`).
   - Phát hiện các endpoint bị lệch URL, sai HTTP Method, thiếu/thừa tham số query hoặc payload body không khớp với Pydantic schema.

2. **Kiểm tra Mô hình Dữ liệu & Database Parity**:
   - Soi kỹ `backend/models.py` đối chiếu với cách Frontend và Backend query/insert:
     - `User`: Có dùng nhầm `email`, `status`, `classroom_id` không? (Thực tế là `is_approved`, `class_name`, `reminder_time`).
     - `StudySet` & `Folder`: Khóa chính là Composite PK `(id, user_id)`, `cards` và `set_ids` là JSON text. Đã xử lý `json.loads` / `json.dumps` an toàn chưa?
     - `AudioCache` & `RenderJob`: Key cache MD5 có đồng nhất giữa TTS Service và Render Queue không?

3. **Kiểm tra Tuân thủ Quy tắc Trọng yếu trong AGENTS.md**:
   - Quy tắc 2.2: Text gửi lên `/api/tts` và `prefetch` đã được làm sạch qua `cleanTextForTTS` chưa? (Tuyệt đối không để sót tag POS `(v)`, `(n)`).
   - Quy tắc 2.5: Tuyệt đối không có lệnh xoá đĩa nào can thiệp vào `cache/audio/` (No TTL).
   - Quy tắc 2.7 & 2.8: Thẻ Flashcard trên mobile có bị tràn layout hoặc thiếu `stopPropagation()` ở các nút con không?
   - Quy tắc 2.9: Form tạo set mới có giữ nguyên tắc 1 thẻ khởi tạo tự động bung rộng không?

4. **Kiểm tra Tính toàn vẹn Mã nguồn (Syntax & Import Integrity)**:
   - Kiểm tra các import trong frontend: Có file nào import hàm không tồn tại hoặc component bị xoá không?
   - Kiểm tra import backend: Có router hoặc service nào bị circular import hoặc thiếu dependency không?

5. **Chạy Scoped Tests & Báo cáo Tổng kết**:
   - Chạy các test quan trọng đại diện cho từng module bị nghi ngờ.
   - Lập danh sách kết quả gồm 3 mục rõ ràng:
     - 🔴 **LỖI NGHIÊM TRỌNG (Critical / Bugs)**: Cần sửa ngay kèm file và dòng code.
     - 🟡 **LỆCH QUY CHUẨN (Contract / Inconsistencies)**: Các điểm code không nhất quán.
     - 🟢 **KẾT LUẬN & ĐỀ XUẤT SỬA ĐỔI**: Các hành động cụ thể để khắc phục dứt điểm.
```

---

## 🎯 6. Bộ Prompt Test & Debug Chuyên Biệt Cho Từng Module (M1 → M8)

Dưới đây là các prompt được tối ưu hóa riêng cho từng module theo nguyên tắc **Scoped Test & Ponytail Hygiene (Quy tắc 2.18 trong AGENTS.md)**: Chỉ khoanh vùng kiểm tra đúng các file và test suite của module đó, không quét lan man làm loãng context của Agent.

---

### 🌟 6.0. Khung Template Vạn Năng (Dùng Tùy Biến Cho Bất Kỳ Module Nào)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách Module **[MÃ MODULE: TÊN MODULE]** của QuizFast theo tài liệu MODULES.md.
Nhiệm vụ: Tập trung kiểm tra, debug và xác thực ĐỘC LẬP module này. Không can thiệp sang các module khác.

### 1. PHẠM VI MÃ NGUỒN CẦN SOI:
- Frontend: [Danh sách file FE của module]
- Backend: [Danh sách router, service, model của module]
- Endpoint API liên quan: [Danh sách endpoint của module]

### 2. CHECKLIST KIỂM TRA LOGIC & HỢP ĐỒNG API:
- [ ] Tham số Request/Response giữa Frontend và Backend có khớp 100% Pydantic schema không?
- [ ] Dữ liệu lưu trữ (State/LocalStorage/DB) có đúng kiểu và schema không?
- [ ] Xử lý lỗi biên (Edge Cases: mạng rỗng, ký tự đặc biệt, token hết hạn, 403, 404, 429) có mượt mà không?
- [ ] Tuân thủ các quy tắc cấm kỵ tương ứng trong AGENTS.md.

### 3. LỆNH TEST XÁC THỰC (BẮT BUỘC CHẠY & BÁO CÁO KẾT QUẢ):
`./backend/venv/bin/pytest [Đường dẫn file test của module] -v`

### 4. ĐẦU RA YÊU CẦU:
1. Trạng thái: [PASSED / FAILED / WARNING] kèm trích dẫn output test thực tế.
2. Danh sách lỗi phát hiện (nếu có): Vị trí file, dòng code, nguyên nhân gốc rễ.
3. Giải pháp sửa đổi tối giản (Ponytail: sửa đúng điểm nghẽn, không sinh code thừa).
```

---

### 🔐 6.1. Prompt Test & Debug MODULE 1 (Auth, User RBAC & Email Link)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 1: Authentication & User Profile** của QuizFast. Hãy rà soát và debug toàn bộ module này theo thông tin chuẩn tại MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/AuthModal.jsx`, `frontend/src/services/auth.js`
- Backend: `backend/routes/auth_routes.py`, `backend/auth.py`, `backend/models.py` (model `User`), `backend/services/email_service.py`
- Endpoints: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `GET /api/auth/approval-status`, `PUT /api/auth/reminder-time`, `POST /api/auth/forgot-password`, `GET /api/admin/approve-by-token`

### CHECKLIST TRỌNG TÂM:
1. **Schema Parity**: Model `User` tuyệt đối KHÔNG chứa cột `email`, `status`, `classroom_id`. Đảm bảo code chỉ dùng `is_approved` (Boolean), `class_name` (String), `reminder_time` (String), `full_name`, `username`.
2. **Luồng Xét Duyệt & Đăng Nhập**: User đăng ký mới mặc định `is_approved = False`. Khi login phải chặn đúng mã 403. Email thông báo duyệt phải gửi đến email của Admin qua `email_service.py` kèm link `approve-by-token`.
3. **Session State**: Đảm bảo `authHeaders()` đính kèm đúng `Bearer <token>` từ `localStorage.getItem('quizfast_token_v1')`. Kiểm tra `sessionStorage` cho pending user banner.
4. **Rate Limit**: Kiểm tra decorator `@rate_limit` trên `/api/auth/register` (tối đa 5 req/phút).

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_auth_and_db.py backend/tests/test_email_approval_and_password.py backend/tests/test_email_notification.py -v
```
Hãy chạy test, trích dẫn kết quả và báo cáo mọi lỗi tìm thấy kèm giải pháp sửa ngắn gọn nhất.
```

---

### 📚 6.2. Prompt Test & Debug MODULE 2 (Vocabulary Sets, Scraper & Cloud Sync)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 2: Vocabulary Sets & Scraper Pipeline** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/CreateSetModal.jsx`, `ImportModal.jsx`, `TermsList.jsx`, `services/storage.js`, `services/syncDiff.js`, `services/importParser.js`
- Backend: `backend/routes/sync_routes.py`, `backend/routes/import_routes.py`, `backend/services/quizlet_scraper.py`, `backend/services/import_queue.py`, `backend/models.py` (`StudySet`, `Folder`, `QuizletCache`)
- Endpoints: `GET /api/sync/data`, `POST /api/sync/delta`, `POST /api/scrape-quizlet`, `POST /api/import-quizlet/enqueue`, `GET /api/import-quizlet/status/{job_id}`, `POST /api/parse-google-sheet`

### CHECKLIST TRỌNG TÂM:
1. **Composite PK & JSON Cards**: `StudySet` và `Folder` có khóa chính là `(id, user_id)`. `cards` và `set_ids` là chuỗi JSON. Kiểm tra hàm parse `json.loads` có bọc fallback an toàn không.
2. **Cloud Delta Sync**: Kiểm tra hàm `buildSyncDelta` trong `syncDiff.js`. Đảm bảo khi xoá set hoặc folder, danh sách `deleted_set_ids` và `deleted_folder_ids` được gửi lên server qua `POST /api/sync/delta` để không bị hồi sinh dữ liệu cũ.
3. **Quizlet Scraper & Anti-Bot**: Kiểm tra `quizlet_scraper.py` cơ chế fallback sang Playwright Chromium headless với cờ anti-detection (`--disable-blink-features=AutomationControlled`). Bóc tách thẻ `<script id="__NEXT_DATA__">` không query DOM selector cũ.
4. **Auto-Expanding Form (Quy tắc 2.9)**: Form tạo bộ thẻ mới chỉ khởi tạo đúng 1 thẻ duy nhất (`ensureTrailingEmptyCard`), không tạo sẵn 3-5 thẻ rỗng làm tràn màn hình mobile.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_sync_delta.py backend/tests/test_sync_delete.py backend/tests/test_sync_non_destructive.py backend/tests/test_ai_and_scraper.py backend/tests/test_import_queue.py -v
```
Chạy test, báo cáo kết quả và chỉ ra các rủi ro đồng bộ dữ liệu nếu có.
```

---

### 🧠 6.3. Prompt Test & Debug MODULE 3 (Study Engine & Spaced Repetition SRS)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 3: Study Engine & Spaced Repetition** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/LearnMode.jsx`, `ModeNavigation.jsx`, `DailyDueGreetingModal.jsx`, `hooks/useStudySession.js`, `services/srsEngine.js`, `services/termParser.js`
- Backend: `backend/routes/schedule_routes.py`, `backend/models.py` (`StudySchedule`)
- Endpoints: `GET /api/schedules/today`, `GET /api/admin/schedules`, `POST /api/admin/schedules`

### CHECKLIST TRỌNG TÂM:
1. **Mobile Swipe & Viewport Containment (Quy tắc 2.7)**: Kiểm tra animation vuốt thẻ trên mobile trong `LearnMode.jsx`: Dùng đơn vị tương đối `%` (`105%`), tuyệt đối KHÔNG dùng `120vw`; Kiểm tra listener `touchmove` non-passive có gọi `e.preventDefault()` để khoá cuộn dọc ngoài ý muốn không.
2. **Event Propagation (Quy tắc 2.8)**: Mọi nút bấm con bên trong thẻ (nút loa, nút gắn sao, Quick Edit, tạo IPA) BẮT BUỘC chặn cả click lẫn touch: `onClick={(e) => { e.stopPropagation(); ... }}` và `onTouchStart={(e) => e.stopPropagation()}`.
3. **SRS Queue & SM-2 Logic (Quy tắc 2.14)**: Khi chọn "Chưa thuộc", thẻ được đưa lùi lại 2-10 vị trí trong hàng đợi phiên học mà KHÔNG bị phạt hạ cấp độ SRS ngay. Nút `[ 🔥 Ôn hôm nay ]` lọc đúng thẻ đến hạn theo `srsEngine.getDueCards()`.
4. **Confetti Optimization**: Hiệu ứng pháo hoa hoàn thành phiên học phải giữ `ticks: 60, particleCount: 80` (thời lượng $\le$ 1 giây), không che màn hình hoặc gây giật lag.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_study_schedules.py backend/tests/test_card_front_side_playwright.py backend/tests/test_learn_mode_ipa_sync.py backend/tests/test_edit_card_flow.py -v
```
Chạy test và thẩm tra tính mượt mà của cử chỉ thẻ.
```

---

### 🔊 6.4. Prompt Test & Debug MODULE 4 (Audio Engine & Multi-Tier TTS)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 4: Audio Engine & Multi-Tier TTS** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/services/audioEngine.js`, `kokoroClient.js`, `kokoroWorker.js`, `localAudioStorage.js`, `prefetchWords.js`, `HandsFreeAudioModal.jsx`
- Backend: `backend/routes/tts_routes.py`, `backend/routes/render_routes.py`, `backend/services/tts_service.py`, `backend/services/voice_slots.py`, `backend/services/render_queue.py`, `backend/services/audio_serve.py`
- Endpoints: `POST /api/tts`, `POST /api/tts/prefetch`, `POST /api/render/enqueue`, `GET /api/render/pending`, `POST /api/render/upload`
- Storage: Disk `cache/audio/<md5>.mp3` (No TTL), SQLite table `AudioCache`, SQLite table `RenderJob`

### CHECKLIST TRỌNG TÂM:
1. **Làm Sạch Ký Hiệu Loại Từ (Quy tắc 2.2)**: Text gửi lên `/api/tts` và `/api/tts/prefetch` BẮT BUỘC đi qua `cleanTextForTTS(text)` trong `termParser.js` để triệt tiêu các tag `(v)`, `(n)`, `(adj)`, `(adv)` và dấu ngoặc. Giọng đọc không được phát thành "open parenthesis".
2. **Key Equality Parity**: Text tạo cache key ở prefetch và text khi bấm nghe phát loa PHẢI trùng khớp 100% (triệt tiêu control char và khoảng trắng thừa) để đảm bảo prefetch trúng cache 100%.
3. **Danh Mục Giọng Đọc Canonical**: Kiểm tra `voice_slots.py`: Chỉ dùng 3 giọng Local (`local-nu-anh-nhe` mặc định, `local-nu-my-tre`, `local-nam-my-teen`) + 1 giọng Azure Fallback (`en-GB-SoniaNeural`).
4. **Cache Vĩnh Viễn & Atomic Write (Quy tắc 2.5)**: Tuyệt đối KHÔNG có lệnh xoá đĩa nào can thiệp vào `cache/audio/`. Mọi file audio ghi đĩa phải qua `atomic_write_bytes` (`.tmp` $\rightarrow$ `.mp3`).
5. **Rate Limiting**: Kiểm tra quota 45 wpm cho user, 10 wpm cho khách tại `check_tts_rate_limit`.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_tts_prefetch_guard.py backend/tests/test_voice_slots.py backend/tests/test_render_farm.py -v
```
Chạy test và xác nhận hệ thống âm thanh hoạt động không lỗi.
```

---

### 🎮 6.5. Prompt Test & Debug MODULE 5 (Interactive Learning Mini-Games)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 5: Mini-Games (Match, Spelling, Quiz)** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/MatchMode.jsx`, `SpellingMode.jsx`, `QuizMode.jsx`, `services/matchEngine.js`, `services/spellingEngine.js`, `services/quizEngine.js`
- Dữ liệu đầu vào: Thẻ từ vựng từ `storage.js` (`StudySet.cards`), `recentLearnedCards`
- Âm thanh: Kết nối qua `audioEngine.js`

### CHECKLIST TRỌNG TÂM:
1. **Deck Selector Trong Lobby**: Cho phép học sinh linh hoạt chọn: Bộ hiện tại, Các từ vừa học gần nhất (`recentLearnedCards`), hoặc Toàn bộ thư mục (Quy tắc 2.14).
2. **Match Engine**: Ma trận thẻ 6 cặp (12 ô) xáo trộn ngẫu nhiên; So sánh ô chọn theo ID hoặc text đã `.trim()`; Hiệu ứng rung đỏ khi chọn sai và cộng 1 giây phạt vào timer.
3. **Spelling Engine**: So khớp đáp án không phân biệt hoa thường (`.trim().toLowerCase()`); Bóc tách dấu câu bao quanh từ để học sinh không bị trừ điểm oan.
4. **Quiz Engine**: Thuật toán sinh 3 phương án nhiễu (distractors) logic từ các thẻ khác trong cùng bộ từ; Không sinh trùng đáp án đúng.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_ui_playwright.py -v
```
Kiểm tra luồng chơi game và logic chấm điểm đáp án.
```

---

### 🤖 6.6. Prompt Test & Debug MODULE 6 (AI Enrich & Linguistic Phonetics)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 6: AI Generation & Phonetics** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/TermAutocompleteInput.jsx`, `services/dictionaryService.js`, `services/commonVocab.js`, `services/wiktionaryService.js`
- Backend: `backend/routes/ai_routes.py`, `backend/routes/import_routes.py`, `backend/services/ai_service.py`, `backend/services/llm_router.py`, `backend/services/phonetics_service.py`
- Endpoints: `POST /api/ai/enrich`, `POST /api/ai/suggest`, `POST /api/ai/sense-examples`, `POST /api/ai/translate-example`, `POST /api/phonetics/batch`, `GET /api/phonetics`

### CHECKLIST TRỌNG TÂM:
1. **Cost Guard & Token Economy**: `llm_router.py` kiểm soát quota và chuyển mạch linh hoạt giữa các provider (OpenCode Zen $\rightarrow$ Groq $\rightarrow$ OpenAI).
2. **JSON Parsing Resilience**: Prompt AI yêu cầu JSON format nghiêm ngặt; `ai_service.py` phải có regex bóc tách JSON an toàn khi LLM trả về markdown code fence \`\`\`json.
3. **Phonetics CMUdict**: `phonetics_service.py` tra bảng phát âm CMUdict chuẩn; Có xử lý fallback cho từ ghép hoặc từ chưa có trong từ điển, không để sinh ký tự lạ trên giao diện.
4. **Offline Dictionary**: Kiểm tra `commonVocab.js` chứa hơn 3000 từ vựng offline hỗ trợ gợi ý autocomplete dưới 5ms không tốn request mạng.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_llm_router.py backend/tests/test_phonetics.py backend/tests/test_ai_cost_guards.py backend/tests/test_chinese_filter.py -v
```
Chạy test và xác nhận bộ định tuyến AI không bị treo khi gặp phản hồi bất thường.
```

---

### 🔔 6.7. Prompt Test & Debug MODULE 7 (Push Notifications, Streaks & Activity)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 7: Notifications & Daily Streaks** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/ReminderOnboardingModal.jsx`, `AnalyticsModal.jsx`, `services/pushNotification.js`, `services/streakService.js`, `services/analyticsEngine.js`
- Backend: `backend/routes/push_routes.py`, `backend/routes/report_routes.py`, `backend/routes/sync_routes.py`, `backend/services/activity_service.py`, `backend/main.py`
- Endpoints: `GET /api/push/public-key`, `POST /api/push/subscribe`, `POST /api/push/send-due-reminders`, `POST /api/sync/activity`, `GET /api/admin/reports/learning`
- Models: `PushSubscription`, `UserActivityLog`

### CHECKLIST TRỌNG TÂM:
1. **VAPID Keys & Browser Support**: Kiểm tra `GET /api/push/public-key` trả về key hợp lệ; Service Worker xử lý sự kiện push khi tab đóng.
2. **Non-blocking Cron Worker**: Worker quét nhắc học 60s một lần trong `backend/main.py` (`periodic_due_reminders_worker`) BẮT BUỘC bọc trong `asyncio.to_thread(_due_reminder_tick_sync)` để không chặn Event Loop chính của FastAPI.
3. **Timezone GMT+7 Calculation**: Thuật toán `calculateStreak` trong `streakService.js` và `activity_service.py` tính toán chuẩn theo ngày địa phương (GMT+7), không bị lệch do UTC làm đứt chuỗi ngày học của học sinh.
4. **UserActivityLog Parity**: Kiểm tra bảng `user_activity_logs` lưu đúng `cards_studied`, `study_seconds`, `tts_count`.

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_push_routes.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_activity_service.py backend/tests/test_activity_sync.py backend/tests/test_report_routes.py -v
```
Chạy test và kiểm tra worker gửi thông báo chạy ổn định.
```

---

### ⚙️ 6.8. Prompt Test & Debug MODULE 8 (Administration, Operations & Feedback)

```markdown
Bạn là Chuyên gia Kỹ thuật phụ trách **MODULE 8: Administration & Operations** của QuizFast theo MODULES.md.

### PHẠM VI KIỂM TRA:
- Frontend: `frontend/src/components/AdminWorkspace.jsx`, `AdminModal.jsx`, `FeedbackModal.jsx`
- Backend: `backend/routes/auth_routes.py` (nhóm admin), `backend/routes/feedback_routes.py`, `backend/routes/admin_disk.py`, `backend/routes/render_routes.py`
- Endpoints: `GET /api/admin/users`, `POST /api/admin/users/{id}/approve`, `POST /api/admin/users/{id}/class`, `POST /api/admin/users/{id}/reset-password`, `DELETE /api/admin/users/{id}`, `GET /admin/disk`, `POST /api/feedback`, `GET /api/admin/feedbacks`
- Models: `Feedback`, `User`

### CHECKLIST TRỌNG TÂM:
1. **RBAC Security Gate**: Mọi endpoint admin BẮT BUỘC qua dependency `get_admin_user`. Nếu `currentUser.role !== 'admin'` phải trả về đúng mã 403 Forbidden.
2. **User Management**: Các thao tác duyệt (`approve`), thu hồi (`revoke`), đổi quyền (`toggle-role`), phân lớp (`class`), reset password (mặc định về `"123456"`) và xoá tài khoản (`delete` cascade) phải cập nhật DB chuẩn xác.
3. **Disk Usage (Read-only)**: Endpoint `GET /admin/disk` chỉ đọc dung lượng cache và dung lượng trống ổ cứng, tuyệt đối không chứa hành động xoá file.
4. **Feedback Pipeline**: Học viên gửi feedback (góp ý/báo lỗi) kèm metadata trình duyệt lưu vào bảng `feedbacks`; Admin có thể xem và cập nhật status (`open` $\rightarrow$ `resolved`).

### LỆNH TEST XÁC THỰC:
```bash
./backend/venv/bin/pytest backend/tests/test_admin_seed.py backend/tests/test_admin_kick.py backend/tests/test_feedback_and_security.py backend/tests/test_security_and_audit.py -v
```
Chạy test và thẩm tra tính bảo mật của toàn bộ các API quản trị.
```

