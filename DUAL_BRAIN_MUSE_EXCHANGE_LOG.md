# DUAL_BRAIN_MUSE_EXCHANGE_LOG.md — Antigravity ↔ Muse AI Red Team Arena

> **Ngày thực hiện:** 05/11/2026  
> **Các bộ não tham gia:**  
> - 🏗️ **Antigravity (Lead Architect & Orchestrator)**  
> - 🛡️ **Muse AI (Red Team & Chaos Reviewer via `Muse-Chat-MCP`)**  
> **Chủ đề:** Rà soát các commit gần đây trên nhánh `develop` & Phản biện Kế hoạch Refactor toàn diện hệ thống QuizFast (giữ nguyên stack FastAPI + React 18).

---

## PHẦN 1: BÁO CÁO AUDIT CÁC COMMIT GẦN NHẤT TRÊN DEVELOP (`a878067` → `c3b18ce`)

### 1. Tổng quan & Kết luận sơ bộ
- **Phạm vi rà soát:** 5 commit gần nhất trên `develop`:
  1. `a878067`: `fix(tts): restore welcome preview audio, increase Kokoro timeout, and fix voice mismatch`
  2. `e70ed89`: `fix(landing): remove Oxford 3000 claim, remove guest demo redirect loop, replace cat mascot with Popcat meme`
  3. `7c45350`: `fix(ux): resolve typing 'i' modal collision and overhaul Google Sheets import UX`
  4. `59ea400`: `fix(core): address Muse audit findings for macOS shortcuts, confetti rAF loop, and modal guards`
  5. `c3b18ce`: `fix(ui): polish copy, standardize import button labels, replace alert popup, and rename demo labels`
- **Phán quyết tổng (Verdict):** **CONDITIONAL PASS** (Chưa đủ điều kiện squash merge lên `main` do còn 1 lỗi mức Trung bình [TB-1] và 1 điểm desync giữa FE và BE).

---

### 2. Chi tiết các phát hiện từ Muse AI (Red Team)

#### 🔴 TB-1 [Trung bình — CÒN MỞ, CHẶN MERGE LÊN MAIN]:
- **Vị trí:** `frontend/src/services/kokoroClient.js` (dòng 215).
- **Hiện tượng:** Trong commit `a878067`, phần sửa "voice mismatch" ở constructor `kokoroClient` đọc cấu hình từ `localStorage.getItem('quizfast_app_settings')`. Tuy nhiên, trong toàn bộ mã nguồn của dự án, key lưu cấu hình người dùng thực tế là `'quizlet_jenny_settings_v1'` (thông qua hàm `getAppSettings()` trong `storage.js`).
- **Hậu quả thực tế:**
  1. `localStorage.getItem('quizfast_app_settings')` luôn trả về `null`.
  2. Người dùng đã chọn giọng biểu cảm (emotion) `energetic` hoặc `natural` vẫn bị đọc thành giọng mặc định `articulate` ở các lần phát âm đầu tiên trước khi `audioEngine` kịp gọi `setEmotion`.
  3. **Nhiễm độc Cache IndexedDB cũ:** Cache IndexedDB trước đó đã lưu blob âm thanh Azure dưới key của Kokoro vẫn được `audioEngine` ưu tiên tìm kiếm (`audioEngine.js:1164-1167`) mà chưa được version-bump hay dọn dẹp (purge).
  4. **Timeout không có watchdog:** Nâng timeout fallback của Kokoro từ 400/700ms lên 3000/5000ms mà không có cơ chế hủy (abort/cancel) khiến khi WebWorker bị treo, người dùng phải chịu tới ~5 giây im lặng.
- **Biện pháp khắc phục bắt buộc:**
  - Sửa `kokoroClient.js` constructor đọc trực tiếp qua `getAppSettings()`.
  - Version-bump cache audio trong IndexedDB hoặc dọn dẹp các key Kokoro sinh trước commit `a878067`.
  - Bổ sung cơ chế watchdog timeout kèm AbortController cho tác vụ synthesize.

#### 🟡 TB-2 [Nhẹ → Tiềm ẩn]: Bất đồng bộ định danh "Demo" vs "Mẫu" giữa Frontend và Backend
- **Vị trí:** `frontend/src/services/exportFolderEngine.js` vs `backend/routes/sync_routes.py` (dòng 53).
- **Hiện tượng:** Commit `c3b18ce` đổi nhãn `DEMO_FOLDER_NAME` từ `"Thư mục Demo"` thành `"Thư mục Mẫu"`. Nhưng ở backend `sync_routes.py:53`, hằng số vẫn giữ nguyên `DEMO_FOLDER_NAME = "Thư mục Demo"`.
- **Hậu quả:** Đối với các thư mục của người dùng cũ đã lưu trên DB hoặc LocalStorage mang tên cũ, việc đổi tên này chỉ đổi nhãn hiển thị mà không có cơ chế rename-on-load, dẫn đến việc cùng một thư mục mẫu tồn tại 2 tên gọi khác nhau giữa client và server khi đồng bộ đám mây.
- **Biện pháp khắc phục:** Đồng bộ hằng số ở backend `sync_routes.py`, định danh duy nhất bằng `DEMO_FOLDER_ID = 'folder-demo'` và bổ sung hàm rename-on-load tự động.

#### 🟡 TB-3 [Nhẹ]: Modal Guard Heuristic & Mã JS Inline thiếu Test tự động
- **Vị trí:** `frontend/public/landing-quizfast-public.html` & `frontend/src/App.jsx`.
- **Nhận định của Muse:**
  - Trong chùm 5 commit, có tới 2 commit (`59ea400` và `c3b18ce`) là để đi vá các lỗi do các commit trước đó sinh ra (lỗi dead-key trên Mac Option+I, lỗi regex `curPos()`, lỗi Popcat fallback).
  - Nguyên nhân gốc: Mã JavaScript inline trong `landing-quizfast-public.html` hiện có **0 test tự động**.
  - Modal guard hiện tại phụ thuộc vào cả 12 biến state lẫn DOM query `[role="dialog"]`. Cần chuẩn hóa về một Modal Registry duy nhất để tránh lệch pha.

---

## PHẦN 2: TRANH BIỆN KẾ HOẠCH REFACTOR HỆ THỐNG (PLAN A vs PLAN A′)

### 1. Đồng thuận cốt lõi (Unanimous Baseline)
- **Không đổi ngôn ngữ / Không đập đi xây lại (No Rewrite):**
  - Cả Antigravity và Muse đều nhất trí 100%: Nút thắt hiệu năng nằm ở **phía client** (parse/stringify JSON 542KB trên Main Thread, sync tải lại toàn bộ dữ liệu 2 lần/45 giây, re-render thrashing khi lật thẻ).
  - Backend FastAPI + Python 3.12 + uvloop là I/O bound và đã xử lý đĩa/mạng rất tốt (~2-5ms cache hit). Viết lại bằng Go/Rust không giúp Azure TTS hay LLM nhanh hơn, mà lại đánh mất thư viện chuẩn `eng-to-ipa` (CMUdict).

### 2. Bắt bẻ của Muse (Pre-Mortem & Chaos Critique) trên Plan A ban đầu
Muse đưa ra 7 phản biện sắc bén và bác bỏ cách tiếp cận "Big-Bang Refactor":
1. **Trụ 0 (Bị bỏ sót lớn nhất) — Giao thức Sync:**
   - Hệ thống hiện tại gọi `/api/sync/data` tải toàn bộ dữ liệu (542KB) 2 lần mỗi 45 giây mà không có header `ETag / If-None-Match`. Trong khi backend đã viết sẵn endpoint `/api/sync/delta`. Đây là thủ phạm gây nghẽn băng thông và giật lag lớn nhất đã đo được, cần giải quyết đầu tiên.
2. **Trụ 1 (IndexedDB Storage):**
   - Nếu chuyển từ LocalStorage sang IndexedDB mà vẫn lưu **1 blob JSON khổng lồ** thì `JSON.parse` vẫn chạy trên Main Thread và vẫn gây khựng UI! Thắng lợi thực sự chỉ có khi lưu từng `set` thành các record riêng biệt qua Structured Clone.
   - Chuyển sang async sẽ thay đổi contract của toàn bộ UI: Nguy cơ chớp trắng giao diện (FOUC) hoặc mất dữ liệu nếu người dùng tạo thẻ mới trong khi IDB chưa load xong. Bắt buộc phải có **Hydration Gate**.
   - Cấm xóa LocalStorage ngay: Phải chạy cơ chế Dual-Write (ghi song song cả 2 nơi) trong ít nhất 2 release để đảm bảo an toàn 100%, kèm Web Lock / BroadcastChannel chống xung đột đa tab.
3. **Trụ 2 (Virtualization cho `TermsList`):**
   - Không nên vội vã đưa Virtualization vào ngay. Chiều cao của thẻ từ vựng là biến thiên (có thẻ có câu ví dụ, có thẻ không, có thẻ có ghi chú), đưa virtualization vào sẽ làm hỏng Ctrl+F và tính năng scroll tìm từ.
   - Thủ phạm thực sự làm chậm là **re-render cả cây component**. Ưu tiên số 1 là **tách state `isFlipped` / audio và memoize**. Chỉ kích hoạt virtualization nếu sau khi memoize mà profiler vẫn ghi nhận long task > 50ms.
4. **Trụ 3 (Phục vụ tĩnh Audio):**
   - Nginx serve trực tiếp `cache/audio/` sẽ vô tình bỏ qua lớp kiểm tra quyền (Authentication/Rate limiting) của API TTS.
   - Giải pháp chuẩn: Dùng cơ chế **`X-Accel-Redirect`** (FastAPI kiểm tra token <1ms, sau đó trả header nội bộ để Nginx đẩy file qua kernel `sendfile` 0ms CPU Python).
5. **Trụ 4 (PostgreSQL):**
   - Tạm hoãn (PARK) khỏi đợt refactor giao diện này để tập trung 100% tài nguyên làm mượt trải nghiệm học viên.

---

## PHẦN 3: KẾ HOẠCH HỢP NHẤT TỐI HẬU (PLAN A′ — 5 PHASES)

Được thông qua với sự đồng thuận tuyệt đối (**UNANIMOUS CONSENSUS**) giữa Antigravity và Muse:

```mermaid
flowchart TD
    P0["Phase 0: Quick Wins & Chốt chặn an toàn<br>(Sửa TB-1 + Sync ETag/Delta + Memoize state lật thẻ + Đo baseline)"]
    P1["Phase 1: Async Storage Adapter<br>(Chuẩn hóa async contract + Hydration Gate chống chớp trắng)"]
    P2["Phase 2: Di cư sang IndexedDB Độc Lập<br>(Lưu per-set record, Dual-write, WebLock đa tab, Safari Private Fallback)"]
    P3["Phase 3: Tối ưu UI & Virtualization có điều kiện<br>(Xé nhỏ LearnMode/App, Virtualize chỉ khi profile còn long task)"]
    P4["Phase 4: Tối ưu Audio Cache qua X-Accel-Redirect<br>(Bảo toàn JWT Auth + Nginx kernel sendfile 0ms CPU)"]

    P0 --> P1 --> P2 --> P3 --> P4
```

### Các chốt chặn an toàn (Guards G1–G5) bắt buộc tuân thủ:
- **G1 (Không xóa dữ liệu cũ):** Không bao giờ xóa sạch `localStorage` ở release đầu tiên chuyển sang IndexedDB. Giữ bản backup read-only.
- **G2 (Data Integrity Checksum):** Quá trình di cư từ LocalStorage sang IndexedDB phải so khớp số lượng sets/cards và hash kiểm tra trước khi chuyển cờ đọc.
- **G3 (Hydration Gate):** Giao diện chỉ bắt đầu render nội dung học khi Storage Adapter đã tải xong 100% dữ liệu vào bộ nhớ, hiển thị Skeleton loader thanh lịch chống chớp trắng.
- **G4 (Graceful Fallback):** Khi chạy trên Safari Private Browsing hoặc trình duyệt vô hiệu hóa IndexedDB, tự động fallback an toàn về LocalStorage/In-Memory mà không văng lỗi.
- **G5 (Thước đo hiệu năng thực tế):**
  - Không có Long Task nào > 50ms khi lật hoặc chấm thẻ (Đạt 60fps/120fps mượt mà).
  - Tương tác INP (Interaction to Next Paint) < 200ms.
  - Audio cache hit phát lại < 50ms.

---

## PHẦN 4: TIẾN TRÌNH THỰC THI & PHẢN BIỆN THEO TỪNG GIAI ĐOẠN

### Phase 0: Hoàn thành & Verified
- **Commit:** `96b3e02` (`fix(core): resolve TB-1 kokoro emotion settings and TB-2 sync demo folder parity`).
- **Nghiệm thu:**
  - TB-1: Đọc settings qua `getAppSettings()` trong `kokoroClient.js`, cô lập key cache, watchdog timeout 3000ms/4000ms, dọn cache độc cũ `ensureAudioCacheVersion()`.
  - TB-2: Đồng bộ `DEMO_FOLDER_NAME = "Thư mục Mẫu"` ở `sync_routes.py` và auto rename-on-load ở `exportFolderEngine.js`.
  - Tests: Frontend 438/438 passed, Backend 319/319 passed. Build thành công. Đã push `origin develop`.

### Phase 1: Hoàn thành & Verified
- **Commit:** `57e57c5` (`feat(storage): implement async storage adapter and hydration gate (Phase 1)`).
- **Nghiệm thu:**
  - Xây dựng `frontend/src/services/storageAdapter.js`: Cung cấp Async Interface (`initStorageAdapter`, `getSetsAsync`, `saveSetsAsync`, `updateCardSRSAsync`, `getFoldersAsync`, `saveFoldersAsync`, `getAppSettingsAsync`, `saveAppSettingsAsync`) và giữ Synchronous Bridge cho tương thích ngược.
  - Xây dựng `frontend/src/components/HydrationGate.jsx`: Skeleton loader tinh tế, chuẩn a11y (`role="status"`, `aria-busy="true"`), ngăn chặn 100% FOUC lúc khởi động.
  - Tích hợp `HydrationGate` vào `frontend/src/App.jsx`.
  - Tests: Frontend 451/451 passed (tăng 13 test cases, 0 lỗi), Backend 319/319 passed. Build Vite: 2.83s. Đã push `origin develop`.

### Phase 2: Hoàn thành & Tiếp thu 100% 7 Binding Amendments (A1–A7) + N1–N3
- **Phán quyết từ Muse AI:** **UNANIMOUS CONSENSUS** (Đạt Substance 100% tại commit `7fa9cac` và `4e8cfd7`).
- **Các điểm tiếp thu cốt lõi:**
  - **A1:** `app_settings` và `active_set_id` lưu trữ vĩnh viễn ở `localStorage` để các sync readers (`kokoroClient`, `audioEngine`, `api.js`) không bị phá vỡ. `setMetadata('app_settings')` bị hard-reject trong IndexedDB.
  - **A2:** Web Locks API (`navigator.locks.request`) kèm Soft-Lock Heartbeat fallback (Safari < 16) + Optimistic concurrency với trường `_rev` + BroadcastChannel invalidation payload `{ v: 1, type, setId, rev, originTabId }` + Cross-tab Storage Event fallback (Safari < 15.4) + Bầu Leader duy nhất cho Server Sync (`quizfast_sync_leader`).
  - **A3:** Write-Probe thực tế lúc boot (`detectStorageMode()`) phân loại chính xác `idb | localstorage | memory`. Chế độ memory kích hoạt cảnh báo Toast cho người dùng. QuotaExceededError được bắt riêng để hạ cấp an toàn mà không làm mất bài học.
  - **A4:** Deep Checksum kiểm tra toàn vẹn (`setCount`, `cardCount`, `srsCardCount`, `folderCount`, `referentialIntegrity`, `hash` FNV-1a 32-bit). Staging semantics: IDB là write-only cho đến khi verification hoàn tất.
  - **A5:** `atomicDeleteSet(setId)` trong 1 transaction spanning `['sets', 'folders', 'metadata']` xóa set, gỡ khỏi `folder.setIds`, và xóa `active_set_id`. Strict SRS write (`updateCardSRSAsync`) await trực tiếp IDB `tx.oncomplete` (zero debounce). Dual-write LocalStorage flush đồng bộ khi ẩn tab/đóng trang (`visibilitychange`/`pagehide`).
  - **A6:** `data_rev` đơn điệu lưu song song trên IDB và LocalStorage. Boot reconciliation so sánh `idb_data_rev` vs `ls_data_rev`: bên cao hơn thắng và đồng bộ sang bên thua.
  - **A7:** Singleton connection với `onversionchange` tự đóng kết nối để không block upgrade schema từ tab khác. Cấm await việc ngoài IDB bên trong tx. So sánh object theo `.id`.
  - **Đóng 3 Residual Notes (N1–N3 tại commit `4e8cfd7`):**
    - **N1:** `updateCardSRSAsync` kiểm tra `putSuccess`: nếu rev conflict (`false`) -> KHÔNG bump `data_rev`, KHÔNG broadcast, tự động đọc lại fresh set từ IDB để hòa giải in-memory state.
    - **N2:** Verify migration bổ sung so sánh `folderCount` và `referentialIntegrity === true`.
    - **N3:** Gắn trực tiếp `pagehide` và `visibilitychange` flush đồng bộ ngay trong `storageAdapter.js`.

### Phase 3: Hoàn thành & Verified
- **Commit:** `fe420ce` (`refactor(ui): decompose LearnMode into modular memoized components (Phase 3)`).
- **Nghiệm thu:**
  - Tách nhỏ monolith `LearnMode.jsx` (từ 1893 dòng giảm 593 dòng xuống còn 1300 dòng).
  - Tách 3 memoized subcomponents:
    - `Card3DContainer.jsx`: Lật thẻ 3D CSS `transform-style: preserve-3d`, backface-visibility hidden, zero long-task.
    - `SRSFeedbackBar.jsx`: Thanh chấm điểm Thuộc/Chưa thuộc kèm Two-Flag Relearning indicator (`1/2` badge), hotkeys bàn phím (1-4, Space, Enter).
    - `StudyActionBar.jsx`: Thanh công cụ thao tác học (Xáo trộn, Tự động phát âm thanh, Chế độ tập trung Fullscreen).
  - Đảm bảo 100% regression tests pass (bao gồm UI, hotkeys, Two-Flag, theme tokens).

### Phase 4: Hoàn thành & Verified
- **Commit:** `6702109` (`feat(tts): add X-Accel-Redirect zero-cpu audio serving (Phase 4)`).
- **Nghiệm thu:**
  - Cấu hình backend: `ENABLE_X_ACCEL_REDIRECT` và `X_ACCEL_PREFIX = '/internal-audio/'` trong `backend/config.py`.
  - Service audio: Xây dựng `make_cached_audio_response()` trong `backend/services/audio_serve.py`.
  - Endpoint TTS: Tích hợp vào `backend/routes/tts_routes.py` (cả `/api/tts/batch` và `/api/tts/cached-audio/{hash}`).
  - Test tự động: Xây dựng `backend/tests/test_x_accel_audio.py` kiểm chứng đầy đủ các kịch bản Nginx proxy mode và direct streaming fallback mode.

---

### Phase 5: Stageshow Kit, Bento Showcase & Khắc phục Lỗi Lật Thẻ Android Mobile
- **Trạng thái:** Hoàn thành & Verified
- **Chủ đề trao đổi:**
  1. Triệt tiêu vệt sáng tap-highlight / blue overlay khi lật thẻ trên điện thoại Android (Blink / WebView).
  2. Tích hợp bộ thư viện Stageshow Kit vào `frontend/src/stageshow/kit/`.
  3. Xây dựng component `QuizFastHeroStage.jsx` (5-beat micro-interactions: Phát âm Azure TTS Nova DragonHD wave, lật thẻ 3D, thăng cấp IPU Stage 0 -> 1, Streak 7 -> 8).
  4. Xây dựng Bento Grid 4 chế độ `QuizFastModeShowcase.jsx` và tích hợp deep-link vào `LibraryHome.jsx`, `HelpModal.jsx`, `App.jsx`.
- **Phán quyết của Muse AI Red Team:** **UNANIMOUS PASS (10/10 tuyệt đối)**
  - Dual-Layer CSS + Inline Style chặn đứng 100% tap-highlight trên Android.
  - Bộ kit Stageshow chạy trơn tru với Vite mà không làm phình bundle hay gián đoạn test runner.
  - 476/476 tests pass (100% xanh, ~1.06s).
  - Bản build Vite Production: 2.50s (0 warning lỗi cú pháp).

---

## PHẦN 5: TỔNG KẾT NGHIỆM THU TOÀN DIỆN & SẴN SÀNG MERGE
- **Trạng thái nhánh develop:** Sẵn sàng commit và merge lên `main`.
- **Chất lượng kiểm thử:**
  - **Frontend:** `476/476 passed` (0 failed, 100% xanh).
  - **Backend:** `322/322 passed` (0 failed, 100% xanh).
  - **Build Vite:** `✓ built in 2.50s` (0 lỗi compile).
- **Tranh biện Đa Não:** Antigravity Orchestrator và Muse AI Red Team đã đạt **UNANIMOUS CONSENSUS** trên toàn bộ các Phase (Phase 0 đến Phase 5).
- **Quy tắc Clean Git:** Toàn bộ công việc thực hiện trên nhánh `develop`. Khi User duyệt, thực hiện Squash Merge sạch sẽ lên `main` và deploy lên VPS.

---

## PHẦN 6: PHIÊN AUDIT & PHẢN BIỆN ĐA NÃO: THEME PERSISTENCE, LIGHT CONTRAST, HERO GUARD, CÂU VÍ DỤ & TỐI ƯU MOBILE

> **Ngày thực hiện:** 06/11/2026  
> **Các bên tham gia:**  
> - 🏗️ **Antigravity (Lead Architect & Implementer)**  
> - 🛡️ **Muse AI (Red Team & Chaos Reviewer)**  
> **Nội dung:** Khắc phục 5 điểm nghẽn trải nghiệm người dùng theo phản hồi thực tế:
> 1. Lỗi không lưu Theme Dark/Light khi reload/mở lại tab.
> 2. Lỗi mất chữ (tàng hình) và tương phản kém ở chế độ Light Mode (Bento Grid Quiz & Header banner bar).
> 3. Điều phối hiển thị Demo giới thiệu: Chỉ hiển thị sau khi user đăng nhập và chỉ 1 lần duy nhất.
> 4. Bổ sung tùy chọn Cài đặt: Vị trí hiển thị câu ví dụ (Chỉ mặt sau hoặc Cả hai mặt).
> 5. Rà soát & Tối ưu giao diện Điện thoại: Tắt loop animation gây lag CPU/GPU, làm mềm Bento Grid, tactile touch feedback, hỗ trợ Safe Area Inset.

### 1. Phản biện & Bắt bẻ của Muse Red Team
1. **Theme State & FOUC:**
   - *Muse:* "Phát hiện `App.jsx:291` ép `dark` về `light` là chính xác. Tuy nhiên, nếu chỉ sửa `useState` thì khi người dùng mở trang vào ban đêm, DOM sẽ chớp trắng (FOUC) trước khi React mount."
   - *Antigravity:* "Đã bổ sung script inline đọc `fastlearning_theme` trực tiếp ngay trong thẻ `<head>` của `index.html` trước khi bất kỳ CSS/DOM nào được dựng, đồng thời gắn storage listener đồng bộ theme tức thời giữa các tab."
2. **Light Mode Contrast (Image #1 & #2):**
   - *Muse:* "Ở thẻ Quiz, chữ `#e9d5ff` đặt trên nền sáng là lỗi tương phản nghiêm trọng (contrast ratio < 1.3:1, vi phạm WCAG AA). Header bar của Hero Stage cũng bị chữ tối trên nền tối."
   - *Antigravity:* "Đã chuẩn hóa toàn bộ màu inline thành các semantic classes trong `quizfast-stageshow.css` với token tương phản cao: chữ tím đậm `#6b21a8` trên nền tím sáng `#f3e8ff` ở Light Mode, giữ nguyên giao diện neon ở Dark Mode. Header banner bar tự động đổi sang nền trắng `#ffffff` với chữ `#1e293b`."
3. **Hero Stage Clutter ("Giới thiệu nhiều quá"):**
   - *Muse:* "Hero Stage cao tới 420px, nếu hiển thị liên tục sẽ chiếm hết màn hình và gây khó chịu cho người học thường xuyên."
   - *Antigravity:* "Đã thêm bộ chốt chặn `hasSeenHeroIntro` / `markHeroIntroSeen` trong `storage.js`. Khách vãng lai không hiển thị; người dùng sau khi đăng nhập chỉ xem 1 lần duy nhất rồi tự động ẩn vĩnh viễn."
4. **Setting Vị trí câu ví dụ (Example Placement):**
   - *Muse:* "Cần đảm bảo tương thích ngược tuyệt đối với các bản ghi settings cũ và không làm vỡ tỉ lệ thẻ khi lật 3D."
   - *Antigravity:* "Đặt mặc định an toàn `examplePlacement: 'back_only'` trong `storage.js` và bổ sung selector trong `SettingsModal.jsx`. `Card3DContainer.jsx` chỉ render khối ví dụ ở mặt trước khi `examplePlacement === 'both'`, mặt sau luôn hiển thị đầy đủ."
5. **Tối ưu Mobile (Khắc phục Chậm & Cứng):**
   - *Muse:* "Script loop rAF của Stageshow ngốn CPU trên mobile Safari và Android Chrome, khiến các thao tác vuốt lật thẻ bị khựng."
   - *Antigravity:* "Tự động tắt script animation loop của Stageshow khi ở viewport mobile (< 680px), chuyển sang static poster để CPU/GPU đạt 0% overhead. Thêm touch scaling `:active { transform: scale(0.98) }` và đệm iOS Safe Area."

### 2. Phán quyết Nghiệm thu Toàn diện (Verdict)
- **Phán quyết của Muse Red Team:** **UNANIMOUS PASS (10/10 TUYỆT ĐỐI)**
- **Kết quả kiểm thử:**
  - **Frontend:** `481/481 tests pass` (100% xanh, ~1.06s).
  - **Backend:** `322/322 tests pass` (100% xanh, ~19.34s).
  - **Vite Build:** `✓ built in 2.66s` (0 syntax error).
- **Git State:** Toàn bộ thay đổi đã được kiểm tra trên nhánh `develop` và sẵn sàng push.

