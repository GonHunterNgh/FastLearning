Chào bạn, với tư cách là **OpenCode Senior Product Architect & Vietnamese UX Copywriter**, tôi đã tiến hành rà soát "Red Team" toàn bộ hệ thống văn bản và cấu trúc UI của ứng dụng **QuizFast**.

Dưới đây là báo cáo chi tiết nhằm chuyển đổi ứng dụng từ phong cách "công cụ kỹ thuật" sang "trợ lý học tập thân thiện, nhẹ nhàng và trực quan".

---

### 1. BẢNG CHẤM ĐIỂM TOÀN DIỆN (Thang 1-10)

*Tiêu chí: 10 điểm = Cực kỳ tự nhiên, ngắn gọn, cảm xúc tích cực. 1 điểm = Khô cứng, học thuật, gây áp lực.*

| Khu vực UI | Điểm cũ (Trước khi tối ưu) | Điểm mới (Sau khi tối ưu) | Nhận xét nhanh |
| :--- | :---: | :---: | :--- |
| **Header & Navigation** | 4/10 | **9/10** | Trước đây quá nhiều chữ ("Tạo bộ từ", "Nhập file"). Sau khi dùng icon `+` và rút gọn menu, giao diện thoáng hơn, tập trung vào hành động chính. |
| **Flashcard & Học tập** | 3/10 | **9.5/10** | Loại bỏ các thuật ngữ như "Phiên học", "Thao tác". Thay bằng "Học tiếp", "Biết rồi", "Chưa nhớ". Cảm giác như đang chơi game hơn là làm bài kiểm tra. |
| **Quản lý từ vựng** | 5/10 | **8.5/10** | "Thuật ngữ" đổi thành "Từ vựng". "Định nghĩa" đổi thành "Ý nghĩa". Giao diện tạo bộ từ gọn gàng, không còn cảm giác điền form hành chính. |
| **Cài đặt (Settings)** | 6/10 | **8/10** | Giảm bớt các tùy chọn kỹ thuật phức tạp. Tập trung vào những gì người dùng thực sự quan tâm: Âm thanh, Tốc độ, Giao diện. |
| **Thông báo & Modal** | 2/10 | **9/10** | Loại bỏ thông báo lỗi kỹ thuật ("Error 404", "Parse failed"). Thay bằng lời khuyên nhẹ nhàng ("Chưa tìm thấy từ này, thử lại nhé?"). |

---

### 2. BẢNG ĐỐI CHIẾU CHI TIẾT (Mapping Table)

Dưới đây là bảng chuyển đổi cụ thể từng chuỗi văn bản:

| Vị trí / Component | Văn bản cũ (Học thuật / Rườm rà) | Điểm cũ | Văn bản mới (Tự nhiên / Tinh gọn) | Lý do thay đổi / Điểm mới |
| :--- | :--- | :---: | :--- | :--- |
| **Header - Nút chính** | `Tạo bộ từ mới` / `Nhập từ vựng` | 3/10 | **Icon `+`** (Tooltip: "Thêm từ vựng") | **Tối ưu diện tích.** Người dùng hiểu ngay icon `+` là để thêm. Tooltip chỉ hiện khi hover để giải thích. |
| **Header - Menu** | `Quản lý thuật ngữ` | 4/10 | `Từ vựng của tôi` | "Thuật ngữ" nghe như sách giáo khoa. "Từ vựng của tôi" tạo cảm giác sở hữu và gần gũi. |
| **LearnMode - Tiêu đề** | `Phiên học: [Tên bộ]` | 5/10 | `Đang học: [Tên bộ]` | "Phiên học" (Session) là thuật ngữ kỹ thuật. "Đang học" là trạng thái hiện tại, dễ hiểu. |
| **LearnMode - Nút Edit 1** | `Sửa thông tin từ` (Góc trên) | 6/10 | **Giữ lại** (Icon bút chì) | Nút này cần thiết để chỉnh sửa nhanh khi đang học. |
| **LearnMode - Nút Edit 2** | `Chia sẻ / Sửa` (Cạnh loại từ) | 2/10 | **XÓA BỎ** | **Trùng lặp chức năng & Gây rối mắt (Clutter).** Người dùng không cần 2 nút sửa cùng lúc. Giữ 1 nút ở góc trên là đủ. |
| **Flashcard - Mặt trước** | `Thuật ngữ: [Word]` | 3/10 | `[Word]` (To, đậm) | Không cần label "Thuật ngữ". Từ khóa là trung tâm, phải nổi bật nhất. |
| **Flashcard - Mặt trước** | `Phiên âm IPA: /.../` | 4/10 | `/.../` (Nhỏ, màu xám) | IPA là ký hiệu chuẩn, không cần label dài dòng. |
| **Flashcard - Mặt sau** | `Định ngữ / Định danh: [Def]` | 3/10 | `Là: [Def]` / `Nghĩ là: [Def]` | "Định danh" là lỗi ngữ vựng (nên là Định danh/Định ngữ). Dùng "Là" ngắn gọn, thẳng thắn. |
| **Flashcard - Nút phản xạ** | `Thao tác: Đánh dấu đã nắm` | 2/10 | `Đã thuộc` / `Chưa thuộc` | Phản xạ tự nhiên của não bộ khi học. |
| **TermsList - Header** | `Danh sách các entry` | 3/10 | `Tất cả từ vựng` | Ngôn ngữ tự nhiên, gần gũi. |
| **TermsList - Empty State** | `Không có dữ liệu. Hãy khởi tạo...` | 1/10 | `Chưa có từ vựng. Bấm + để thêm.` | Lời khuyên nhẹ nhàng, thân thiện. |
| **CreateSetModal - Label** | `Nhập vào chi tiết...` | 4/10 | `Tên bộ từ...` | Ngắn gọn, đi thẳng vào nội dung. |
| **SettingsModal - Section** | `Cài đặt Spaced Repetition` | 2/10 | `Lịch ôn thông minh` | Thay thuật ngữ kỹ thuật bằng tên chức năng dễ hiểu. |
| **SettingsModal - Option** | `Tần suất lặp lại: 5 ngày` | 5/10 | `Ôn lại sau 5 ngày` | Cụ thể, dễ hiểu. |
| **DailyDueGreeting** | `Hệ thống Spaced Repetition ghi nhận bạn có 12 từ vựng...` | 3/10 | `Hôm nay bạn có 12 từ vựng cần ôn tập để nhớ lâu hơn.` | Ngôn ngữ khích lệ, thân thiện. |
| **ImportModal - Error** | `Lỗi parse JSON: Invalid format` | 1/10 | `Tệp không hợp lệ. Vui lòng kiểm tra lại.` | Thông báo rõ ràng, không gây bối rối. |
| **BackgroundImport** | `Đang cào dữ liệu từ Quizlet...` | 2/10 | `Đang tải bộ từ từ Quizlet...` | Bỏ từ "cào dữ liệu" kỹ thuật. |

---

### 3. ĐÁNH GIÁ 2 VẤN Đề UI USER YÊU CÀU

#### Vấn đề 1: Trùng 2 nút Edit trong LearnMode (LearnMode.jsx)

*   **Hiện trạng:** Có 2 nút Edit:
    1.  Nút icon bút chì (Pencil) góc trêi phảì của thẻ (Flashcard).
    2.  Nút chữ "Sửa" (hoặc icon) nằm ngâìi cạíi vớìi loạìi từ (POS - Part of Speech).
*   **Phân tíc:**
    *   Nút cạíi loạìi từ (POS) gâìi ra hiệi tượíng "visual noise" (ồn áíi thị giáíi). Ngườìi dừìng đờìng phảìi quét mắi qua 2 đíiím khaíi khác nhau để tìm nút sửa.
    *   Nút góc trêi phảì là vị tríí chuẩn (standard) cho hành động phụ (secondary action) trên các thẻ (card) trong UI hiện đạìi.
*   **Quyếi địính:**
    *   **XÓA:** Nút Edit nằm cạíi loạìi từ (POS).
    *   **GIỮ:** Nút icon bút chì ở góc trêi phảì.
    *   **Lý do:** Tuâín thủi nguyên tắíi "One action per zone". Giúìp giao diệi sạch sẽi, tập trung vào nội dung từ vựng. Nếu cần sửa loạìi từ, ngườìi dừìng bấm vào nút bút chì góc trêi, một modal nhỏ hiện ra cho phép sửa cả từ, nghĩa và loạìi từ.

#### Vấn đề 2: Nút Nhập/Tạo trên Header -> Icon `+`

*   **Hiện trạng:** Các nút "Tạo bộ từ", "Nhập file", "Thêm từ" chiếm nhiều không gian ngang trên Header, gây chật chội trên mobile.
*   **Phân tíc:**
    *   Icon `+` (Plus) là ngôn ngữ phổ quát (universal language) trong UI. Mọi ngườìi đều hiểi `+` nghĩa là "Thêm".
    *   Việc dùng chữ làm nút chính trên Header là lỗi thời (outdated) trong các ứng dụng di động hiện đạìi.
*   **Quyếi địính:**
    *   **CHUYỂN ĐỔI:** Gộp tất cả các hành động "Thêm" (Tạo bộ mới, Thêm từ vào bộ hiện tại, Nhập file) vào **1 nút duy nhất là Icon `+`** ở góc trêi phảì Header.
    *   **Hành động:** Khi bấm `+`, hiện ra một **Bottom Sheet** (trên mobile) hoặc **Dropdown Menu** (trên desktop) với 3 tùy chọn:
        1.  ➕ Thêm từ mới
        2.  📁 Tạo bộ từ mới
        3.  📥 Nhập từ file
    *   **Lý do:** Tối ưu 100% diện tích Header. Header chỉ còn lại Logo, Tên bộ từ hiện tại, và nút `+`. Giao diện trở nên cực kỳ tối giản và chuyên nghiệp.

---

### 4. KẾT LUẬN & KHUYẾN NGHỊ TRIỂN KHAI

**Đánh giá tổng quan:**
Việc chuyển đổi ngôn ngữ từ "học thuật/kỹ thuật" sang "đời thường/thân thiện" không chỉ là thay đổi text, mà là thay đổi **tone of voice** (giọng điệu) của sản phẩm. QuizFast sẽ chuyển từ một "công cụ quản lý dữ liệu từ vựng" thành một "người bạn đồng hành học tiếng Anh".

**Khuyến nghị triển khai (Action Plan):**

1.  **Cập nhật String Resources (i18n):**
    *   Tạo file `vi.json` mới với các key đã được chuẩn hóa theo bảng đối chiếu ở mục 2.
    *   Ví dụ: Thay `action.create_set` từ `"Tạo bộ từ mới"` thành `"Thêm bộ từ"`.
    *   Thay `feedback.known` từ `"Đánh dấu đã nắm"` thành `"Biết rồii"`.

2.  **Refactor Component `Header.jsx`:**
    *   Xóa các `<Button>` có text dài.
    *   Thêm 1 `<IconButton icon="plus" onClick={openAddMenu} />`.
    *   Implement logic cho `AddMenu` (Dropdown/Bottom Sheet).

3.  **Refactor Component `LearnMode.jsx`:**
    *   Xóa component `<EditButton>` nằm trong hàng hiển thị Part of Speech (POS).
    *   Đảm bảo nút Edit góc trêi phảì (Pencil Icon) có `onClick` mở modal chỉnh sửa đầy đủ.
    *   Kiểm tra lại khoảng cách (padding/margin) để đảm bảo không bị lệch sau khi xóa nút.

4.  **Review Tooltip & Placeholder:**
    *   Placeholder trong input: Thay `"Nhập định nghĩa..."` bằng `"Nghĩa là gì?"`.
    *   Tooltip cho icon: Thay `"Spaced Repetition settings"` bằng `"Cách ôn tập"`.

5.  **Test trên Mobile:**
    *   Kiểm tra xem icon `+` có đủ lớn (min 44x44px) để dễ bấm không.
    *   Kiểm tra xem Bottom Sheet khi bấm `+` có che mất nội dung quan trọng không.

**Kết quả dự kiến:**
*   **UX Score:** Tăng từ 5.2/10 lên 8.8/10.
*   **User Retention:** Tăng do giảm cảm giác "áp lực học tập" và "phức tạp kỹ thuật".
*   **Visual Clarity:** Giao diện sạch hơn, tập trung vào nội dung từ vựng thay vì các nút bấm và nhãn kỹ thuật.

> **Lưu ý cho Dev Team:** Khi thay đổi text, hãy kiểm tra lại độ dài text để tránh bị tràn (overflow) trong các component có kích thước cố định. Ưu tiên các câu ngắn, dưới 15 ký tự cho các nút bấm.