# ARCHITECTURE.md — System Architecture & Design

> Tài liệu mô tả kiến trúc kỹ thuật của hệ thống Quizlet Clone tích hợp Azure TTS & OpenCode Zen AI.

---

## 1. High-Level Architecture Diagram

```mermaid
graph TD
    User([Người dùng]) -->|Tương tác Web| Frontend[React 18 + Vite Frontend]
    
    subgraph Frontend Layer
        CardsView[FlashcardViewer: 3D Flip, Hotkeys]
        TermParser[termParser.js: POS Detection, Sanitizer]
        BlobCache[Frontend Blob URL Cache: Map]
        LocalStore[LocalStorage: Sets & Settings]
    end
    
    Frontend -->|HTTP /api| Backend[FastAPI Backend :8000]
    
    subgraph Backend Services
        TTSService[tts_service.py: SSML Builder]
        Scraper[quizlet_scraper.py: Mobile urllib Scraper]
        AIService[ai_service.py: OpenCode Zen Client]
        DiskCache[(Disk Cache: cache/audio/*.mp3)]
    end
    
    TTSService -->|MD5 Cache Check| DiskCache
    TTSService -->|Miss: REST API| AzureTTS[Azure Speech Cognitive Services]
    AIService -->|Enrichment Prompt| OpenCodeZen[OpenCode Zen LLM API]
    Scraper -->|iOS User-Agent| QuizletWeb[Quizlet.com Public Sets]
```

---

## 2. The 2-Key Architecture

Dự án vận hành với 2 API Keys cấu hình trong `backend/.env`:
1. **Azure Speech Service Key (`AZURE_SPEECH_KEY`)**:
   - Region: `southeastasia` (hoặc cấu hình tùy chọn)
   - Chức năng: Chuyển đổi văn bản thành giọng đọc (TTS) chuẩn phát thanh thông qua SSML.
   - Hỗ trợ giọng đọc Neural thế hệ mới (`DragonHDLatestNeural`, `ChristopherNeural`, `SoniaNeural`, `RyanNeural`).
2. **OpenCode Zen API Key (`OPENCODE_ZEN_API_KEY`)**:
   - Endpoint: `https://opencode.ai/zen/v1` (OpenAI-compatible)
   - Chức năng: Tự động tra cứu nghĩa tiếng Việt, phiên âm IPA, loại từ (POS), và câu ví dụ ngữ cảnh cho danh sách từ vựng thô do người dùng paste vào.

---

## 3. Backend Endpoints & Components

| Endpoint | Method | Input | Output | Mô tả |
|---|---|---|---|---|
| `/api/tts` | POST | `{ text, voice, rate }` | `audio/mpeg` (Binary stream) | Tạo hoặc lấy audio từ cache theo MD5 hash |
| `/api/voices` | GET | - | JSON | Danh sách 4 giọng đọc chuẩn được khuyến nghị |
| `/api/scrape-quizlet` | POST | `{ url }` | `{ title, terms: [{term, definition}] }` | Scrape set học công khai từ Quizlet URL |
| `/api/ai/enrich` | POST | `{ words: string[] }` | `{ terms: [...] }` | Làm giàu danh sách từ vựng bằng OpenCode Zen |
| `/api/config` | GET | - | `{ azure_configured, ai_configured }` | Trạng thái cấu hình API keys |

---

## 4. Two-Tier Audio Caching Layer

Để đảm bảo phát lại âm thanh tức thì (0ms) và tiết kiệm 100% chi phí gọi lại API cho các từ đã nghe:
1. **Client Tier (In-Memory Blob URL)**:
   - File: `frontend/src/services/storage.js`
   - Khi nhận audio binary từ server, frontend tạo `URL.createObjectURL(blob)` và lưu vào `Map<string, string>`.
   - Lần bấm tiếp theo của từ đó trong cùng session sẽ phát ngay lập tức từ RAM.
2. **Server Tier (Local Disk Cache)**:
   - File: `backend/services/tts_service.py`
   - Key: `md5(voice + ":" + rate + ":" + text.strip())`
   - Đường dẫn: `cache/audio/<key>.mp3`.
   - Nếu file tồn tại trên ổ cứng, trả về trực tiếp qua FastAPI `FileResponse` mà không gửi bất kỳ HTTP request nào đến Azure.

---

## 5. Directory Layout

```
/Users/nguyenthoai/opencode/test/
├── AGENTS.md                  # Hướng dẫn quy tắc cho AI Agents & lập trình viên
├── ARCHITECTURE.md            # Tài liệu kiến trúc hệ thống
├── CONVENTIONS.md             # Quy ước code, CSS tokens, và lệnh chạy
├── DECISIONS.md               # Nhật ký các quyết định kỹ thuật (ADR)
├── LESSONS.md                 # Nhật ký bài học & vết xe đổ cần tránh
├── ROADMAP.md                 # Kế hoạch phát triển & trạng thái tính năng
├── run.sh                     # Script khởi động 1 lệnh toàn bộ dự án
├── backend/
│   ├── main.py                # FastAPI entry point & routers
│   ├── config.py              # Environment configuration & defaults
│   ├── services/
│   │   ├── tts_service.py     # Azure TTS client & disk cache manager
│   │   ├── ai_service.py      # OpenCode Zen vocabulary enricher
│   │   └── quizlet_scraper.py # Quizlet crawler (Mobile iOS headers)
│   └── tests/
│       ├── test_tts.py
│       ├── test_scraper.py
│       └── test_ui_playwright.py
├── frontend/
│   ├── src/
│   │   ├── components/        # Header, FlashcardViewer, TermsList, Modals...
│   │   ├── services/
│   │   │   ├── api.js         # Backend client & audio streaming
│   │   │   ├── storage.js     # LocalStorage & Audio Blob caching
│   │   │   └── termParser.js  # Smart POS detector, text sanitizer
│   │   ├── index.css          # Design system chuẩn Quizlet Dark theme
│   │   └── App.jsx            # Main app container & routing logic
└── cache/
    └── audio/                 # Local MP3 disk cache
```
