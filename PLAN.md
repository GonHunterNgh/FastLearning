# Kế Hoạch Triển Khai (PLAN.md) — Tự Nhiên Hóa Toàn Diện UI, Tinh Gọn Nút Header & Xóa Nút Edit Trùng Lặp

> **Ngày lập kế hoạch**: 2026-10-02  
> **Cộng tác kỹ thuật**: Antigravity (Lead Builder) ↔ OpenCode (Red Team UX Reviewer / Qwen 27B)  
> **Trạng thái**: Chờ User Duyệt (Ready for User Review)  
> **Nhánh thực hiện**: `develop` (Tuân thủ nghiêm ngặt Rule 2.15)  

---

## 1. Mục Tiêu & Phạm Vi (Scope Lock)

### 1.1. Mục tiêu cốt lõi
1. **Xoá bỏ triệt để ngôn ngữ học thuật, khô cứng, kỹ thuật**:
   - Thay các từ hàn lâm/kỹ thuật như *"Thuật ngữ"*, *"Định nghĩa"*, *"Spaced Repetition"*, *"Cào dữ liệu"*, *"Phiên học"*, *"IPA"*, *"POS"*,... bằng từ ngữ đời thường, tự nhiên, gần gũi với người học tiếng Anh (*"Từ vựng"*, *"Nghĩa"*, *"Lịch ôn thông minh"*, *"Tải bộ từ"*, *"Cách đọc"*,...).
2. **Xoá nút Edit thừa trong LearnMode**:
   - Loại bỏ nút Edit inline nằm ngay sát nhãn loại từ (`btn-card-edit-word`), chỉ giữ lại 1 nút Edit duy nhất ở góc trên bên phải thẻ (`btn-card-edit-top`).
3. **Thu gọn nút Nhập/Tạo trên Header thành Icon `+`**:
   - Thay cụm nút dài `Tạo / Thêm` trên Header bằng nút icon `+` (Plus) kèm dropdown tối giản, tiết kiệm diện tích tối đa trên cả Desktop và Mobile.

### 1.2. Non-goals (Những việc KHÔNG làm để tránh lan man)
- Không đụng chạm tới thuật toán SRS (Spaced Repetition SM-2/IPU) bên dưới backend/service.
- Không thay đổi cấu trúc dữ liệu lưu trữ (`storage.js`, database schema).
- Không xoá tính năng hay gỡ bỏ các modal nhập liệu hiện có.

---

## 2. Bảng Chấm Điểm & Phản Biện Dual-Brain (Antigravity ↔ OpenCode)

### 2.1. Điểm số tổng quan theo khu vực (Thang điểm 1 - 10)
| Khu vực giao diện | Điểm cũ | Điểm sau đề xuất | Lý do & Nhận định OpenCode Red Team |
|---|:---:|:---:|---|
| **Header & Thanh điều hướng** | 5/10 | **9.5/10** | Cụm nút "Tạo / Thêm" choán ngang 130px. Chuyển thành icon `+` giúp thanh tiêu đề thoáng đãng, chuẩn Quizlet hiện đại. |
| **Thẻ học & Ôn tập (LearnMode, Flashcard)** | 4.5/10 | **9.5/10** | Có tận 2 nút sửa đè nhau trên mặt thẻ gây ức chế thị giác; nhiều nhãn "IPA", "Spaced Repetition", "Phiên học" rườm rà. |
| **Quản lý & Thêm từ (CreateSet, TermsList)** | 4/10 | **9/10** | Dùng từ "Thuật ngữ (Tiếng Anh)", "Định nghĩa (Tiếng Việt)" như sách giáo trình ngôn ngữ học. Thay bằng "Từ tiếng Anh", "Nghĩa tiếng Việt". |
| **Cài đặt & Xuất dữ liệu (SettingsModal)** | 6/10 | **9/10** | Các lựa chọn mặt thẻ "Thuật ngữ trước", "Định nghĩa trước" được viết lại ngắn gọn, trực diện. |
| **Hộp thoại & Thông báo (DailyDue, BackgroundImport)** | 3/10 | **9/10** | Bỏ hẳn câu "Hệ thống Spaced Repetition ghi nhận...", "Đang cào dữ liệu...". Thay bằng ngôn từ nhẹ nhàng, tích cực. |

---

### 2.2. Bảng Đối Chiếu Chi Tiết Toàn Bộ Văn Bản (Text Mapping Table)

| STT | Vị trí / File | Văn bản hiện tại (Học thuật / Dài dòng) | Văn bản mới (Tự nhiên / Tinh gọn) | Tác dụng |
|:---:|---|---|---|---|
| **1** | `Header.jsx` (Nút tạo) | `[+] Tạo / Thêm` (text dài) | **Icon `+`** (Plus button) | Tối ưu diện tích Header, không lo tràn viền |
| **2** | `Header.jsx` (Dropdown item 1) | `Tạo bộ từ mới` / `Nhập từ vựng, định nghĩa thủ công` | `Tạo bộ từ` / `Tự nhập từ và nghĩa` | Rõ ràng, dễ đọc |
| **3** | `Header.jsx` (Dropdown item 2) | `Tạo bằng AI` / `Tự động sinh từ vựng & câu ví dụ theo chủ đề` | `Tạo bằng AI` / `Tự động gợi ý từ & ví dụ theo chủ đề` | Tự nhiên, không dùng từ "sinh" kỹ thuật |
| **4** | `Header.jsx` (Dropdown item 3) | `Nhập / Import` / `Cào từ Quizlet, Google Sheets hoặc văn bản` | `Nhập từ Quizlet / Sheet` / `Lấy từ Quizlet, Google Sheets hoặc văn bản` | Bỏ từ "Cào dữ liệu" |
| **5** | `Header.jsx` (Mobile drawer) | `Nhập / Import từ Quizlet` | `Nhập từ Quizlet / Sheet` | Tinh gọn |
| **6** | `Header.jsx` (Folder tooltip) | `Thoát thư mục (Xem tất cả học phần)` | `Xem tất cả bộ từ` | Ngắn gọn, dễ hiểu |
| **7** | `LearnMode.jsx` (Mặt thẻ trước/sau) | **2 nút Edit xuất hiện cùng lúc** | **Xoá nút inline cạnh loại từ**, chỉ giữ 1 nút bút chì ở góc trên | Xóa visual noise, chuẩn Quizlet UX |
| **8** | `LearnMode.jsx` & `FlashcardViewer` | `Phát âm từ vựng tiếng Anh (Phím S)` | `Nghe phát âm (S)` | Ngắn gọn, rõ phím tắt |
| **9** | `LearnMode.jsx` & `FlashcardViewer` | `Nghe đọc cả câu ví dụ (Phím E)` | `Nghe ví dụ (E)` | Ngắn gọn, rõ phím tắt |
| **10** | `LearnMode.jsx` & `FlashcardViewer` | `Tạo phiên âm IPA cho từ này` / `+ Tạo IPA` | `Thêm cách đọc` / `Tạo cách đọc` | Bỏ từ chuyên môn "IPA" |
| **11** | `LearnMode.jsx` (Kết thúc phiên) | `Hệ thống Spaced Repetition sẽ tự động hẹn lịch khi đến chu kỳ ôn tập tiếp theo!` | `Ứng dụng sẽ tự động nhắc bạn khi đến ngày cần ôn tập tiếp theo!` | Thân thiện, không hàn lâm |
| **12** | `LearnMode.jsx` (Kết thúc phiên) | `Chúc mừng! Bạn đã hoàn thành phiên học!` | `Xuất sắc! Bạn đã học xong lượt này!` | Tạo động lực tích cực |
| **13** | `LearnMode.jsx` (Kết thúc phiên) | `Số từ đã nhớ` / `Số từ cần luyện thêm` | `Đã thuộc` / `Cần ôn lại` | Rõ ràng, trực quan |
| **14** | `ModeNavigation.jsx` | `Tập trung ôn luyện từ vựng theo chu kỳ Spaced Repetition` | `Ôn các từ cần nhớ hôm nay` | Dễ hiểu cho mọi lứa tuổi |
| **15** | `CreateSetModal.jsx` | `Thuật ngữ (Tiếng Anh) *` | `Từ tiếng Anh *` | Bỏ chữ "Thuật ngữ" |
| **16** | `CreateSetModal.jsx` | `Phiên âm (IPA)` | `Cách đọc / Phiên âm` | Thân thiện hơn IPA |
| **17** | `CreateSetModal.jsx` | `Định nghĩa (Tiếng Việt) *` | `Nghĩa tiếng Việt *` | Bỏ chữ "Định nghĩa" |
| **18** | `CreateSetModal.jsx` | `Vui lòng nhập ít nhất một thẻ có đầy đủ Thuật ngữ và Định nghĩa.` | `Vui lòng nhập ít nhất một thẻ có đầy đủ Từ và Nghĩa.` | Ngôn ngữ tự nhiên |
| **19** | `CreateSetModal.jsx` | `⚡ Ví dụ có sẵn trong thư viện (kèm phát âm chuẩn 0ms):` | `⚡ Gợi ý ví dụ có sẵn giọng đọc chuẩn:` | Dễ hiểu, không kỹ thuật |
| **20** | `TermsList.jsx` | `Thuật ngữ tiếng Anh (*)` | `Từ tiếng Anh (*)` | Đồng bộ toàn app |
| **21** | `TermsList.jsx` | `Phiên âm IPA (tùy chọn)` | `Cách đọc (tùy chọn)` | Đồng bộ toàn app |
| **22** | `TermsList.jsx` | `Định nghĩa tiếng Việt (*)` | `Nghĩa tiếng Việt (*)` | Đồng bộ toàn app |
| **23** | `SettingsModal.jsx` | `Thuật ngữ Tiếng Anh trước` / `Định nghĩa Tiếng Việt trước` | `Từ tiếng Anh trước` / `Nghĩa tiếng Việt trước` | Tự nhiên, ngắn gọn |
| **24** | `DailyDueGreetingModal.jsx` | `Hệ thống Spaced Repetition ghi nhận bạn có {n} từ vựng đến hạn ôn tập hôm nay.` | `Hôm nay bạn có {n} từ vựng cần ôn tập để nhớ lâu hơn.` | Ấm áp, khích lệ |
| **25** | `BackgroundImportWidget.jsx` | `Đang cào dữ liệu từ Quizlet...` | `Đang tải bộ từ từ Quizlet...` | Bỏ từ "cào dữ liệu" |

---

## 3. Kế Hoạch Thực Hiện Từng Bước (Step-by-Step Execution Plan)

### Task 1: Thu gọn nút Nhập/Tạo trên Header thành Icon `+`
- **File**: `frontend/src/components/Header.jsx` & `frontend/src/index.css`
- **Hành động**:
  - Chuyển `button.header-create-btn` thành icon button với `<Plus size={19} />` và Chevron nhỏ gọn (hoặc nút tròn/pill thanh mảnh).
  - Thêm `title="Tạo hoặc nhập bộ từ mới"` và `aria-label="Thêm mới"`.
  - Cập nhật text trong dropdown menu (`header-create-dropdown`) theo Bảng Mục 2.
- **Kiểm chứng**:
  - Chạy `npm run build --prefix frontend` không lỗi.
  - Quan sát Header trên màn hình Desktop và Mobile (<= 768px): Header tiết kiệm ít nhất 70px chiều ngang.

### Task 2: Xóa nút Edit thừa trong LearnMode
- **File**: `frontend/src/components/LearnMode.jsx`
- **Hành động**:
  - Xóa bỏ block `<button className="btn-card-edit-word" ...><Pencil size={15} /></button>` tại dòng 1178–1190 (mặt trước).
  - Xóa bỏ block tương ứng tại dòng 1364–1376 (mặt sau).
  - Giữ nguyên nút `btn-card-edit-top` ở góc trên bên phải khung card (`Pencil size={18}`).
- **Kiểm chứng**:
  - Mở LearnMode: Thẻ học chỉ còn duy nhất 1 nút Edit ở góc trên bên phải. Nhấn vào nút này mở modal chỉnh sửa bình thường.

### Task 3: Tự nhiên hóa văn bản Thẻ học & Ôn tập
- **File**: `frontend/src/components/LearnMode.jsx`, `frontend/src/components/FlashcardViewer.jsx`, `frontend/src/components/ModeNavigation.jsx`
- **Hành động**:
  - Thay thế các tooltip "Phát âm từ vựng tiếng Anh (Phím S)" -> "Nghe phát âm (S)".
  - Thay thế "Tạo phiên âm IPA cho từ này" -> "Tạo cách đọc".
  - Thay đổi text chúc mừng và thống kê kết thúc phiên học theo bảng mục 2.
- **Kiểm chứng**:
  - Lật thẻ, nghe âm thanh, hoàn thành 1 phiên học thử để kiểm tra text hiển thị mượt mà.

### Task 4: Tự nhiên hóa văn bản Quản lý từ vựng & Tạo học phần
- **File**: `frontend/src/components/CreateSetModal.jsx`, `frontend/src/components/TermsList.jsx`
- **Hành động**:
  - Thay toàn bộ cụm `Thuật ngữ` -> `Từ tiếng Anh`.
  - Thay toàn bộ cụm `Định nghĩa` -> `Nghĩa tiếng Việt`.
  - Thay `Phiên âm (IPA)` -> `Cách đọc / Phiên âm`.
  - Thay thông báo lỗi validate form thành tiếng Việt tự nhiên.
- **Kiểm chứng**:
  - Mở modal Tạo bộ từ mới: Các nhãn Term/Def/IPA hiển thị chuẩn tự nhiên.
  - Bấm tab gợi ý AI vẫn hoạt động chuẩn xác 100%.

### Task 5: Tự nhiên hóa Cài đặt & Hộp thoại thông báo
- **File**: `frontend/src/components/SettingsModal.jsx`, `frontend/src/components/DailyDueGreetingModal.jsx`, `frontend/src/components/AiGenerateModal.jsx`, `frontend/src/components/BackgroundImportWidget.jsx`
- **Hành động**:
  - Cập nhật các chuỗi văn bản theo bảng mục 2.
- **Kiểm chứng**:
  - Mở SettingsModal kiểm tra dropdown mặt thẻ trước/sau.

### Task 6: Kiểm thử hồi quy toàn diện & Dọn dẹp
- **Lệnh kiểm thử**:
  - `npm run build --prefix frontend` (Bảo đảm Vite compile sạch sẽ)
  - `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_ai_and_scraper.py -v` (Bảo đảm 70 unit tests backend vẫn PASS)
  - Chạy `npm test` frontend nếu có.
- **Dọn dẹp**:
  - Xoá script tạm `opencode_review.py` trong scratch.

### Task 7: Git Commit & Push lên `develop`
- **Lệnh thực hiện**:
  ```bash
  git checkout develop
  git add frontend/
  git commit -m "feat(ui): simplify header action to plus icon, remove duplicate card edit button, and humanize UI copy"
  git push origin develop
  ```

---

## 4. Phân Tích Rủi Ro & Phòng Ngừa (Pre-Mortem)

| Rủi ro tiềm ẩn | Mức độ | Biện pháp ngăn chặn & Xử lý |
|---|:---:|---|
| **Lệch CSS khi xoá nút inline Edit** | Thấp | Nút inline nằm trong flex row `card-main-word-row`. Xoá nút sẽ giúp từ chính và badge POS co dãn tự nhiên hơn mà không bị co cụm. Sẽ kiểm tra lại `gap` và `align-items`. |
| **Dropdown của icon `+` bị lệch vị trí** | Trung bình | Nút `+` có kích thước nhỏ hơn `Tạo / Thêm` ban đầu. Cần neo menu `header-create-dropdown` với `right: 0` hoặc `left: 0` hợp lý để không tràn mép màn hình. |
| **Ảnh hưởng đến các unit test tìm kiếm text cụ thể** | Thấp | Đã rà soát: các test backend chỉ test API & data parsing. Test Playwright tìm locator chủ yếu theo class name hoặc test-id. Sẽ chạy lại toàn bộ test suite để xác thực. |

---

## 5. Xác Nhận Từ Người Dùng (User Sign-Off Gate)

> Kế hoạch và bảng chấm điểm trên đã hoàn tất. Bạn có đồng ý với bảng chuyển đổi từ ngữ và kế hoạch thực hiện 7 task này để Antigravity bắt đầu triển khai code không?