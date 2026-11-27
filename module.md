# MODULE.md — Kho Prompt Review Code Mù & Bản Đồ Kiến Trúc Phân Hệ QuizFast

> [!NOTE] Canonical architecture map is [`MODULES.md`](./MODULES.md); this file (`module.md`) is specifically for isolated blind-review prompts.
> **Tài liệu Single Source of Truth phục vụ Cơ Chế Review Code Mù (Isolated Blind Review) cho AI Agents & Senior Engineers.**  
> Hướng dẫn bất kỳ Reviewer/Agent nào tiến hành thẩm định mã nguồn độc lập theo từng phân hệ, **TUYỆT ĐỐI KHÔNG chạm vào các file logic tổng (`App.jsx`, `main.py`, `database.py`, `models.py`)**, từ đó bóc trần cảm nhận chân thực về:
> 1. 🧠 **Độ khó khi sử dụng (Developer Experience & Usability)**: Dev khác vào dùng API/Hook/Component này có dễ nhầm, ức chế, hay bị bẫy logic không?
> 2. 🧩 **Kẽ hở Logic cho Dev (Dev Traps & Edge-Case Bugs)**: Bất đồng bộ, race condition, stale state, unhandled exception, rò rỉ ranh giới module.
> 3. 🥷 **Kẽ hở Bảo mật cho Hacker (Security Vulnerabilities & Exploits)**: IDOR, bypass quyền, injection, cạn kiệt hạn ngạch (quota draining), làm sập service.
> 4. ⚠️ **Hiểm họa Tiềm ẩn Nên Fix Ngay (Latent Hazards & Timebombs)**: Rò rỉ bộ nhớ, nghẽn luồng FastAPI, ghi đè file không nguyên tử, cache poisoning.

---

## 🗺️ 1. Bản Đồ 8 Phân Hệ Chức Năng (System Architecture & Module Map)

Dự án **QuizFast (FastLearning)** được tổ chức thành 8 phân hệ độc lập. Mỗi phân hệ sở hữu phạm vi trách nhiệm rõ ràng, giao tiếp với nhau qua API endpoints và interface hợp đồng xác định:

```mermaid
graph TD
    User([Người dùng / Học viên / Admin]) --> FE_App[Frontend React 18: App.jsx]

    subgraph Core_Modules [8 Phân Hệ Kiến Trúc QuizFast]
        M1["🔐 M1: Auth & User RBAC<br/>(JWT, Xét duyệt TV, Phân lớp, Token Revocation, Email Magic Link)"]
        M2["📚 M2: Vocabulary & Scraper Pipeline<br/>(Folder-First, Composite PK, Tombstone Delta Sync, Quizlet/Sheet Scraper)"]
        M3["🧠 M3: Study Engine & SRS<br/>(Thẻ 3D Flip, Two-Flag Retry Cap, IPU Spaced Repetition, Touch Gesture, GMT+7)"]
        M4["🔊 M4: Audio Engine & Multi-Tier TTS<br/>(Kokoro ONNX 290MB Q4 Primary, Word-Example Pairs, Azure Fallback, Prefetch Rate Limit, Eviction)"]
        M5["🎮 M5: Interactive Mini-Games<br/>(Ghép thẻ Match Dedup, Chính tả Spelling chuẩn hoá dấu câu, Trắc nghiệm Quiz Min-4 Thẻ)"]
        M6["🤖 M6: AI Generation & Phonetics<br/>(LLM Router Cost Guard, Markdown-Resistant JSON Parse, Prompt Injection Delimiters, CMUdict Cache)"]
        M7["🔔 M7: Notification & Streaks<br/>(Web Push VAPID, Non-blocking Worker 60s, GMT+7 Streaks & 30-Day Heatmap, Dead Sub Prune)"]
        M8["⚙️ M8: Admin & Operations<br/>(Workspace, Quản trị user chống self-demote, Feedback Stored XSS Escaping, Giám sát ổ đĩa 60s Cache)"]
    end

    FE_App --> M1 & M2 & M3 & M4 & M5 & M6 & M7 & M8
    M3 -->|Phát âm thẻ| M4
    M3 -->|Lưu tiến độ| M2
    M5 -->|Dùng từ & âm thanh| M2 & M4
    M6 -->|Sinh thẻ & IPA| M2
    M7 -->|Báo cáo tiến độ| M3
    M8 -->|Phê duyệt & Phân quyền| M1
```

---

## 🛡️ 2. Quy Chuẩn Review Code Mù (The Blind Review Doctrine)

### 2.1. Bản chất của "Review Code Mù"
- **Không đọc file tổng**: Reviewer/Agent **CẤM** mở các file "nhạc trưởng" như `App.jsx`, `main.py`, `database.py`, `config.py` hay toàn bộ `models.py`.
- **Cô lập ranh giới (Strict Boundary Isolation)**: Chỉ được nạp đúng danh sách **Files Cho Phép Xem** của riêng module đó.
- **Phỏng đoán & Bắt mạch Interface**: Từ góc nhìn mù mờ, Agent phải tự suy luận:
  - *Nếu tôi là một lập trình viên mới vào team và phải sử dụng module này, tôi có thể dùng sai ở đâu?*
  - *Nếu tôi là một hacker có quyền gửi payload bất kỳ vào module này, tôi có thể phá vỡ nó như thế nào?*
  - *Module này có giả định ngây thơ nào về các module khác mà thực tế có thể không đúng không?*

### 2.2. Bốn Chiều Cảm Nhận Chân Thực Cần Đào Sâu
Khi tiến hành review, Agent **BẮT BUỘC** phải đưa ra nhận xét trung thực, sắc sảo (cấm khen ngợi sáo rỗng) theo 4 chiều:
1. 🧠 **Cảm nhận DX & Usability (Có khó dùng không?)**:
   - Tên hàm, tham số, cấu trúc object trả về có trực quan hay rối rắm?
   - Có đòi hỏi dev phải gọi các hàm theo một thứ tự ngầm bí mật không có trong tài liệu không (Temporal Coupling)?
   - Có ném lỗi (throw error / raise exception) tường minh không, hay nuốt lỗi im lặng (`catch (_) {}`) làm dev debug mù mắt?
2. 🧩 **Kẽ hở Logic cho Dev (Cạm bẫy tiềm tàng)**:
   - Bất đồng bộ: Promise không bắt lỗi (`unhandled rejection`), race condition khi người dùng thao tác nhanh.
   - Quản lý State: State cục bộ bị lệch với Storage hoặc Server; React stale closures; biến mutable bị sửa trực tiếp.
   - Biên giới dữ liệu: Mảng rỗng `[]`, giá trị `null`/`undefined`, chuỗi toàn khoảng trắng, ký tự unicode đặc biệt.
3. 🥷 **Kẽ hở Bảo mật cho Hacker (Lỗ hổng tấn công)**:
   - Kiểm soát truy cập: IDOR (sửa/xóa tài nguyên của người khác), bypass xác thực, leo thang đặc quyền.
   - Injection: SQL Injection, SSML Injection (làm hao tiền Azure TTS), Prompt Injection (lừa LLM), XSS trong UI.
   - Tấn công Từ chối Dịch vụ (DoS/DDoS) & Cạn kiệt Tài nguyên: Gửi batch 10,000 phần tử, bypass rate limit bằng header giả, spam API tốn phí.
4. ⚠️ **Hiểm họa Tiềm ẩn Nên Fix Ngay (Latent Hazards / Timebombs)**:
   - Rò rỉ tài nguyên: Event listener không gỡ khi unmount, Web Audio Context không đóng, timer chạy ngầm vô hạn.
   - Nghẽn luồng Backend: Hàm synchronous I/O chạy trực tiếp trong `async def` của FastAPI làm tê liệt toàn bộ API.
   - Thất thoát dữ liệu: Ghi file không nguyên tử (non-atomic write) gây file rỗng/hỏng khi đứt mạng hoặc sập nguồn.

---

## 📋 3. Bảng Phân Quyền Files Mù (Allowed vs Forbidden Scope Matrix)

| Module | Files CHO PHÉP Xem (Allowed Scope) | Files CẤM TUYỆT ĐỐI (Forbidden Scope) | Trọng Tâm Bắt Mạch |
| :--- | :--- | :--- | :--- |
| **M1: Auth & User** | `AuthModal.jsx`, `services/auth.js`, `routes/auth_routes.py` (chỉ hàm auth), `auth.py`, `services/email_service.py` | `App.jsx`, `main.py`, `database.py`, `models.py`, `routes/sync_routes.py` | JWT secret, Token Revocation, Dict payload in JWT, Brute-force, Replay token duyệt email, Admin self-demote guard, Rate limits. |
| **M2: Vocab & Scraper** | `CreateSetModal.jsx`, `ImportModal.jsx`, `FolderModal.jsx`, `TermsList.jsx`, `services/storage.js`, `services/syncDiff.js`, `services/importParser.js`, `services/exportFolderEngine.js`, `routes/sync_routes.py`, `routes/import_routes.py`, `services/quizlet_scraper.py`, `services/import_queue.py`, `services/sheet_service.py` | `App.jsx`, `main.py`, `database.py`, `models.py`, `auth.py` | Folder-First (no orphan sets, safe delete & undo), IDOR Composite PK `(id, user_id)`, Tombstone chống hồi sinh set qua Delta Sync, SSRF host guard trong sheet importer, Zombie Playwright process, JSON bombs. |
| **M3: Study & SRS** | `LearnMode.jsx`, `ModeNavigation.jsx`, `DailyDueGreetingModal.jsx`, `TermsList.jsx`, `hooks/useStudySession.js`, `services/srsEngine.js`, `services/termParser.js`, `routes/schedule_routes.py` | `App.jsx`, `main.py`, `routes/auth_routes.py`, `services/audioEngine.js` | Relearning retry cap (<= 5 chống vòng lặp vô tận), Lệch múi giờ UTC vs GMT+7 `todayVN`, Default masteryFlags on restore, Tràn canvas di động, Zombie touchmove unbind, Event bubbling lật thẻ (`e.stopPropagation()` & `onTouchStart`), Card POS & Quick pills. |
| **M4: Audio & TTS** | `HandsFreeAudioModal.jsx`, `audioEngine.js`, `kokoroClient.js`, `kokoroWorker.js`, `localAudioStorage.js`, `prefetchWords.js`, `lruCache.js`, `routes/tts_routes.py`, `routes/render_routes.py`, `services/tts_service.py`, `services/voice_slots.py`, `services/render_queue.py` | `App.jsx`, `main.py`, `routes/auth_routes.py`, `database.py` | On-device Kokoro 290MB Q4 Primary, Word-Example Pairs priority, Rate limit prefetch cho mọi caller, Disk cache eviction, Voice slot validation (`LOCAL_VOICES`), SSML Injection, Giới hạn AudioContext Safari, Ghi đĩa atomic. |
| **M5: Mini-Games** | `MatchMode.jsx`, `SpellingMode.jsx`, `QuizMode.jsx`, `services/matchEngine.js`, `services/spellingEngine.js`, `services/quizEngine.js` | `App.jsx`, `main.py`, `routes/sync_routes.py`, `routes/auth_routes.py` | Deduplicate card IDs trong `generateMatchTiles`, Guard bắt buộc >= 4 thẻ (chống treo vòng lặp vô tận), So khớp chính tả chuẩn hóa dấu câu/dấu nháy, Dọn sạch timer interval on unmount. |
| **M6: AI & Phonetics** | `TermAutocompleteInput.jsx`, `services/dictionaryService.js`, `services/wiktionaryService.js`, `services/commonVocab.js`, `services/exampleMatcher.js`, `routes/ai_routes.py`, `services/ai_service.py`, `services/llm_router.py`, `services/phonetics_service.py`, `services/image_service.py` | `App.jsx`, `main.py`, `routes/auth_routes.py`, `models.py` | Prompt Injection (cách ly data delimiters & cap độ dài), Cạn kiệt ngân sách AI (Cost Guards), Bóc tách JSON chống markdown code fence, Nạp CMUdict 1 lần vào bộ nhớ, Lọc ký tự lạ/ảnh. |
| **M7: Push & Streaks** | `ReminderOnboardingModal.jsx`, `AnalyticsModal.jsx`, `services/pushNotification.js`, `services/notificationService.js`, `services/streakService.js`, `services/analyticsEngine.js`, `routes/push_routes.py`, `routes/report_routes.py`, `services/activity_service.py` | `App.jsx`, `main.py`, `routes/auth_routes.py`, `services/audioEngine.js` | Webpush async qua `asyncio.to_thread` chống nghẽn FastAPI, Dọn rác subscription chết (`_send_and_prune` trên mọi mã lỗi/exception), Chuẩn hóa Streak & 30-day Heatmap theo GMT+7, Admin reminder candidate query. |
| **M8: Admin & Ops** | `AdminWorkspace.jsx`, `AdminModal.jsx`, `FeedbackModal.jsx`, `routes/auth_routes.py` (chỉ hàm admin), `routes/feedback_routes.py`, `routes/admin_disk.py`, `routes/render_routes.py` | `App.jsx`, `main.py`, `routes/sync_routes.py`, `services/audioEngine.js` | Chống admin tự hạ quyền / tự xóa chính mình (`test_admin_kick.py`), Bọc `html.escape` chống Stored XSS trong feedback, Cache 60s thống kê đĩa `os.scandir`, Cascade user deletion. |

---

## 🎯 4. KHO PROMPT REVIEW CODE MÙ CHUYÊN BIỆT TỪNG MODULE

> **HƯỚNG DẪN DÙNG**:  
> Mỗi ô mã nguồn dưới đây là **một câu prompt độc lập hoàn chỉnh**.  
> Bạn chỉ cần ấn **Copy** toàn bộ khối prompt tương ứng với Module cần kiểm tra và gửi trực tiếp cho AI Agent (OpenCode, Claude, ChatGPT, Grok, v.v.). Agent sẽ tự động tiến hành thẩm định mù mà không cần hướng dẫn thêm.

---

### 🔐 4.1. Prompt Review Mù — MODULE 1: Auth, User RBAC & Email Magic Link

```markdown
Bạn là một Senior Application Security Auditor kiêm Lead Architect chuyên về hệ thống Xác thực & Phân quyền.
Hôm nay, bạn được giao nhiệm vụ thực hiện một đợt REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 1: Authentication & User Profile của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc và phân tích các file nằm trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG ĐƯỢC mở các file: `App.jsx`, `main.py`, `database.py`, `models.py`, `sync_routes.py` hay bất kỳ file nào khác.
- Mọi phỏng đoán về kiến trúc tổng thể, database schema hay luồng người dùng PHẢI được suy luận hoàn toàn từ các file được cấp.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/AuthModal.jsx`
2. `frontend/src/services/auth.js`
3. `backend/routes/auth_routes.py` (Chỉ xem các endpoint: register, login, logout, me, approval-status, reminder-time, forgot-password, approve-by-token, users, toggle-role)
4. `backend/auth.py`
5. `backend/services/email_service.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Nếu một developer khác trong team gọi các hàm trong `auth.js` (`login`, `register`, `logout`, `setAuthSession`), họ có dễ hiểu cách phiên làm việc được lưu giữ không?
   - Việc lưu cả `localStorage` (`quizfast_user_v1`, `quizfast_token_v1`) lẫn `sessionStorage` (`quizfast_pending_user`) có gây nhầm lẫn hoặc lệch trạng thái khi mở nhiều tab trình duyệt không?
   - Xử lý lỗi: Khi backend trả về 400, 401, 403, frontend hiển thị thông báo có đủ rõ ràng cho người dùng cuối hay nuốt lỗi / hiện chuỗi generic khó hiểu?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Luồng Đăng ký & Xét duyệt: Người dùng mới mặc định `is_approved = False`. Có kẽ hở nào khiến user chưa duyệt vẫn lấy được token hoặc gọi được các API khác không?
   - Hàm `create_access_token` trong `backend/auth.py`: Có xử lý linh hoạt cả khi caller truyền vào payload dạng dictionary `{"sub": username}` lẫn truyền trực tiếp `sub: str` không?
   - Danh sách Thu Hồi Token (Token Revocation): Khi người dùng đăng xuất (`/api/auth/logout`) hoặc bị admin thu hồi quyền (`/revoke`), token cũ có bị đưa vào danh sách thu hồi để chặn truy cập ngay lập tức ở dependency `get_current_user` không?
   - Admin Self-Lockout Guard: Endpoint `POST /api/admin/users/{user_id}/toggle-role` có chặn việc admin tự hạ quyền của chính mình hoặc hạ quyền admin duy nhất còn lại trong hệ thống không?

3. 🥷 KẼ HỞ BẢO MẬT CHO HACKER (Security Vulnerabilities & Exploits):
   - Magic Link Duyệt Qua Email (`/api/admin/approve-by-token`): Token duyệt này được sinh và giải mã như thế nào? Có chống được Replay Attack không? Token có thời hạn hết hạn (TTL) không? Hacker có thể brute-force token này không?
   - Quên mật khẩu (`/api/auth/forgot-password`): Có nguy cơ User Enumeration (dò quét xem username nào tồn tại trong hệ thống) không? Có cơ chế rate-limit chặt chẽ chống spam làm nghẽn hộp thư admin qua Brevo SMTP không?
   - Token Storage: Việc lưu JWT trong `localStorage` có nguy cơ bị đánh cắp qua XSS không? Có cơ chế kiểm tra tính hợp lệ của token trước mỗi request nhạy cảm không?
   - Mật khẩu & Băm: Hàm `hash_password` và `verify_password` dùng thuật toán gì, số vòng lặp (rounds) có đủ an toàn trước tấn công GPU cracking không?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Endpoint `/api/auth/register` và `/api/auth/login`: Đã có `@rate_limit` khống chế tần suất request chống spam tài khoản rác và brute-force mật khẩu chưa?
   - Hàm gửi email `send_new_user_notification_sync` chạy đồng bộ hay bất đồng bộ? Nếu Brevo API bị chậm hoặc timeout 30s, nó có làm nghẽn tiến trình đăng ký của người dùng không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_auth_and_db.py backend/tests/test_email_approval_and_password.py backend/tests/test_email_notification.py -v
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: DX (1-10) | Security (1-10) kèm 1 đoạn cảm nhận sắc bén 2-3 câu.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm các dòng code cần chỉnh sửa ngay.
```

---

### 📚 4.2. Prompt Review Mù — MODULE 2: Vocabulary Sets, Folders & Import/Export Pipeline

```markdown
Bạn là một Senior Backend/Data Architect kiêm Security Auditor chuyên về Data Integrity, Scraper Pipeline và Cloud Synchronization.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 2: Vocabulary Sets, Folders & Scraper Pipeline của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `database.py`, `models.py`, `auth.py`.
- Hãy phỏng đoán mô hình dữ liệu lưu trữ, quan hệ giữa User - Set - Folder hoàn toàn từ code của module này.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/CreateSetModal.jsx`
2. `frontend/src/components/ImportModal.jsx`
3. `frontend/src/components/FolderModal.jsx`
4. `frontend/src/components/TermsList.jsx`
5. `frontend/src/services/storage.js`
6. `frontend/src/services/syncDiff.js`
7. `frontend/src/services/importParser.js`
8. `frontend/src/services/exportFolderEngine.js`
9. `backend/routes/sync_routes.py`
10. `backend/routes/import_routes.py`
11. `backend/services/quizlet_scraper.py`
12. `backend/services/import_queue.py`
13. `backend/services/sheet_service.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Kiến trúc Folder-First: Khi người dùng tạo bộ từ (`CreateSetModal.jsx`) hoặc nhập bộ từ (`ImportModal.jsx`), việc bắt buộc chọn thư mục đích có tạo cảm giác rõ ràng, ngăn chặn hoàn toàn các bộ từ "mồ côi" (unassigned sets) không?
   - Xóa Thư Mục An Toàn (`FolderModal.jsx`): Modal xác nhận xóa có 2 lựa chọn (chỉ xóa thư mục và gom thẻ về Thư mục mặc định, hoặc xóa toàn bộ) kèm Toast hoàn tác (Undo) có giải quyết trọn vẹn rủi ro mất dữ liệu của người dùng không?
   - Trải nghiệm Import: `importParser.js` phân tích văn bản phân tách bằng tab/dấu phẩy/dòng mới có thông báo hạn chế rõ ràng khi định nghĩa có chứa dấu phẩy không?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Hiện tượng "Hồi sinh bộ thẻ đã xóa" (Resurrection Bug): Khi người dùng xóa một học phần trên máy tính A, sau đó máy tính B đồng bộ qua `/api/sync/delta`, cơ chế Tombstone (`deleted_set_ids`) có đảm bảo set không bị hồi sinh ngược lại từ server không? Việc chỉ bỏ qua tombstone trong delta sync (giữ nguyên trong full sync) đã chuẩn chưa?
   - Xử lý Composite Primary Key `(id, user_id)`: Khi backend query/update/delete set hoặc folder, có chỗ nào sơ suất chỉ lọc theo `id` mà quên lọc theo `user_id == current_user.id` không?
   - JSON Serialization Bomb: Cột `cards` và `set_ids` lưu dưới dạng JSON text. Nếu dữ liệu trong DB bị hỏng (corrupted string, chứa ký tự null `\x00`), hàm parse có try/catch an toàn không hay làm crash 500 toàn bộ API sync?

3. 🥷 KẼ HỞ BẢO MẬT CHO HACKER (Security Vulnerabilities & Exploits):
   - IDOR Gate: Endpoint `GET /api/sync/shared-set/{set_id}` có kiểm tra quyền công khai hoặc quyền sở hữu của user trước khi trả về dữ liệu bộ từ không?
   - SSRF Host Guard trong Scraper & Sheet: `sheet_service.py` và `quizlet_scraper.py` đã có bộ lọc `validate_sheet_url` / `validate_quizlet_url` chặn triệt để URL nội bộ (`localhost`, `127.0.0.1`, IP private 10.x, 192.168.x, 169.254.x metadata) chưa?
   - DoS & Payload Flooding: `/api/sync/delta` đã có giới hạn kích thước payload (tối đa 2MB, tối đa 500 sets) để ngăn hacker gửi batch khổng lồ làm tràn RAM/CPU server chưa?
   - DoS qua Hàng Đợi Cào (`import_queue.py`): Cơ chế `MAX_CONCURRENT_JOBS_PER_USER` đã khống chế số job đồng thời của một user chưa?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Zombie Browser Processes trong Playwright Scraper: Khi Chromium headless cào dữ liệu gặp lỗi mạng hoặc timeout, tiến trình trình duyệt có chắc chắn được `browser.close()` trong khối `finally` không?
   - Cross-User Cache Leak: Bảng cache cào (`QuizletCache`) có bị nhầm lẫn dữ liệu giữa các người dùng khác nhau không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_sync_delta.py backend/tests/test_sync_delete.py backend/tests/test_sync_non_destructive.py backend/tests/test_sync_folder_migration.py backend/tests/test_ai_and_scraper.py backend/tests/test_import_queue.py backend/tests/test_sheet_importer.py -v
cd frontend && node --test tests/test_folder_migration.test.js tests/test_mandatory_folder_modals.test.js tests/test_folder_modal_sets_delete.test.js tests/test_export_folder_engine.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: DX (1-10) | Security (1-10) kèm nhận định khách quan.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm code sửa chữa trực tiếp.
```

---

### 🧠 4.3. Prompt Review Mù — MODULE 3: Study Engine & Spaced Repetition (SRS)

```markdown
Bạn là một Senior Frontend Architect kiêm Algorithm & Mobile UX Specialist.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 3: Study Engine & Spaced Repetition (SRS) của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/auth_routes.py`, `services/audioEngine.js`.
- Phân tích sâu thuật toán hàng đợi học tập, cử chỉ cảm ứng di động và cơ chế khôi phục phiên học.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/LearnMode.jsx`
2. `frontend/src/components/ModeNavigation.jsx`
3. `frontend/src/components/DailyDueGreetingModal.jsx`
4. `frontend/src/components/TermsList.jsx`
5. `frontend/src/hooks/useStudySession.js`
6. `frontend/src/services/srsEngine.js`
7. `frontend/src/services/termParser.js`
8. `backend/routes/schedule_routes.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Hook `useStudySession.js`: Cấu trúc tách rời giữa Class State Machine `StudySession` và custom hook React có sạch sẽ không? Dev khác muốn tích hợp phím tắt mới (ví dụ phím Space lật thẻ, phím 1-2 đánh giá) có dễ mở rộng không?
   - Parser `termParser.js`: Hàm `parseCardTerm` và `cleanTextForTTS` có bóc tách triệt để các tag loại từ `(v)`, `(n)`, `(adj)` không? Định dạng trả về có nhất quán không?
   - Giao diện thêm từ mới trong `TermsList.jsx`: Đã có Quick POS Selector Pills và state `newPos` để gán loại từ chuẩn Quizlet ngay khi tạo thẻ chưa?
   - Cơ chế Hoàn tác (Undo): Trạng thái hoàn tác có khôi phục chính xác cả tiến độ hàng đợi lẫn metadata SRS trong bộ nhớ không?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Thuật toán Two-Flag Relearning & Nguy cơ Vòng Lặp Vô Tận: Thẻ bấm "Chưa thuộc" được chèn lùi lại 2-10 vị trí và yêu cầu bấm "Thuộc" 2 lần liên tiếp (`masteryFlags: 2/2`). Khi hàng đợi chỉ còn 1-2 thẻ yếu, cơ chế khống chế tối đa số lần lặp lại (retry cap <= 5) đã ngăn chặn treo phiên học chưa?
   - Căn Chỉnh Múi Giờ Ngày Học (Timezone Drift): Hàm `getTodayDateString()` trong `srsEngine.js` đã được căn chỉnh chuẩn theo GMT+7 (Asia/Ho_Chi_Minh) chưa, hay vẫn dùng Date local máy tính làm lệch trạng thái với server?
   - Khôi Phục Tiến Độ F5 (`useStudySession.js` & `storage.js`): Khi khôi phục session dở dang, cờ `masteryFlags` có được gán giá trị mặc định tránh `undefined/NaN` không?
   - Đồng bộ loại từ `card.pos`: Tất cả các chế độ học (`LearnMode`, `MatchMode`, `SpellingMode`) đã dùng helper `resolvePos(card.pos)` chưa?

3. 🥷 KẼ HỞ BẢO MẬT & TÍNH TOÀN VẸN CHO DEV (Data Integrity & Client Cheating):
   - Phân bổ Lịch học Lớp (`StudySchedule` trong `schedule_routes.py`): API `GET /api/schedules/today?date=YYYY-MM-DD` đã có validation regex YYYY-MM-DD và kiểm tra hợp lệ chuỗi ngày chưa? Quyền tạo lịch `POST /api/admin/schedules` có được bảo vệ nghiêm ngặt bằng dependency `get_admin_user` không?
   - XSS trong hiển thị nội dung thẻ: Khi người dùng tạo thẻ chứa mã HTML độc hại như `<img src=x onerror=alert(1)>`, `LearnMode.jsx` có render thẻ an toàn không?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Zombie Touch Event Listeners trên Mobile: Trong `LearnMode.jsx`, listener non-passive `touchmove` để khoá cuộn dọc khi vuốt thẻ có được `removeEventListener` đúng cách khi unmount component không?
   - Event Bubbling làm Lật Thẻ Oan: Khi bấm vào icon Loa nghe phát âm, icon Gắn sao, nút Quick Edit hoặc nút Dịch câu ví dụ, sự kiện có bị nổi bọt (bubble) lên thẻ cha gây kích hoạt hàm lật thẻ `handleFlip` ngoài ý muốn không? Đã chặn cả `onClick` VÀ `onTouchStart` bằng `e.stopPropagation()` chưa?
   - Tràn Canvas Mobile: Animation vuốt thẻ có dùng đơn vị `%` tương đối (`105%`) kèm `overflow-x: clip;` trên container thẻ không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_study_schedules.py backend/tests/test_learn_mode_ipa_sync.py backend/tests/test_edit_card_flow.py -v
cd frontend && node --test tests/useStudySession.test.js tests/test_srs_engine.test.js tests/test_session_progress.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: DX (1-10) | Usability & Stability (1-10) kèm phân tích trải nghiệm.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm code sửa chữa trực tiếp.
```

---

### 🔊 4.4. Prompt Review Mù — MODULE 4: Audio Engine & Multi-Tier TTS (Kokoro & Azure)

```markdown
Bạn là một Senior Audio Systems Engineer kiêm Cloud Security Auditor chuyên về Web Audio API, SSML Synthesis và Caching Infrastructure.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 4: Audio Engine & Multi-Tier TTS của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/auth_routes.py`, `database.py`.
- Hãy phán đoán toàn bộ luồng âm thanh từ Web Worker in-browser đến Disk Cache backend chỉ qua các file này.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/HandsFreeAudioModal.jsx`
2. `frontend/src/services/audioEngine.js`
3. `frontend/src/services/kokoroClient.js`
4. `frontend/src/services/kokoroWorker.js`
5. `frontend/src/services/localAudioStorage.js`
6. `frontend/src/services/prefetchWords.js`
7. `frontend/src/services/lruCache.js`
8. `backend/routes/tts_routes.py`
9. `backend/routes/render_routes.py`
10. `backend/services/tts_service.py`
11. `backend/services/voice_slots.py`
12. `backend/services/render_queue.py`
13. `backend/services/audio_serve.py`
14. `backend/services/local_tts_service.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Kiến trúc On-Device Kokoro Primary (~290MB Q4 INT4): Tải model qua HTTP Range requests song song và lưu vào Cache Storage. Khi model chưa sẵn sàng hoặc gặp lỗi, cơ chế fail-open fallback sang Azure Speech có diễn ra êm đẹp 0ms không?
   - Singleton `audioEngine.js`: API phát âm thanh (`playTerm`, `playExample`, `stopAudio`) có tách biệt trong suốt đối với caller không? Dev có cần biết âm thanh đến từ Kokoro in-browser hay Azure server không?
   - Priority Queue: Hàng đợi âm thanh có ưu tiên cặp từ-ví dụ theo thẻ đang học (Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2...) thay vì dồn toàn bộ ví dụ về sau không?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Thống Nhất Cache Key: Chuỗi hash MD5 trong `ingestAudioBlob` và `audioEngine.playAudio` có đồng nhất 100% không?
   - Giọng Đọc Canonical & Fallback (`voice_slots.py`): Hàm `is_local_voice` có đối chiếu nghiêm ngặt với `LOCAL_VOICES` không? Nếu client gửi voice lạ, `sanitize_azure_voice` có fallback về `DEFAULT_AZURE_VOICE = "en-GB-SoniaNeural"` không?
   - Web Audio Context Limit trên iOS Safari: `audioEngine.js` có tái sử dụng AudioContext duy nhất và tự động resume khi bị suspended/interrupted không?

3. 🥷 KẼ HỞ BẢO MẬT & CHI PHÍ CHO HACKER (Security & Wallet Draining):
   - SSML Injection Attack: Hàm `build_ssml` trong `tts_service.py` có escape XML triệt để không?
   - Rate Limit Prefetch: Endpoint `POST /api/tts/prefetch` đã được áp dụng Rate Limiter cho toàn bộ callers (kể cả user và guest) để ngăn chặn kẻ tấn công lợi dụng prefetch hàng loạt làm cạn kiệt tài khoản Azure chưa?
   - BYOK Security (Custom Speech Key): Nếu client truyền `speech_key`, key có được băm thành `key_hash` để tách riêng namespace cache và không bị in ra file logs không?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Tỉa Cache Ổ Đĩa (Disk Cache Eviction): Hàm `prune_audio_cache_if_needed` có cơ chế dọn dẹp dung lượng đĩa khi chạm ngưỡng giới hạn mà không xóa nhầm các file audio đang hoạt động không?
   - Vi phạm Atomic Write: Ghi file MP3 có dùng `atomic_write_bytes` (ghi ra `.tmp` rồi gọi `os.replace`) để chống file 0-byte khi đứt mạng/sập server không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_tts_prefetch_guard.py backend/tests/test_voice_slots.py backend/tests/test_render_farm.py -v
cd frontend && node --test tests/kokoroClient.test.js tests/kokoroWorker.test.js tests/audioEngine.test.js tests/localAudioStorage.test.js tests/parallelModelDownloader.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: DX (1-10) | Audio Architecture & Security (1-10) kèm bình luận chuyên sâu.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm mã nguồn khắc phục.
```

---

### 🎮 4.5. Prompt Review Mù — MODULE 5: Interactive Learning Mini-Games (Match, Spelling, Quiz)

```markdown
Bạn là một Senior Game Engine Developer kiêm Frontend Quality Auditor.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 5: Interactive Learning Mini-Games (Ghép thẻ, Chính tả, Trắc nghiệm) của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/sync_routes.py`, `routes/auth_routes.py`.
- Hãy đánh giá tính công bằng của thuật toán game, trải nghiệm người học và độ bền trước dữ liệu xấu.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/MatchMode.jsx`
2. `frontend/src/components/SpellingMode.jsx`
3. `frontend/src/components/QuizMode.jsx`
4. `frontend/src/services/matchEngine.js`
5. `frontend/src/services/spellingEngine.js`
6. `frontend/src/services/quizEngine.js`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Tính độc lập của 3 Engine (`matchEngine.js`, `spellingEngine.js`, `quizEngine.js`): Các hàm tính toán logic game có phải là pure functions không? Có dễ viết unit test độc lập mà không cần mount DOM React không?
   - Deck Selector trong sảnh Lobby: Việc cho phép học sinh chọn giữa "Bộ hiện tại", "Các từ vừa học gần nhất" (`recentLearnedCards`) hoặc "Toàn bộ thư mục" có được xử lý thông suốt không?
   - Phản hồi thị giác (Feedback): Hiệu ứng rung đỏ khi chọn sai thẻ và animation cộng 1 giây phạt trong Match Mode có tạo cảm giác ức chế hay kích thích người học?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Trùng Lặp ID Ô Ghép Thẻ (`generateMatchTiles`): Thuật toán sinh bàn cờ có cơ chế deduplicate card IDs để đảm bảo không sinh ra 2 ô cùng ID làm hỏng cặp ghép không?
   - Ngưỡng Tối Thiểu 4 Thẻ (Deck < 4 Cards Guard): Khi bộ thẻ có dưới 4 từ, `MatchMode` và `QuizMode` có hiển thị thông báo yêu cầu tối thiểu 4 thẻ và fallback an toàn thay vì rơi vào vòng lặp vô tận sinh đáp án nhiễu (`while distractors.length < 3`) làm đơ tab trình duyệt không?
   - Chuẩn Hóa Chính Tả (`checkSpelling`): Hàm so khớp chính tả đã chuẩn hóa dấu nháy đơn, dấu câu bao quanh, dấu phẩy và ký tự có dấu (`don't` vs `dont`, `cafe` vs `café`) chưa?

3. 🥷 KẼ HỞ BẢO MẬT & GIAN LẬN (Anti-Cheating & Exploitation):
   - Client-Side State Tampering: Trạng thái điểm số, thời gian kỷ lục (`timer`) trong Match Mode có được lưu an toàn không? Có cơ chế phát hiện thời gian phi lý (ví dụ: hoàn thành 12 thẻ trong 0.05s) không?
   - Lộ Đáp Án Trong DOM (Answer Leak): Trong `QuizMode.jsx` và `MatchMode.jsx`, các phương án sai và đúng có để lộ attribute như `data-correct="true"` hoặc ID tương ứng ngay trong HTML không, khiến học sinh có thể dùng extension giải bài tự động?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Dọn Sạch Timer Khi Thoát: Các hàm `setInterval` và `setTimeout` trong `MatchMode.jsx` có được xóa sạch sẽ (`clearInterval`, `clearTimeout`) trong cleanup function của `useEffect` khi unmount modal không?
   - Vỡ Layout Lưới Ghép Thẻ trên Mobile: Khi định nghĩa của từ vựng là một câu giải thích dài, ô ghép thẻ (`MatchMode.jsx`) có bị co rúm chữ hoặc vỡ hàng trên màn hình nhỏ di động không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
cd frontend && node --test tests/test_match_engine.test.js tests/test_spelling_engine.test.js tests/test_quiz_engine.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: Game Engine DX (1-10) | Game UX & Fairness (1-10) kèm phân tích.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm code sửa chữa trực tiếp.
```

---

### 🤖 4.6. Prompt Review Mù — MODULE 6: AI Generation & Linguistic Enrichment

```markdown
Bạn là một Senior AI Engineer kiêm Prompt Security Auditor chuyên về LLM Orchestration, Token Cost Guards và NLP Phonetics.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 6: AI Generation & Linguistic Enrichment của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/auth_routes.py`, `models.py`.
- Hãy đánh giá khả năng phòng thủ trước Prompt Injection, tối ưu chi phí token và độ chính xác của ngữ âm IPA.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/TermAutocompleteInput.jsx`
2. `frontend/src/services/dictionaryService.js`
3. `frontend/src/services/wiktionaryService.js`
4. `frontend/src/services/commonVocab.js`
5. `frontend/src/services/exampleMatcher.js`
6. `backend/routes/ai_routes.py`
7. `backend/services/ai_service.py`
8. `backend/services/llm_router.py`
9. `backend/services/phonetics_service.py`
10. `backend/services/image_service.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - `TermAutocompleteInput.jsx`: Khả năng gợi ý tự động từ kho 3000 từ vựng offline trong `commonVocab.js` có nhanh không? Tốc độ phản hồi có dưới 5ms không? Dev có thể dễ dàng thay đổi nguồn từ điển không?
   - API endpoints trong `ai_routes.py`: Các payload request/response cho sinh ví dụ (`/api/ai/sense-examples`), dịch câu (`/api/ai/translate-example`), gợi ý từ (`/api/ai/suggest`) có rõ ràng không?
   - Xử lý khi LLM quá tải: Nếu nhà cung cấp AI trả về lỗi hoặc rate-limit, giao diện có hiển thị cảnh báo nhẹ nhàng hay quăng lỗi làm đơ form nhập liệu?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Thảm họa Parse JSON từ LLM Output: LLM rất hay tự động bọc kết quả trong markdown code fence \`\`\`json ... \`\`\` hoặc trả về JSON bị cắt cụt do giới hạn token. Hàm bóc tách regex trong `ai_service.py` đã có bộ lọc loại bỏ markdown code fence và partial JSON recovery chưa?
   - Cơ Chế Chuyển Mạch LLM Router (`llm_router.py`): Khi OpenCode Zen / Groq thất bại, router có tự động chuyển mạch sang provider dự phòng êm ái không? Có kiểm tra token cost và chặn các yêu cầu vượt quota không?
   - Nạp CMUdict Trong Bộ Nhớ (`phonetics_service.py`): Bảng từ điển CMU Pronouncing Dictionary đã được nạp một lần vào RAM (in-memory dict) chưa, hay bị đọc đĩa ở mỗi request? Với các cụm từ hoặc từ viết tắt (`sb`, `sth`), hàm normalize có xử lý chuẩn trước khi tra IPA không?

3. 🥷 KẼ HỞ BẢO MẬT & CHI PHÍ CHO HACKER (Prompt Injection & Wallet Drainage):
   - Prompt Injection Defense: Hàm dựng prompt trong `ai_service.py` đã cách ly input của người dùng bằng Data Delimiters (ví dụ: `<<<DATA>>>` hoặc `json.dumps`) và giới hạn độ dài chuỗi tối đa chưa?
   - Tấn Công Làm Cạn Kiệt Ngân Sách AI (Denial of Wallet): Endpoint `POST /api/ai/enrich`: Kẻ xấu có thể gửi một danh sách 500 từ vựng cùng lúc để ép server gọi LLM hàng loạt làm cạn kiệt số dư API key không? Có giới hạn số từ tối đa trong một request không?
   - Image Search URL Sanitization: `image_service.py` có lọc protocol chỉ cho phép HTTPS và kiểm tra domain hợp lệ trước khi trả ảnh về client không?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Rò rỉ API Keys: Các khóa API của Groq, OpenAI, Gemini có nguy cơ bị lộ qua file logs hoặc vô tình trả về trong response error message khi có exception không?
   - Bộ Lọc Ngôn Ngữ Bẩn (Chinese / Foreign characters): Soi kỹ `test_chinese_filter.py`: Nếu dữ liệu cào về có dính tiếng Trung hoặc ký tự lạ, bộ lọc có loại bỏ sạch sẽ trước khi đưa vào sinh thẻ không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_llm_router.py backend/tests/test_phonetics.py backend/tests/test_ai_cost_guards.py backend/tests/test_ai_suggestion.py backend/tests/test_image_service.py backend/tests/test_chinese_filter.py -v
cd frontend && node --test tests/test_wiktionary_service.test.js tests/test_example_matcher.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: AI Routing DX (1-10) | Prompt Security & Resilience (1-10) kèm phân tích.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm code sửa chữa trực tiếp.
```

---

### 🔔 4.7. Prompt Review Mù — MODULE 7: Push Notifications, Streaks & Activity Tracking

```markdown
Bạn là một Senior Systems Reliability Engineer kiêm Web Push & Background Tasks Auditor.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 7: Push Notifications, Streaks & Activity Tracking của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/auth_routes.py`, `services/audioEngine.js`.
- Hãy phán đoán độ tin cậy của Worker chạy ngầm, rủi ro làm nghẽn FastAPI và độ chính xác của chuỗi Streak.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/ReminderOnboardingModal.jsx`
2. `frontend/src/components/AnalyticsModal.jsx`
3. `frontend/src/services/pushNotification.js`
4. `frontend/src/services/notificationService.js`
5. `frontend/src/services/streakService.js`
6. `frontend/src/services/analyticsEngine.js`
7. `backend/routes/push_routes.py`
8. `backend/routes/report_routes.py`
9. `backend/services/activity_service.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - Đăng ký Web Push (`pushNotification.js`): Luồng xin quyền `Notification.requestPermission()`, chuyển đổi VAPID public key (`urlBase64ToUint8Array`) và gửi subscription lên backend có dễ tích hợp không? Nếu trình duyệt từ chối quyền, code có xử lý êm đẹp không?
   - Thống kê học tập (`analyticsEngine.js`): Cách tính số thẻ đã học, thời gian học và vẽ biểu đồ Heatmap 30 ngày có trực quan không? Dữ liệu lưu cục bộ có đồng bộ chuẩn với backend qua `/api/sync/activity` không?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Chuẩn Hóa Chuỗi Ngày Học GMT+7: Trong `streakService.js` và `activity_service.py`, hàm `calculateStreak` đã chuyển sang dùng `todayVN`/`yesterdayVN` (GMT+7) để ngăn chặn hiện tượng đứt chuỗi streak khi học vào khung giờ 23:00 - 23:59 chưa?
   - Duplicate Subscription Spam: Khi một người dùng đăng nhập trên cùng một trình duyệt nhiều lần hoặc reload trang, bảng `push_subscriptions` có cơ chế cập nhật lại `user_id` thay vì tạo row rác trùng lặp không?

3. 🥷 KẼ HỞ BẢO MẬT CHO HACKER (Broadcast Exploitation & Privacy Leaks):
   - IDOR Bắn Thông Báo Rác: Endpoint `POST /api/push/broadcast` hoặc `POST /api/push/send-broadcast-reminder`: Có được bảo vệ nghiêm ngặt bằng quyền Admin (`get_admin_user`) không?
   - Truy Vấn Ứng Viên Nhắc Học (`select_reminder_candidates`): Query đã loại bỏ điều kiện lọc cứng `role != 'admin'`, chuyển sang dùng điều kiện nghiệp vụ (`reminder_time IS NOT NULL` và có subscriptions) chưa?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Non-blocking Webpush Worker: Các cuộc gọi thư viện `pywebpush` đã được bọc trong `asyncio.to_thread` để tránh block hoàn toàn Event Loop chính của FastAPI chưa?
   - Dọn Dẹp Subscription Chết (`_send_and_prune`): Khi gửi push gặp mã `410 Gone`, `404 Not Found` hoặc lỗi kết nối, backend có tự động xóa các subscription đã chết này khỏi database bằng session riêng không?

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_push_routes.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_activity_service.py backend/tests/test_activity_sync.py backend/tests/test_report_routes.py -v
cd frontend && node --test tests/pushNotification.test.js tests/streakService.test.js tests/test_analytics_engine.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: DX & Notification Reliability (1-10) | Systems & Security (1-10) kèm phân tích.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm mã nguồn xử lý triệt để.
```

---

### ⚙️ 4.8. Prompt Review Mù — MODULE 8: Administration, System Operations & Feedback

```markdown
Bạn là một Senior Security Operations Auditor kiêm RBAC & Infrastructure Specialist.
Hãy tiến hành REVIEW CODE MÙ (Isolated Blind Review) cho MODULE 8: Administration, System Operations & Feedback của QuizFast.

⚠️ NGUYÊN TẮC CÔ LẬP TUYỆT ĐỐI (BLIND DIRECTIVE):
- Bạn CHỈ ĐƯỢC PHÉP đọc các file trong danh sách CHO PHÉP dưới đây.
- TUYỆT ĐỐI KHÔNG mở: `App.jsx`, `main.py`, `routes/sync_routes.py`, `services/audioEngine.js`.
- Hãy bóc trần các nguy cơ leo thang đặc quyền, rò rỉ quyền quản trị và các lỗ hổng vận hành hệ thống.

📂 CÁC FILE CHO PHÉP XEM:
1. `frontend/src/components/AdminWorkspace.jsx`
2. `frontend/src/components/AdminModal.jsx`
3. `frontend/src/components/FeedbackModal.jsx`
4. `backend/routes/auth_routes.py` (Chỉ xem nhóm endpoint admin: users, approve, revoke, toggle-role, class, reset-password, change-password, class-progress)
5. `backend/routes/feedback_routes.py`
6. `backend/routes/admin_disk.py`
7. `backend/routes/render_routes.py`

🎯 4 CHIỀU CẢM NHẬN CHÂN THỰC BẠN PHẢI BÓC TÁCH:

1. 🧠 CẢM NHẬN DX & ĐỘ KHÓ KHI SỬ DỤNG (Developer Experience):
   - `AdminWorkspace.jsx`: Giao diện quản trị thành viên, phân lớp, đổi mật khẩu và xem tiến độ học tập có trực quan không? Thao tác có phản hồi nhanh chóng (optimistic update hoặc loading indicator rõ ràng) không?
   - Modal Góp ý & Báo lỗi `FeedbackModal.jsx`: Có tự động đính kèm thông tin trình duyệt (User Agent, URL hiện tại, ID thẻ bị lỗi) để dev dễ tái hiện bug không?

2. 🧩 KẼ HỞ LOGIC CHO DEV (Dev Traps & Edge-Case Bugs):
   - Hiểm Họa Tự Khóa Chính Mình (Self-Lockout Bug): Admin có thể tự hạ quyền của chính mình (`toggle-role` từ admin xuống user) hoặc tự xóa tài khoản của mình không? `test_admin_kick.py` đã chứng minh việc bảo vệ admin cuối cùng chưa?
   - Mật Khẩu Mặc Định Sau Reset: Hàm `reset-password` gán mật khẩu học viên về `"123456"`. Có cờ hiệu buộc học viên phải đổi mật khẩu ở lần đăng nhập tiếp theo không?
   - Xóa Tài Khoản Cascade: Khi gọi `DELETE /api/admin/users/{user_id}`, các dữ liệu liên quan (học phần, lịch học, thông báo, nhật ký học) có được xử lý sạch sẽ không, hay để lại dữ liệu mồ côi (orphan records) gây lỗi foreign key?

3. 🥷 KẼ HỞ BẢO MẬT CHO HACKER (Privilege Escalation & Stored XSS):
   - Leo Thang Đặc Quyền (Privilege Escalation): Mọi endpoint admin trong `auth_routes.py`, `admin_disk.py`, `feedback_routes.py` có bắt buộc sử dụng dependency `get_admin_user` không?
   - Stored XSS trong Quản Trị Feedback: Học viên gửi feedback với nội dung chứa mã HTML/JS độc hại (`<script>...`). Backend đã bọc `html.escape` trước khi lưu vào database chưa?
   - Path Traversal trong Giám Sát Ổ Đĩa (`admin_disk.py`): Endpoint `GET /admin/disk` có nhận bất kỳ tham số đường dẫn nào từ client không?

4. ⚠️ HIỂM HỌA TIỀM ẨN NÊN FIX NGAY (Latent Hazards / Timebombs):
   - Treo Hệ Thống Khi Đếm Dung Lượng Cache: Khi thư mục `cache/audio/` tích lũy lên tới 100,000 files MP3, việc quét duyệt từng file trong request `GET /admin/disk` có làm nghẽn I/O không? Đã có cơ chế cache in-memory 60s với `os.scandir` chưa?
   - An Toàn Tuyệt Đối Cho Dữ Liệu Cache: Đảm bảo `admin_disk.py` chỉ có quyền ĐỌC (Read-only), tuyệt đối không chứa bất kỳ nút bấm hay API nào cho phép xóa file trong `cache/audio/`.

📋 LỆNH TEST KIỂM CHỨNG ĐỘC LẬP:
```bash
./backend/venv/bin/pytest backend/tests/test_admin_seed.py backend/tests/test_admin_kick.py backend/tests/test_feedback_and_security.py backend/tests/test_security_and_audit.py -v
cd frontend && node --test tests/test_admin_reports.test.js
```

📊 FORMAT BÁO CÁO YÊU CẦU:
1. **Điểm đánh giá chân thực**: Admin DX (1-10) | Operations & RBAC Security (1-10) kèm phân tích.
2. **Bảng Phân Tích Kẽ Hở**:
   | Mức độ (Critical/High/Med/Low) | Vị trí (File:Line) | Kẽ hở & Kịch bản khai thác | Giải pháp Ponytail Tối giản |
3. **Phán quyết**: [PASSED / NEEDS_FIX] kèm code sửa chữa trực tiếp.
```

---

## 🚀 5. PROMPT QUÉT TOÀN DIỆN HỆ THỐNG THEO CƠ CHẾ MÙ (Master Blind Orchestrator)

Dành cho trường hợp bạn muốn một Agent cấp cao (như Antigravity hoặc OpenCode Lead) tiến hành rà soát toàn bộ dự án, nhưng vẫn **bắt buộc tuân thủ nguyên tắc cô lập từng module tuần tự**, không trộn lẫn context:

```markdown
Bạn là Principal Security Architect & Code Quality Lead của QuizFast.
Hãy thực hiện một chiến dịch TỔNG KIỂM TRA MÃ NGUỒN TOÀN DIỆN (Full-System Blind Audit) dựa trên tài liệu chuẩn MODULE.md.

🎯 QUY TRÌNH THỰC THI 8 BƯỚC TUẦN TỰ (TUYỆT ĐỐI KHÔNG TRỘN CONTEXT):
Lần lượt quét qua 8 Module độc lập theo thứ tự từ M1 đến M8:
- Với mỗi Module:
  1. CHỈ mở đúng danh sách "Files Cho Phép Xem" được quy định tại Mục 3 trong MODULE.md.
  2. Áp dụng 4 chiều cảm nhận: (1) Độ khó sử dụng DX, (2) Kẽ hở Logic Dev, (3) Kẽ hở Bảo mật Hacker, (4) Hiểm họa tiềm ẩn cần fix ngay.
  3. Chạy lệnh Scoped Pytest của riêng Module đó.
  4. Đóng ngữ cảnh module đó trước khi bước sang module kế tiếp.

📊 KẾT QUẢ ĐẦU RA YÊU CẦU:
Báo cáo tổng kết toàn hệ thống gồm:
1. **Bảng Ma Trận Điểm Số (Scoreboard)**:
   | Module | Điểm DX (1-10) | Điểm Security (1-10) | Trạng thái Test | Đánh giá Tóm tắt |
   | :--- | :---: | :---: | :---: | :--- |
   | M1: Auth & User | ... | ... | PASSED/FAILED | ... |
   | ... | ... | ... | ... | ... |
   | M8: Admin & Ops | ... | ... | ... | ... |

2. **Top 3 Kẽ Hở Nguy Hiểm Nhất Hệ Thống Cần Fix Ngay Lập Tức**.
3. **Kế Hoạch Khắc Phục Tối Giản Theo Triết Lý Ponytail** (Chỉ sửa đúng dòng code nghẽn, không sinh code thừa).
```

---
*Tài liệu được biên soạn và chuẩn hóa theo Triết lý Ponytail & Senior Engineer Playbook 2.0. Đảm bảo tính cô lập 100%, bảo vệ context và tối ưu hóa chi phí token kiểm thử.*
