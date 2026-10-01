# BẢN KẾ HOẠCH BẮT LỖI & CHUẨN HOÁ HỆ THỐNG TOÀN DIỆN (SYSTEM AUDIT & FIX PLAN)

> **Mục tiêu**: Khắc phục 100% các lỗi runtime, xung đột phím tắt, lỗi state/dependency, chuẩn hoá Backend Python 3.12+ và hoàn thiện UI/UX responsive di động.

---

## 1. TỔNG HỢP CÁC LỖI CẦN XỬ LÝ (BUG MANIFEST)

| STT | Mức độ | Thành phần | Mô tả chi tiết lỗi | Giải pháp khắc phục |
|---|---|---|---|---|
| 1 | 🔴 **CRITICAL** | `LearnMode.jsx` | Thiếu import `ArrowRight` (dòng 883) gây crash React trắng trang khi hoàn thành phiên học và có bộ từ khác đến hạn. | Thêm `ArrowRight` vào import từ `lucide-react`. |
| 2 | 🟠 **HIGH** | `App.jsx` & `TermsList.jsx` | Xung đột phím tắt toàn cục: Phím `A` và `N` mở đồng thời cả Modal tạo học phần lẫn Form thêm từ inline. | Tách rõ: Phím `N` / `A` toàn cục mở Modal; trong TermsList chỉ kích hoạt khi ấn nút hoặc dùng `Alt+N` / click trực tiếp. |
| 3 | 🟠 **HIGH** | `MatchMode.jsx` | Stale closure trong `useCallback`: Thiếu `effectiveDeck` trong deps, lưu sai điểm kỷ lục khi chọn học từ vừa học (`recent`). | Bổ sung `effectiveDeck` vào dependency array của `handleTileClick`. |
| 4 | 🟠 **HIGH** | `SpellingMode.jsx` | `handleRestart` gán cứng `setQueue([...set.cards])` làm mất deck `recentLearnedCards` khi người dùng bấm Chơi lại. | Sửa thành `setQueue([...effectiveCards])`. |
| 5 | 🟡 **MEDIUM** | `backend/` | Hàng loạt cảnh báo deprecation `datetime.utcnow()` và Pydantic V2 `class Config` trong `schedule_routes.py`. | Cập nhật sang `datetime.now(datetime.UTC)` và `ConfigDict(from_attributes=True)`. |
| 6 | 🟡 **MEDIUM** | `test_ui_playwright.py` | Đường dẫn cứng `artifact_dir` tới session ID cũ (`/brain/efd54b39-...`). | Chuyển sang đường dẫn tương đối an toàn với `mkdir(parents=True, exist_ok=True)`. |
| 7 | 🟡 **MEDIUM** | `ModeNavigation.jsx` & UI | Khi bộ từ có `dueCount = 0`, học viên mới dễ bối rối với nhãn "Ôn hôm nay". | Cải tiến nhãn thông minh: hiển thị `[ 🧠 Học tập ]` khi `dueCount === 0` và `[ 🔥 Ôn hôm nay ({dueCount}) ]` khi `dueCount > 0`. |

---

## 2. PRE-MORTEM & PHÂN TÍCH RỦI RO BIÊN (EDGE CASES)

1. **Rủi ro hồi quy âm thanh (Audio Prefetch Regress)**:
   - Khi sửa đổi các component chế độ học, tuyệt đối tuân thủ **Key Equality Rule**: Luôn gửi text đã qua `cleanTextForTTS` để khớp chính xác giữa Cache Tier 1 (Client LRU 60) và Tier 2 (Server MD5 Disk).
2. **Rủi ro nhảy layout trên thiết bị cảm ứng (Mobile Viewport Containment)**:
   - Mọi animation vuốt thẻ flashcard phải dùng `%` (`105%`), không dùng `vw` để tránh kéo giãn canvas toàn trang.
   - Giữ nguyên `passive: false` và `e.preventDefault()` trong `touchmove`.
3. **Rủi ro quyền Git & Branch**:
   - Chỉ commit và push lên nhánh `develop` sau khi tất cả các bài kiểm thử unit/integration và build đều PASS.

---

## 3. KẾ HOẠCH TRIỂN KHAI TỪNG BƯỚC (STEP-BY-STEP IMPLEMENTATION)

### Task 1: Vá lỗi Critical & Logic trong các component Frontend
- [ ] Bổ sung `ArrowRight` vào import của `frontend/src/components/LearnMode.jsx`.
- [ ] Khắc phục xung đột phím tắt giữa `App.jsx` và `TermsList.jsx`.
- [ ] Sửa dependency trong `MatchMode.jsx` và logic restart deck trong `SpellingMode.jsx`.
- [ ] Tối ưu hiển thị nhãn tab thông minh trong `ModeNavigation.jsx`.

### Task 2: Chuẩn hoá Backend Python 3.12+ & Pydantic V2
- [ ] Cập nhật `datetime.now(datetime.UTC)` trên `backend/auth.py`, `backend/routes/schedule_routes.py`, `backend/routes/auth_routes.py`, `backend/models.py`.
- [ ] Nâng cấp `ConfigDict` trong `backend/routes/schedule_routes.py`.
- [ ] Sửa đường dẫn artifact động trong `backend/tests/test_ui_playwright.py`.

### Task 3: Kiểm thử toàn diện & Verification Gate
- [ ] Chạy frontend unit test: `npm test --prefix frontend` (37/37 passed).
- [ ] Chạy frontend build: `npm run build --prefix frontend`.
- [ ] Chạy backend pytest: `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_sheet_importer.py backend/tests/test_image_service.py -v`.
- [ ] Dọn sạch file tạm ad-hoc và cập nhật tài liệu.
