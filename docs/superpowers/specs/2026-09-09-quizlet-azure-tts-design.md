# Thiết Kế Chi Tiết Hệ Thống Học Từ Vựng Quizlet-Style Với Azure TTS Jenny & OpenCode Zen

- **Ngày tạo:** 2026-09-09
- **Trạng thái:** Đã thống nhất thiết kế (Approved)

---

## 1. Mục Tiêu & Phạm Vi (Goal & Scope)

### 1.1 Mục tiêu chính
Xây dựng một ứng dụng web học từ vựng tiếng Anh theo phong cách thiết kế **Quizlet 100%**, tích hợp:
1. **Azure Speech TTS (`en-US-JennyNeural`)**: Phát âm giọng đọc chuẩn của Jenny từ Azure Cognitive Services mỗi khi người học bấm nút loa hoặc lật thẻ.
2. **OpenCode Zen API (`https://opencode.ai/zen/v1`)**: Sử dụng LLM để tự động phân tích từ vựng, sinh nghĩa tiếng Việt, phiên âm quốc tế IPA và câu ví dụ song ngữ.
3. **Bộ nhập liệu 3-trong-1**:
   - Nhập link học phần Quizlet (tự động cào dữ liệu mà không bị lỗi CORS).
   - Dán văn bản xuất từ Quizlet (định dạng Term - Tab/Phẩy - Definition).
   - Nhập danh sách từ tiếng Anh thô để OpenCode Zen tự động sinh nội dung thẻ.

### 1.2 Giới hạn phạm vi (Non-goals)
- Không yêu cầu tài khoản đăng nhập/đăng ký người dùng phức tạp (dữ liệu lưu trực tiếp tại trình duyệt bằng LocalStorage và hỗ trợ xuất/nhập file JSON).
- Không triển khai các chế độ trò chơi nhiều người chơi (Live game); tập trung vào chế độ cốt lõi: Flashcards 3D và danh sách từ chi tiết.

---

## 2. Kiến Trúc Hệ Thống (System Architecture)

Hệ thống hoạt động theo mô hình **Fullstack nhẹ**:

```
+-------------------------------------------------------------------------+
|                         Frontend (Vite + React)                         |
|  - Quizlet Theme (Dark Navy #0a092d, Slate #2e3856, Blue #4255ff)       |
|  - 3D Flip Flashcard + Bàn phím điều khiển (Space, Arrow keys, S/A)     |
|  - Audio Player (Blob Cache 0ms)                                        |
|  - Modal Import 3 Tab (Quizlet URL, Quizlet Text, AI Auto-Enrich)        |
|  - LocalStorage Manager (Lưu và xuất/nhập Sets từ vựng)                 |
+------------------------------------+------------------------------------+
                                     | (Proxy http://localhost:8000)
                                     v
+------------------------------------+------------------------------------+
|                         Backend (Python FastAPI)                        |
|  - /api/tts: Azure Speech Synthesizer (Jenny) + MD5 Audio Disk Cache    |
|  - /api/ai/enrich: OpenCode Zen LLM Client                              |
|  - /api/scrape-quizlet: Httpx Web Scraper (Bypass browser CORS)         |
|  - /api/config: Kiểm tra trạng thái các API Key                         |
+------------------+-----------------------------+------------------------+
                   |                             |
                   v                             v
      +------------------------+     +------------------------+
      |  Azure Speech Service  |     |   OpenCode Zen API     |
      |  (en-US-JennyNeural)   |     | (zen-default / LLM)    |
      +------------------------+     +------------------------+
```

---

## 3. Đặc Tả Chi Tiết Backend (FastAPI)

### 3.1 Cấu hình & Biến môi trường (`.env`)
- `SPEECH_KEY`: `REDACTED_AZURE_KEY`
- `SPEECH_REGION`: `southeastasia`
- `SPEECH_VOICE`: `en-US-JennyNeural`
- `OPENCODE_ZEN_BASE_URL`: `https://opencode.ai/zen/v1`
- `OPENCODE_API_KEY`: Khóa API OpenCode Zen (có thể truyền qua header hoặc nạp từ `.env`)
- `AUDIO_CACHE_DIR`: `cache/audio`

### 3.2 Các Endpoint API

#### 1. `POST /api/tts`
- **Request Body:**
  ```json
  {
    "text": "serendipity",
    "voice": "en-US-JennyNeural"
  }
  ```
- **Xử lý:**
  1. Tạo mã hash `md5(text.strip().lower() + "_" + voice)`.
  2. Kiểm tra file `cache/audio/{hash}.wav`:
     - Nếu tồn tại: Trả về file âm thanh trực tiếp (`audio/wav`), HTTP 200.
     - Nếu chưa tồn tại: Dùng `azure.cognitiveservices.speech` tổng hợp âm thanh với giọng Jenny, lưu file vào `cache/audio/{hash}.wav`, rồi stream trả về cho frontend.
- **Độ trễ:** Lần đầu ~400-700ms (tùy mạng), các lần sau < 5ms.

#### 2. `POST /api/ai/enrich`
- **Request Body:**
  ```json
  {
    "words": ["ubiquitous", "ephemeral"],
    "api_key": "string (optional nếu đã set trong env)"
  }
  ```
- **Xử lý:**
  - Gọi endpoint `https://opencode.ai/zen/v1/chat/completions`.
  - System prompt ép kiểu trả về JSON chuẩn:
    ```json
    [
      {
        "term": "ubiquitous",
        "ipa": "/juːˈbɪk.wə.təs/",
        "definition": "phổ biến, có mặt ở khắp mọi nơi",
        "example": "Smartphones have become ubiquitous in daily life.",
        "example_vi": "Điện thoại thông minh đã trở nên phổ biến khắp mọi nơi trong đời sống hàng ngày."
      }
    ]
    ```

#### 3. `POST /api/scrape-quizlet`
- **Request Body:**
  ```json
  {
    "url": "https://quizlet.com/vn/..."
  }
  ```
- **Xử lý:**
  - Sử dụng `httpx` gửi GET request với browser-like User-Agent và header Accept.
  - Phân tích HTML trích xuất dữ liệu thẻ từ `__NEXT_DATA__` hoặc cấu trúc JSON-LD (`QuizletStudySet`).
  - Nếu thành công: Trả về danh sách `{ "title": "...", "terms": [{ "term": "...", "definition": "..." }] }`.
  - Nếu bị chặn Cloudflare: Trả về mã lỗi `403` hoặc `422` kèm thông điệp gợi ý người dùng chuyển sang tab "Dán text Quizlet".

---

## 4. Đặc Tả Chi Tiết Frontend (Vite + React)

### 4.1 Ngôn ngữ Thiết kế (Quizlet Look & Feel)
- **Bảng màu:**
  - Background: `#0a092d` (Dark Navy chủ đạo của Quizlet)
  - Card Surface: `#2e3856` (Navy xám cao cấp)
  - Card Hover/Border: `#3b4668` / `#4255ff` (Quizlet Accent Blue)
  - Text Primary: `#ffffff`
  - Text Secondary: `#939bb4`
  - Star Active: `#ffcd1f` (Quizlet Gold Star)
- **Typography:** Phông chữ không chân hiện đại (`Inter`, system-ui), phân cấp rõ ràng giữa tiêu đề thẻ, phiên âm và ví dụ.

### 4.2 Cấu trúc Giao diện

#### Header
- Logo phong cách Quizlet (icon tia chớp / chữ cách điệu "Quizlet + Jenny").
- Bộ chọn học phần (Set Selector dropdown).
- Nút "+ Thêm học phần" (mở Modal Import).
- Nút "Cài đặt" (Settings modal để cấu hình key/tốc độ đọc).

#### Thẻ Flashcard chính (Flashcard Viewer)
- Khung thẻ 3D lật mặt mượt mà (`perspective: 1000px`, `transform: rotateY(180deg)`).
- **Mặt trước:**
  - Từ vựng tiếng Anh (kích thước lớn, dễ đọc).
  - Phiên âm IPA chuẩn.
  - Nút biểu tượng Loa: Click phát ngay giọng đọc của Jenny.
  - Nút Ngôi sao: Đánh dấu từ cần chú ý.
- **Mặt sau:**
  - Nghĩa tiếng Việt.
  - Câu ví dụ tiếng Anh + dịch nghĩa.
  - Nút Loa: Phát âm câu ví dụ.
- **Thanh điều hướng dưới thẻ:**
  - Nút quay lại (`← Previous`) và Nút kế tiếp (`Next →`).
  - Hiển thị tiến trình: `Thẻ X / Tổng Y`.
  - Nút **Xáo trộn (Shuffle)**.
  - Nút **Tự động phát âm khi lật (Auto-play voice)**.
- **Phím tắt hỗ trợ:**
  - `Space`: Lật mặt thẻ.
  - `Mũi tên Trái` / `Mũi tên Phải`: Lùi / Tiến thẻ.
  - Phím `S` hoặc `A`: Nghe phát âm từ hiện tại.
  - Phím `X`: Gắn/bỏ gắn sao.

#### Danh sách từ vựng bên dưới (Terms in this set)
- Danh sách 2 cột:
  - Cột 1: Term + Phiên âm + Nút Loa Jenny phát âm.
  - Cột 2: Định nghĩa + Câu ví dụ + Nút thao tác (sửa/xóa).
- Bộ lọc từ có gắn sao.

#### Modal Import 3-trong-1
- **Tab 1: Nhập link Quizlet:** Nhập URL -> Backend tự động trích xuất.
- **Tab 2: Dán text Quizlet:** Khung textarea dán nội dung export của Quizlet (phân cách bằng Tab hoặc Dấu phẩy tuỳ chọn) -> chuyển thành thẻ tức thì.
- **Tab 3: AI Auto-Enrich:** Nhập danh sách từ tiếng Anh (mỗi dòng 1 từ) -> OpenCode Zen tự động tạo nghĩa, IPA và câu ví dụ.

---

## 5. Lưu Trữ & Quản Lý Dữ Liệu

- Dữ liệu các học phần được lưu trữ trong `localStorage` với cấu trúc:
  ```json
  [
    {
      "id": "set-1",
      "title": "50 Từ vựng Học thuật Hay Gặp",
      "createdAt": "2026-09-09T00:00:00Z",
      "cards": [
        {
          "id": "card-1",
          "term": "serendipity",
          "ipa": "/ˌser.ənˈdɪp.ə.ti/",
          "definition": "sự may mắn tình cờ phát hiện ra điều thú vị",
          "example": "Finding this café was pure serendipity.",
          "example_vi": "Tìm thấy quán cà phê này đúng là một sự may mắn tình cờ.",
          "isStarred": false
        }
      ]
    }
  ]
  ```
- Nút "Xuất dữ liệu JSON" và "Nhập dữ liệu JSON" để backup/restore.

---

## 6. Kế Hoạch Kiểm Thử & Nghiệm Thu (Verification Plan)

1. **Kiểm tra TTS Jenny**:
   - Gọi API `/api/tts` với từ tiếng Anh, xác nhận file `.wav` được tạo với giọng Jenny mượt mà và file cache được ghi nhận.
   - Bấm nghe lại cùng một từ, xác nhận độ trễ < 10ms do đọc trực tiếp từ cache.
2. **Kiểm tra OpenCode Zen**:
   - Gọi `/api/ai/enrich` với từ vựng, xác nhận trả về JSON hợp lệ gồm nghĩa, IPA và câu ví dụ.
3. **Kiểm tra Import Quizlet**:
   - Thử dán text export của Quizlet -> tạo thành công bộ thẻ.
   - Thử nhập URL Quizlet -> kiểm tra tính năng trích xuất.
4. **Kiểm tra Giao diện & Phím tắt**:
   - Lật thẻ 3D bằng phím `Space` và click chuột.
   - Chuyển thẻ bằng phím mũi tên `←` / `→`.
   - Nghe giọng Jenny phát âm chuẩn và rõ ràng.
