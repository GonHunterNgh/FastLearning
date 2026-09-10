# ROADMAP.md — Project Milestones & Feature Roadmap

> Kế hoạch phát triển tính năng cho hệ thống Quizlet Azure TTS.

---

## 🚀 Milestones Đã Hoàn Thành (v1.0 & v1.1 — Shipped)

- [x] **Chế độ Học (Learn Mode) & Kiểm tra (Test Mode)**:
  - Thanh chọn chế độ: Học (Learn) / Kiểm tra (Test) / Thẻ ghi nhớ (Flashcards).
  - Tự động ghi nhớ chế độ truy cập gần nhất (mặc định Learn, đã chuyển Test thì lần sau tự mở Test).
  - Chế độ Học (Learn): Lướt qua toàn bộ từ trong set, nghe phát âm tự động, lật thẻ, không lưu trạng thái.
  - Chế độ Kiểm tra (Test): Tự đánh giá "Chưa thuộc" (phím 1) & "Đã thuộc" (phím 2), thanh tiến trình % trực quan.
  - Xử lý 3 trường hợp chuyển bộ từ (TH1: Chưa học, TH2: Đang học dở có nút Tiếp tục, TH3: Đã học hết thì tự động refresh như mới).
  - Màn hình Tổng kết kết quả (Scoreboard) phân loại rõ từ Đã thuộc vs Chưa thuộc kèm nút "Tiếp tục học các từ chưa thuộc" và "Học lại toàn bộ".
- [x] **Core UI/UX Quizlet Dark Mode**:
  - Giao diện 3D Flip Flashcard mượt mà chuẩn Quizlet.
  - Phím tắt đầy đủ: `Space` lật thẻ, `← / →` đổi thẻ, `S` phát âm thanh, `X` gắn dấu sao.
  - Cụm điều hướng căn giữa thẳng hàng, thanh phím tắt đặt riêng cạnh dưới.
- [x] **Azure Speech TTS Engine**:
  - Tích hợp Azure Cognitive Services REST API.
  - Bộ lọc 4 giọng đọc native đỉnh cao (2 US: Nova DragonHD, Christopher; 2 UK: Sonia, Ryan).
  - Khử triệt để ký hiệu loại từ `(n)`, `(v)` trước khi phát âm (`cleanTextForTTS`).
- [x] **3-in-1 Import Modal**:
  - Cào set học trực tiếp từ URL Quizlet (bỏ qua rào cản Cloudflare qua iOS User-Agent).
  - Nhập dữ liệu định dạng Quizlet text export (Term [Tab/Comma] Definition).
  - Tự động làm giàu danh sách từ vựng thô bằng OpenCode Zen AI.
- [x] **Two-Tier Audio Caching**:
  - Cache ổ cứng `cache/audio/<md5>.mp3` tại backend.
  - Cache Blob URL trong RAM tại frontend cho tốc độ phát lại 0ms.
- [x] **Smart Term Parser & Typography**:
  - Tự động nhận diện loại từ hiển thị badge nhỏ tinh tế.
  - Tách câu ví dụ xuống dòng rõ ràng, tránh dính liền text.
- [x] **Testing & Verification**:
  - Unit test backend cho TTS, Scraper, và Cache (`pytest`).
  - End-to-end UI verification bằng Playwright (`test_ui_playwright.py`).
  - Script khởi động 1 chạm `./run.sh`.

---

## 🔮 Milestones Tiếp Theo (v1.1 & Future)

- [ ] **Chế độ học Spaced Repetition (SRS)**:
  - Tích hợp thuật toán lặp lại ngắt quãng (Leitner box hoặc SuperMemo SM-2) để nhắc ôn tập các từ hay quên.
- [ ] **Chế độ Luyện tập (Learn / Match Game)**:
  - Game nối từ (Match terms with definitions) bấm giờ.
  - Chế độ gõ chính tả nghe từ và điền từ (Spelling / Dictation test).
- [ ] **Tùy chỉnh tốc độ giọng đọc (Speech Rate)**:
  - Thanh trượt điều chỉnh tốc độ từ 0.7x (chậm cho người mới bắt đầu) đến 1.2x trong Settings.
- [ ] **Xuất & Đồng bộ dữ liệu (Export / Sync)**:
  - Xuất bộ thẻ sang định dạng file Anki (.apkg), CSV hoặc JSON.
  - Lưu trữ bộ thẻ vào IndexedDB để học offline hoàn toàn.
