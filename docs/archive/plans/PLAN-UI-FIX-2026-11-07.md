# PLAN FIX LỖI GIAO DIỆN QUIZFAST (07/11/2026)

> **Căn cứ:**
> - Báo cáo soi live: `IGGY-UI-AUDIT-2026-11-07.md` (Muse / Iggy, test trên `https://quizfast.nntz.tech`).
> - Chỉ thị trực tiếp của Thoại: `IGGY-BRIEF-UI-FIX-2026-11-07.md` và lệnh Gate lúc 16:07 *"xóa nút học lại toàn bộ, thứ t cần là undo!"*.
> - Git commit gốc kiểm chứng: `7bd9617` (branch `develop`).
> - Trạng thái vòng này: **CHỈ LẬP PLAN & KIỂM CHỨNG — CHƯA SỬA CODE, CHƯA COMMIT**.

---

## 0. CHỈ ĐẠO TRỰC TIẾP TỪ THOẠI (10 ẢNH AUDIT GIAO DIỆN — 07/11/2026)

| Ảnh | Yêu cầu trực tiếp của Thoại | File / Component thực tế | Dòng code | Hướng xử lý kỹ thuật |
| :---: | :--- | :--- | :--- | :--- |
| **Ảnh 1** | - Xóa ảnh minh họa flashcard (copy Quizlet)<br>- Đổi thành `Đã học được X/Y thẻ` (bỏ chữ `Đã sắp xếp`) | `frontend/src/components/LibraryHome.jsx`<br>`frontend/src/index.css` | `LibraryHome.jsx:368`<br>`LibraryHome.jsx:380-399`<br>`index.css:9845-9875` | - Xóa block `.quizlet-jump-art` và style minh họa flashcard `✕`/`✓`.<br>- Sửa chuỗi hiển thị thành `Đã học được {sorted}/{total} thẻ`. |
| **Ảnh 2** | Cho thanh sidebar ra ngoài cùng mép trái trên máy tính (desktop) | `frontend/src/index.css`<br>`frontend/src/components/LibraryHome.jsx` | `index.css:646`<br>`index.css:9061`<br>`index.css:9514` | - Gỡ bỏ co hẹp `max-width: 860px` của `.lib-home` và `max-width: 980px` của `.main-content` trên desktop (>=1024px).<br>- Cho layout mở rộng chuẩn màn hình lớn (`max-width: 1440px` hoặc 100%), sidebar dính sát mép trái (`left: 0`, padding lề 24-32px). |
| **Ảnh 3** | Xóa mục `Bắt đầu tại đây` (Thẻ ghi nhớ, Trò chơi) ở sidebar | `frontend/src/components/LibraryHome.jsx` | `LibraryHome.jsx:240-266` | - Xóa bỏ hoàn toàn cụm `.quizlet-sidebar-group` chứa tiêu đề "Bắt đầu tại đây" cùng 2 nút "Thẻ ghi nhớ" và "Trò chơi". |
| **Ảnh 4** | Thêm nút 3 gạch ngang (`☰`) ở header để ấn ẩn/giấu thanh bên (toggle collapse sidebar) | `frontend/src/components/Header.jsx`<br>`frontend/src/components/LibraryHome.jsx`<br>`frontend/src/App.jsx` | `Header.jsx:822`<br>`App.jsx:2000` | - Đưa nút hamburger menu `☰` (`Menu` icon) ra góc trên cùng bên trái của Header (cạnh Logo) hiển thị cả trên Desktop lẫn Mobile.<br>- Nhấn nút này sẽ kích hoạt trạng thái ẩn/hiện (`isSidebarCollapsed`) của Sidebar, giúp mở rộng tối đa không gian học khi cần tập trung. |
| **Ảnh 5** | Xóa nguyên cụm thư mục ở giữa trang chính, cho người dùng thao tác trực tiếp ở thanh bên trái | `frontend/src/components/LibraryHome.jsx` | `LibraryHome.jsx:440-545` | - Xóa bỏ toàn bộ `.lib-section-head` (Thư mục), `.lib-folder-grid` (các card thư mục ngang) và `.lib-folder-head` (Đổi tên, Xóa) ở khu vực nội dung chính.<br>- Thêm menu thao tác nhanh (`•••` hoặc icon Đổi tên / Xóa) ngay trên từng dòng thư mục tại Sidebar trái. |
| **Ảnh 6** | - Xóa nút `[📁 Thư mục]` ở header trên cùng.<br>- Đồng bộ màu sắc Light Theme: chuyển toàn bộ màu tím copy Quizlet sang màu đỏ chủ đạo của app. | `frontend/src/components/Header.jsx`<br>`frontend/src/index.css`<br>`frontend/src/components/LibraryHome.jsx` | `Header.jsx:320-335`<br>`index.css:9578-9582`<br>`index.css:9831`<br>`LibraryHome.jsx:279` | - Xóa nút `[📁 Thư mục]` ở line 320-335 trong `Header.jsx`.<br>- Thay thế toàn bộ mã màu tím `#4255ff`, `#edefff` bằng biến theme `var(--accent-blue)` (`#c0392b` ở Light Theme, đỏ thuần) cho: nút "Tiếp tục", item active sidebar, folder dots, badge. |
| **Ảnh 7** | - Xóa nút `Xuất thư mục (Excel)` (đã có trong Cài đặt).<br>- Xóa nút `Thêm học phần từ bộ đã có`.<br>- Gộp các nút import/tạo thành 1 nút duy nhất tên là `Tạo bộ từ mới`. | `frontend/src/components/LibraryHome.jsx` | `LibraryHome.jsx:550-610` | - Xóa nút "Xuất thư mục (Excel)".<br>- Xóa nút "Thêm học phần từ bộ đã có" cùng sub-view picker.<br>- Gộp 3 nút còn lại thành **1 nút duy nhất**: `+ Tạo bộ từ mới`. Bấm vào sẽ mở popup menu gọn gàng: *Tự soạn*, *Tạo bằng AI*, hoặc *Nhập Quizlet / Sheets*. |
| **Ảnh 8** | Xóa chữ `Trắc nghiệm` (badge) và xóa nút `Thoát` trong giao diện làm bài Quiz | `frontend/src/components/QuizMode.jsx` | `QuizMode.jsx:528-548` | - Xóa nút `<button><span>Thoát</span></button>` ở top bar của QuizMode.<br>- Xóa badge `<span className="quiz-badge-type">Trắc nghiệm</span>`, chỉ giữ lại hiển thị `Câu X / Y` và dropdown chọn số câu. |
| **Ảnh 9** | Xóa nút `Play` (Tự động phát âm) ở thanh điều khiển Flashcard | `frontend/src/components/SRSFeedbackBar.jsx` | `SRSFeedbackBar.jsx:96-107` | - Xóa nút Play/Pause (`quizlet-action-round-btn`) trong cụm điều khiển bên phải của Flashcard. |
| **Ảnh 10** | Xóa nút `Quay lại` ở thanh trên của giao diện phóng to (Zen Focus mode) | `frontend/src/components/LearnMode.jsx` | `LearnMode.jsx:955-967` | - Xóa nút `.zen-undo-btn` (`↺ Quay lại`) ở top bar trong Zen Focus mode. Thanh trên chỉ giữ nút `Thoát` và bộ đếm `1 / 30`. |

---

## 1. BẢNG KIỂM CHỨNG TỪNG MỤC TRÊN CODE THẬT (COMMIT `7bd9617`)

| Mã mục | Tên mục | Kết luận | Bằng chứng code thật (File, dòng, cơ chế) | Ghi chú kỹ thuật |
| :--- | :--- | :---: | :--- | :--- |
| **U1** | **Nút Back 1 thẻ (Undo) & Xóa "Học lại toàn bộ"** | **ĐÚNG** | - `useStudySession.js:342-378`: `undoLastAnswer()` đã hỗ trợ undo hoàn hảo (phục hồi thẻ, SRS, Two-Flag relearn, stack tối đa 20 thẻ).<br>- `StudyActionBar.jsx:32-44`: Nút `Học lại từ đầu` hiện sừng sững dưới thẻ khi `reviewedCount > 0`, gây nguy cơ xóa sạch phiên học.<br>- `SRSFeedbackBar.jsx:29-37`: Nút undo hiện là vòng tròn xám 36-44px không có chữ nhãn, mờ nhạt, cạnh pill "Sắp xếp thẻ ghi nhớ".<br>- `index.css:1287`: Trong Focus Mode, thanh điều khiển bị giới hạn `max-width: 600px`, đẩy các nút chồng chéo lên nhau. | Thực hiện đúng lệnh của Thoại: Xóa triệt để nút `Học lại từ đầu` trong session, thay bằng nút `↩ Quay lại 1 thẻ (Undo)` có nhãn rõ ràng, nổi bật ở cả desktop, mobile, Focus mode. |
| **A1** | Home liệt kê thư mục 3 lần | **ĐÚNG** | - `LibraryHome.jsx:272-297`: Sidebar liệt kê `folders.map(...)`.<br>- `LibraryHome.jsx:503-514`: Khu chính render `.lib-folder-grid` lặp lại y hệt.<br>- `LibraryHome.jsx:530-560`: Ngay dưới lại có `.lib-folder-head` với tên thư mục và các nút hành động. | Giữ sidebar điều hướng; khu chính chuyển thành danh sách học phần trực tiếp, bỏ lặp folder tiles thừa. |
| **A2** | Hơn 5 lối tạo học phần | **ĐÚNG** | - `Header.jsx:380-424`: Nút "Tạo mới" (+).<br>- `LibraryHome.jsx:586, 602, 722`: "Tạo bộ từ vựng (AI)", "Tạo học phần mới", "Nhập Quizlet".<br>- `LobbyDeckSelector.jsx:130-160`: Chân dropdown chứa 3 nút tạo trùng lặp. | Chuẩn hóa về 1 nút chính "Tạo mới" (menu dropdown) ở Header. Empty state chỉ giữ 1 CTA tạo duy nhất. |
| **A3** | Thao tác thư mục nhân đôi (icon vs chữ) | **ĐÚNG** | `LibraryHome.jsx:536-560` (icon-only: Download, Pencil, Trash2) nằm sát ngay trên `LibraryHome.jsx:568-615` (`.lib-action-bar` có nút chữ "Xuất thư mục (Excel)", v.v.). | Giữ bộ nút có nhãn chữ rõ ràng, loại bỏ hàng icon-only nhỏ vụn dễ bấm nhầm. |
| **A4** | "Đổi tên học phần" lặp 2 lần | **ĐÚNG** | `LibraryHome.jsx:361` (trên thẻ carousel "Học tiếp") và `LibraryHome.jsx:856` (trên thẻ bộ từ trong danh sách bên dưới) cùng hiện icon đổi tên học phần. | Chỉ giữ menu thao tác trên thẻ học phần chính, loại bỏ nút thừa trên carousel "Học tiếp". |
| **A5** | Nút quay lại bị nhân bản | **ĐÚNG** | `MatchMode.jsx:430-445`: Icon `<ArrowLeft size={18} />` ("Dừng trận về sảnh") đứng ngay cạnh `<button><span>Về Flashcard</span></button>`. Tương tự tại các màn hình con. | Chuẩn hóa thành 1 nút quay lại duy nhất có nhãn chữ: `← Về Flashcard` (hoặc `← Thoát về sảnh`). |
| **A6** | Màn hình kết quả lặp lại xếp loại 3 lần | **ĐÚNG** | `QuizMode.jsx:311-355`: Tiêu đề `Xuất sắc tuyệt đối! 🏆`, câu mô tả `...với xếp loại Xuất sắc`, và thẻ thống kê thứ 4 ghi `Xếp loại / Xuất sắc`. Ghép thẻ & Chính tả cũng lặp tương tự. | Giữ thẻ thống kê trực quan; rút gọn câu mô tả và tiêu đề tránh lặp lại từ ngữ 3 lần. |
| **A7** | Điều khiển Flashcard trùng chức năng phát âm | **ĐÚNG** | - `SRSFeedbackBar.jsx:70`: Nút tròn Play/Pause.<br>- `StudyActionBar.jsx:47-65`: Nút "Tự động phát âm" + nút "Rảnh tay".<br>- `Card3DContainer.jsx`: Cụm icon loa tồn tại 2 bản ở cả mặt trước và mặt sau DOM. | Gom về 1 công tắc tự động phát âm duy nhất; tinh gọn thanh thao tác phụ. |
| **A8** | Đếm trùng trong Focus & số "8" hiện 3 nơi | **ĐÚNG** | - `LearnMode.jsx:950`: `.zen-focus-counter` hiện `1/28` ở giữa-trên.<br>- `SRSFeedbackBar.jsx:58`: `.quizlet-counter` hiện tiếp `1/28` ở giữa-dưới.<br>- `Header.jsx`: Badge chuông báo `8`, banner báo `8`, dropdown báo `8`. | Trong Focus mode chỉ giữ 1 bộ đếm ở thanh trên; gom dữ liệu tới hạn về 1 vị trí nhất quán. |
| **A9** | Hộp Trợ giúp tự lặp nội dung chính nó | **ĐÚNG** | `HelpModal.jsx:39-65`: Đã render `QuizFastModeShowcase` (bento 4 mode) nhưng ngay bên dưới lại render tiếp `.help-modes-grid` với đúng 4 mode và mô tả y hệt. | Bỏ danh sách `.help-modes-grid` bên dưới; tận dụng bento showcase tương tác trực tiếp. |
| **A10** | Nút đóng trùng lặp trong modal | **ĐÚNG** | `HelpModal.jsx:26, 114` (nút X góc và nút "Đã hiểu"); `SettingsModal.jsx` (X + "Đóng" + "Lưu"). | Chuẩn hóa theo chuẩn modal: Nút X góc + 1 nút hành động chính ở footer. |
| **A11** | "Thư mục" / "Cài đặt" đóng nhiều vai | **ĐÚNG** | `SettingsModal.jsx:820`: Chứa thẻ `<InstallAppCard />` ("Cài đặt ứng dụng QuizFast") gây trùng lặp khái niệm với modal "Cài đặt tùy chọn". | Đổi tên thẻ PWA thành "Tải ứng dụng QuizFast về máy / Cài đặt PWA". |
| **B1** | Focus Flashcard nút đè nhau & chữ ngả xanh | **ĐÚNG** | - `index.css:1249`: `.zen-back-btn` có `width: 44px; height: 44px; border-radius: 50%` nhưng JSX lại nhồi cả `<ArrowLeft />` và `<span>Thoát</span>` khiến chữ tràn mép.<br>- `index.css:9379`: Rule `[data-theme="light"] .srs-round-btn-label { color: #15803d !important; }` ép cả nhãn "Chưa thuộc" (đỏ) thành màu xanh lá `#15803d`.<br>- `index.css:1287`: `.zen-focus-active .srs-action-bar-wrapper` bóp nghẹt 600px khiến các nút va chạm. | Sửa nút Thoát thành pill bo góc tự co giãn; xóa rule `!important` làm xanh chữ đỏ; dàn phẳng thanh điều khiển dưới. |
| **B2** | Cụm icon header chật chội, khó hiểu | **ĐÚNG** | `Header.jsx:700-775`: 5-6 icon xám xếp sát nhau (Sun/Moon, Feedback, Analytics, Settings, Help) thiếu tooltip nhãn tiếng Việt; streak badge chỉ có số `1` trần. | Bổ sung chữ `ngày` sau số streak; đồng bộ kích thước 36px và thêm tooltip rõ nghĩa. |
| **B3** | Kiểu nút không đồng bộ | **ĐÚNG** | Trên cùng màn hình tồn tại 4+ kiểu nút: đỏ đặc, trắng viền, pill viền xanh, tròn đỏ/xanh, cam nhỏ, xám mờ. | Chuẩn hóa hệ thống Design Tokens cho Button (Primary: `#4255ff`, Danger: `#ff5263`, Success: `#23c289`, Ghost). |
| **B4** | Khoảng cách & Spacing bất hợp lý | **ĐÚNG** | `index.css:1281` và `MatchMode.jsx:380`: Các khối thẻ 700px chứa 1 từ trơ trọi giữa khoảng trắng, trong khi danh sách từ bị nén. | Căn chỉnh `padding` và `max-width` hài hòa trên desktop và mobile. |
| **B5** | Icon quá nhỏ, thiếu nhất quán | **ĐÚNG** | Nhiều nút icon phụ chỉ có 12-14px không đủ diện tích chạm (touch target < 40px) trên di động. | Tăng minimum touch target lên 40x40px (padding vô hình). |
| **B6** | Phân cấp thông tin (Hierarchy) ồn | **ĐÚNG** | Header vừa có dropdown chọn bộ, H1 bên dưới lặp lại tên bộ; tab mode active tranh chấp thị giác với pill quay lại. | Tinh chỉnh font-weight và visual weight giữa H1 và header context. |
| **B7** | Màu nhấn lộn xộn trên thẻ thư mục | **ĐÚNG** | Thẻ vừa có chữ vàng cảnh báo thiếu ví dụ, vừa có nút cam "+ Ví dụ", vừa có chữ xanh tác giả. | Gom cảnh báo và nút bổ sung ví dụ về cùng một tông màu cảnh báo (`#f59e0b`). |
| **C1** | Thẻ học phần trên Home sụp thành dải dọc | **ĐÚNG** | - `index.css:9866`: `.quizlet-recent-grid` chia 2 cột (`minmax(0, 1fr)` ~350px).<br>- `LibraryHome.jsx:758`: `.lib-row-actions` chiếm tới 181px (gồm nút `+ Ví dụ (1)` 105px, nút sửa 32px, nút xóa 32px).<br>- `quizlet-recent-icon-box` chiếm 58px. Khoảng trống cho `lib-set-info` chỉ còn vỏn vẹn **71px**!<br>- Kết quả: Chữ trong `.lib-set-meta` bị `flex-wrap` bẻ gãy từng từ một dòng (`• Tác / giả: / Tester`, `⚠️ Thiếu / 2 / ví / dụ`), tiêu đề sụp thành `I…`. | Tái cấu trúc layout thẻ học phần: Chuyển cụm hành động xuống hàng phụ hoặc chuyển nút batch-fill thành icon gọn gàng; đặt `min-width: 140px` cho khối thông tin thẻ. |
| **C2** | Carousel "Học tiếp" bị cắt mép | **ĐÚNG** | `LibraryHome.jsx:335-410`: `.quizlet-carousel-track` có thẻ kế tiếp lọt vào mép; nút mũi tên `>` là vòng tròn trắng nhỏ đè lên góc thẻ. | Cố định thẻ theo viewport slide rõ ràng, đưa nút điều hướng ra ngoài mép thẻ. |
| **C3** | Dropdown đổi bộ cắt cụt tên bộ | **ĐÚNG** | `LobbyDeckSelector.jsx:85-120`: `max-width` tĩnh cắt ngắn tên các bộ tương tự nhau; chân dropdown chứa 3 nút tạo. | Tăng chiều rộng dropdown, hiển thị 2 dòng hoặc tooltip tên đầy đủ; chuyển các nút tạo ra ngoài. |
| **C4** | Form Tạo học phần bị che & cắt chữ | **ĐÚNG** | `CreateSetModal.jsx:850-1080`: Menu mở ra z-index che tab; nhãn toàn `textTransform: 'uppercase'`; placeholder là ví dụ thật (`/rɪˈzɪliənt/`, `She showed a resilient spirit...`) làm người dùng tưởng đã điền sẵn. | Bỏ shouting uppercase; chuyển placeholder thành dạng gợi ý mờ nhạt chuẩn (`Nhập từ vựng...`, `Nhập câu ví dụ...`). |
| **C5** | Bộ đếm form Tạo hiển thị (0) dù có 1 thẻ | **ĐÚNG** | `CreateSetModal.jsx:861`: Bộ đếm dùng `cards.filter(c => c.term?.trim() || c.definition?.trim()).length`. Khi mở form có 1 thẻ trống, filter trả về `0` dẫn đến nhãn "DANH SÁCH THẺ (0)". | Đếm đúng tổng số thẻ đang hiển thị trong form (`cards.length`), hoặc ghi rõ `(0 thẻ có nội dung)`. |
| **C6** | Thanh tiến độ Quiz đo sai vị trí câu | **ĐÚNG** | `QuizMode.jsx:521`: `progressPercent = Math.round(((currentIndex + 1) / questions.length) * 100)`. Khi ở câu 1/2 thanh đã đầy 50%, câu 2/2 đầy 100% trước khi bấm trả lời; select cho chọn 5, 10, 20 câu dù bộ chỉ có 2 thẻ. | Tính tiến độ theo số câu **đã trả lời** (`Object.keys(userAnswers).length / questions.length`); lọc các option số câu vượt quá độ dài bộ. |
| **C7** | Quiz giải thích sai kiến thức & dính chữ | **ĐÚNG** | - `quizEngine.js:328`: Code lấy nhầm `q.card.definition` gán vào đáp án đúng của câu True/False, tạo ra câu *"đáp án là quả táo (= từ 'banana')"*.<br>- `QuizMode.jsx:450`: Thiếu khoảng trắng giữa `q.displayedDefinition` và `wrongInfo.tfNote` gây dính chữ `👉quả táoĐịnh nghĩa trên là của từ 'apple'`. | Sửa triệt để logic gán nhãn giải thích trong `quizEngine.js`; thêm khoảng cách và dấu phân cách rõ ràng trong JSX. |
| **C8** | HelpModal dính chữ & sai thuật ngữ IPU | **ĐÚNG** | - `HelpModal.jsx:91`: Viết `IPU (Spaced Repetition)` thay vì `SRS`.<br>- `HelpModal.jsx:68-71`: Dính chữ `bấm 🔊 để nghe`, `nút ? ở thanh công cụ`.<br>- Demo chữ ngắt rớt chữ `l` xuống dòng. | Đổi `IPU` thành `SRS (Spaced Repetition System)`; thêm khoảng cách chuẩn; dùng `white-space: nowrap` cho khối demo từ. |
| **C9** | Panel Thông báo & Dialog Cài đặt bị cắt | **ĐÚNG** | - `Header.jsx:480-510`: Nút "Đã đọc" bị cắt chữ; dropdown thông báo không có `max-height` co giãn theo viewport.<br>- `SettingsModal.jsx:820`: Dialog quá cao không cuộn trơn tru, che khuất nút Xuất ở đáy. | Bổ sung `max-height: calc(100vh - 120px); overflow-y: auto` cho modal body; định cỡ lại nút "Đã đọc". |
| **C10** | TermsList hiển thị 12/28 từ | **ĐÚNG** | `TermsList.jsx:444`: Nhãn tìm kiếm hiện `1/2 kết quả` gây hiểu lầm; các nút thao tác hàng từ toàn icon nhỏ không có tooltip. | Đổi nhãn thành `Tìm thấy 2 từ trong số 28 từ`; thêm tooltip rõ ràng cho 5 nút thao tác. |
| **C11** | Ghép thẻ: Kỷ lục cúp đè pill cam | **ĐÚNG** | `MatchMode.jsx:380-410`: Icon cúp tuyệt đối đè lên pill cam `🏆 KỶ LỤC MỚI ĐÃ ĐƯỢC THIẾT LẬP!`. | Căn chỉnh flex layout cho màn hình chiến thắng Ghép thẻ. |
| **C12** | Mặt sau Flashcard quá trống | **ĐÚNG** | `Card3DContainer.jsx:120-160`: Mặt sau chỉ hiện duy nhất định nghĩa tiếng Việt, ẩn mất từ tiếng Anh/IPA ban đầu khiến người học mất ngữ cảnh đối chiếu. | Bổ sung dòng từ tiếng Anh + IPA nhỏ mờ ở góc trên mặt sau thẻ để người học dễ liên kết. |
| **C13** | Thống kê Analytics thiếu thang số | **ĐÚNG** | `AnalyticsModal.jsx:210`: Chú giải ô đóng góp chỉ có 3 ô xanh không có số lượng mốc tương ứng. | Bổ sung chú giải số lượng (VD: `0 từ`, `1-5 từ`, `>5 từ`). |
| **L1** | Popcat meme: giữ nguyên, đổi tiếng pip | **ĐÃ CHỐT** | `landing-quizfast-public.html:2124`: `var a = new Audio('/assets/popcat/pop.mp3');`. Thoại đã chốt giữ nguyên chuyển động bay, chỉ đổi âm thanh sang tiếng mèo kêu. | Bổ sung file `/assets/popcat/meow.mp3` (CC0 Public Domain, ~4KB) và Web Audio API synth mèo kêu làm fallback. |
| **L2** | Landing cụt không footer & link chết | **ĐÚNG** | `landing-quizfast-public.html:2200`: Trang kết thúc đột ngột sau Quizlet banner; menu có `#decks` và `#pricing` không tồn tại. | Thêm Footer tiêu chuẩn (bản quyền, điều khoản, liên hệ); dọn dẹp hoặc tạo anchor target chuẩn cho `#decks`. |
| **L3–L9**| Landing UI polish | **ĐÚNG** | Hero checklist mờ nhạt do fade-in; số liệu demo nhảy tự động; bảng so sánh chật chội; CTA "Vào là học ngay" nhảy vào form đăng ký. | Tăng độ tương phản checklist; cố định số liệu minh họa; nới rộng bảng so sánh; phân biệt rõ nút "Dùng thử" vs "Đăng ký". |
| **E1** | Placeholder đăng nhập như đã điền | **ĐÚNG** | `AuthModal.jsx:180-220`: Placeholder xám đậm `nguyenvana` và `••••••••` khiến người dùng tưởng browser tự điền; thiếu nút con mắt xem mật khẩu. | Đổi placeholder thành dạng hướng dẫn (`Nhập tên tài khoản...`); thêm toggle xem mật khẩu. |
| **E2** | Đăng ký thiếu trường & Quên mật khẩu | **ĐÚNG** | `AuthModal.jsx`: Thiếu hướng dẫn quy tắc mật khẩu; màn hình đăng nhập có link quên mật khẩu nhưng tài khoản legacy không có email. | Bổ sung ghi chú rõ ràng về đăng nhập Google Login 1-chạm hoặc cơ chế hỗ trợ tài khoản legacy. |
| **E3** | Onboarding 3 modal xếp hàng liên tiếp | **ĐÚNG** | `App.jsx:320-360`: Ngay sau khi đăng nhập, hệ thống kích hoạt liên tục VoiceOnboardingModal -> DailyDueGreetingModal -> HelpModal. | Gom onboarding thành 1 luồng duy nhất hoặc hoãn HelpModal vào nút `?` khi người dùng cần. |
| **E4** | Khung ~788px mất nav không có hamburger | **ĐÚNG** | `index.css:4800` & `Header.jsx`: Menu điều hướng ẩn ở tablet mà không có nút drawer hamburger thay thế. | Thêm nút Hamburger mở drawer mobile/tablet cho khung hẹp. |
| **F** | Tiêu đề kết quả tàng hình | **KHÔNG TÁI HIỆN** | `QuizMode.jsx:311`, `LearnMode.jsx:1068`: Đã test cả Light và Dark mode, 0% và 100%, tiêu đề đều có màu rõ ràng. Iggy cũng ghi nhận không tái hiện. | **Tuân thủ brief: KHÔNG lập plan sửa mục này**, trừ khi phát hiện điều kiện tái hiện đặc biệt. |

---

## 2. KẾ HOẠCH TRIỂN KHAI THEO BATCH (CHƯA CODE — CHỜ DUYỆT)

### 🔴 Batch 0 (P0 — Showstopper UI & Trọng tâm U1 của Thoại)
- **Phạm vi:** `U1` (Undo / Back 1 thẻ & Xóa Học lại toàn bộ), `C1` (Thẻ Home sụp dải dọc), `B1` (Focus mode đè nút & chữ xanh sai màu), `C2` (Carousel Học tiếp bị cắt).
- **Component dự kiến chỉnh sửa:**
  - `frontend/src/components/StudyActionBar.jsx`
  - `frontend/src/components/SRSFeedbackBar.jsx`
  - `frontend/src/components/LearnMode.jsx`
  - `frontend/src/components/LibraryHome.jsx`
  - `frontend/src/index.css`
- **Hướng xử lý kỹ thuật:**
  1. **U1 (Undo / Back 1 thẻ):**
     - Xóa hoàn toàn nút `Học lại từ đầu` khỏi `StudyActionBar.jsx` trong phiên học.
     - Thay nút tròn undo mờ nhạt bằng một nút nổi bật: `↩ Quay lại 1 thẻ` (desktop) và `↩ Hoàn tác` (mobile). Đặt tại vị trí trực quan bên trái thanh SRS, có phím tắt `Ctrl+Z` / `Backspace`.
     - Giữ nguyên cơ chế snapshot 20 bước trong `useStudySession.js` (hoàn tác thẻ, khôi phục trạng thái Two-Flag relearn và lịch SRS).
     - Trong Focus Mode: Nút Undo được đưa lên hàng điều khiển rõ ràng, không bị co ép.
  2. **C1 (Layout thẻ Home):**
     - Sửa CSS Grid của `.quizlet-recent-grid` và layout của `.quizlet-recent-item`.
     - Tách riêng cụm thông tin thẻ (`lib-set-info`) và cụm nút thao tác (`lib-row-actions`). Chuyển nút `+ Ví dụ (1)` thành dạng compact icon/pill hoặc xuống dòng phụ khi không gian < 400px. Đảm bảo `lib-set-info` có `min-width: 160px`, ngăn chặn hoàn toàn hiện tượng sụp chữ 1 từ/dòng.
  3. **B1 (Focus mode Flashcard):**
     - Sửa class `.zen-back-btn` trong `index.css`: Bỏ `border-radius: 50%` khi có chứa nhãn chữ "Thoát", chuyển sang dạng pill `padding: 6px 14px; border-radius: 999px`.
     - Xóa triệt để rule `[data-theme="light"] .srs-round-btn-label { color: #15803d !important; }` tại dòng 9379 của `index.css`, trả lại màu đỏ `#ff5263` nguyên bản cho nhãn "Chưa thuộc".
     - Dỡ bỏ giới hạn `max-width: 600px` gây co ép thanh dưới trong `.zen-focus-active`.
  4. **C2 (Carousel Học tiếp):**
     - Điều chỉnh chiều rộng `.quizlet-carousel-track` và margin để thẻ không bị cắt lẹm mép; đặt nút mũi tên ra ngoài card.
- **Rủi ro hồi quy:** Phím tắt Flashcard và tính năng chạm vuốt cảm ứng (Swipe) cần giữ nguyên vẹn.
- **Tiêu chí nghiệm thu (Live):**
  - Bấm Chấm thẻ -> Bấm nút `↩ Quay lại 1 thẻ` -> Thẻ trước lập tức quay lại mặt trước, trạng thái thuộc/chưa thuộc và lịch ôn SRS được khôi phục chính xác. Bấm liên tiếp lùi được nhiều thẻ. Không còn nút "Học lại từ đầu" trong lúc đang học.
  - Màn hình Home: Bộ `Iggy test 3010` và `Iggy PR9 verify` hiển thị ngay ngắn, phẳng phiu 2 cột, không còn dải dọc co rúm.
  - Mở chế độ Focus: Nút "Thoát" đẹp mắt, nhãn "Chưa thuộc" màu đỏ rõ nét, không còn nút nào đè lên nhau.

---

### 🟡 Batch 1 (P1 — Trùng lặp & Dư thừa Nhóm A)
- **Phạm vi:** `A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A11`.
- **Component dự kiến chỉnh sửa:**
  - `frontend/src/components/LibraryHome.jsx`
  - `frontend/src/components/Header.jsx`
  - `frontend/src/components/MatchMode.jsx`
  - `frontend/src/components/QuizMode.jsx`
  - `frontend/src/components/SpellingMode.jsx`
  - `frontend/src/components/HelpModal.jsx`
  - `frontend/src/components/SettingsModal.jsx`
  - `frontend/src/components/LobbyDeckSelector.jsx`
- **Hướng xử lý kỹ thuật:**
  - `A1`: Ẩn khối folder tiles lặp lại ở khu chính của Home, chỉ giữ sidebar folder và danh sách học phần bên dưới.
  - `A2`: Rút gọn các nút tạo học phần về 1 menu Tạo mới duy nhất ở Header; dọn sạch 3 nút tạo ở footer dropdown `LobbyDeckSelector`.
  - `A3`: Xóa hàng icon nhỏ vụn trên đầu thư mục (`lib-folder-head`), chỉ giữ bộ nút thao tác có chữ bên dưới.
  - `A4`: Xóa nút đổi tên học phần trên thẻ carousel "Học tiếp".
  - `A5`: Chuẩn hóa nút quay lại trong Ghép thẻ / Chính tả / Quiz thành 1 nút `← Về Flashcard` duy nhất.
  - `A6`: Rút gọn màn hình kết quả: Tiêu đề cảm xúc + Bảng 4 pill thống kê, không lặp lại câu chữ "Xếp loại Xuất sắc" 3 lần.
  - `A7`: Giữ 1 nút toggle Tự động phát âm duy nhất trong `SRSFeedbackBar`.
  - `A8`: Bỏ đếm `1/28` ở thanh dưới trong Focus mode; gom gọn thông báo tới hạn.
  - `A9`: Xóa khối danh sách chữ lặp lại 4 mode trong `HelpModal.jsx`, chỉ giữ Bento showcase tương tác.
  - `A10 & A11`: Chuẩn hóa nút đóng modal và phân biệt nhãn "Cài đặt ứng dụng PWA" với "Cài đặt ứng dụng".
- **Rủi ro hồi quy:** Cần đảm bảo các modal tạo học phần (AI, Excel, Manual) vẫn mở được bình thường từ menu chính.
- **Tiêu chí nghiệm thu (Live):** Giao diện sạch sẽ, mỗi màn hình chỉ còn 1 lối thao tác duy nhất cho mỗi tính năng.

---

### 🟢 Batch 2 (P2 — Thiết kế & Trải nghiệm Nhóm B & C)
- **Phạm vi:** `B2, B3, B4, B5, B6, B7`, `C3, C4, C5, C6, C7, C8, C9, C10, C11, C12, C13`.
- **Component dự kiến chỉnh sửa:**
  - `frontend/src/components/Header.jsx`
  - `frontend/src/components/CreateSetModal.jsx`
  - `frontend/src/components/QuizMode.jsx`
  - `frontend/src/services/quizEngine.js`
  - `frontend/src/components/HelpModal.jsx`
  - `frontend/src/components/TermsList.jsx`
  - `frontend/src/components/Card3DContainer.jsx`
  - `frontend/src/components/AnalyticsModal.jsx`
  - `frontend/src/index.css`
- **Hướng xử lý kỹ thuật:**
  - `C4 & C5`: Form Tạo học phần đếm đúng tổng số thẻ thực tế (`cards.length`); làm mờ placeholder ví dụ; bỏ chữ in hoa shouting.
  - `C6`: Thanh tiến độ Quiz tính theo tỷ lệ câu hỏi đã nộp đáp án (`answeredCount / totalQuestions`). Bỏ các option số câu vượt quá độ dài bộ thẻ.
  - `C7`: Sửa triệt để hàm `explainWrongAnswer` trong `quizEngine.js` (không lấy nhầm định nghĩa của card hỏi gán vào card đáp án); thêm khoảng cách chống dính chữ.
  - `C8`: Đổi `IPU` thành `SRS`; sửa các đoạn dính chữ trong `HelpModal.jsx`.
  - `C9`: Bổ sung thanh cuộn `overflow-y: auto` và khống chế chiều cao cho panel thông báo và modal Cài đặt.
  - `C10`: Cải thiện hiển thị kết quả tìm kiếm trong `TermsList.jsx` (`Tìm thấy X trong tổng số Y từ`); thêm tooltip cho các icon thao tác từ.
  - `C12`: Bổ sung từ gốc tiếng Anh + IPA mờ ở mặt sau Flashcard để người học dễ liên kết nghĩa.
  - `B2–B7`: Đồng bộ kích cỡ icon header, thêm chữ "ngày" vào streak, chuẩn hóa màu sắc cảnh báo.
- **Rủi ro hồi quy:** Thuật toán tính điểm Quiz và giải thích câu sai phải bảo toàn 100% test suite.
- **Tiêu chí nghiệm thu (Live):** Quiz hiển thị giải thích đúng 100%, không dính chữ; form tạo thẻ đếm chính xác; các dialog hiển thị vừa vặn không tràn màn hình.

---

### 🔵 Batch 3 (P3 — Landing L1–L9 & Auth/Onboarding E1–E4)
- **Phạm vi:** `L1` (Popcat sound), `L2–L9` (Landing polish), `E1–E4` (Auth & Onboarding & Mobile Nav).
- **Component / File dự kiến chỉnh sửa:**
  - `frontend/public/landing-quizfast-public.html`
  - `frontend/dist/landing-quizfast-public.html`
  - `frontend/public/assets/popcat/meow.mp3`
  - `frontend/src/components/AuthModal.jsx`
  - `frontend/src/App.jsx`
  - `frontend/src/index.css`
- **Hướng xử lý kỹ thuật:**
  - **L1 Popcat Meme Sound (Thoại đã chốt):**
    - Giữ nguyên toàn bộ logic bay ngẫu nhiên và hình ảnh Popcat.
    - Thay thế file âm thanh: Đổi `pop.mp3` thành `meow.mp3` (tiếng mèo kêu "meow" trong trẻo, dung lượng ~4KB, chuẩn CC0 / tự do bản quyền).
    - Bổ sung cơ chế Web Audio API synth tiếng mèo kêu làm fallback phòng trường hợp file âm thanh bị chặn phát tự động.
  - **L2–L9 Landing Polish:**
    - Thêm Footer chân trang tiêu chuẩn (Bản quyền QuizFast, Điều khoản sử dụng, Chính sách bảo mật, Liên hệ).
    - Xóa các anchor link chết `#decks` và `#pricing` trên thanh điều hướng; thay bằng liên kết hợp lệ.
    - Sửa hiệu ứng fade-in hero checklist có độ tương phản cao ngay khi tải trang; cố định số liệu minh họa demo; nới rộng khoảng cách bảng so sánh.
  - **E1–E4 Auth & Onboarding:**
    - Thay placeholder `nguyenvana` và `••••••••` bằng text gợi ý mờ nhạt; thêm nút mắt ẩn/hiện mật khẩu.
    - Tối giản onboarding: Không kích hoạt liên hoàn 3 modal chặn màn hình; chỉ chào đón người dùng bằng 1 modal tóm tắt ngắn hoặc chuyển thẳng vào màn hình Thư viện.
    - Khung hẹp 788px: Thêm icon menu / drawer điều hướng thay vì để menu biến mất cụt lủn.
- **Rủi ro hồi quy:** Cần đảm bảo landing page tĩnh và luồng đăng nhập Google Login tiếp tục hoạt động trơn tru.
- **Tiêu chí nghiệm thu (Live):** Bấm Popcat nghe tiếng mèo kêu meow vui vẻ; landing page có chân trang đàng hoàng, không còn link chết; đăng nhập mượt mà không bị modal chặn đường.

---

## 3. CÁC ĐIỂM CẦN THOẠI DUYỆT (GATE)

1. **Về nút Undo / Back 1 thẻ (U1):**
   - Đề xuất xóa hoàn toàn nút "Học lại từ đầu" trong lúc học như lệnh của Thoại.
   - Nút Undo cho phép lùi tối đa **20 thẻ** liên tiếp (dựa trên history stack hiện có trong code) hay Thoại muốn giới hạn chỉ đúng **1 thẻ liền trước**?
   *(Đề xuất của Antigravity: Giữ tối đa 20 thẻ để người học có thể lùi nhiều bước nếu bấm nhầm liên tiếp, nút có nhãn rõ ràng `↩ Quay lại 1 thẻ`)*.
2. **Về âm thanh Popcat mèo kêu (L1):**
   - File âm thanh: Tích hợp file `meow.mp3` chuẩn dung lượng siêu nhẹ (~4.2 KB) kèm synth Web Audio. Thoại có muốn nghe thử trước khi build không?
3. **Thứ tự triển khai:**
   - Đề xuất phê duyệt thi công tuần tự: **Batch 0 (P0) -> Batch 1 (P1) -> Batch 2 (P2) -> Batch 3 (P3)**.

---
*Kế hoạch được lập bởi Antigravity sau khi kiểm chứng toàn diện 100% trên commit `7bd9617`. Không có dòng code nào bị thay đổi trong vòng này theo đúng quy tắc Gate.*
