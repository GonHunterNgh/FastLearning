# QuizFast

Ứng dụng học từ vựng tiếng Anh theo kiến trúc **Folder-First**, hỗ trợ phát âm tự nhiên (Kokoro-82M), 5 chế độ học tương tác, từ điển tích hợp và tiện ích mở rộng trình duyệt (Chrome/Edge Extension).

## Tính năng chính
- **Tổ chức Folder-First:** Nhóm bộ từ theo thư mục, sao chép từ thư viện cộng đồng, đồng bộ đám mây và lưu trữ offline (IndexedDB + PWA).
- **5 chế độ học:** Thẻ ghi nhớ (Flashcard), Trắc nghiệm (Quiz), Ghép thẻ (Match), Chính tả (Spelling), và Luyện nói (Shadowing) kèm lịch ôn tập SRS.
- **Phát âm độ trễ thấp:** Server-side Kokoro-82M TTS + bộ nhớ đệm MP3 vĩnh viễn + phát lại tức thì từ cache cục bộ trên trình duyệt.
- **Từ điển & Tiện ích trình duyệt:** Tra cứu nghĩa, phiên âm IPA, loại từ (POS), ví dụ; extension hỗ trợ tra nhanh và nhập bộ từ trực tiếp vào thư mục.
- **Cộng đồng:** Trang báo lỗi & góp ý công khai, tuân thủ quy định pháp lý Việt Nam.

## Kiến trúc tổng quan
- **Backend (`backend/`):** Python 3.12+, FastAPI, SQLAlchemy (SQLite local / PostgreSQL production), Uvicorn.
- **Frontend (`frontend/`):** React 18, Vite 8, Vanilla CSS (Light/Dark theme tokens), PWA.
- **Extension (`extension/`):** Manifest V3 browser extension (Folder-First picker, audio playback, import bridge).
- **Shared & Deploy (`shared/`, `deploy/`):** Tiện ích dùng chung và script triển khai mẫu.

Xem chi tiết kiến trúc tại [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) và các quyết định thiết kế tại [docs/adr/](./docs/adr/).

## Chạy nhanh trên máy cục bộ (Local Development)

### 1. Backend
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # cấu hình biến môi trường cục bộ
uvicorn main:app --reload --port 8000
```

### 2. Frontend *(mở terminal mới ở thư mục gốc repo)*
```bash
cd frontend
npm install
npm run dev
```

### 3. Kiểm thử *(từ thư mục gốc repo)*
```bash
# Backend unit tests
backend/venv/bin/pytest backend/tests -q

# Frontend unit tests & build
cd frontend && npm test && npm run build
```

## Đóng góp & Ghi nhận nguồn
- Hướng dẫn quy ước cho cộng tác viên / AI agent: [AGENTS.md](./AGENTS.md)
- Ghi nhận nguồn âm thanh IPA: [frontend/public/audio/ipa/ATTRIBUTION.md](./frontend/public/audio/ipa/ATTRIBUTION.md)
- Tài liệu Extension: [extension/README.md](./extension/README.md)
