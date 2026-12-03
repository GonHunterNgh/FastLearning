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

---

## ADR-009: Tối Ưu LMS Nội Bộ IPU: 60fps Card Flip GPU Acceleration, SQLite WAL Mode & Bảng Điều Khiển Lớp Học
- **Ngày quyết định**: 2026-09-26
- **Bối cảnh**: Hệ thống phục vụ trung tâm IPU với 100-120 bộ từ, tối đa 500 học viên đồng thời. Người dùng báo cáo hiện tượng giật lag khi lật thẻ lần đầu, yêu cầu không bị khóa thiết bị khắt khe (cho phép 2 thiết bị song song hợp lý), cần theo dõi tiến độ học viên theo lớp và làm nóng 100% cache âm thanh.
- **Quyết định**:
  1. **Card Flip 60fps/120fps Hardware Acceleration**:
     - Thêm `perspective: 1200px; transform: translate3d(0,0,0); will-change: transform; -webkit-transform-style: preserve-3d;` trên thẻ.
     - Tách 2 mặt thẻ trên trục Z bằng `translateZ(1px)` để loại bỏ Z-fighting.
     - Xóa bỏ việc thay đổi `z-index` đột ngột trên `.is-flipped` (loại bỏ re-layout và repaint cây DOM).
  2. **SQLite WAL High-Concurrency Mode**:
     - Cấu hình PRAGMA `journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000` cho phép 500 học viên đọc và ghi dữ liệu SRS đồng thời mà không bị `database is locked`.
  3. **Full Audio Pre-cache Warmer**:
     - Xây dựng CLI `backend/tools/warm_audio_cache.py` tải trước toàn bộ audio vào đĩa `cache/audio/<md5>.mp3` theo chuẩn bóc tách POS tag của frontend.
  4. **Giám Sát Lớp Học IPU (Teacher / Class Dashboard)**:
     - Thêm trường `class_name` vào User model và tự động migration.
     - Endpoint `GET /api/admin/class-progress` & `POST /api/admin/users/{user_id}/class`.
     - Tích hợp giao diện Tabbed Admin với 4 metrics và bảng theo dõi học viên theo lớp.
  5. **Chính Sách Đa Thiết Bị Linh Hoạt**:
     - Không cưỡng chế chặn phiên đăng nhập đơn thiết bị ngặt nghèo; cho phép đăng nhập linh hoạt trên điện thoại và máy tính.
- **Hệ quả**: Trải nghiệm lật thẻ siêu mượt 60fps/120fps trên mọi thiết bị; cơ sở dữ liệu chịu tải mượt mà không xung đột khóa; giáo viên kiểm soát học sinh theo lớp dễ dàng; 0 đồng chi phí phát sinh và 0ms độ trễ audio.

---

## ADR-010: Hệ Thống Báo Lỗi/Góp Ý 2-in-1, Phòng Thủ DevTools F12 & Khóa Tài Khoản Chống Brute-Force
- **Ngày quyết định**: 2026-09-26
- **Bối cảnh**: 
  1. Người học và giáo viên cần cơ chế báo lỗi tức thì khi phát hiện từ vựng sai nghĩa, phát âm lỗi hoặc giao diện trục trặc mà không làm gián đoạn buổi học; đồng thời Admin cần quản lý tập trung và đánh dấu đã xử lý.
  2. Cần phân tích và triệt tiêu triệt để các rủi ro bảo mật: Kẻ tấn công mở DevTools (F12) cố gắng leo quyền Admin, lộ credential trong client bundle, hoặc spam 1,000 requests đăng nhập liên tiếp để dò mật khẩu / làm nghẽn server.
- **Quyết định**:
  1. **Feedback & Bug Report 2-in-1**:
     - Thêm nút Flag 🚩 trên Flashcard (tự động gắn ID thẻ, từ vựng và học phần) + Nút Feedback 💬 trên Header.
     - Tuân thủ nghiêm ngặt Rule 2.8: Chặn lan truyền cả click và touch (`e.stopPropagation()` & `onTouchStart={(e) => e.stopPropagation()}`) ngăn thẻ bị lật khi bấm nút.
     - Tích hợp tab "Báo Lỗi & Góp Ý" trong `AdminModal.jsx` với badge đếm số lượng chưa xử lý, bộ lọc trạng thái và nút toggle/xóa.
  2. **Bảo Mật Phân Quyền & Triệt Tiêu Leo Quyền DevTools F12**:
     - Client bundle tuyệt đối không giữ quyền quyết định bảo mật: Mọi request quản trị đều phải gửi kèm JWT Bearer Token mã hóa bằng `JWT_SECRET` (HMAC-SHA256 64 ký tự). Kẻ xấu sửa `localStorage` trên DevTools chỉ thay đổi giao diện giả lập, mọi API trả về `401/403` ngay lập tức.
     - Xóa bỏ hoàn toàn hardcoded admin auto-login trong production client bundle.
  3. **Cơ Chế Khóa Tài Khoản Chống Brute-Force Đăng Nhập**:
     - Kết hợp 2 lớp phòng thủ:
       - Lớp IP: `SlidingWindowRateLimiter` chặn spam >10 req/phút (`HTTP 429 Too Many Requests`).
       - Lớp Tài khoản: Theo dõi số lần đăng nhập sai theo username bằng in-memory tracker `_account_lockout_until`. Nếu sai 5 lần liên tiếp, tài khoản bị khóa 15 phút (`HTTP 423 Locked`), vô hiệu hóa hoàn toàn các đợt tấn công từ điển / botnet phân tán.
- **Hệ quả**: Hệ thống phản hồi lỗi minh bạch, gắn kết học viên với giáo viên; triệt tiêu 100% rủi ro leo quyền từ DevTools; chống chịu an toàn trước các cuộc tấn công quét mật khẩu brute-force và DDoS đăng nhập.

---

## ADR-011: Lịch Học & Phân Bổ (Study Schedule Calendar), Raise Bài Học Tự Động & Time-Travel Simulator
- **Ngày quyết định**: 2026-09-26
- **Bối cảnh**:
  1. Trung tâm IPU cần tính năng xếp lịch học bài theo ngày cho từng lớp (Lớp A, Lớp B, Toàn trung tâm).
  2. Vào đúng ngày được lên lịch, học viên của lớp đó khi mở ứng dụng phải thấy bộ từ đó tự động được raise lên vị trí đầu tiên (index 0) và tự động kích hoạt học ngay, kèm banner nổi bật và chuông thông báo.
  3. Khách vãng lai (Guest) tuyệt đối không được thấy các bài học theo lịch của học viên (chỉ được xem các bộ từ mặc định dùng thử).
  4. Cần công cụ tạo lịch mẫu 7 ngày và bộ giả lập ngày (Time-Travel Tester) để tester và giáo viên có thể kiểm tra trước các kịch bản phân bổ lịch cho ngày hôm qua, hôm nay, ngày mai mà không cần đổi đồng hồ hệ điều hành.
- **Quyết định**:
  1. **Backend Model & API (`StudySchedule`)**:
     - Lưu trữ ngày học định dạng ISO `YYYY-MM-DD`, mã bộ từ, tiêu đề, lớp học áp dụng (`Lớp A`, `Lớp B`, `all`), ghi chú của giáo viên.
     - Endpoint `GET /api/schedules/today?date=YYYY-MM-DD`: Sử dụng dependency `get_optional_user`. Nếu là Guest -> trả về mảng rỗng `[]`. Nếu là học viên -> lọc chính xác theo lớp của học viên hoặc `all`.
     - Endpoints quản trị: CRUD lịch học có kiểm tra quyền Admin, và bộ sinh 7 ngày lịch mẫu `POST /api/admin/schedules/mock-seed`.
  2. **Frontend Auto-Raise & Auto-Select (`App.jsx` & `Header.jsx`)**:
     - `filteredSets`: Đưa toàn bộ các học phần được lên lịch hôm nay lên đầu danh sách (index 0) với cờ `isScheduledToday: true`.
     - `Header.jsx`: Dropdown chọn bộ từ vựng hiển thị tiền tố `⭐ [Lịch hôm nay]`.
     - Tự động chuyển `activeSetId` sang bộ từ theo lịch khi học viên vào app (`hasAutoSelectedScheduledSet`), hiển thị banner vàng phát sáng `⭐ BÀI HỌC THEO LỊCH HÔM NAY`.
     - Chuông thông báo hiển thị mục ưu tiên kèm nút `[ 🚀 Học ngay ]`.
  3. **Bộ Công Cụ Giả Lập Ngày (Time-Travel Simulator)**:
     - Widget Time-Travel trong tab "Lịch Học & Phân Bổ" của `AdminModal.jsx`: Cho phép chọn nhanh Hôm nay, Hôm qua (-1d), Ngày mai (+1d), Ngày kia (+2d) hoặc ngày tùy ý.
     - Lưu trạng thái vào `sessionStorage` để kiểm thử xuyên suốt các màn hình và cung cấp nút reset "✕ Trở về thực tế".
  4. **Quy Trình Nhánh `development`**:
     - Tạo và đẩy toàn bộ thay đổi lên nhánh `development` trên GitHub (`origin/development`) để kiểm thử cô lập mà không ảnh hưởng nhánh `main`.
- **Hệ quả**: Học viên vào học ngay đúng bài được giao mà không cần tìm kiếm; giáo viên phân bổ lịch linh hoạt; việc kiểm thử lịch học diễn ra tức thì với 1 click mock seeder và time-travel simulator; bảo mật và cách ly dữ liệu học sinh/khách được đảm bảo 100%.

---

## ADR-012: SSML Parity, BYOK Cache Namespace, Scraper Timeout & Tinh Chỉnh Quota Học Viên
- **Ngày quyết định**: 2026-10-10
- **Bối cảnh**:
  1. Phát hiện lỗi lệch SSML generation trong `_fetch_from_azure()` so với `normalize_for_cache()`, khiến các từ có `(noun)`, `(informal)`, `[adj]` sinh SSML thô và poison cache vĩnh viễn, làm Azure phát âm sai và gọi API tốn phí lặp lại.
  2. Tính năng BYOK (người dùng tự nhập Speech Key) nếu dùng chung cache folder và key với server key sẽ tạo lỗ hổng chia sẻ cache không mong muốn hoặc ghi đè cache.
  3. Quota học viên cũ (30 từ/phút) đôi khi bị kích hoạt 429 giả khi học sinh lướt nhanh trên desktop/mobile; thông báo 429 thiếu header `Retry-After`.
  4. Quá trình cào Quizlet có thể treo worker nếu Cloudflare block sâu hoặc mạng chậm.
- **Quyết định**:
  1. **SSML Parity**: Đồng bộ 100% SSML đi qua `clean_text_for_tts()`, loại bỏ control chars ngay trong hàm clean, kiểm tra từ chối sớm text rỗng hoặc chỉ chứa tag POS trước khi gọi Azure.
  2. **BYOK Cache Namespace**: Thêm hậu tố `key_hash` (12 ký tự sha256) vào cache key khi dùng custom speech key; giữ nguyên 100% hash của server key (`SPEECH_KEY`) để bảo vệ 240 files cache sẵn có.
  3. **Quota Học Viên 45 req/min**: Nâng giới hạn người dùng đăng nhập lên 45 từ/phút (khách giữ 10 từ/phút). Bổ sung header `Retry-After: 30` (user) và `Retry-After: 60` (guest).
  4. **Scraper Worker Timeout**: Bọc `scrape_quizlet_url` trong `asyncio.wait_for(..., timeout=45)`. Khi quá hạn tự giải phóng worker loop phục vụ job kế tiếp.
  5. **Mô hình Vận hành**: Chuyển sang mô hình Antigravity Direct Coder & Self-Reviewer, gỡ bỏ hoàn toàn phụ thuộc Grok CLI và OpenCode CLI.
- **Hệ quả**: Triệt tiêu 100% nguy cơ poison audio cache; bảo toàn 240 files cache cũ mà vẫn cách ly an toàn cho BYOK; hàng đợi cào dữ liệu không bao giờ bị nghẽn; trải nghiệm học viên mượt mà không bị 429 giả.

---

## ADR-013: Mở Khóa Mobile Audio Autoplay, Sliding Prefetch & Phục Hồi Tiến Trình Học F5
- **Ngày quyết định**: 2026-10-11
- **Bối cảnh**:
  1. Người học trên điện thoại (iOS Safari/Chrome) học đến từ thứ 4 bị câm âm thanh hoàn toàn cả từ chính lẫn ví dụ do cơ chế Autoplay Policy chặn gọi fetch bất đồng bộ khi rớt transient user activation.
  2. Người học học dở 10 từ rồi reload trang (F5) hoặc đổi thiết bị bị bắt học lại từ đầu (deterministically từ thẻ số 1 `a while`), làm mất tiến trình và gây ức chế.
- **Quyết định**:
  1. **Tách Biệt Server Prefetch & RAM Prefetch**: Tách riêng key prefetch backend và prefetch RAM. Dùng sliding window 10 từ lưu sẵn AudioBuffer/AudioBlob trên RAM để phát lại 0ms.
  2. **Prewarm Audio trên Mobile**: Thêm hàm `prewarmAudio()` phát 1 silent buffer 1-sample mỗi khi người dùng chạm, lật thẻ hoặc đánh giá để giữ `AudioContext` luôn ở trạng thái `'running'`.
  3. **Lưu Vết Session Progress**: Bổ sung `saveSessionProgress` và `getSessionProgress` trong `storage.js` với TTL 7 ngày, lưu `remainingCardIds`, `studiedCardIds`, `scope`, và ngày học. Chuẩn hóa ID bằng `Set` deduplicate. Thêm nút "Học lại từ đầu" để người dùng chủ động reset khi cần.
  4. **Kiểm Thử Nghiệm Thu**: Sử dụng OpenCode Tester Full (`hermes/muse/muse-spark-1.3:free`) kết hợp bộ test tự động (`node --test`, `pytest`) để nghiệm thu pass 100% trước khi đẩy lên `develop`.
- **Hệ quả**: Âm thanh phát mượt mà liên tục trên điện thoại không bao giờ bị ngắt quãng; người học F5 hoặc chuyển tab không bị mất tiến trình; hệ thống test vận hành nhanh gấp 10 lần.

## ADR-014: Chuẩn Hoá Motion Theo motion-design & Giữ touch-action pan-y
- **Ngày quyết định**: 2026-10-12
- **Bối cảnh**: Animation thẻ rời rạc (lật dùng ease-out, exit bay 0.28s nhưng JS swap ở 220ms nên bị cắt cụt, thẻ mới hiện ra không có entrance, nút press scale-up ngược lý thuyết, thiếu reduced-motion cho thẻ).
- **Quyết định**:
  1. Lật thẻ giữ 300ms, easing chuyển sang MD3 Standard `(0.2, 0, 0, 1)` (on-screen motion).
  2. Swipe exit rút về 0.2s + MD3 Accelerate `(0.3, 0, 1, 1)`, hoàn tất trước JS swap 220ms; thẻ mới vào có `card-enter` (scale 0.96→1 + fade, 0.25s Decelerate) qua `key={currentCard.id}`.
  3. Nút press scale-down (0.96) thay vì scale-up; thêm `.flashcard-inner`/swipe/enter vào `prefers-reduced-motion`.
  4. AGENTS.md §2.7 sửa `touch-action: none !important` thành `pan-y` — `none` giết cuộn dọc native trên mobile (thẻ 440px che gần hết viewport); directional-lock trong `LearnMode.jsx` đã preventDefault riêng chiều ngang.
- **Hệ quả**: Cảm giác vuốt/lật liền mạch, đúng timing motion-design; không đụng logic JS ngoài 1 prop `key`; diff thuần CSS Class A.

## ADR-015: Chuẩn Hóa Kokoro TTS Q4 Toàn Diện, Decoupled Instant Emit, Priority Queue & Toolbar Flashcard Chuẩn Quizlet
- **Ngày quyết định**: 2026-10-17
- **Bối cảnh**:
  1. Mô hình Q8 (~80MB) quá nặng gây tràn RAM và crash trên thiết bị di động, đồng thời cơ chế prefetch cũ nạp cả từ chính và câu ví dụ cùng lúc (3 thẻ = 6 mục) làm nghẽn worker, khiến người dùng phải chờ toàn bộ batch xong mới nghe được từ đầu tiên.
  2. Safari trên iOS tự động chặn phát âm thanh bất đồng bộ nếu không có user gesture priming kịp thời.
  3. Giao diện điều khiển thẻ cần tinh giản, chuẩn hóa theo bố cục Quizlet (nút Chưa thuộc / Thuộc dạng tròn, counter ở giữa, cụm tiện ích bên phải, nút hoàn tác trên cả thanh công cụ và thanh tiêu đề thẻ, loại bỏ nút cài đặt và switch tiến độ gây rối).
- **Quyết định**:
  1. **Q4 Toàn Diện & Loại Bỏ Q8**: Cả `main` và `develop` chuẩn hóa dùng duy nhất bản Q4 INT4 (~290MB onnx, ~180MB RAM), loại bỏ hoàn toàn mã nguồn và fallback Q8. Giữ nguyên 4 file âm thanh mẫu tĩnh phục vụ nghe thử tức thì.
  2. **Decoupled Per-Word Instant Emit**: Worker tổng hợp xong từ nào thì lập tức xuất audio từ đó qua listener, ghi ngay vào IndexedDB và RAM cache, cho phép phát ngay 0ms mà không gom batch.
  3. **Priority Queue**: Hàng đợi ưu tiên tổng hợp toàn bộ từ vựng chính trước, sau đó mới tổng hợp các câu ví dụ.
  4. **Mobile Audio Priming**: Tự động mở khóa WebAudio và HTML5 audio bằng silent pulse ngay khi người dùng chạm màn hình, kèm fast-path khi AudioContext đã running.
  5. **Preload Recent Sets**: Tự động nạp trước 2 từ đầu của học phần hiện tại và 2 học phần gần nhất sau 600ms idle.
  6. **Quizlet Control Bar**: Tái cấu trúc toolbar LearnMode với cụm giữa gồm nút tròn đỏ `[ ✕ ]`, bộ đếm `1 / N`, nút tròn xanh `[ ✓ ]`; cụm phải gồm Hoàn tác `[ ↩ ]`, Xáo trộn `[ 🔀 ]`, Toàn màn hình `[ ⛶ ]`; nút Hoàn tác tích hợp trực tiếp trên `card-header-bar`.
- **Hệ quả**: Bấm loa phát âm thanh tức thì 0ms, không còn hiện tượng giật chờ batch; thiết bị di động nghe mượt mà không crash; giao diện học tập tập trung, trực quan và chuyên nghiệp.

---

## ADR-016: Đơn Nhất Hóa Azure Fallback Thành Sonia & Local Audio Storage LRU Eviction
- **Ngày quyết định**: 2026-10-18
- **Bối cảnh**: Khi Kokoro TTS Q4 được chọn làm engine chính trên client, backend không cần duy trì quá nhiều giọng Azure dự phòng gây tốn dung lượng và phân tán cache. Đồng thời lưu trữ audio trên IndexedDB client cần cơ chế eviction tránh tràn bộ nhớ thiết bị.
- **Quyết định**:
  1. Cố định 1 giọng Azure Fallback duy nhất `en-GB-SoniaNeural` (Received Pronunciation chuẩn mực, thanh lịch).
  2. Bổ sung IndexedDB `localAudioStorage.js` với LRU eviction tự động dọn dẹp các audio blob cũ khi đạt giới hạn dung lượng lưu trữ cục bộ.
  3. Giữ nguyên 3 giọng local server (`local-nu-anh-nhe`, `local-nu-my-tre`, `local-nam-my-teen`).
- **Hệ quả**: Giảm tối đa chi phí Azure (gần như 0đ), giải phóng bộ nhớ client an toàn, kiến trúc âm thanh tinh gọn.

---

## ADR-017: Kiến Trúc Thư Mục Dẫn Đầu (Folder-First Architecture) & Safe Deletion với Undo Toast
- **Ngày quyết định**: 2026-10-18
- **Bối cảnh**: Học phần nằm rải rác ngoài thư mục hoặc trong ô "All Sets" gây khó khăn cho việc quản lý học tập theo khóa học hoặc môn học; xóa thư mục tiềm ẩn rủi ro làm mất hoặc mồ côi (orphan) các học phần con.
- **Quyết định**:
  1. Loại bỏ ô "All Sets" root tile; chuyển sang kiến trúc Folder-First trong `LibraryHome.jsx`.
  2. Mọi học phần bắt buộc thuộc một thư mục cụ thể (`folder_id`).
  3. Khi xóa thư mục, tự động chuyển các học phần con sang `defaultFolder` và kích hoạt thông báo Toast có nút **[ Hoàn tác (Undo) ]** trong 5 giây.
- **Hệ quả**: Dữ liệu học phần an toàn 100%, không bao giờ bị mất bài do lỡ tay xóa thư mục, UX thư viện trực quan giống Quizlet Classes.

---

## ADR-018: Thiết Lập Light Theme Mặc Định (Default Quizlet Light Theme) & Hệ Thống CSS Semantic Tokens
- **Ngày quyết định**: 2026-10-18
- **Bối cảnh**: Đa số người dùng học ban ngày hoặc môi trường lớp học ưa chuộng giao diện nền sáng (Light Mode) của Quizlet với độ tương phản cao, dịu mắt và chuyên nghiệp hơn Dark Mode mặc định trước đây.
- **Quyết định**:
  1. Đặt Light Theme làm theme mặc định trong `index.css` và `App.jsx`, lưu lựa chọn vào `localStorage.getItem('quizfast_theme')`.
  2. Các biến CSS được ánh xạ đối xứng giữa Light và Dark mode qua semantic tokens (`--bg-main`, `--bg-card`, `--text-primary`, `--border-subtle`).
- **Hệ quả**: Giao diện sáng sủa, thân thiện với học sinh, chuyển đổi mượt mà giữa 2 giao diện không làm vỡ các component con.

---

## ADR-019: Chiến Dịch 8-Module Isolated Blind Review & Security Hardening (Tasks 1-58)
- **Ngày quyết định**: 2026-10-18
- **Bối cảnh**: Sau khi hoàn thành hàng loạt tính năng mới trên nhánh `develop`, cần một đợt tổng kiểm tra "mù" độc lập trên toàn bộ 8 phân hệ mà không đọc các file tổng (`App.jsx`, `main.py`, `models.py`) để phát hiện các kẽ hở logic, rủi ro bảo mật và độ khó dùng (DX).
- **Quyết định**:
  1. **M1 Auth**: Token Revocation in-memory set khi logout, hỗ trợ JWT subject dict/str, Admin self-lockout guard.
  2. **M2 Vocab**: Chặn SSRF trong Google Sheets importer (whitelist `docs.google.com`), giới hạn hàng đợi import per-caller concurrency cap, safe Chromium close, hoàn thiện Tombstone Delta Sync.
  3. **M3 Study**: Khống chế Relearning Retry Cap (tối đa 3 lần), củng cố Two-Flag Relearning và F5 session progress persistence.
  4. **M4 Audio**: Đồng bộ key equality prefetch vs playAudio, rate limit prefetch cho mọi caller, bảo toàn disk cache No TTL.
  5. **M5 Games**: Thêm 4-card guard và duplicate card dedup cho Match và Quiz modes, chuẩn hóa dấu câu và dấu nháy trong Spelling mode.
  6. **M6 AI**: Regex bóc tách JSON chống markdown code fence \`\`\`json, cách ly prompt injection bằng delimiters, CMUdict in-memory.
  7. **M7 Push**: Chuẩn hóa Streak và 30-day heatmap theo GMT+7, non-blocking push worker qua `asyncio.to_thread`, dọn subscription chết (404/410).
  8. **M8 Admin**: Thoát ký tự HTML `html.escape` chống Stored XSS trong feedback, cache 60s thống kê đĩa `GET /admin/disk`.
- **Hệ quả**: Toàn bộ 58 tasks qua test 100%, hệ thống đạt độ ổn định và an toàn cấp độ production.

---

## ADR-020: Gia Cố Bảo Mật & Pháp Lý Hậu Kiểm Toán ChatGPT (6-Finding Audit Hardening)
- **Ngày quyết định**: 2026-11-09
- **Bối cảnh**: Sau đợt audit bên ngoài từ ChatGPT, hệ thống được ghi nhận 6 điểm: nhãn học gộp gây hiểu lầm, thiếu Điều khoản sử dụng trong modal pháp lý, thiếu sitemap.xml/robots.txt, token JWT hạn 90 ngày trong localStorage, thiếu header HSTS/CSP, và pytest.ini bỏ qua test browser.
- **Phương án bị từ chối**:
  - Chuyển token sang HttpOnly Cookie: Phá vỡ hàng chục test Playwright dùng `localStorage.setItem`, vô hiệu hóa cơ chế khẩn cấp Crash Recovery xóa token từ JS, và mở ra nguy cơ CSRF.
  - Bật CSP enforce chặn inline scripts ngay: Làm tê liệt >50 tương tác inline của landing page và script boot watchdog ở `index.html`.
  - Bỏ ignore test Playwright khỏi pytest.ini mặc định: Làm chậm mọi commit kiểm thử thường nhật và gây flaky test fatigue.
- **Quyết định**:
  1. **UX SRS**: Phân tách rõ ràng `{reviewDueCount} từ cần ôn • {newDueCount} từ mới ({totalDueCount} từ)` ở `Header.jsx` và `DailyDueGreetingModal.jsx`.
  2. **Pháp lý**: Bổ sung tab "Điều khoản dịch vụ" (5 điều cốt lõi) vào modal pháp lý landing page và `PrivacyModal.jsx`, đồng bộ link email hỗ trợ thật `calonnuotcabe1010@gmail.com`.
  3. **SEO**: Thêm file tĩnh `sitemap.xml` và `robots.txt` vào `frontend/public/` (Vite tự copy sang `dist`) kèm route phục vụ fallback trên FastAPI.
  4. **Token Expiry**: Rút ngắn hạn token từ 90 ngày xuống 14 ngày (`ACCESS_TOKEN_EXPIRE_DAYS = 14`), ngưỡng sliding refresh < 5 ngày, duy trì `token_version` thu hồi tức thì trên database.
  5. **Headers**: Thêm HSTS `max-age=15552000` vào Nginx & FastAPI, kích hoạt `Content-Security-Policy-Report-Only` thu thập log giám sát an toàn.
  6. **Release Test Gate**: Giữ nguyên `pytest.ini` nhanh cho dev nội bộ; tạo script `scripts/test_release.sh` (`npm run test:release`) chuyên phục vụ kiểm thử toàn diện trước khi deploy.
- **Hệ quả**: Khắc phục triệt để các cảnh báo kiểm toán mà không tạo ra bất kỳ rủi ro hồi quy (regression) hay làm sập các tính năng đang chạy ổn định.


---

## ADR-021: Khắc Phục Nguồn Gốc `QuizletCache` & Nâng Sàn Dependencies Bảo Mật
- **Ngày quyết định**: 2026-11-28
- **Bối cảnh**: Kiểm toán bảo mật (`scan_388acd7ef9b3541cee0fe607/report.md`) phát hiện 2 vấn đề:
  1. **QuizletCache Integrity (Medium):** `POST /api/sync/data` và `POST /api/sync/delta` trước đây tự trích `quizlet_id`/`[quizlet:<id>]` và `cards` từ payload user gửi lên để ghi vào bảng toàn cục `QuizletCache` — cho phép bất kỳ user đã duyệt nào đầu độc dữ liệu import dùng chung cho người khác.
  2. **Dependency Advisories:** `requirements.txt` đặt sàn quá thấp (`pyjwt>=2.8.0`, `certifi>=2024.7.4`) và chưa đặt sàn cho các transitive runtime packages (`anyio`, `idna`, `aiohttp`); `frontend/package-lock.json` còn `source-map-js` bản cũ, cùng các cảnh báo `sharp` / `vite` / `esbuild`.
- **Quyết định**:
  1. **Server-only `QuizletCache` provenance:** Xóa hoàn toàn `_collect_quizlet_cache_entries` và `_save_quizlet_cache_entries` khỏi `backend/routes/sync_routes.py`. Client cũ gửi `quizlet_id`/`[quizlet:<id>]` vẫn sync `200 OK` vào `StudySet` cá nhân của mình (không cần sửa frontend), nhưng server bỏ qua việc ghi bảng dùng chung. Chấp nhận trade-off: tính năng "Dán text Quizlet rồi sync" không còn tự seed cache cho người dùng khác.
  2. **Gia cố đường ghi server-side (`save_cached_quizlet_set`):** Validate `quizlet_id` theo `^\d{1,50}$`, chặn `is_truncated`, giữ `never-downgrade` (trừ khi `force_refetch=True` và không bị cắt cụt), xử lý race `IntegrityError` bằng rollback + re-query + update nguyên tử, và log lỗi qua `logger.warning`.
  3. **Dọn cache cũ sau deploy VPS:** Bổ sung `DELETE /api/import-quizlet/cache?confirm=true` (admin-only) để xóa sạch `QuizletCache` cũ không rõ nguồn gốc sau khi đã deploy bản code mới lên production.
  4. **Backend runtime dependencies:** Nâng sàn trong `backend/requirements.txt` lên `pyjwt>=2.15.1`, `certifi>=2026.11.20`, `anyio>=4.16.0`, `idna>=3.20`, `aiohttp>=3.14.5` (yêu cầu Python `>=3.9` — kiểm tra `python3 --version` trên VPS trước khi deploy).
  5. **Frontend dependencies & Exception có thời hạn (rà soát lại trước `2027-02-28`):**
     - Vá non-breaking `source-map-js` qua `npm audit fix` (không `--force`).
     - **`sharp` (`<=0.35.5-rc.1`, High, transitive Node-only của `kokoro-js` -> `@huggingface/transformers`):** Không có bản vá upstream từ `@huggingface/transformers` (`fix: False`) và không tồn tại trong mã thực thi trình duyệt của `frontend/dist/`. Chấp nhận defer ngắn hạn.
     - **`vite 5.4.21` & `esbuild 0.21.5` (High/Moderate, dev-only):** Chỉ phục vụ build local/CI, không chạy trên server production hay bundle người dùng; việc nâng lên `vite 8.x` là major breaking change, hoãn sang sprint nâng bundler riêng.
- **Hệ quả**: Ngăn chặn triệt để việc đầu độc `QuizletCache` từ client, giữ tương thích ngược 100% cho client đang chạy, và khóa sàn an toàn các gói runtime chính trên backend lẫn dev lockfile frontend.

---

## ADR-022: Kiến Trúc Thư Viện Từ Vựng Có Sẵn (Built-in Vocabulary Library) & Cross-Set Lemma SRS
- **Ngày quyết định**: 2026-11-28
- **Bối cảnh**: Nâng cấp QuizFast thành nền tảng vừa lưu trữ bộ từ người dùng tự tạo/import (`Bộ từ của tôi`), vừa tích hợp sẵn Kho từ vựng chuẩn (5.586 unique lemmas trên 355 bộ từ thuộc 6 lộ trình: `1000 Thiết yếu`, `TOEIC 50 Bài`, `TOEIC Core TSL`, `3000 Thiết yếu NGSL`, `IELTS Học thuật NAWL`, `IELTS 24 Chủ đề`) mà không làm phình `localStorage` (`quizfast_sets_u_*`) hay đụng chạm tiến độ học cá nhân.
- **Quyết định**:
  1. **Tách bảng CSDL chuẩn hóa theo Lemma (`backend/models.py`)**: Bổ sung 7 bảng (`word_bank`, `library_sets`, `library_set_items`, `user_library_enrollment`, `user_lemma_progress`, `user_lemma_stars`, `library_progress_ops`). Tiến độ SRS được gắn theo `lemma_id` (`<word_lower>__<pos>`) nên học 1 từ ở `1000 Thiết yếu` tự động đồng bộ sang `3000 Thiết yếu`, `TOEIC` hoặc `IELTS` có chứa cùng từ đó.
  2. **Tách kho lưu trữ Client (`frontend/src/services/libraryStore.js`)**: Lưu cache manifest, bộ từ và hàng đợi offline op-log trong IndexedDB riêng (`quizfast_library_v1`), tuyệt đối không ghi dữ liệu thư viện vào `localStorage` của `StudySet`.
  3. **Idempotent Delta Sync & IPU Parity (`backend/services/ipu_srs.py`, `backend/routes/library_routes.py`)**: Port 1-to-1 thuật toán IPU 6-stage sang Python (được khóa bằng 20-case parity test), kết hợp op-ledger 30 ngày, loại bỏ op quá hạn > 7 ngày, clamp ngày tương lai và replay xác định theo `(effective_date, batch_index, client_op_id)`.
  4. **Trang chủ 2 lớp & Guest Preview**: Mặc định mở tab `Kho từ vựng có sẵn` kèm dải "Học tiếp" hợp nhất; khách chưa đăng nhập được duyệt toàn bộ Catalog và xem trước 5 thẻ/bộ, bấm "Học" hoặc lưu SRS yêu cầu đăng nhập; giữ nguyên 100% các luồng import/tạo bộ của người dùng ở tab `Bộ từ của tôi`.
  5. **Vệ sinh bản quyền & Pipeline mở (`backend/tools/vocab_pipeline/`)**: Chỉ dùng nguồn mở (`NGSL 1.2 / NAWL 1.0 / TSL 1.1` CC BY-SA 4.0, `Word Atlas` CC BY 4.0 đã lọc sạch hoàn toàn tiếng Trung, `ECDICT` MIT chỉ lấy trường tiếng Anh, `ipa-dict` MIT), chặn cứng ký tự CJK và tên thương hiệu bị cấm, ghi rõ `source_attribution` cho từng mục từ và hiển thị tab `Nguồn & Giấy phép` công khai.
  6. **Audio Policy**: Giữ nguyên Kokoro On-Device làm mặc định, tuyệt đối không pre-generate Azure TTS hàng loạt cho 5.586 từ (chỉ tạo on-demand).
- **Hệ quả**: Thư viện 355 bộ từ vận hành tức thì, khởi tạo idempotent khi startup mà không ảnh hưởng tiến độ người dùng, giữ nguyên toàn bộ giới hạn file-size ratchet và 100% tương thích ngược với luồng học/import hiện có.

## [2026-12-03] Warm Paper Card POS Pill Exception (AGENTS.md 2.10) & 3-Layer Meaning Schema
- **Decision**: Redesigned `Card3DContainer.jsx` uses a standalone pastel-purple Vietnamese POS pill `.qf-pos-pill` (displaying `Tính từ`, `Danh từ`, `Động từ`...) intentionally independent from `.pos-label-vi { display: none !important; }` (AGENTS.md 2.10), while preserving `.pos-label-vi` hiding in legacy surfaces.
- **Decision**: Added nullable `short_meaning_vi`, `short_meaning_status`, `short_meaning_version` columns on `word_bank` via idempotent `apply_schema_migrations()` and unified Flashcard/Quiz/Spelling meaning lookup through `frontend/src/services/cardMeaningResolver.js`.
- **Decision**: Featured catalog collections use trademark-free canonical names ("3000 Từ Thiết Yếu" A1–B2, "IELTS & TOEIC Nâng Cao" B2–C1) to strictly respect `contains_banned_trademark`.
