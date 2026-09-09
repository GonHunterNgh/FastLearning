# Hướng Dẫn & Báo Cáo Nghiệm Thu Ứng Dụng Học Từ Vựng Quizlet Jenny TTS

Ứng dụng web học từ vựng tiếng Anh theo phong cách **Quizlet 100%**, tích hợp phát âm chuẩn **giọng Jenny (`en-US-JennyNeural`)** từ Azure Cognitive Services và phân tích từ vựng bằng **OpenCode Zen AI**.

---

## 1. Các Tính Năng Đã Hoàn Thành

### 1.1 Giao diện & Thẻ học chuẩn Quizlet 100%
- **Giao diện Quizlet Dark Navy**: Sử dụng bảng màu đặc trưng (`#0a092d`, `#2e3856`, `#4255ff`, `#ffcd1f`), phông chữ `Inter` sắc nét, bo góc và hiệu ứng chuyển động mượt mà.
- **Thẻ Flashcard 3D**:
  - Lật mặt trước/sau 3D mượt mà bằng chuột hoặc phím `Space`.
  - Mặt trước: Từ vựng to rõ, phiên âm quốc tế IPA, nút phát âm giọng Jenny, nút gắn sao.
  - Mặt sau: Nghĩa tiếng Việt, câu ví dụ tiếng Anh, dịch câu ví dụ, nút phát âm câu ví dụ.
- **Thao tác nhanh bằng bàn phím**:
  - `Space`: Lật thẻ.
  - `←` / `→`: Chuyển thẻ trước / sau.
  - `S` hoặc `A`: Nghe phát âm từ hiện tại bằng giọng Jenny.
  - `X`: Đánh dấu sao từ khó học.
- **Chế độ học nâng cao**:
  - Nút **Xáo trộn (Shuffle)** đổi thứ tự thẻ ngẫu nhiên.
  - Nút **Tự động đọc (Auto-play)** tự phát âm khi sang thẻ mới.
  - Hiệu ứng pháo hoa (Confetti) chúc mừng khi hoàn thành thẻ cuối cùng của học phần.

### 1.2 Tích Hợp Azure Speech TTS (Giọng Jenny) & Bộ Nhớ Đệm 0ms
- Tích hợp chuẩn **Azure Speech REST API** với voice `en-US-JennyNeural`, region `southeastasia`.
- **Cơ chế Cache 2 lớp**:
  1. *Backend Disk Cache*: Lưu file `.mp3` tại thư mục `cache/audio/` theo mã băm MD5. Lần gọi thứ 2 cho cùng một từ không tốn thêm quota Azure và trả về tức thì.
  2. *Frontend Blob Cache*: Lưu trực tiếp URL âm thanh trong trình duyệt, phản hồi ngay lập tức 0ms khi lật đi lật lại thẻ.

### 1.3 Bộ Nhập Liệu 3-trong-1 (Modal Import)
- **Tab 1: Dán text Quizlet**: Dán nội dung xuất từ Quizlet (định dạng Term - Tab/Dấu phẩy/Gạch ngang - Definition) để tạo học phần mới ngay lập tức.
- **Tab 2: AI OpenCode Zen Auto-Enrich**: Chỉ cần dán danh sách từ tiếng Anh thô (mỗi dòng 1 từ), OpenCode Zen (`https://opencode.ai/zen/v1`) sẽ tự động tạo nghĩa tiếng Việt, phiên âm IPA chuẩn và câu ví dụ song ngữ.
- **Tab 3: Cào link Quizlet**: Nhập URL học phần Quizlet công khai để backend tự động quét dữ liệu.

### 1.4 Danh Sách Từ Vựng Chi Tiết (Terms List)
- Hiển thị toàn bộ từ vựng dạng bảng 2 cột bên dưới thẻ.
- Mỗi dòng có nút loa phát âm riêng bằng giọng Jenny.
- Hộp tìm kiếm từ vựng tức thì.
- Bộ lọc xem riêng các từ có gắn sao.
- Thao tác thêm từ mới trực tiếp hoặc xóa từ.

### 1.5 Cài Đặt (Settings) & Sao Lưu (Backup/Restore)
- Điều chỉnh giọng đọc (`en-US-JennyNeural`, `en-US-GuyNeural`, `en-US-AriaNeural`, v.v.).
- Tùy chỉnh tốc độ đọc (từ -20% đến +20%).
- Nút nghe thử giọng đọc Jenny ngay tại màn hình cài đặt.
- Cấu hình API Key (Azure Speech, OpenCode Zen).
- Xuất / Nhập toàn bộ dữ liệu học phần dưới dạng file `.json`.

---

## 2. Cách Khởi Động Ứng Dụng

Chỉ với 1 dòng lệnh duy nhất tại thư mục dự án:
```bash
./run.sh
```

Hệ thống sẽ tự động khởi động đồng thời cả 2 dịch vụ:
- **Frontend (Giao diện người dùng)**: [http://localhost:5173](http://localhost:5173)
- **Backend (FastAPI & Swagger Docs)**: [http://localhost:8000/docs](http://localhost:8000/docs)
