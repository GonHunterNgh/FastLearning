# Chế độ Học (Learn) & Kiểm tra (Test) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng 2 chế độ Học (Learn - lướt học không lưu trạng thái) và Kiểm tra (Test - tự đánh giá lưu trạng thái kèm 3 trường hợp chuyển bộ từ và màn hình tổng kết học lại các từ chưa thuộc) theo chuẩn Quizlet.

**Architecture:** Mở rộng giao diện React với thanh chuyển Mode Tabs dưới tiêu đề học phần. Thêm các hàm quản lý tiến độ kiểm tra trong `storage.js`. Tạo component `ModeNavigation`, `LearnMode` và `TestMode`, tích hợp vào `App.jsx` kèm xử lý tự động refresh khi chuyển bộ từ đã hoàn thành.

**Tech Stack:** React 18, Vite, Vanilla CSS (Quizlet Dark Mode tokens: `#0a092d`, `#2e3856`, `#4255ff`, `#23b26d`, `#ff5263`), Azure Speech TTS REST client.

**Spec:** `docs/superpowers/specs/2026-09-10-learn-and-test-modes-design.md`

## Global Constraints
- Không dùng `httpx.get()` hay Playwright để scrape Quizlet (đã có urllib scraper chuẩn).
- BẮT BUỘC gọi `cleanTextForTTS` khử tag loại từ `(n)`, `(v)` trước khi phát âm.
- Không dùng ký tự `->` trực tiếp trong mã nguồn JSX (dùng `→` hoặc `&gt;`).
- Giao diện chuẩn Dark Mode Quizlet tokens, responsive, phím tắt mượt mà.

---

### Task 1: Mở rộng Data Model & Helper Functions trong `storage.js`

**Files:**
- Modify: `frontend/src/services/storage.js`
- Test: `frontend/tests/storage.test.js` hoặc script test node

**Interfaces:**
- Consumes: `getSets()`, `saveSets(sets)`
- Produces:
  - `getActiveStudyMode()`: trả về chế độ đã lưu (mặc định là `'learn'`).
  - `setActiveStudyMode(mode)`: lưu `'learn' | 'test' | 'flashcards'` vào localStorage.
  - `getSetTestProgress(set)`: `{ testedCount, masteredCount, unmasteredCount, totalCount, state: 'untested'|'in_progress'|'completed' }`
  - `updateCardTestStatus(sets, setId, cardId, status)`: cập nhật `testStatus` của card và lưu vào storage.
  - `resetSetTestStatus(sets, setId)`: reset toàn bộ `testStatus` của cards trong set về `'untested'`.
  - `filterCardsForRetry(set)`: trả về danh sách các cards có `testStatus === 'learning'`.

- [ ] **Step 1: Viết test cho helper functions trong storage**
Tạo file kiểm thử hoặc kiểm tra nhanh logic `getSetTestProgress`, `updateCardTestStatus`, `resetSetTestStatus`.

- [ ] **Step 2: Triển khai các hàm helper trong `storage.js`**
Bổ sung `testStatus: 'untested' | 'mastered' | 'learning'` mặc định cho các thẻ và các hàm xử lý tính toán tiến độ.

- [ ] **Step 3: Kiểm tra chạy thử hàm helper**
Đảm bảo các trạng thái TH1 (`untested`), TH2 (`in_progress`), TH3 (`completed`) được phân loại chính xác.

- [ ] **Step 4: Commit**
`git commit -m "feat(storage): add test progress helpers and status tracking"`

---

### Task 2: Xây dựng Component `ModeNavigation.jsx` & CSS

**Files:**
- Create: `frontend/src/components/ModeNavigation.jsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `activeMode` ('flashcards' | 'learn' | 'test'), `onSelectMode(mode)`, `testProgress`
- Produces: Thanh điều hướng 3 tabs chuẩn Quizlet với badge tiến độ trực quan.

- [ ] **Step 1: Tạo component `ModeNavigation.jsx`**
Hiển thị 3 nút bấm tab:
  - 🎴 Thẻ ghi nhớ
  - 🧠 Học
  - 📝 Kiểm tra (hiển thị badge tiến độ nếu đang làm dở)

- [ ] **Step 2: Viết CSS cho `ModeNavigation` trong `index.css`**
Thanh tab nền mờ `#1a1d28`, viền `#2e3856`, active tab highlight `#4255ff`, hiệu ứng hover và transitions mượt mà.

- [ ] **Step 3: Commit**
`git commit -m "feat(ui): create ModeNavigation component and styling"`

---

### Task 3: Xây dựng Component `LearnMode.jsx` (Chế độ Học)

**Files:**
- Create: `frontend/src/components/LearnMode.jsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `cards`, `onBackToFlashcards`
- Produces: Giao diện học tập trung, lướt 30 từ, nghe phát âm tự động, lật thẻ, không lưu trạng thái.

- [ ] **Step 1: Tạo component `LearnMode.jsx`**
  - Hiển thị từng thẻ từ vựng với mặt trước (từ, phiên âm IPA, loại từ, câu ví dụ) và mặt sau (định nghĩa, dịch nghĩa).
  - Tích hợp phát âm Azure Speech TTS qua `playAudio()` và `cleanTextForTTS`.
  - Phím tắt: `Space` lật thẻ, `← / →` chuyển từ, `S` phát âm từ vựng.
  - Nút chuyển chế độ tự động đọc khi lật sang từ mới.
  - Thanh tiến trình: `X / N từ`.

- [ ] **Step 2: Thêm CSS chuyên biệt cho LearnMode**
Giao diện tập trung tối đa, không xao nhãng, có nút quay lại Thẻ ghi nhớ.

- [ ] **Step 3: Commit**
`git commit -m "feat(learn): implement LearnMode component with audio and hotkeys"`

---

### Task 4: Xây dựng Component `TestMode.jsx` (Chế độ Kiểm tra & 3 TH chuyển Set)

**Files:**
- Create: `frontend/src/components/TestMode.jsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `set`, `onUpdateSets(newSets)`, `onBackToFlashcards`
- Produces:
  - Luồng kiểm tra từng từ với 2 nút: "Chưa thuộc" (phím 1) & "Đã thuộc" (phím 2).
  - Xử lý TH1 (bắt đầu mới), TH2 (resume hoặc restart), TH3 (auto-refresh).
  - Màn hình kết quả tổng kết (Mastered vs Learning) và nút "Tiếp tục học các từ chưa thuộc".

- [ ] **Step 1: Triển khai logic kiểm tra từng từ và phím tắt trong `TestMode.jsx`**
  - Hiển thị câu hỏi / từ vựng hiện tại.
  - Phím `Space` lật mặt thẻ xem định nghĩa.
  - Nút ❌ **Chưa thuộc** (phím `1` hoặc `←`) -> lưu `testStatus = 'learning'`.
  - Nút ✅ **Đã thuộc** (phím `2` hoặc `→`) -> lưu `testStatus = 'mastered'`.
  - Tự động chuyển ngay sang câu tiếp theo.

- [ ] **Step 2: Xử lý TH2 (Resume màn hình đang làm dở)**
  - Nếu `0 < testedCount < totalCount`, hiển thị banner/card cho phép chọn: "Tiếp tục bài kiểm tra" hoặc "Bắt đầu lại".

- [ ] **Step 3: Xây dựng Màn hình Tổng kết kết quả (Test Results Summary)**
  - Tỷ lệ % hoàn thành và số từ đã thuộc.
  - 2 danh sách phân loại: "Từ đã thuộc" (Mastered) và "Cần ôn lại" (Chưa thuộc).
  - Nút **"Tiếp tục học các từ chưa thuộc"**: chỉ đưa các từ có `testStatus === 'learning'` vào vòng kiểm tra mới.
  - Nút **"Học lại toàn bộ"**: reset toàn bộ 30 từ về `untested` và bắt đầu lại.

- [ ] **Step 4: Commit**
`git commit -m "feat(test): implement TestMode with 3 switching cases and results summary"`

---

### Task 5: Tích hợp vào `App.jsx` & Xử lý Tự động Refresh TH3 & Ghi nhớ Mode

**Files:**
- Modify: `frontend/src/App.jsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Quản lý state `activeMode` khởi tạo từ `getActiveStudyMode()` (mặc định `'learn'`). Khi chuyển mode, gọi `setActiveStudyMode(mode)` để lưu vào `localStorage`.
- Khi đổi `activeSetId` (chuyển sang bộ từ vựng khác):
  - Kiểm tra nếu bộ từ mới đã hoàn thành trước đó (TH3: 100% cards đã test), tự động gọi `resetSetTestStatus` để refresh lại như mới cho người dùng.
- Hiển thị đúng component tương ứng với `activeMode`.

- [ ] **Step 1: Cập nhật `App.jsx` tích hợp `ModeNavigation`, `LearnMode`, `TestMode` và `getActiveStudyMode()`**
- [ ] **Step 2: Viết logic auto-refresh TH3 trong `useEffect` khi `activeSetId` đổi**
- [ ] **Step 3: Kiểm tra build frontend bằng `npm run build --prefix frontend`**
- [ ] **Step 4: Commit**
`git commit -m "feat(app): integrate study modes, mode persistence, and auto-refresh logic"`

---

### Task 6: Kiểm thử toàn diện với Playwright & Nghiệm thu

**Files:**
- Modify: `backend/tests/test_ui_playwright.py`

- [ ] **Step 1: Viết test Playwright kiểm thử toàn bộ luồng mới:**
  - Chuyển tab sang Learn -> lướt thẻ, nghe audio.
  - Chuyển tab sang Test:
    - Kiểm tra đánh dấu "Đã thuộc" và "Chưa thuộc".
    - Kiểm tra hoàn thành bài test hiển thị màn hình tổng kết.
    - Bấm "Tiếp tục học các từ chưa thuộc".
    - Kiểm tra TH2 resume.
    - Kiểm tra chuyển set tự động refresh TH3.
- [ ] **Step 2: Chạy kiểm thử Playwright**
  - Chạy `backend/venv/bin/python backend/tests/test_ui_playwright.py`.
- [ ] **Step 3: Commit**
`git commit -m "test(ui): add Playwright end-to-end tests for Learn and Test modes"`
