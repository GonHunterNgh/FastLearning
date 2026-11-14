# Báo Cáo Đo Đạc Cơ Sở & Lưới Bảo Hộ An Toàn (Phase 0 Baseline & Safety Net)

> **Dự án:** QuizFast (`/Users/nguyenthoai/opencode/test`)  
> **Nhánh thi công:** `develop`  
> **Commit SHA cơ sở:** `15fc877f9ab951894c65ef3c2872adc2a9a98b52`  
> **Commit SHA hiện tại (HEAD):** `ab7f7a94f0e698e84a28c306d15b02ba578fb7ff`  
> **Thời điểm xác lập:** 2026-11-14T12:17:30+07:00  
> **Tài liệu tham chiếu:** [PLAN.md](../PLAN.md) | [spec-frontend-refactoring-architecture.md](./spec-frontend-refactoring-architecture.md)

---

## 1. Kết Quả Kiểm Thử Toàn Diện (Full Test Suites & Build Baseline)

Mọi bài kiểm thử tự động của cả Frontend, Backend và quy trình đóng gói Build đều chạy thực tế và ghi nhận kết quả: **100% XANH, 0% THẤT BẠI (Zero Failures)**.

### 1.1 Frontend Unit & Integration Tests (`node --test 'tests/*.test.js'`)
- **Lệnh thực thi:** `cd frontend && npm test`
- **Số lượng file test:** 100 test files
- **Tổng số tests:** 598 tests
- **Trạng thái:**
  - ✅ **598 PASSED**
  - ❌ **0 FAILED**
  - ⏸️ **0 SKIPPED / CANCELLED**
- **Thời gian chạy:** **3.657s** (3657.19 ms)
- **Hệ thống kiểm thử tiêu biểu:**
  - `tests/test_modal_guards.test.js`: 6/6 tests pass (Scroll lock, ESC stack, multi-modal overlay).
  - `tests/test_spa_history_nav.test.js`: 8/8 tests pass (History popstate, hash, query preservation).
  - `tests/useStudySession.test.js`: 9/9 tests pass (Two-Flag Relearning, flip, answer, undo).
  - `tests/audioEngine.test.js` & `tests/kokoroClient.test.js`: 100% pass (AudioContext, Kokoro WASM, priority queue).
  - `tests/authSyncDelta.test.js` & `tests/syncRace.test.js`: 100% pass (Multi-tab locks, offline queue, tombstone).

### 1.2 Backend Integration Tests (`pytest tests/`)
- **Lệnh thực thi:** `cd backend && venv/bin/pytest tests/`
- **Môi trường:** Python 3.14.10, pytest-9.1.1, macOS Darwin
- **Số lượng file test:** 56 test files
- **Tổng số tests:** 368 tests
- **Trạng thái:**
  - ✅ **368 PASSED**
  - ❌ **0 FAILED**
  - ⚠️ **6 WARNINGS** (deprecation warnings từ thư viện bên ngoài: Starlette `TestClient` và SQLAlchemy datetime adapter)
- **Thời gian chạy:** **45.66s**
- **Các suite trọng yếu:**
  - `tests/test_sync_delta.py` & `tests/test_sync_delete.py`: 100% pass.
  - `tests/test_auth_and_db.py` & `tests/test_extension_routes.py`: 100% pass.
  - `tests/test_tts.py` & `tests/test_tts_prefetch_guard.py`: 100% pass.

### 1.3 Quy Trình Đóng Gói (Production Build Baseline)
- **Lệnh thực thi:** `cd frontend && npm run build`
- **Công cụ:** Vite v5.4.21
- **Kết quả:**
  - Modules transformed: **1.964 modules**
  - Thời gian build: **2.55s**
  - Chunks sinh ra: 29 assets (bao gồm WASM SIMD, vendor chunks, dynamic import chunks).
  - Mã thoát (exit code): **0 (Success)**

---

## 2. Đo Đạc Hiện Trạng & Profiler Baseline Của `App.jsx`

Hiện trạng file `frontend/src/App.jsx` trước khi tái cấu trúc:
- **Tổng số dòng code (LOC):** **2.711 dòng**
- **Khai báo Hooks:**
  - `useState`: **40 hooks**
  - `useEffect`: **27 hooks**
  - `useRef`: **19 refs**
  - `useCallback` / `useMemo`: **35 hooks**

### 2.1 Danh Mục 13 Cờ Trạng Thái Modal (Modal State Inventory)
Hiện tại `App.jsx` đang nắm giữ trực tiếp 13 cờ boolean mở/đóng modal cùng các handlers tương ứng:
1. `isCreateSetOpen`
2. `isCreateVocabOpen`
3. `isImportOpen`
4. `isSettingsOpen`
5. `isHandsFreeOpen`
6. `isAnalyticsOpen`
7. `isAdminOpen`
8. `isPushOnboardOpen`
9. `isVoiceOnboardOpen`
10. `isHelpOpen`
11. `isDailyGreetingOpen`
12. `isFeedbackOpen`
13. `canShowInstallCard`

### 2.2 Đánh Giá Bão Re-render & Ngưỡng Mở Cổng Phase 5 (Profiler Threshold)
- **Hiện tượng bão re-render:**
  - Khi mở bất kỳ modal nào $\rightarrow$ `App.jsx` re-render toàn bộ $\rightarrow$ tái đánh giá 40 state và render lại các container con nếu thiếu memoization chặt chẽ.
  - Khi người dùng lật thẻ trong chế độ học (`currentCardIndex` ở dòng 1321) $\rightarrow$ kích hoạt re-render ở cấp `App.jsx`.
  - Khi tiến trình `BatchFillRunner` phát tín hiệu tiến độ qua `setJob` / `setActiveBatchJob` $\rightarrow$ `App.jsx` re-render theo từng đợt từ được sinh.
- **Ngưỡng đo đạc làm mốc đối chiếu cho Phase 5 Gate:**
  - **Mục tiêu sau Phase 4:** Khi các Modal, BatchFill, Auth/Sync và StudySession được đóng gói vào các Context/Hooks chuyên biệt, số lần re-render không cần thiết của `App.jsx` khi lật thẻ hoặc gõ phím phải giảm về $\le 1$ lần (tối ưu nhất là 0 re-render tại `LibraryHome` / `App`).
  - **Quy tắc cổng Phase 5 (Sets & Folders Gate):**
    - Nếu số lần re-render khi thao tác set/folder $\le 1$: **ĐÓNG CỔNG PHASE 5**, giữ nguyên `sets`/`folders` tại `App.jsx` tuân thủ nguyên lý tối giản Ponytail (YAGNI).
    - Chỉ mở Phase 5 nếu profiler thực tế chứng minh prop-drilling vượt quá 2 re-render dư thừa trên mỗi thao tác.

---

## 3. Bản Hợp Đồng Hành Vi (Behavior Contract: 12 Bất Biến Của Hệ Thống)

Toàn bộ quá trình rút ruột `App.jsx` qua 6 Phase tiếp theo **BẮT BUỘC BẢO TOÀN NGUYÊN VẸN 100%** 12 hành vi cốt lõi sau:

| STT | Tên Hành Vi Bất Biến | Ràng Buộc Kỹ Thuật & Cơ Chế Bảo Vệ | File / Module Kiểm Soát |
|:---:|---|---|---|
| **1** | **Google Auth & Multi-Account** | Đọc token đồng bộ, hỗ trợ sliding refresh; phân vùng triệt để LocalStorage/IndexedDB theo namespace `quizfast_sets_u_${userId}`; cấm rò rỉ offline queue sang nick khác khi logout. | `src/context/SyncContext.jsx`<br/>`tests/test_user_storage_partitioning.test.js` |
| **2** | **F5 Tiếp Tục Phiên Học (SRS)** | Đang học câu 5/12 $\rightarrow$ F5 tải lại trang $\rightarrow$ tiếp tục đúng câu 6; khôi phục danh sách thẻ cần ôn, forgottenIds và tiến độ Two-Flag Relearning nguyên vẹn. | `src/context/StudySessionContext.jsx`<br/>`tests/useStudySession.test.js` |
| **3** | **Vuốt Thẻ 0-Render (60-120fps)** | `touchmove` dùng `dragOffsetRef` điều khiển trực tiếp `DOM style.transform`; tuyệt đối không gọi `setState` trong lúc vuốt thẻ; tắt `backdrop-filter` trên mobile. | `src/components/LearnMode.jsx`<br/>`src/components/Card3DContainer.jsx` |
| **4** | **Modal Stack & Sentinel Popstate** | Quản lý stack mảng; mở modal đẩy sentinel entry vào `history.state`; ESC/Back vật lý trên điện thoại chỉ đóng modal trên cùng (`closeTop()`) và chặn lùi trang web. | `src/components/modals/DialogStack.jsx`<br/>`tests/test_modal_guards.test.js` |
| **5** | **Kokoro AI Audio Offline & Fallback** | WASM SIMD Web Worker chạy nền 1 luồng; tự động fallback sang Azure TTS sau 400ms-700ms; lưu cả local blob và server audio vào IndexedDB; cấm in-thread fallback cho prefetch. | `src/services/kokoroClient.js`<br/>`src/services/audioEngine.js` |
| **6** | **Delta Sync & Folder Tombstones** | Bất biến `HydrationGate` chặn ghi đè mảng rỗng; xóa thư mục ghi tombstone `deleted_folder_ids`; khôi phục thư mục mẫu an toàn (`safeFolderRestore`). | `src/context/SyncContext.jsx`<br/>`tests/authSyncDelta.test.js` |
| **7** | **4-Tier Crash Guard & Safe Mode** | Tự động kích hoạt Safe Mode (`qf_safe_mode=1`) khi gặp $\ge 2$ crash/60s; khôi phục an toàn với 3 nút cứu hộ; bảo toàn 100% dữ liệu gốc trong IndexedDB. | `src/services/crashRecovery.js`<br/>`tests/test_crash_guard_and_recovery.test.js` |
| **8** | **Import Quizlet & Chunked Phonetics** | Textarea uncontrolled với `spellCheck={false}`; bóc tách TSV/cột thông minh; chunk 50 từ/request với concurrency=2; cache IPA vào LRU và IndexedDB. | `src/components/ImportModal.jsx`<br/>`tests/test_import_parser.test.js` |
| **9** | **Dark / Light Theme Anti-FOUC** | Script inline chống chớp sáng tại `<head>` của `index.html`; đồng bộ theme class `dark` / `light` với `localStorage('quizfast_theme')`; bảo vệ màu Crimson Red `#c0392b`. | `index.html`<br/>`tests/test_theme_tokens.test.js` |
| **10** | **BatchFillRunner Singleton Module** | `BatchFillRunner` giữ nguyên ở module level; chụp `setId` và auth session ở từng batch; huỷ job không làm mất thẻ đã điền; hook UI chỉ subscribe lắng nghe. | `src/hooks/useBatchFillJob.js`<br/>`tests/test_batch_fill_runner.test.js` |
| **11** | **Web Push & Service Worker** | Đăng ký push subscription an toàn; hiển thị CustomTimePickerModal; cấm spam thông báo hàng loạt (gộp batch 1 notification duy nhất). | `src/services/pushNotification.js`<br/>`tests/pushNotification.test.js` |
| **12** | **Ghim Sao & Chế Độ Thẻ Yếu** | Lọc thẻ sao (`studyScope === 'starred'`) hoặc thẻ yếu (`studyScope === 'weak'`); `resetSession` bảo toàn `forgottenIds` khi chuyển sang học từ yếu. | `src/context/StudySessionContext.jsx`<br/>`tests/useStudySession.test.js` |

---

## 4. Kết Luận Nghiệm Thu Phase 0 (Baseline Gate Sign-off)

- ✅ **Lưới an toàn đã được kích hoạt:** 100% tests FE (598/598), BE (368/368) và Build (2.55s) đều pass sạch sẽ.
- ✅ **Chỉ số ban đầu đã được đóng băng:** 2.711 LOC, 40 useState, 13 modal flags.
- ✅ **Bản hợp đồng 12 hành vi bất biến** đã được xác lập làm chuẩn đối chiếu cho toàn bộ quá trình thi công.
- 🎯 **Sẵn sàng chuyển giao:** Đủ điều kiện 100% để bước vào **Phase 1: Modal Manager & Dialog Stack (`components/modals/DialogStack.jsx`)**.
