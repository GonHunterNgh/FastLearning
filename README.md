---
title: QuizFast Spaced Repetition
emoji: ⚡
colorFrom: indigo
colorTo: blue
sdk: docker
app_port: 7860
---

# 🚀 QuizFast — Flashcards with Azure Speech TTS, AI & Spaced Repetition

> **Ứng dụng học từ vựng tiếng Anh hiện đại với trải nghiệm chuẩn Quizlet Dark/Light Mode, phát âm chuẩn bản xứ cùng Microsoft Azure Speech TTS, thuật toán IPU Spaced Repetition và hệ thống xác thực nội bộ.**
>
> 🧭 **Bản đồ phân rã Module & Bắt bệnh Logic**: Xem chi tiết tại [`MODULES.md`](./MODULES.md)  
> 🛡️ **Kho Prompt Review Code Mù (Blind Code Review)**: Xem chi tiết tại [`module.md`](./module.md)  
> 📖 **Kiến trúc & Tiêu chuẩn hệ thống**: Xem chi tiết tại [`ARCHITECTURE.md`](./ARCHITECTURE.md) và [`AGENTS.md`](./AGENTS.md)

![FastLearning Preview](https://img.shields.io/badge/Status-Production%20Ready-success?style=for-the-badge)
![React 18](https://img.shields.io/badge/React-18-blue?style=for-the-badge&logo=react)
![FastAPI](https://img.shields.io/badge/FastAPI-Python_3.12+-teal?style=for-the-badge&logo=fastapi)
![Azure Speech](https://img.shields.io/badge/Azure-Speech_TTS-0078D4?style=for-the-badge&logo=microsoft-azure)

---

## 🌟 Điểm Nổi Bật (Key Features)

- 🎴 **Giao diện Flashcard 3D chuẩn Quizlet Dark Mode**: Hiệu ứng lật thẻ 3D mượt mà, hỗ trợ chế độ xem mặt thẻ linh hoạt (Thuận: Từ → Nghĩa, Đảo: Nghĩa → Từ, Ngẫu nhiên).
- 🎙️ **Phát âm chuẩn Native với Microsoft Azure Cognitive Services**:
  - Chọn lọc 4 giọng đọc chất lượng cao hàng đầu:
    - 🇺🇸 `en-US-Nova:DragonHDLatestNeural` (US Nữ - DragonHD ngữ điệu siêu tự nhiên)
    - 🇺🇸 `en-US-ChristopherNeural` (US Nam - Trầm ấm, tròn vành rõ chữ)
    - 🇬🇧 `en-GB-SoniaNeural` (UK Nữ - Received Pronunciation chuẩn mực)
    - 🇬🇧 `en-GB-RyanNeural` (UK Nam - Phát âm rõ ràng từng âm tiết)
  - Tùy chỉnh tốc độ đọc (0.7x - 1.2x) và tự động phát âm khi lật thẻ.
- ⚡ **Two-Tier Audio Cache & Cửa sổ trượt tải trước (Sliding Window Prefetch)**:
  - **Tier 1 (Client)**: Lưu Blob URL trong bộ nhớ RAM trình duyệt, phát lại tức thì 0ms.
  - **Tier 2 (Server)**: Lưu cache file `.mp3` tại ổ cứng server theo mã băm MD5, tự động dọn dẹp cache sau 15 ngày.
  - **Sliding Window Prefetch**: Tải trước âm thanh theo cụm 10 từ và Chế độ thử giọng 3 từ (Voice Trial Mode), giúp tiết kiệm tối đa quota Azure Speech API.
- 🔤 **Tra cứu phiên âm IPA tức thì (On-Demand IPA Phonetics)**:
  - Tự động sinh ký hiệu phiên âm quốc tế IPA chuẩn xác cho từ vựng.
  - Tùy chọn sinh IPA khi nhập từ hoặc bấm nút tạo IPA trực tiếp trên từng thẻ.
- 📥 **Bộ công cụ nhập liệu 3-trong-1 (3-in-1 Import Modal)**:
  - **Cào trực tiếp từ link Quizlet**: Vượt qua rào cản Cloudflare bằng kỹ thuật giả lập iOS User-Agent.
  - **Nhập từ vựng dạng văn bản thô**: Tự động phân tách bằng dấu Tab, Phẩy hoặc Xuống dòng.
  - **Tự động làm giàu bằng AI**: Dùng OpenCode Zen tự động sinh nghĩa tiếng Việt, loại từ và câu ví dụ ngữ cảnh.
- 📝 **Chế độ Học (Learn Mode) & Kiểm tra (Test Mode)**:
  - Học lướt nhanh toàn bộ thẻ với phím tắt trực quan (`Space`, `←`, `→`, `S`, `X`).
  - Kiểm tra đánh giá "Đã thuộc" / "Chưa thuộc", thanh tiến trình % trực quan, phát âm câu ví dụ ngữ cảnh và tổng kết điểm số kèm chức năng học lại từ chưa thuộc.

---

## 🏗️ Kiến Trúc Hệ Thống (Architecture)

```mermaid
graph TD
    A[Frontend: React 18 + Vite] -->|Fetch / Stream Audio| B[Backend: FastAPI]
    B -->|Bypass Cloudflare via iOS User-Agent| C[Quizlet Web Service]
    B -->|SSML Payload| D[Azure Cognitive Speech API]
    B -->|OpenAI Compatible REST| E[OpenCode Zen LLM]
    B -->|Check / Save| F[(Disk Audio Cache: MD5.mp3)]
    A -->|RAM Session Cache| G[(Client Blob URL Cache)]
```

---

## 🚀 Cài Đặt & Chạy Ứng Dụng (Quickstart)

### 1. Yêu cầu môi trường
- **Python 3.12+**
- **Node.js 18+** & **npm**

### 2. Khởi động 1 chạm với `run.sh`
Hệ thống đã chuẩn bị sẵn script tự động hóa toàn bộ việc cài đặt virtualenv, dependencies và khởi chạy đồng thời Backend + Frontend:

```bash
chmod +x run.sh
./run.sh
```

- **Frontend**: [http://localhost:5173](http://localhost:5173)
- **Backend API Docs**: [http://localhost:8000/docs](http://localhost:8000/docs)

### 3. Cấu hình biến môi trường (`backend/.env`)
Tạo file `backend/.env` (tham khảo `backend/config.py`):

```env
SPEECH_KEY=your_azure_speech_api_key
SPEECH_REGION=southeastasia
SPEECH_VOICE=en-GB-SoniaNeural
OPENCODE_ZEN_BASE_URL=https://opencode.ai/zen/v1
OPENCODE_API_KEY=your_opencode_key
```

---

## 🧪 Kiểm Thử (Testing & Quality Gates)

```bash
# Kiểm tra unit test backend (TTS, Scraper, Cache, Phonetics)
backend/venv/bin/pytest backend/tests -v

# Kiểm tra build frontend
npm run build --prefix frontend
```

---

## ⌨️ Bảng Phím Tắt (Keyboard Shortcuts)

| Phím tắt | Thao tác |
|---|---|
| `Space` | Lật mặt thẻ (Flip card) |
| `←` / `→` | Chuyển từ vựng Trước / Sau |
| `S` | Phát âm thanh từ vựng hiện tại (Play Audio) |
| `X` | Đánh dấu sao từ vựng quan trọng |
| `1` | Đánh giá "Chưa thuộc" (trong Chế độ Kiểm tra) |
| `2` | Đánh giá "Đã thuộc" (trong Chế độ Kiểm tra) |

---

## 📄 Bản Quyền (License)
Phát triển bởi **NguyenThoai** (24110342@student.hcmute.edu.vn). Mã nguồn mở phục vụ mục đích học tập và nghiên cứu.
