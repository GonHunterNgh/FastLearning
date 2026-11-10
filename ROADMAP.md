# 🗺️ ROADMAP.md — Project Milestones & Phase Tracker

> **Bảng theo dõi tiến độ chi tiết từng Phase của hệ thống FastLearning.**
> Quy tắc: Mỗi phase đều tuân thủ TDD (viết test trước khi code), hoàn thành và kiểm thử 100% mới chuyển phase, dừng lại báo cáo và push git sau mỗi phase.

---

## 📊 Bảng Theo Dõi Tiến Độ Tổng Thể

| Phase | Tên Hạng Mục | Trạng Thái | Mô Tả Trọng Tâm |
|---|---|---|---|
| **Phase 0** | **Check Var Bảo Mật & Tối Ưu RAM/Cache** | ✅ **HOÀN THÀNH** | Vá SSRF, SSML injection, DoS wipe, Payload limits, CORS, LRU Audio Cache (60 blobs), FileResponse |
| **Phase 1** | **AI Real-time Suggestion & Contextual Images** | ✅ **HOÀN THÀNH** | Gõ từ -> Groq 140ms sinh IPA, loại từ, nghĩa, ví dụ + Tự pick 4 ảnh ngữ cảnh từ Bing/Unsplash |
| **Phase 2** | **Spaced Repetition System (SRS SM-2)** | ✅ **HOÀN THÀNH** | Thuật toán lặp lại ngắt quãng SuperMemo SM-2, quản lý ngày đến hạn, Tab "Ôn tập hôm nay" |
| **Phase 3** | **Match Game (Nối từ tính giờ)** | ✅ **HOÀN THÀNH** | Trò chơi ghép cặp 12 thẻ (từ vựng - định nghĩa), đồng hồ đếm giây, bảng xếp hạng kỷ lục |
| **Phase 4** | **Dictation / Spelling Mode (Nghe viết chính tả)** | ✅ **HOÀN THÀNH** | Che mặt chữ, phát âm Azure TTS, gõ từ vào input, diff highlight ký tự đúng/sai và gợi ý Hint |
| **Phase 5** | **Quản lý Thư mục (Folders) & Export/Backup** | ✅ **HOÀN THÀNH** | Phân loại học phần theo Thư mục, lọc theo thư mục, xuất file Anki TSV (.txt), CSV RFC 4180, Full JSON backup & khôi phục |
| **Phase 6** | **Unified Learn Mode & IPU Spaced Repetition** | ✅ **HOÀN THÀNH** | Gộp 3 chế độ thành 1 (Learn), đánh giá 2 nút (Thuộc / Chưa thuộc), chu kỳ IPU (+1d, +2d, +4d, +7d, +14d), chống tăng cấp liên tục trong ngày, không giảm cấp khi quên |
| **Phase 7** | **SRS Due Sets Notification & Priority Learning** | ✅ **HOÀN THÀNH** | Nhắc nhở cụ thể từng bộ từ tới hạn hôm nay, Chuông thông báo 🔔 trên Header, Popup chào mừng ưu tiên bộ khẩn cấp nhất, Học liền mạch bộ kế tiếp |
| **Phase 8** | **IPU Center LMS: 60fps Flip, Class Tracker & Audio Warmer** | ✅ **HOÀN THÀNH** | Khắc phục 100% lag lật thẻ 60fps/120fps, SQLite WAL mode chịu tải 500 học viên, CLI làm nóng 100% audio cache, Dashboard Giám Sát Tiến Độ Lớp Học IPU |
| **Phase 9** | **Quizlet Async Import Queue & Background Processing** | ✅ **HOÀN THÀNH** | Hàng đợi không đồng bộ FIFO, Concurrency = 1, Ước tính ETA, Nút Trở về trang chủ chạy ngầm, Floating Mini Pill & Toast thông báo "Học ngay" |
| **Phase 10** | **2-in-1 Bug Report & User Feedback + DevTools/Brute-Force Hardening** | ✅ **HOÀN THÀNH** | Nút báo lỗi nhanh 1-chạm trên Flashcard kèm ID/Thuật ngữ, Nút góp ý trên Header, Quản lý feedback trong AdminModal, Triệt tiêu nguy cơ leo quyền DevTools F12, Chống Brute-force/DDoS đăng nhập (Khóa tài khoản 15p sau 5 lần thử sai) |
| **Phase 11** | **Audit TTS SSML Parity, BYOK Namespace & Cost Hardening** | ✅ **HOÀN THÀNH** | Đồng bộ 100% SSML với clean text chống poison cache, tách BYOK cache theo hash key (giữ 240 files cũ), timeout 45s import worker, nâng quota học viên lên 45 req/phút kèm Retry-After |
| **Phase 12** | **Kokoro On-Device TTS Primary (ONNX Web Worker ~290MB)** | ✅ **HOÀN THÀNH** | Bản Q4 INT4 on-device 0đ cloud cost, 0ms latency, priority queue word-example pairs, IndexedDB LRU eviction, single Azure fallback Sonia (`en-GB-SoniaNeural`) |
| **Phase 13** | **Folder-First Architecture & UI Modernization** | ✅ **HOÀN THÀNH** | Tổ chức mọi học phần theo thư mục, loại bỏ ô root "All Sets", xóa thư mục an toàn chuyển sang default folder có Undo Toast, chuyển Light mode làm giao diện mặc định |
| **Phase 14** | **8-Module Isolated Blind Review & Security Hardening (Tasks 1-58)** | ✅ **HOÀN THÀNH** | JWT token revocation blacklist & dict payload, Google Sheets SSRF host guard, per-caller import concurrency cap, relearning retry cap, mini-games 4-card guard & dedup, AI JSON markdown parsing resilience & injection delimiters, GMT+7 streaks & heatmap, admin kick guard & disk 60s cache |


---

## 🔍 Chi Tiết Từng Phase

### ✅ Phase 0: Check Var Bảo Mật & Tối Ưu RAM/Cache (Đã hoàn thành & Đã push)
- [x] **SSRF & LFI Defense**: Bổ sung `validate_quizlet_url()` chặn IP nội bộ, loopback và scheme lạ.
- [x] **SSML Injection Defense**: Regex Whitelist cho `voice`, `rate`, `pitch` trong Azure TTS.
- [x] **Cache Wipe DoS Defense**: Ràng buộc `days: int = Query(15, ge=1, le=365)`.
- [x] **Payload Flooding Defense**: Giới hạn độ dài chuỗi text và số lượng từ trong batch.
- [x] **Frontend LRU Audio Cache**: Giới hạn 60 audio blobs, tự động gọi `URL.revokeObjectURL(oldUrl)` chống rò rỉ RAM.
- [x] **Backend Zero-RAM Streaming**: Sử dụng `FileResponse` với OS kernel `sendfile` cho các file audio cache hits.
- [x] **Tests & Git Push**: 16/16 tests passed, commit `96c4eca` đã push lên GitHub.

---

### ✅ Phase 1: AI Real-time Suggestion & Contextual Images (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (Viết test mù trước)**:
  - `backend/tests/test_image_service.py`: Kiểm tra tìm kiếm ảnh trả về link HTTPS hợp lệ, không chứa script.
  - `backend/tests/test_ai_suggestion.py`: Kiểm tra gọi Groq sinh đầy đủ `{ term, pos, ipa, definition, example, image_query, images }`, kiểm tra validation rỗng/quá dài.
- [x] **Backend Cấu hình & Tích hợp Groq API**:
  - Khóa Groq từ extension config: `REDACTED_GROQ_KEY`.
  - Sử dụng model siêu tốc `qwen/qwen3.8-27b` (đo được 140ms phản hồi).
- [x] **Backend Contextual Image Search (`image_service.py`)**:
  - Trích xuất 4 ảnh độ nét cao theo `image_query` của AI, lọc chỉ lấy protocol `https://`.
- [x] **Backend Endpoint `POST /api/ai/suggest`**:
  - Nhận `{ "word": "dog" }`, trả về full dữ liệu chi tiết kèm danh sách ảnh.
- [x] **Frontend Autocomplete UI (`TermsList.jsx`)**:
  - Khi gõ từ vựng trong ô thêm thẻ mới, debounce 300ms hiển thị popup gợi ý tức thì.
  - Hiển thị 4 ảnh thumbnail trực quan bám sát ngữ cảnh câu ví dụ để người dùng click 1 chạm chọn ảnh.
  - Nút "Áp dụng (Apply)" tự động điền Term, IPA, Nghĩa, Ví dụ, Ảnh.
- [x] **Frontend Card Image Display (`FlashcardViewer.jsx` & `TestMode.jsx`)**:
  - Hiển thị ảnh minh họa tinh tế, bo góc mềm mại, tự co giãn responsive trên thẻ (cả chế độ Thuật ngữ trước & Định nghĩa trước).
- [x] **Kiểm thử & Push Git**: 21/21 backend tests passed, frontend build 454ms passed, commit `f3de8d8` đã push GitHub.

---

### ✅ Phase 2: Spaced Repetition System (SRS SM-2) (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (`frontend/tests/test_srs_engine.test.js`)**:
  - 7/7 test cases bao quát toàn bộ toán học SuperMemo SM-2 (Again, Hard, Good, Easy), lọc ngày đến hạn, thống kê deck.
- [x] **Pure Engine (`frontend/src/services/srsEngine.js`)**:
  - Thuật toán SM-2 chuẩn xác với giới hạn EF tối thiểu 1.30, nhãn dự báo chu kỳ cho từng nút bấm.
- [x] **Storage & State Integration (`frontend/src/services/storage.js`)**:
  - Bổ sung `updateCardSRS()`, `resetSetSRS()`, hỗ trợ study mode `'srs'`.
- [x] **Giao diện Người Dùng (`SRSMode.jsx` & `ModeNavigation.jsx`)**:
  - Tab "Ôn tập (SRS)" với badge `X cần ôn` nổi bật.
  - Thẻ lật 3D, âm thanh Azure TTS, ảnh minh họa, phiên âm IPA.
  - 4 nút đánh giá chuẩn khoa học kèm phím tắt `1, 2, 3, 4` và phím `Space` lật thẻ.
  - Tự động xoay vòng từ "Quên (Again)" về cuối hàng đợi trong ngày để ôn lại.
  - Màn hình chúc mừng kết thúc buổi học kèm hiệu ứng pháo hoa Confetti.
- [x] **Kiểm thử & Push Git**: 7/7 unit tests passed, 21/21 backend tests passed, frontend build 466ms passed, commit `5e42afd` đã push GitHub.

---

### ✅ Phase 3: Match Game (Nối từ tính giờ) (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (`frontend/tests/test_match_engine.test.js`)**:
  - 4/4 test cases kiểm chứng sinh 12 ô ngẫu nhiên, thuật toán kiểm tra cặp trùng khớp, định dạng mili-giây, quản lý kỷ lục cao nhất.
- [x] **Pure Engine (`frontend/src/services/matchEngine.js`)**:
  - `generateMatchTiles()`: Xáo trộn Fisher-Yates, ghép cặp ngẫu nhiên 6 từ vựng.
  - `checkMatch()`: Xác thực chuẩn xác cùng `cardId`, khác `type`, chống double-click.
  - `evaluateHighScore()` & `saveSetHighScore()`: Tự động lưu và phát hiện kỷ lục thời gian ngắn nhất cá nhân.
- [x] **Giao diện Match Game Chuẩn Quizlet (`MatchMode.jsx` & `ModeNavigation.jsx`)**:
  - Tab thứ 4: **"Ghép thẻ (Match)"** với biểu tượng Gamepad.
  - Bàn cờ lưới 4x3 responsive 12 ô thẻ bo góc mượt mà, phát âm chuẩn Azure TTS khi bấm thẻ tiếng Anh.
  - Đồng hồ đếm giờ live tính mili-giây với phím dừng và chuyển trạng thái linh hoạt.
  - Hiệu ứng: Chọn thẻ viền phát sáng xanh, Ghép đúng thu nhỏ tan biến, Ghép sai rung lắc đỏ (shake animation) kèm phạt thời gian (+1.0s).
  - Màn hình chiến thắng rực rỡ với hiệu ứng Confetti và vinh danh kỷ lục mới 🏆.
- [x] **Kiểm thử & Push Git**: 11/11 frontend unit tests passed, 21/21 backend tests passed, frontend build 468ms passed, commit `537e211` đã push GitHub.

---

### ✅ Phase 4: Dictation / Spelling Mode (Nghe gõ chính tả) (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (`frontend/tests/test_spelling_engine.test.js`)**:
  - 5/5 test cases kiểm chứng trích xuất từ gốc không POS/ví dụ, so khớp không phân biệt hoa thường, thuật toán diff token ký tự, mặt nạ gợi ý hint, và che từ trong câu ví dụ.
- [x] **Pure Engine (`frontend/src/services/spellingEngine.js`)**:
  - `getTargetSpellingWord()`: Loại bỏ nhãn POS tag `(v)/(n)` và câu ví dụ để lấy từ cần gõ.
  - `diffSpelling()`: Phân tích từng ký tự: đúng (xanh lá), sai (đỏ), thiếu (vàng), thừa (đỏ).
  - `getHintMask()`: Cơ chế hint mở dần từng chữ cái đầu tiên.
  - `maskTargetWordInSentence()`: Tự động che từ mục tiêu trong câu ngữ cảnh bằng `[ _____ ]`.
- [x] **Giao diện Dictation Chuẩn Quizlet (`SpellingMode.jsx` & `ModeNavigation.jsx`)**:
  - Tab thứ 5: **"Chính tả (Spelling)"** với biểu tượng Headphones.
  - Nút loa phát âm Azure TTS lớn ở trung tâm kèm hiệu ứng sóng âm khi đọc.
  - Ô gõ từ vựng tự động focus, phím tắt `Enter` kiểm tra, `Space`/`S` nghe lại, `H` lấy gợi ý.
  - Khung phản hồi trực quan: Diff highlight ký tự gõ sai, hiện IPA và câu ví dụ.
  - Tự động đưa từ gõ sai về cuối hàng đợi để luyện lại.
  - Màn hình hoàn thành báo cáo tỷ lệ gõ đúng lần đầu, số từ đã củng cố, bắn pháo hoa Confetti.
- [x] **Kiểm thử & Push Git**: 16/16 frontend unit tests passed, 21/21 backend tests passed, frontend build 479ms passed.

---

### ✅ Phase 5: Quản lý Thư mục (Folders) & Export/Backup (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (`frontend/tests/test_export_folder_engine.test.js`)**:
  - 4/4 test cases kiểm chứng tạo/sửa/xóa thư mục, gán/bỏ học phần, xuất Anki TSV với rich HTML, xuất CSV RFC 4180 escape dấu ngoặc kép & ngắt dòng, xuất/nhập an toàn Full JSON backup.
- [x] **Pure Engine (`frontend/src/services/exportFolderEngine.js`)**:
  - `createFolder()`, `updateFolder()`, `deleteFolder()`, `assignSetToFolder()`, `removeSetFromFolder()`.
  - `exportToAnkiTSV()`: Tạo file TSV chuẩn Anki Desktop & AnkiMobile có nhãn IPA màu vàng và hình ảnh thẻ `<img src="...">`.
  - `exportToCSV()`: Tạo bảng tính Excel / Google Sheets chuẩn RFC 4180.
  - `exportToJSON()` & `importFromJSON()`: Khôi phục và đóng gói toàn bộ học phần, thư mục và cài đặt.
  - `triggerBrowserDownload()`: Tải file tự động trực tiếp trên trình duyệt.
- [x] **Giao diện Quản lý Thư mục (`FolderModal.jsx` & `Header.jsx`)**:
  - Nút "Thư mục" trên thanh điều hướng với nhãn thư mục đang lọc và số học phần.
  - Modal quản lý thư mục 2 cột: Danh sách thư mục bên trái kèm màu sắc nhận diện; Chi tiết và checklist gán học phần bên phải.
  - Bộ lọc tức thì: Chọn thư mục để chỉ xem các học phần trong thư mục đó, hoặc bấm "Hủy lọc" để xem toàn bộ.
- [x] **Giao diện Xuất & Sao lưu Đa Nền Tảng (`SettingsModal.jsx`)**:
  - Chọn học phần muốn xuất sang Anki TSV hoặc Excel CSV.
  - Nút tải file Anki (.txt) và CSV (.csv) tiện lợi.
  - Nút sao lưu Full JSON và khôi phục (tương thích cả backup v1.0 và mảng JSON cũ).
- [x] **Kiểm thử & Push Git**: 20/20 frontend unit tests passed, 21/21 backend tests passed, frontend build 483ms passed.

---

### ✅ Phase 6: Unified Learn Mode & IPU Spaced Repetition (Đã hoàn thành & Đã kiểm thử)
- [x] **TDD Test Suite (`frontend/tests/test_srs_engine.test.js`)**:
  - 7/7 test cases bao quát chu kỳ Spaced Repetition chuẩn IPU (+1d, +2d, +4d, +7d, +14d, +28d).
  - Kiểm chứng chính sách không phạt: "Chưa thuộc" không bao giờ hạ stage / interval.
  - Kiểm chứng Anti-farming & Rate-guarding Lock: Chặn tuyệt đối việc học lặp lại nhiều lần trong cùng 1 ngày để tăng cấp ảo.
  - Kiểm chứng hiển thị nhãn dự báo chu kỳ cho từng nút bấm.
- [x] **Pure Engine (`frontend/src/services/srsEngine.js`)**:
  - `calculateNextReviewIPU(currentSRS, isKnown, todayStr)`:
    - Nếu `isKnown === true` và thỏa điều kiện đến hạn (`todayStr >= dueDate`) + chưa tăng cấp hôm nay: stage = stage + 1, interval theo mảng `[1, 2, 4, 7, 14, 28]`.
    - Nếu `isKnown === false`: giữ nguyên `stage`, giữ nguyên `interval`, chỉ cập nhật `lastReviewedDate`.
    - Cờ `lastAdvancedDate` bảo vệ chống farm điểm liên tục.
  - `getIPUIntervalPreview()`: Trả về nhãn trực quan `+1 ngày`, `+2 ngày`, `+4 ngày`, `+7 ngày`, `+14 ngày` hoặc `Đã ôn hôm nay`.
- [x] **Giao diện Hợp Nhất Chế Độ Học (`LearnMode.jsx`)**:
  - Tích hợp toàn diện Thẻ lật 3D (phím `Space`), phát âm chuẩn Azure TTS (phím `S`), phát âm câu ví dụ (phím `E`), gắn sao từ khó (phím `X`), sinh phiên âm IPA bằng AI.
  - Chỉ có đúng 2 nút đánh giá tối giản:
    - ❌ **Chưa thuộc** (Phím `1`): Gửi thẻ về cuối hàng đợi của phiên hôm nay để học lại.
    - ✅ **Thuộc** (Phím `2`): Nâng cấp độ theo chu kỳ IPU và hoàn thành thẻ trong phiên.
  - Bộ chuyển đổi phạm vi học linh hoạt: "Cần ôn ({dueCount})" vs "Tất cả ({totalCount})".
  - Thanh tiến độ phiên học trực quan, màn hình chúc mừng kết thúc buổi học kèm hiệu ứng pháo hoa Confetti.
  - Danh sách từ vựng đầy đủ (`TermsList`) nằm ngay bên dưới thẻ học để tiện tra cứu, thêm, sửa, xóa.
- [x] **Tinh Gọn Thanh Điều Hướng (`ModeNavigation.jsx`)**:
  - Rút gọn còn 3 tab trọng tâm: `Học & Ôn tập (Learn)`, `Ghép thẻ (Match)`, `Chính tả (Spelling)`.
- [x] **Kiểm thử & Verification**: 24/24 frontend unit tests passed, 28/28 backend tests passed, frontend build 489ms passed.

---

### ✅ Phase 7: SRS Due Sets Notification & Priority Learning (Đã hoàn thành & Đã kiểm thử)
- [x] **Spaced Repetition Urgency Engine (`srsEngine.js`)**:
  - `getSetsWithDueSummary(sets, todayStr)`: Tự động phân tích toàn bộ học phần của người dùng.
  - Công thức xếp hạng khẩn cấp: `urgencyScore = oldestOverdueDays * 100 + dueCount`.
  - Xác định chính xác bộ từ ưu tiên số 1 (`topDueSet`) và mảng các bộ từ kế tiếp.
- [x] **Header Notification Dropdown (`Header.jsx` & `index.css`)**:
  - Icon Chuông thông báo 🔔 trên Header kèm huy hiệu số bộ từ đến hạn (`badge`).
  - Popover dropdown hiển thị `topDueSet` đóng khung viền nổi bật kèm nút `[ 🚀 Học ngay ]`.
  - Danh sách các bộ từ kế tiếp có nhãn số từ đến hạn và nút mũi tên vào học trực tiếp.
  - Xử lý click outside tự đóng dropdown, đặt bên trong `header-desktop-actions` để tối ưu 0 overflow trên mobile.
- [x] **Popup Chào Mừng Hàng Ngày (`DailyDueGreetingModal.jsx`)**:
  - Cải tiến giao diện hiển thị Featured Card `🎯 Bộ từ ưu tiên học trước hôm nay: {topDueSet.title}` kèm nút lớn `[ 🚀 Học ngay: {topDueSet.title} ({dueCount} từ) ]`.
  - Danh sách cuộn các bộ từ khác để học viên linh hoạt lựa chọn.
- [x] **Trải Nghiệm Học Liền Mạch (`LearnMode.jsx`)**:
  - Khi hoàn tất phiên học của một bộ từ, màn hình chúc mừng tự động phát hiện và gợi ý bộ từ kế tiếp cần ôn hôm nay (`[ ⏭️ Tiếp tục học: {nextDueSet.title} ]`).
---

### ✅ Phase 8: IPU Center LMS: 60fps Flip, Class Tracker & Audio Warmer (Đã hoàn thành & Đã kiểm thử)
- [x] **Tối Ưu Phần Cứng Hiệu Ứng Lật Thẻ 60fps/120fps (`index.css` & `LearnMode.jsx`)**:
  - Khắc phục triệt để hiện tượng giật lag ở lần lật thẻ đầu tiên.
  - Sử dụng GPU compositing: `perspective: 1200px`, `transform: translate3d(0,0,0)`, `will-change: transform`.
  - Tách trục Z phẳng bằng `translateZ(1px)` trên cả `.card-front` và `.card-back`, loại bỏ va chạm bề mặt (Z-fighting).
  - Loại bỏ hoàn toàn can thiệp `z-index` đột ngột trên `.is-flipped` (loại bỏ re-layout và repaint cây DOM).
- [x] **Cấu Hình Cơ Sở Dữ Liệu SQLite WAL Mode Cho 500 Học Viên (`database.py`)**:
  - Kích hoạt `PRAGMA journal_mode=WAL`, `PRAGMA synchronous=NORMAL`, `PRAGMA busy_timeout=5000`.
  - Hỗ trợ hàng trăm học viên đọc và ghi đồng thời dữ liệu SRS mà không bị khóa file (`database is locked`).
- [x] **Công Cụ Tải Trước 100% Cache Âm Thanh Azure TTS (`backend/tools/warm_audio_cache.py`)**:
  - Quét toàn bộ học phần trong cơ sở dữ liệu, tự động bóc tách nhãn từ loại `(v)`, `(n)`, `(adj)`, `(adv)` đồng nhất với frontend.
  - Tải trước và lưu trữ tại `cache/audio/<md5>.mp3`. Tốc độ phản hồi 0ms khi học bài, tiết kiệm 100% chi phí Azure.
- [x] **Hệ Thống Phân Lớp & Dashboard Giám Sát Học Tập IPU (`models.py`, `auth_routes.py`, `AdminModal.jsx`)**:
  - Bổ sung trường `class_name` vào bảng `users` với tính năng auto-migration khi khởi động.
  - Endpoint `GET /api/admin/class-progress`: Báo cáo tỷ lệ học bài hôm nay, số từ đã nắm vững theo từng lớp.
  - Endpoint `POST /api/admin/users/{user_id}/class`: Phân bổ và đổi lớp nhanh cho học viên.
  - Giao diện trực quan trong `AdminModal.jsx`: 4 thẻ đo lường thống kê + bảng danh sách học viên theo lớp.
- [x] **Kiểm thử & Verification**: 100% test cases backend và E2E Playwright đều passed.
 
---

### ✅ Phase 9: Quizlet Async Import Queue & Background Processing (Đã hoàn thành & Đã kiểm thử)
- [x] **ImportQueueManager Backend (`backend/services/import_queue.py`)**:
  - Hàng đợi FIFO không đồng bộ sử dụng `asyncio.Queue` và 1 background consumer worker duy nhất (`Concurrency = 1`).
  - Trạng thái tiến trình: `queued` -> `processing` -> `completed` / `failed` / `cancelled`.
  - Công thức tính thời gian dự kiến chính xác: $\text{ETA} = (\text{position} \times 8\text{s}) + (\text{job\_remaining\_time})$.
  - Tự động gắn phiên âm IPA chuẩn cho từng từ sau khi cào.
- [x] **FastAPI Lifespan & API Endpoints (`backend/main.py`)**:
  - `POST /api/import-quizlet/enqueue`: Thêm job vào hàng đợi, trả về `job_id`, `position`, `eta_seconds`.
  - `GET /api/import-quizlet/status/{job_id}`: Trả về trạng thái thời gian thực, tiến độ và kết quả thẻ từ.
  - `POST /api/import-quizlet/cancel/{job_id}`: Cho phép hủy job khi đang chờ.
- [x] **Frontend Queue Modal & Nút Trở Về Trang Chủ (`ImportModal.jsx`)**:
  - Hiển thị Queue Status Banner: Badge Vị trí hàng đợi (`Hàng đợi: Vị trí #X` hoặc `⚡ Đang xử lý`) và Badge ETA (`⏱️ Dự kiến: ~Xs`).
  - Thanh tiến trình sinh động kết hợp mẹo học từ vựng thú vị (Fun Tips Carousel).
  - Nút hành động nổi bật: `[ 🏠 Trở về trang chủ (Chạy ngầm) ]` đóng modal ngay lập tức để học viên tiếp tục học, tiến trình vẫn chạy ngầm.
- [x] **Floating Mini Pill & Toast Thông Báo ("Học Ngay") (`BackgroundImportWidget.jsx` & `App.jsx`)**:
  - Widget nổi góc phải màn hình (`bg-import-pill`) cập nhật trạng thái thời gian thực, click để mở lại popup.
  - Khi hoàn thành: Phát âm thanh chúc mừng nhẹ nhàng (Web Audio API), gửi Web Notification của trình duyệt.
  - Hiển thị Toast Banner nổi bật với nút `[ 🚀 Học ngay ]` tự động mở ngay học phần mới vào chế độ flashcard.
- [x] **Kiểm thử Toàn Diện**:
  - 4/4 Unit tests `backend/tests/test_import_queue.py` passed 100%.
  - Frontend production build passed trong 565ms.
  - E2E Playwright test kiểm chứng trọn vẹn luồng hàng đợi, đóng modal, widget nổi, toast thông báo và nút "Học ngay".

---

### ✅ Phase 10: 2-in-1 Bug Report & User Feedback + DevTools/Brute-Force Hardening (Đã hoàn thành & Đã kiểm thử)
- [x] **Backend Feedback API & Models (`backend/models.py` & `backend/routes/feedback_routes.py`)**:
  - Model `Feedback` lưu trữ `id`, `user_id`, `feedback_type`, `card_id`, `card_term`, `set_title`, `message`, `context_info`, `status`, `created_at`.
  - Endpoint `POST /api/feedback`: Cho phép học viên hoặc khách gửi báo lỗi/góp ý kèm context (thuật ngữ, ID thẻ từ, tên bộ từ).
  - Endpoints quản trị: `GET /api/admin/feedbacks`, `POST /api/admin/feedbacks/{id}/status`, `DELETE /api/admin/feedbacks/{id}` bảo vệ bởi `Depends(get_admin_user)`.
- [x] **Frontend Feedback & Bug Reporting UI (`FeedbackModal.jsx`, `Header.jsx`, `LearnMode.jsx`, `AdminModal.jsx`)**:
  - **2-in-1 Modal (`FeedbackModal.jsx`)**: Thiết kế dark mode Quizlet cao cấp, hỗ trợ 4 danh mục lỗi trực quan (`Lỗi phát âm`, `Sai nghĩa / chính tả`, `Lỗi web / hiển thị`, `Góp ý khác`), kèm khung xem trước thẻ từ bị gắn cờ (`.feedback-card-preview`).
  - **Nút Báo lỗi nhanh trên Thẻ (`LearnMode.jsx`)**: Nút cờ 🚩 xuất hiện ở thanh tác vụ trên cả mặt trước & mặt sau thẻ, tự động bóc tách và điền sẵn ID thẻ, từ vựng và tên học phần. Tuân thủ Rule 2.8 (`e.stopPropagation()` & `onTouchStart`) chống hoàn toàn việc lật thẻ ngoài ý muốn.
  - **Nút Góp ý trên Header (`Header.jsx`)**: Cho phép người học gửi phản ánh chung về hệ thống bất cứ lúc nào.
  - **Tab Quản lý Góp Ý trong Admin (`AdminModal.jsx`)**: Huy hiệu số lượng chưa xử lý, bộ lọc trạng thái (Tất cả, Chưa xử lý, Đã giải quyết), nút toggle đánh dấu hoàn thành và nút xóa.
- [x] **Cybersecurity Hardening (Góc nhìn Hacker 10 năm kinh nghiệm)**:
  - **DevTools F12 Leo quyền**: Kiểm chứng và khẳng định tính bảo mật của JWT Cryptographic Signing. Việc sửa `localStorage` ở client chỉ thay đổi UI giả lập; mọi API admin đều yêu cầu chữ ký Bearer token xác thực backend.
  - **Gỡ bỏ Secret & Auto-login Admin**: Xóa hoàn toàn credential admin tự động đăng nhập trên client bundle (`App.jsx`); chỉ cho phép kích hoạt khi có query param dev cục bộ (`?test_admin=1`).
  - **Chống Brute-Force & DDoS Đăng nhập**: Tích hợp cơ chế khóa tài khoản `_account_lockout_until`: Tự động khóa 15 phút (`HTTP 423 Locked`) sau 5 lần nhập sai mật khẩu liên tiếp, kết hợp `SlidingWindowRateLimiter` chặn spam >10 req/phút với `HTTP 429 Too Many Requests`.
- [x] **Kiểm thử Toàn Diện & Verification**:
  - 3/3 Unit tests mới `backend/tests/test_feedback_and_security.py` passed 100% (kiểm thử RBAC 403, submission, lockout 423).
  - Toàn bộ 67/67 unit & integration tests pytest passed 100%.
  - Frontend production build passed trong 595ms.
  - E2E Playwright test kiểm chứng trọn vẹn luồng từ Flashcard -> FeedbackModal -> Admin Dashboard -> Cập nhật trạng thái và chụp 3 ảnh bằng chứng.

---

### ✅ Phase 11: Lịch Học & Phân Bổ (Study Schedule Calendar), Raise Bài Học Tự Động & Time-Travel Simulator (Đã hoàn thành & Đã kiểm thử)
- [x] **Backend Schedule API & Models (`backend/models.py` & `backend/routes/schedule_routes.py`)**:
  - Model `StudySchedule` lưu trữ `id`, `set_id`, `set_title`, `class_name` (Lớp A, Lớp B, all), `scheduled_date` (YYYY-MM-DD), `note`, `created_by`, `created_at`.
  - Endpoint `GET /api/schedules/today?date=YYYY-MM-DD`: Dành cho học viên. Tự động lọc các bộ từ phân bổ cho lớp của học viên hoặc toàn trung tâm (`all`). Khách vãng lai (`guest`) trả về `[]` (cách ly tuyệt đối theo yêu cầu). Hỗ trợ param ngày giả lập `date` cho time-travel testing.
  - Endpoints Quản trị: `GET /api/admin/schedules`, `POST /api/admin/schedules`, `DELETE /api/admin/schedules/{id}`, `DELETE /api/admin/schedules-clear-all`.
  - Bộ sinh lịch mẫu 1-click: `POST /api/admin/schedules/mock-seed?base_date=YYYY-MM-DD` sinh tự động 7 ngày lịch học (hôm qua, hôm nay, ngày mai, các ngày tiếp theo) cho Lớp A, Lớp B và toàn trung tâm.
- [x] **Frontend Study Schedule Management & Time-Travel Simulator (`AdminModal.jsx`)**:
  - Tab thứ 4: **"Lịch Học & Phân Bổ 📅"** trong modal quản trị IPU.
  - **Bộ Công Cụ Giả Lập Ngày (Time-Travel Tester)**: Các nút chọn nhanh `Hôm nay (Thực tế)`, `Hôm qua (-1d)`, `Ngày mai (+1d)`, `Ngày kia (+2d)` và ô chọn ngày tùy ý. Cho phép admin và tester "du hành thời gian" kiểm tra tức thì xem bài học nào sẽ được raise lên đầu trang cho học viên.
  - Nút `[ 🎲 Tạo lịch mẫu 7 ngày ]` khởi tạo dữ liệu kiểm thử chỉ với 1 click.
  - Form thêm lịch học nhanh kèm dropdown chọn bộ từ vựng có sẵn trong hệ thống, chọn lớp học và ghi chú của giáo viên.
  - Danh sách timeline lịch học trực quan với các badge nhận diện: `🔥 HÔM NAY (RAISE LÊN)`, `Đã qua`, `Sắp tới`.
- [x] **Học Viên: Tự Động Raise Lên Đầu & Bắt Đầu Học Ngay (`App.jsx` & `Header.jsx`)**:
  - **Tự động Raise lên Index 0**: Khi học viên đăng nhập, bộ từ được lên lịch hôm nay tự động được nâng lên vị trí số 1 trong danh mục học phần với tiền tố `⭐ [Lịch hôm nay]`.
  - **Auto-select Học Ngay**: Tự động chuyển `activeSetId` sang bộ từ được lên lịch hôm nay để học viên vào app là học ngay lập tức.
  - **Banner Nổi Bật Trên Khu Vực Học**: Khung viền Quizlet Dark Mode sang trọng với badge vàng phát sáng `⭐ BÀI HỌC THEO LỊCH HÔM NAY`, tên lớp học và ghi chú chi tiết từ giáo viên.
  - **Tích hợp Chuông Thông Báo (`Header.jsx`)**: Menu chuông thông báo hiển thị mục ưu tiên `📅 BÀI HỌC THEO LỊCH HÔM NAY` kèm ghi chú và nút `[ 🚀 Học ngay ]`.
  - **Banner Cảnh Báo Giả Lập Ngày**: Khi đang ở chế độ Time-Travel, hiển thị banner cam thông báo ngày đang giả lập kèm nút `[ ✕ Trở về thực tế ]`.
- [x] **Kiểm thử Toàn Diện & Verification**:
  - 4/4 Unit tests mới `backend/tests/test_study_schedules.py` passed 100% (cách ly khách vãng lai, bảo vệ RBAC admin, mock seeding, cách ly lớp học & time-travel).
  - Toàn bộ 71/71 unit & integration tests pytest passed 100%.
  - Frontend production build passed trong 673ms.
   - E2E Playwright test kiểm chứng trọn vẹn luồng Admin tạo lịch mẫu 7 ngày -> Student Lớp A thấy bộ từ BT18 tự động raise lên đầu và auto-select -> Chuông thông báo hiển thị card bài học theo lịch.

---

## 📝 Ghi chú plan chờ trao đổi (2026-10-04, chưa làm — chờ user chốt)

### A. TTS ngầm theo bộ từ (thay vì prefetch theo cửa sổ trượt)
- Khi 1 bộ từ mới xuất hiện (import xong / tạo xong), server tự enqueue toàn bộ từ vào hàng đợi TTS ngầm, gọi Azure tối đa ~20 lượt/phút (ngưỡng không bị coi spam), chạy tiếp cho tới khi xong bộ rồi thôi.
- Khách vãng lai vẫn nghe được vì audio đã có sẵn trong cache — không tốn thêm call lúc học.
- Cần chốt: hàng đợi để ở đâu (bảng DB hay memory), worker riêng hay tái dùng import_queue worker, có ưu tiên bộ đang mở không, giới hạn bộ tối đa bao nhiêu từ.

### B. Luồng nhập từ + Enter (thay nút Gợi ý AI thủ công)
- Gõ đúng 1 từ + Enter → tra nghĩa 1 + ví dụ từ Cambridge/Oxford API, dịch ví dụ bằng Google dịch, tự nhảy focus tới ô ví dụ kèm vài lựa chọn rồi mới dịch.
- Nhập 2+ từ (có space/`_`/`-`) → Cambridge không hỗ trợ → hiện nút Gợi ý AI (Groq) thay vì từ điển.
- Nỗi lo tiếng Việt: làm sao auto-fill hết nghĩa tiếng Việt sau khi nhập — cần chốt nguồn nghĩa (Groq suggest hay Google dịch definition EN→VI) trước khi viết plan chi tiết.

---

### ✅ Phase 12: Kokoro On-Device TTS Primary (ONNX Web Worker ~290MB) (Đã hoàn thành & Đã kiểm thử)
- [x] **Q4 INT4 ONNX Web Worker**: Tích hợp mô hình Kokoro v1.0 INT4 (~290MB) chạy hoàn toàn trong trình duyệt thông qua `onnxruntime-web`, loại bỏ hoàn toàn chi phí đám mây và đạt 0ms phát âm.
- [x] **Decoupled Instant Emit & Priority Queue**: Worker xuất âm thanh từng từ ngay khi xử lý xong (không chờ batch), ưu tiên hàng đợi từ vựng chính trước câu ví dụ phụ.
- [x] **Mobile Audio Priming**: Tự động mở khóa WebAudio và HTML5 audio bằng silent pulse ngay từ cú chạm đầu tiên trên màn hình mobile, giữ AudioContext ở trạng thái `'running'`.
- [x] **IndexedDB Audio Storage & LRU Eviction**: Lưu trữ audio blob trên `localAudioStorage.js` với cơ chế dọn dẹp LRU eviction tự động khi đạt ngưỡng dung lượng.
- [x] **Single Azure Fallback Sonia**: Cố định giọng Azure Fallback duy nhất `en-GB-SoniaNeural` khi client chưa tải xong Kokoro hoặc thiết bị không hỗ trợ Web Worker.
- [x] **Kiểm thử**: Đạt 306/306 node tests và toàn bộ test suite âm thanh backend passed.

---

### ✅ Phase 13: Folder-First Architecture & UI Modernization (Đã hoàn thành & Đã kiểm thử)
- [x] **Kiến trúc Folder-First**: Toàn bộ học phần bắt buộc thuộc về một thư mục; loại bỏ hoàn toàn ô root "All Sets" gây nhầm lẫn trên trang chủ thư viện (`LibraryHome.jsx`).
- [x] **Xóa Thư Mục An Toàn & Undo Toast**: Khi xóa một thư mục, toàn bộ học phần con tự động được chuyển sang thư mục mặc định (`defaultFolder`) kèm thông báo Toast có nút **[ Hoàn tác (Undo) ]** để khôi phục trạng thái.
- [x] **Quản lý Thư mục Nâng cao (`FolderModal.jsx`)**: Cho phép tạo, đổi tên, chọn màu sắc nhận diện và gán học phần linh hoạt.
- [x] **Chuyển Đổi Light Mode Mặc Định**: Giao diện chuẩn Quizlet sáng sủa (Light theme) được thiết lập làm mặc định toàn hệ thống, đồng thời hỗ trợ chuyển đổi Dark theme mượt mà qua CSS variables.
- [x] **Quizlet Toolbar Chuẩn**: Cụm nút giữa (Chưa thuộc / Counter / Thuộc), cụm phải (Hoàn tác, Xáo trộn, Toàn màn hình), nút Hoàn tác trên header thẻ.

---

### ✅ Phase 14: 8-Module Isolated Blind Review & Security Hardening (Tasks 1-58) (Đã hoàn thành & Đã kiểm thử)
- [x] **M1 Auth & RBAC (Tasks 1-12)**: Bổ sung Token Revocation in-memory blacklist khi logout; xử lý JWT subject linh hoạt (`dict` vs `str`); bảo vệ Admin chống tự thu hồi quyền hoặc tự xóa chính mình (`test_admin_kick.py`).
- [x] **M2 Vocab & Scraper (Tasks 15-27)**: Chặn SSRF trong Google Sheets parser (whitelist `docs.google.com`); giới hạn hàng đợi import per-caller concurrency cap; bọc Playwright Chromium trong `try...finally` đảm bảo giải phóng browser; hoàn thiện Tombstone Delta Sync chống hồi sinh học phần đã xóa.
- [x] **M3 Study & SRS (Tasks 28-32)**: Giới hạn số lần học lại Relearning Retry Cap (tối đa 3 lần) chống kẹt vòng lặp vô tận; lưu vết và khôi phục bền vững session F5 qua `storage.js`.
- [x] **M4 Audio & TTS (Tasks 33-37)**: Đồng bộ key equality giữa prefetch và playAudio; rate limit prefetch cho mọi caller; bảo toàn disk cache No TTL.
- [x] **M5 Mini-Games (Tasks 38-42)**: Bổ sung 4-card guard cảnh báo khi bộ từ < 4 thẻ; khử trùng lặp card IDs trong Match và Quiz modes; chuẩn hóa dấu câu và dấu nháy trong Spelling mode.
- [x] **M6 AI & Phonetics (Tasks 43-46)**: Bóc tách regex JSON an toàn chống markdown code fence \`\`\`json; cách ly prompt injection bằng delimiters và cap độ dài; nạp CMUdict 1 lần vào bộ nhớ in-memory.
- [x] **M7 Push & Streaks (Tasks 47-51)**: Đồng bộ múi giờ GMT+7 cho chuỗi Streak và biểu đồ 30-day heatmap; worker gửi thông báo push chạy bất đồng bộ qua `asyncio.to_thread`; tự động dọn rác subscription chết (`404/410 Gone`).
- [x] **M8 Admin & Ops (Tasks 52-58)**: Thoát ký tự HTML `html.escape` chống Stored XSS trong feedback; cache 60 giây thống kê dung lượng đĩa `GET /admin/disk` giảm I/O.
- [x] **Kiểm thử**: Tất cả 8 module vượt qua 100% scoped test gates backend và frontend.

---

### ✅ Phase 15: ChatGPT Audit Hardening & Tri-Brain Verification (Đã hoàn thành & Đã kiểm thử)
- [x] **P2 UX SRS (Nhãn nút học tổng)**: Phân tách rõ ràng `{reviewDueCount} từ cần ôn • {newDueCount} từ mới ({totalDueCount} từ)` ở `Header.jsx`, `DailyDueGreetingModal.jsx` và đổi tiêu đề `App.jsx:1055` sang "⚡ Học tất cả từ đến hạn hôm nay", loại bỏ triệt để mọi nhãn "Ôn gộp" gây hiểu lầm trên toàn bộ giao diện.
- [x] **P2 Pháp lý & Hòm thư hỗ trợ**: Bổ sung tab "Điều khoản dịch vụ" (5 điều cốt lõi) vào modal pháp lý landing page và `PrivacyModal.jsx`; sửa hòm thư hỗ trợ chết sang `calonnuotcabe1010@gmail.com`; hỗ trợ deep-link `initialTab` từ `AuthModal.jsx`.
- [x] **P3 SEO Sitemap & Robots**: Tạo file tĩnh `sitemap.xml` và `robots.txt` tại `frontend/public/` (Vite tự copy vào `dist`) kèm fallback route trên FastAPI.
- [x] **P2 Bảo mật Auth Token**: Rút ngắn thời hạn token JWT từ 90 ngày xuống 14 ngày (`ACCESS_TOKEN_EXPIRE_DAYS = 14`), điều chỉnh ngưỡng sliding refresh < 5 ngày, duy trì `token_version` thu hồi tức thì trên database (lưu ý: các token 90 ngày cũ sẽ hết hạn tự nhiên).
- [x] **P2/P3 Header Bảo mật**: Kích hoạt HSTS `max-age=15552000` trên Nginx và FastAPI; cấu hình `Content-Security-Policy-Report-Only` an toàn không làm sập inline handlers và watchdog.
- [x] **P3 Release QA Automation**: Tạo script `scripts/test_release.sh` (`npm run test:release`) đóng vai trò release gate chuẩn xác cho Frontend, Backend, và Mobile/Browser test lanes.
- [x] **Kiểm thử**: Toàn bộ unit tests Node (37 tests), pytest backend (22 tests) và `scripts/test_release.sh` vượt qua 100% với bằng chứng lệnh thực thi.

---

## 📝 Dự Thảo Tối Ưu Hạ Tầng Tương Lai (Chịu tải 300+ User Miễn Phí)
- **Mục tiêu**: 300 user cùng lúc mượt mà, tổng chi phí 0đ.
- **Nguyên tắc**: Chặn 90% request trước khi chạm Render 0.1 CPU; Cloudflare proxy trước Render; Uvicorn uvloop; UptimeRobot keep-awake.
- [ ] Task: Tune uvicorn với uvloop và httptools.
- [ ] Task: Cloudflare proxy trước Render (Edge TTL 1 tháng cho audio).
- [ ] Task: UptimeRobot keep-awake monitor `/api/config`.
- [ ] Task: Script làm nóng cache audio trước giờ học (`warm_audio_cache.py`).
