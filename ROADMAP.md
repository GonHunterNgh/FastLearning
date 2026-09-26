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
- [x] **Responsive Mobile & Dual-Platform Verification**:
  - Đưa notification & streak vào trong layout responsive, loại bỏ triệt để hiện tượng tràn ngang trên màn hình 393px.
  - Tích hợp mục "Bộ từ tới hạn hôm nay" trong Slide-out drawer trên mobile, click mở thẳng popup modal.
  - 100% tests passed: `test_mobile_modal_overflow.py`, `test_dual_platform.py`, `test_iphone_safari.py`, `test_ui_playwright.py`.


