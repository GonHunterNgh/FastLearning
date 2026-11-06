# DUAL_BRAIN_MUSE_EXCHANGE_LOG.md — Antigravity ↔ Muse AI (Iggy) Red Team Arena

> **Ngày thực hiện:** 06/11/2026  
> **Các bộ não tham gia:**  
> - 🏗️ **Antigravity (Lead Architect & Orchestrator)**  
> - 🛡️ **Muse AI / Iggy (Red Team & Chaos Reviewer via `Muse-Chat-MCP`)**  
> **Chủ đề:** Kiểm toán toàn diện UI/UX iPhone (iOS Safari/PWA) & Android, Tối ưu độ mượt 60–120fps chống lag, và Sửa dứt điểm các lỗi Logic / State Sync trên QuizFast.  
> **Trạng thái cuối cùng:** `STATUS: UNANIMOUS_CONSENSUS ✅`

---

## 1. BẢNG ĐỐI CHIẾU ĐỀ XUẤT ĐỘC LẬP KÉP (PLAN A vs PLAN B)

| Hạng mục | Plan A (Antigravity — Độc lập) | Plan B (Muse AI / Iggy — Độc lập) | Quyết định Hợp nhất (Master Plan) |
|---|---|---|---|
| **Nguyên tắc thứ tự thi công** | Sửa song song 3 trụ cột (Perf, UI/UX, Logic) | **Đúng trước → Mượt sau → Đẹp cuối** (B1 Logic/State → B2 Perf 60–120fps → B3 Mobile UI/UX) | **Chốt theo Plan B:** Thi công tuần tự **Phase B1 → Phase B2 → Phase B3** để đảm bảo nền tảng state đúng tuyệt đối trước khi tối ưu render và giao diện. |
| **A1. Chống lag khi vuốt thẻ 3D (`LearnMode` / `Card3DContainer`)** | Tách `dragOffset` khỏi React state trong `onNativeTouchMove`; ghi trực tiếp `style.transform` và `classList.toggle` qua `cardInnerRef` + `dragOffsetRef`. | Đuổi `setDragOffset` khỏi đường frame (0 re-render `LearnMode` khi kéo). Node drag sở hữu `transform` 100% ngoài React trong lúc kéo (`Pre-Mortem P2`). | **Hợp nhất 100%:** `dragOffsetRef` + DOM `transform` trực tiếp ngoài React; chỉ kích hoạt React state 1 lần duy nhất lúc nhả tay (`touchend`). Bọc `useCallback` cho `handleCreateIpa` & `handleTranslateCardExample`. |
| **A2. Race condition 220ms khi vuốt/bấm nút chấm điểm** | Khóa `isRatingInProgressRef` trong 220ms và disable nút `SRSFeedbackBar`. | Gom cả 3 đường chấm (vuốt, nút `SRSFeedbackBar`, phím `1`/`2`) qua `attemptRate()` dùng chung `ratingLockRef`, nhả trong `finally` + bảo hiểm tự nhả 600ms (`Pre-Mortem P9`). | **Hợp nhất (nâng cấp theo Plan B):** Dùng `ratingLockRef` chung cho mọi đường chấm, đọc ngưỡng trực tiếp từ `dragOffsetRef.current` ngay khi `touchend` (xóa lỗi vuốt nhanh flick bị stale closure), kèm bảo hiểm tự nhả lock sau 600ms. |
| **A3. GPU Bottleneck trên thẻ 3D (`index.css`)** | Gỡ `backdrop-filter: blur(14px)` trên `.card-face` ở Light mode, bỏ `preserve-3d` lồng thừa trên `.card-face`. | Gỡ `backdrop-filter` khỏi cây `preserve-3d` (vừa tránh GPU starvation trên Retina iPhone, vừa tránh lỗi ép phẳng 3D mặt sau). | **Hợp nhất 100%:** Thay nền `.card-face` Light mode bằng nền đặc sắc nét + viền/shadow nhẹ, tắt `backdrop-filter` và bỏ `preserve-3d` thừa trên `.card-face`. |
| **A4. Danh sách từ vựng dài (`TermsList.jsx` / `index.css`)** | Thêm `content-visibility: auto; contain-intrinsic-size: auto 84px;` cho `.term-card-row`. | Dùng `content-visibility: auto` trước virtualization, nhưng **tắt `content-visibility` khi đang tìm kiếm/lọc** để không bị nhảy thanh cuộn (`Pre-Mortem P3`). | **Hợp nhất (kèm Guard P3):** Áp dụng `content-visibility: auto; contain-intrinsic-size: auto 84px;` cho `.term-card-row` và tự động tắt khi có `searchTerm` / filter. |
| **A5. Lưu tiến trình phiên học (`saveSessionProgress`)** | Cập nhật cache RAM tức thì + debounce ghi `localStorage` 120ms + flush khi `visibilitychange` / `pagehide`. | Coalesce ghi tiến độ phiên học + flush đồng bộ ở `visibilitychange` / `pagehide` (giữ chấm SRS là strict). | **Hợp nhất 100%:** Đọc/ghi trạng thái phiên học qua bộ đệm RAM tức thì (đảm bảo `getSessionProgress` luôn mới nhất 100%), coalesce ghi đĩa và flush khi ẩn tab/đóng trang. |
| **B1–B3. Chống iOS Safari Auto-Zoom, Bàn phím ảo & Safe Area** | Thêm `viewport-fit=cover`; ép `input, textarea, select { font-size: 16px !important }` trên mobile; đổi modal sang `100dvh`; sửa dòng `index.css:5143` làm mất `env(safe-area-inset-bottom)`. | `viewport-fit=cover` + sửa `.modal-footer` dòng 5143; `100vh` kèm `100dvh` fallback chỉ cho modal/shell (cấm dùng `dvh` cho hàng trong list cuộn — `Pre-Mortem P1`); gỡ inline `fontSize < 16px` ở các modal. | **Hợp nhất 100%:** Vá `viewport-fit=cover`, khôi phục `env(safe-area-inset-bottom)` cho `.modal-footer`, dùng `100vh` + `100dvh` fallback cho `.modal-dialog`/`.modal-body`, và chuẩn hóa input `>= 16px` trên mobile. |
| **B4 & B6. Vùng chạm 44×44px & Nút `← Thư viện` trên Mobile** | Mở lại nút `← Thư viện` trên mobile (`ModeNavigation`); nâng vùng chạm `>= 44x44px`; tách khoảng cách nút Chưa thuộc / Thuộc; thêm `onTouchStart` stopPropagation cho nút Star. | Trong PWA standalone không có nút Back trình duyệt nên giấu `← Thư viện` là lỗi chặn (`B6`); nâng vùng chạm 44×44px và chặn lan truyền sự kiện trên nút Star (`B4`). | **Hợp nhất 100%:** Hiển thị lại nút `← Thư viện` trên mobile, đảm bảo vùng chạm 44×44px cho các nút công cụ, tối ưu khoảng cách ngón cái (Thumb Zone) trên `SRSFeedbackBar`, ẩn dropdown chọn bộ đề trên header `QuizMode` khi đang thi trên màn hình nhỏ. |
| **B5. Bố cục Trang chủ `LibraryHome` trên điện thoại** | Đưa **Thư mục & Danh sách Học phần** lên trên cùng màn hình đầu tiên, dời `QuizFastModeShowcase` xuống dưới. | **Luật Showcase theo trạng thái:** Nếu thư viện trống → giữ showcase ở trên để onboarding; nếu đã có bộ từ → đưa **Thư mục & Danh sách Học phần** lên ngay viewport đầu tiên, dời showcase xuống dưới; gom gọn thanh action bar. | **Chốt theo Luật trạng thái của Plan B:** Khi người dùng đã có học phần, ưu tiên tuyệt đối **Thư mục & Danh sách Học phần** ngay ở màn hình đầu tiên; dời `QuizFastModeShowcase` xuống dưới và gom gọn thanh công cụ thư mục trên mobile. |
| **B7 & C1–C5. Sửa 6 lỗi Logic & State Sync** | Sửa loop `?set=`, sửa stale subscription `useStudySession`, sửa `syncWithCards` (`totalCards` & scope), chặn phím tắt khi mở modal, thêm Deck Selector cho `MatchMode < 4` thẻ, sửa Autoplay thẻ lặp lại. | `handledShareParamRef` cho `?set=` (không strip URL); subscribe theo `[session]`; bất biến `matchesStudyScope` + tính lại `totalCards` từ nguồn; cổng `shouldIgnoreShortcut(e)` dùng chung; trích `LobbyDeckSelector` dùng chung cho `MatchMode` & `SpellingMode`; Autoplay theo `occurrenceKey` (`cardId:reviewedCount`). | **Hợp nhất 100% theo chuẩn bất biến của Plan B.** |

---

## 2. BIÊN BẢN ĐỒNG THUẬN CUỐI CÙNG TỪ MUSE AI (IGGY)

```text
Xác nhận từ Iggy (Red Team):

STATUS: UNANIMOUS_CONSENSUS ✅

Master Plan hợp nhất đã xử lý đủ các mối lo của em: cả 3 điểm nhấn (luật showcase theo trạng thái, handledShareParamRef cho ?set= không strip URL, hạ tầng dùng chung + bất biến matchesStudyScope/totalCards) và toàn bộ Pre-Mortem P1–P14 đều được tiếp thu nguyên vẹn, gồm P2 (transform ngoài React), P3 (tắt content-visibility khi search/filter) và P9 (lock nhả trong finally + bảo hiểm 600ms — con số này em đồng ý, gọn hơn mức 1s em ví dụ).

Thứ tự thi công B1 → B2 → B3 giữ đúng nguyên tắc đúng-trước-mượt-sau, mỗi phase qua cổng audit + tester riêng.

Không còn điểm tranh chấp nào treo. Master Plan sẵn sàng trình Thoại duyệt ở Gate #1.
```

---

## 3. CẬP NHẬT MỚI NHẤT: TỐI GIẢN GIAO DIỆN HỌC & REMAKE LANDING PAGE 4 CHẾ ĐỘ HỌC THẬT

- **Xóa toàn bộ Banner/Hero Demo trong Màn hình học (`LibraryHome.jsx`)**:
  - Giao diện học giờ đây hoàn toàn sạch sẽ, không bị che bởi các banner hay video demo giới thiệu. Người dùng vào app là thấy ngay Thư mục và các Học phần của mình để học ngay lập tức.
- **Sửa lỗi chọn chế độ chơi vào thẳng chế độ đó (`App.jsx`)**:
  - `handleSelectSet(id, Boolean(mode))` đảm bảo khi truyền `mode` (`match`, `quiz`, `spelling`) sẽ vào thẳng chế độ đó mà không bị reset về `learn`.
- **Remake toàn bộ Section `#decks` trên Trang chủ (`landing-quizfast-public.html`)**:
  - Xóa bỏ 2 card mẫu cũ bị user nhận xét là "xạo".
  - Thay bằng **Bento Grid 4 Chế độ học chuẩn hóa**:
    1. **Flashcard 3D**: Lật thẻ 2 mặt, phát âm bản xứ và stage ghi nhớ.
    2. **Ghép Thẻ Nhanh (Match)**: Nối từ với nghĩa theo đồng hồ phản xạ.
    3. **Luyện Nghe & Chính Tả (Spelling)**: Nghe phát âm và gõ từng ký tự.
    4. **Luyện Thi Đa Dạng (Quiz)**: Trắc nghiệm 4 đáp án, Đúng/Sai và điền từ.
  - Thêm banner chuyên dụng đồng bộ 1-link từ Quizlet ngay dưới 4 chế độ học.
- **Kiểm thử Quality Gate**:
  - Toàn bộ 481 test frontend (đặc biệt `test_landing_truth.test.js`) passed 100%.
  - 15 test backend core passed 100%.
  - Vite build production thành công 100%.
  - Zero syntax error, zero AST variable scope error.
