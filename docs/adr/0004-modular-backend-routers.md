# Module Hóa 100% Backend Routers trong FastAPI

Chuyển đổi toàn bộ các route handlers còn sót lại trong `backend/main.py` sang các router module chuyên biệt trong `backend/routes/`.

## Status

Accepted

## Context

Ban đầu, một số route (Auth, Sync, Schedule, Report, Feedback) đã được tách sang `backend/routes/`. Tuy nhiên, các route cốt lõi khác gồm TTS (`/api/tts`, `/api/tts/prefetch`), AI enrich/suggest (`/api/ai/*`), Quizlet scraper, Phonetics và Google Sheet importer vẫn nằm trực tiếp trong `backend/main.py`, khiến file này dài hơn 640 dòng và phân tán logic endpoint.

## Decision

1. **Tạo 3 Router chuyên biệt**:
   - `backend/routes/tts_routes.py`: Endpoint TTS phát âm thanh và prefetch ngầm vào disk cache.
   - `backend/routes/ai_routes.py`: Endpoint AI tra từ, đề xuất định nghĩa và sinh câu ví dụ.
   - `backend/routes/import_routes.py`: Endpoint cào dữ liệu Quizlet, tra phiên âm IPA hàng loạt và import Google Sheet.
2. **Thu gọn `backend/main.py`**:
   - Import và đăng ký các router qua `app.include_router()`.
   - Giảm kích thước `main.py` từ 645 dòng xuống còn 344 dòng (-301 dòng).
   - Re-export `tts_service` và `ai_service` để bảo đảm 100% tương thích ngược với các file test cũ (`from main import tts_service`).
3. **Giữ nguyên Middleware & SPA fallback**: Toàn bộ middleware CORS, request size limit, rate limiter và static SPA fallback tại `/home` được bảo toàn nguyên vẹn.

## Consequences

- Cấu trúc backend đạt 100% nhất quán theo chuẩn Modular Routers của FastAPI.
- 164/164 test cases backend pass hoàn hảo mà không có bất kỳ regression nào.
