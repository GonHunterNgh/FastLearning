# Kế Hoạch & Checklist Debug UX FastLearning — 27/10/2026
Được phê duyệt bởi User, triển khai theo mô hình Manager-Orchestrator.
Nhánh: `ux-debug-all-sprints`

---

## Danh Sách Sprint & Tiến Độ Thực Tế

- [x] **Sprint 0: Hotfix Chính tả (A1) & Timer Quiz** (Deploy ngay) — Commit: `b1e9957`
  - [x] Tái hiện và xác nhận cơ chế phụ thuộc thời gian (timer 1s vs Enter)
  - [x] Guard rỗng trong `handleSubmit`: input rỗng khi answering -> return, không ghi nhận attempt, không re-queue
  - [x] Thêm nút "Từ tiếp theo →" trong banner đúng; disabled submit khi `evalState !== 'answering'`
  - [x] Advance idempotent bằng `advancedForRef` cho cả SpellingMode và QuizMode
  - [x] Phase bằng `evalStateRef` chặn stale-state
  - [x] Unit test `shouldRecordAttempt` và component regression test trong `frontend/tests/test_spelling_engine.test.js`

- [x] **Sprint 1: Quiz + Ghép thẻ + Tạo bộ (A2, A7 đếm, A8)** — Commit: `5f8fc90`
  - [x] Quiz: Sửa `isSelected` strictly theo `opt.id` (loại bỏ hoàn toàn lỗi tất cả đáp án sai đều đỏ và hiện ✕)
  - [x] Quiz: Nút "Câu tiếp theo" sticky ở đáy vùng câu hỏi
  - [x] Quiz: Mặc định số câu = `min(10, số từ)` (bộ ≤ 10 từ chọn sẵn số thẻ thực tế)
  - [x] Ghép thẻ: Thống nhất 1 nguồn thời gian `finalTimeMs` cho cả 3 chỗ hiển thị và lưu kỷ lục (hết lệch số 56.8s vs 57.0s)
  - [x] Tạo bộ: Đếm thẻ có nội dung `cards.filter(c => c.term.trim() || c.definition.trim()).length` (bỏ qua thẻ trống cuối)
  - [x] Unit & regression test trong `test_quiz_engine.test.js`

- [x] **Sprint 2: "App hết câm" + Nhãn chữ (A3, A4, A5)** — Commit: `f6e57f7`
  - [x] AuthModal: Dòng vàng chỉ render khi `!inviteCode.trim()`, loại bỏ mâu thuẫn 2 dòng thông báo
  - [x] Toast: Bổ sung toast cho Login thành công, Register thành công, Lưu học phần, Sửa từ, Xóa từ
  - [x] Flashcard: Thêm nhãn chữ "Chưa thuộc" / "Thuộc" dưới 2 nút tròn
  - [x] Flashcard: Chú thích 1 lần/phiên khi bấm Chưa thuộc: "Từ này sẽ quay lại sau vài thẻ để bạn ôn luyện sâu hơn."
  - [x] Flashcard: Autoplay hiện "Tự động phát âm: Đang bật", Shuffle toast "Đã xáo trộn thứ tự thẻ"
  - [x] Header: Thêm nhãn chữ "Tạo mới" cạnh nút Plus, tên bộ trong thông báo không bị cắt `...`
  - [x] TermsList: Hiện "{filteredCards.length}/{cards.length} kết quả" khi tìm kiếm, cảnh báo không thể hoàn tác khi xóa từ

- [x] **Sprint 3: Nội dung & Mâu thuẫn (A6, A9, A10, A11)** — Commit: `93b564e`
  - [x] Mặt sau thẻ: Bỏ điều kiện `isDefinitionFirst` cho nút loa (hiện cả 2 mặt và phát âm từ tiếng Anh)
  - [x] Nhãn "Dịch:" trước ví dụ + tăng tương phản dark mode
  - [x] Trợ giúp: Thêm khoảng trắng thật quanh icon và mũi tên trong JSX (HelpModal.jsx) chống dính chữ
  - [x] Trợ giúp: Thêm mục từ điển giải thích thuật ngữ: IPU, POS, Streak, Stage, Phiên học; cập nhật 3 dạng Quiz
  - [x] Settings: "Xuất Excel" -> "Xuất Excel (CSV)"
  - [x] Settings: "⚡ Đã sẵn sàng ngoại tuyến" chỉ hiện khi `audioStats.count > 0`
  - [x] Header/Settings: Thống nhất từ ngữ "Cài đặt tùy chọn" (bỏ hứa API Key ảo)
  - [x] Analytics: Chú thích công thức "Tỷ lệ ghi nhớ" và định nghĩa Stage
  - [x] Focus mode: Thêm chữ "Thoát"
  - [x] FeedbackModal: Thêm dòng nhắc "Vui lòng nhập mô tả chi tiết để có thể gửi phản hồi" khi nút Gửi bị disable

- [x] **Sprint 4: Khóa regression B0 + Hoàn thiện A7, A10, B4 + Verify B5** — Commit: `ce00199` & `sprint-4-polish`
  - [x] Tạo file test tự động toàn diện: `frontend/tests/test_ux_regression_2026_10_27.test.js` (9/9 regression tests pass)
  - [x] Lọc bỏ gợi ý định nghĩa cụm cụt trong `wiktionaryService.js` (`isValidDefinition`) và `CreateSetModal.jsx` (A7)
  - [x] Lưu trạng thái `autoPlay` flashcard vào `localStorage` (`fastlearning_autoplay`) sống sót qua reload (A10)
  - [x] Landing page polish: Tăng tương phản nút hero, hỗ trợ dark mode `prefers-color-scheme`, bổ sung giải thích tiếng Việt cho thuật ngữ Flashcard và Oxford 3000 (A11 / B4)
  - [x] Toàn bộ 357/357 unit/component test pass 100%
