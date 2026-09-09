# DECISIONS.md — Architecture Decision Records (ADR)

> Ghi lại các quyết định kiến trúc quan trọng, lý do lựa chọn và các phương án đã bị từ chối.

---

## ADR-001: Kiến trúc 2-Key độc lập (Azure Speech + OpenCode Zen)
- **Ngày quyết định**: 2026-09-09
- **Bối cảnh**: Hệ thống cần giọng đọc native tự nhiên đỉnh cao (TTS) và khả năng tự động tra cứu, tạo câu ví dụ cho từ vựng tiếng Anh (LLM).
- **Quyết định**: Sử dụng Azure Cognitive Services Speech API làm engine phát âm chuyên trách và OpenCode Zen (OpenAI-compatible API) làm engine AI sinh dữ liệu từ vựng.
- **Hệ quả**: Chi phí tách biệt rõ ràng, chất lượng TTS vượt trội hơn hẳn các LLM đa phương thức tích hợp sẵn giọng đọc, độ trễ audio thấp.

---

## ADR-002: Vượt rào cản Cloudflare Quizlet bằng Native Mobile User-Agent
- **Ngày quyết định**: 2026-09-09
- **Bối cảnh**: Quizlet áp dụng Cloudflare Turnstile và TLS JA3/JA4 fingerprinting khiến các thư viện HTTP phổ biến (`httpx`, `requests`) và cả trình duyệt tự động Playwright bị chặn hoàn toàn mã lỗi 403.
- **Phương án bị từ chối**: 
  - Dùng Playwright với headless mode: Vẫn dính Turnstile CAPTCHA.
  - Cài đặt proxy xoay vòng hoặc dịch vụ giải captcha bên thứ 3: Phức tạp, tốn phí, chậm chạp.
- **Quyết định**: Dùng `urllib.request` nguyên bản của Python giả lập User-Agent của Quizlet iOS Mobile App (`Quizlet/8.28`). Cloudflare tin tưởng và trả về HTTP 200 kèm toàn bộ dữ liệu Next.js Redux.
- **Hệ quả**: Scrape trực tiếp tức thì (< 1s), không tốn thêm bất kỳ dependency hay chi phí nào.

---

## ADR-003: Giới hạn danh sách Giọng đọc chuẩn thành 4 giọng tốt nhất (2 US, 2 UK)
- **Ngày quyết định**: 2026-09-09
- **Bối cảnh**: Azure TTS có hàng trăm giọng đọc đa ngôn ngữ. Nếu hiển thị toàn bộ sẽ gây rối và nhiều giọng chất lượng thấp/khô cứng khiến người học phát âm sai.
- **Quyết định**: Lọc danh sách cố định 4 giọng đọc native hàng đầu:
  1. `en-US-Nova:DragonHDLatestNeural` (US Nữ - Thế hệ DragonHD mới nhất, ngữ điệu tự nhiên tuyệt đối)
  2. `en-US-ChristopherNeural` (US Nam - Trầm ấm, tròn vành rõ chữ)
  3. `en-GB-SoniaNeural` (UK Nữ - Chuẩn Received Pronunciation thanh lịch)
  4. `en-GB-RyanNeural` (UK Nam - Rõ ràng, dễ bắt chước ngữ điệu)
- **Hệ quả**: UX cài đặt đơn giản, người học luôn có trải nghiệm âm thanh chất lượng cao nhất.

---

## ADR-004: Two-Tier Audio Caching (Disk MD5 + RAM Blob URL)
- **Ngày quyết định**: 2026-09-09
- **Bối cảnh**: Người học flashcard thường bấm nghe lại một từ nhiều lần, hoặc lặp lại các thẻ trong set. Gọi lại Azure TTS mỗi lần bấm sẽ gây tốn tiền và trễ mạng 500ms.
- **Quyết định**:
  - Cấp 1 (Client): Frontend lưu binary audio thành Blob Object URL trong `Map` bộ nhớ. Bấm phát lại tức thì (0ms).
  - Cấp 2 (Server): Backend băm MD5 chuỗi `voice:rate:text` và lưu file `.mp3` tại `cache/audio/`.
- **Hệ quả**: Không bao giờ tốn 2 lần tiền cho cùng 1 từ vựng; tốc độ phản hồi cực nhanh.

---

## ADR-005: Bóc tách loại từ (POS) và làm sạch text trước khi gửi TTS
- **Ngày quyết định**: 2026-09-10
- **Bối cảnh**: Dữ liệu từ Quizlet thường chứa chú thích như `abandon (v)` hoặc `novel (adj)`. Nếu gửi cho Azure TTS, máy sẽ đọc to cả chữ "open parenthesis v close parenthesis".
- **Quyết định**: Xây dựng module `termParser.js`:
  - Regex bóc tách loại từ hiển thị thành badge nhỏ tinh tế.
  - Tách câu ví dụ thành dòng riêng có màu phụ.
  - Hàm `cleanTextForTTS` xóa sạch các tag trong ngoặc trước khi gửi payload âm thanh.
- **Hệ quả**: Âm thanh phát ra chỉ thuần túy là từ vựng tiếng Anh cần nghe, giao diện hiển thị gọn gàng, khoa học.
