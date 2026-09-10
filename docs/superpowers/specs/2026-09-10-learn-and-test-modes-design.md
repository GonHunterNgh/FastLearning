# Design Spec: Chế độ Học (Learn) & Kiểm tra (Test) Chuẩn Quizlet

> **Ngày tạo**: 2026-09-10  
> **Trạng thái**: Draft / Đã thống nhất với người dùng  
> **Dự án**: Quizlet Azure TTS Clone  

---

## 1. Mục tiêu & Phạm vi (Goal & Scope)

### 1.1. Mục tiêu
Bổ sung 2 chế độ học tập cốt lõi theo phong cách Quizlet cho ứng dụng:
1. **Chế độ Học (Learn)**: Duyệt học toàn bộ danh sách từ trong set, lật xem nghĩa, phát âm chuẩn Azure TTS, không lưu trạng thái thuộc/chưa thuộc.
2. **Chế độ Kiểm tra (Test)**: Đánh giá từng từ qua hình thức Tự đánh giá (Quick Self-Check) với 2 lựa chọn **"Đã thuộc"** / **"Chưa thuộc"**, lưu trạng thái vào từng từ, hiển thị bảng tổng kết chi tiết và hỗ trợ học tiếp các từ chưa thuộc.

### 1.2. Scope Lock
- **Bao gồm**:
  - Thanh chuyển chế độ (Mode Tabs): `Thẻ ghi nhớ (Flashcards)` | `Học (Learn)` | `Kiểm tra (Test)`.
  - Component `LearnMode.jsx` tập trung trải nghiệm học mượt mà.
  - Component `TestMode.jsx` với luồng đánh giá, phím tắt nhanh, lưu trữ trạng thái.
  - Xử lý 3 trường hợp chuyển bộ từ vựng (TH1: Chưa học, TH2: Đang học dở -> Tiếp tục, TH3: Đã học hết -> Tự động refresh như mới).
  - Màn hình tổng kết điểm số & danh sách phân loại từ đã thuộc vs chưa thuộc kèm nút "Tiếp tục học các từ chưa thuộc" và "Học lại toàn bộ".
- **Không bao gồm**:
  - Chế độ ghép thẻ (Match Game) hay gõ chính tả (Dictation) (dành cho v1.2 roadmap sau).

---

## 2. Luồng nghiệp vụ chi tiết (Detailed Workflow)

### 2.1. Thanh điều hướng Chế độ (Mode Tabs) & Lưu nhớ Trạng thái (Persistence)
- Vị trí: Ngay dưới tiêu đề & mô tả của học phần (`App.jsx`).
- 3 Tabs:
  - 🎴 **Thẻ ghi nhớ (Flashcards)**: Hiển thị `FlashcardViewer` 3D + `TermsList` hiện tại.
  - 🧠 **Học (Learn)**: Giao diện học lướt từ, nghe phát âm tự động, lật thẻ, không ghi nhận trạng thái nhớ.
  - 📝 **Kiểm tra (Test)**: Giao diện kiểm tra đánh giá mức độ thuộc từ.
- **Quy tắc Mặc định & Ghi nhớ Chế độ (Persistence Rule)**:
  - Mặc định ban đầu khi mới dùng là **Chế độ Học (`learn`)** (hoặc `flashcards`).
  - Khi người dùng bấm chuyển sang chế độ **Kiểm tra (`test`)** hoặc bất kỳ chế độ nào, hệ thống **lưu vào `localStorage`** (`STORAGE_KEY_STUDY_MODE = 'quizlet_study_mode_v1'`).
  - Ở các lần truy cập sau (refresh trang, mở lại trình duyệt), hệ thống tự động tải lại đúng chế độ đã dùng lần gần nhất (nếu trước đó đã chuyển sang `test` thì mở lên sẽ vào thẳng `test`).

---

### 2.2. Chế độ Học (Learn Mode)
- Lần lượt hiển thị từng thẻ từ vựng trong set (1 đến N).
- Thẻ gồm:
  - Mặt trước: Từ chính, phiên âm IPA, loại từ badge, câu ví dụ kèm nút nghe phát âm.
  - Mặt sau: Định nghĩa tiếng Việt, câu ví dụ và dịch nghĩa tiếng Việt.
- Nút điều hướng: Thẻ trước (`←`), Thẻ tiếp theo (`→`), Lật thẻ (`Space`), Phát âm từ (`S`).
- Tùy chọn Tự động đọc từ vựng khi chuyển thẻ.
- **Tính chất**: KHÔNG lưu lại cờ đã thuộc/chưa thuộc vào dữ liệu.

---

### 2.3. Chế độ Kiểm tra (Test Mode) & 3 Trường hợp chuyển Set
Mỗi thẻ từ trong set sẽ có thuộc tính `testStatus: 'untested' | 'mastered' | 'learning'`.

#### 3 Trường hợp khi chọn hoặc chuyển sang bộ từ vựng:
1. **TH1: Chưa học (`testedCount === 0`)**:
   - Khởi tạo bài kiểm tra từ thẻ đầu tiên (1 / N).
2. **TH2: Đang học dở (`0 < testedCount < totalCount`)**:
   - Hiển thị thông báo trạng thái: *"Bạn đang làm dở bài kiểm tra: Đã đánh giá X / N từ (Y đã thuộc, Z chưa thuộc)"*.
   - Cung cấp 2 lựa chọn:
     - `[ Tiếp tục bài kiểm tra ]` -> Nhảy ngay đến từ chưa test tiếp theo.
     - `[ Làm lại từ đầu ]` -> Reset toàn bộ từ về `untested` và bắt đầu từ câu 1.
3. **TH3: Đã học hết (`testedCount === totalCount`)**:
   - Khi người dùng chuyển từ bộ từ vựng khác sang bộ này: **Hệ thống tự động refresh lại hết toàn bộ 30 từ về trạng thái như mới (`untested`)**, sẵn sàng cho một lượt kiểm tra mới toanh!

#### Trong lúc làm bài kiểm tra:
- Giao diện thẻ trực quan với 2 nút bấm nổi bật:
  - ❌ **Chưa thuộc** *(Màu đỏ `#ff5263`, phím tắt `1` hoặc `←`)* -> Gán `testStatus = 'learning'`.
  - ✅ **Đã thuộc** *(Màu xanh lá `#23b26d`, phím tắt `2` hoặc `→`)* -> Gán `testStatus = 'mastered'`.
- Phím `Space` để lật mặt thẻ xem nghĩa, phím `S` để nghe phát âm Azure TTS.
- Thanh tiến trình: `X / N từ` kèm progress bar tỷ lệ %.

#### Màn hình Tổng kết (Test Results Summary):
Khi đánh giá xong từ cuối cùng:
- Hiển thị tỷ lệ thuộc từ: `X / N từ đã thuộc (Y%)`.
- 2 danh sách phân loại trực quan:
  - 🟢 **Từ đã thuộc (X từ)**: Bảng từ vựng ngắn gọn.
  - 🔴 **Từ chưa thuộc (Z từ)**: Bảng từ vựng chi tiết kèm phát âm, IPA, loại từ và nghĩa.
- Các nút hành động:
  - 🚀 **"Tiếp tục học các từ chưa thuộc (Z từ)"**: Bắt đầu ngay vòng kiểm tra mới chỉ gồm danh sách các từ chưa thuộc, lặp lại cho đến khi thuộc 100%.
  - 🔄 **"Học lại toàn bộ (N từ)"**: Reset toàn bộ thẻ về `untested` và làm lại từ đầu.
  - 🎴 **"Quay lại Thẻ ghi nhớ"**: Về lại màn hình chính.

---

## 3. Kiến trúc Dữ liệu & Thành phần (Architecture & Components)

### 3.1. Cập nhật `storage.js`
- `getSetTestProgress(set)`: Tính toán số lượng `testedCount`, `masteredCount`, `unmasteredCount`, `totalCount`, `state`.
- `updateCardTestStatus(setId, cardId, status)`: Cập nhật `testStatus` của một card.
- `resetSetTestStatus(setId)`: Reset toàn bộ thẻ trong set về `'untested'`.
- `startRetryUnmastered(setId)`: Đặt lại trạng thái để chỉ test các từ chưa thuộc.

### 3.2. Components mới
- `frontend/src/components/ModeNavigation.jsx`: Thanh tab 3 chế độ chuẩn Quizlet.
- `frontend/src/components/LearnMode.jsx`: Giao diện chế độ Học.
- `frontend/src/components/TestMode.jsx`: Giao diện chế độ Kiểm tra, xử lý TH1/TH2/TH3 và màn hình kết quả.

### 3.3. Tích hợp `App.jsx`
- State `activeMode: 'flashcards' | 'learn' | 'test'`.
- Tự động kiểm tra TH3 khi `activeSetId` thay đổi để auto-refresh nếu set đã hoàn thành trước đó.

---

## 4. Kế hoạch Kiểm thử & Xác minh (Verification Plan)
1. **Unit Test / Storage Test**:
   - Kiểm tra logic tính toán tiến độ `getSetTestProgress` và các hàm cập nhật trạng thái thẻ.
2. **Build Test**:
   - Chạy `npm run build --prefix frontend` đảm bảo không có lỗi cú pháp hoặc compiler.
3. **End-to-End UI Verification**:
   - Chạy kiểm thử Playwright để kiểm chứng:
     - Chuyển đổi qua lại giữa 3 tab Flashcards, Learn, Test.
     - Chế độ Learn: Lật thẻ, chuyển thẻ, phát âm.
     - Chế độ Test: Bấm "Chưa thuộc" và "Đã thuộc", thanh tiến trình cập nhật.
     - Hoàn thành bài test: Màn hình tổng kết hiển thị danh sách từ đã thuộc / chưa thuộc.
     - Bấm "Tiếp tục học các từ chưa thuộc" khởi động vòng test rút gọn.
     - Chuyển set kiểm tra TH1, TH2 (resume), TH3 (auto-refresh).
