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

---

## ADR-006: Phân tách Học tự do & Ôn hạn Spaced Repetition (SRS Daily Due) và Mini-Game Decks linh hoạt
- **Ngày quyết định**: 2026-09-23
- **Bối cảnh**: Người học muốn tự do học bất kỳ bộ từ nào mà không bị ngăn cản, đồng thời cần một nút chuyên biệt để ôn đúng các từ đến hạn hôm nay theo Spaced Repetition. Các mini-game (Ghép thẻ, Chính tả) cần hỗ trợ chọn nhanh các từ vừa học trong phiên gần nhất để củng cố trí nhớ.
- **Quyết định**:
  - `[ 🧠 Học tập ]`: Luôn cho phép học tự do toàn bộ thẻ.
  - `[ 🔥 Ôn hôm nay ({dueCount}) ]`: Chỉ khi bấm vào mới kích hoạt bộ lọc các từ đến hạn SRS hôm nay.
  - Sảnh chờ Lobby mini-game bổ sung Deck Selector (Bộ hiện tại, Các từ vừa học gần nhất, hoặc Bộ khác).
  - Tự động lưu `recentLearnedCards` vào localStorage và hiển thị nút `[ 🔄 Ôn lại các từ vừa học ]` trên màn hình hoàn tất.
  - Khống chế thời gian pháo hoa confetti tối đa 1.0 giây (`ticks: 60`, `particleCount: 80`) để loại bỏ hoàn toàn màn hình trắng.
- **Hệ quả**: Trải nghiệm học liền mạch, không gò bó, củng cố trí nhớ tức thì.

---

## ADR-007: Dọn dẹp rác script kiểm thử ad-hoc sau xác thực (Ponytail Ephemeral Test Hygiene)
- **Ngày quyết định**: 2026-09-23
- **Bối cảnh**: Quá trình kiểm thử tự động Playwright sinh ra nhiều script kiểm thử ad-hoc (`verify_*.py`) và thư mục ảnh test (`artifacts/`). Nếu không dọn dẹp, repository sẽ bị phình to và rác codebase.
- **Quyết định**:
  - Script kiểm thử ad-hoc (`verify_*.py`) và thư mục ảnh test `artifacts/` trong repo chỉ có tính chất tạm thời (ephemeral).
  - Sau khi kiểm thử thành công và lưu bằng chứng vào brain artifact (`<appDataDir>/brain/<conversation-id>/`), bắt buộc dọn dẹp sạch sẽ:
    `rm -rf backend/tests/verify_*.py artifacts`
  - Chỉ giữ lại bộ test chính quy (`test_*.py`) trong repository.
- **Hệ quả**: Codebase luôn gọn gàng, chuẩn phong cách Ponytail Senior Engineer.

---

## ADR-008: Tích hợp đầy đủ 4 Bộ từ Local vào Bản Test và Khóa chính Phức hợp (id, user_id)
- **Ngày quyết định**: 2026-09-24
- **Bối cảnh**: Bản local có 4 bộ từ vựng khác nhau nằm phân tán (`set-guest-trial`, `set-no-example-demo`, `set-default-1`, `set-1789037365856` BT18). Trong SQLite, bảng `study_sets` dùng `id` làm khóa chính đơn khiến nhiều user không thể cùng lưu các bộ từ mẫu; đồng thời khi fetch từ cloud bị ghi đè mất các bộ mặc định còn thiếu.
- **Quyết định**:
  - Chuyển `study_sets` và `folders` sang khóa chính phức hợp `PRIMARY KEY (id, user_id)`.
  - Khởi tạo `defaultSetsData.js` chứa đủ 4 bộ từ (48 từ vựng với đầy đủ IPA, nghĩa và câu ví dụ) nạp vào `DEFAULT_GUEST_SETS`.
  - Cập nhật `App.jsx` tự động gộp (merge) dữ liệu cloud với các bộ mặc định và bộ từ tự tạo trên local.
- **Hệ quả**: Tất cả 4 bộ từ vựng đều sẵn sàng 100% trên cả Desktop lẫn Mobile mà không lo bị ghi đè hay mất dữ liệu.
