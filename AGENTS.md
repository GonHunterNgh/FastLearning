# AGENTS.md — Quizlet Azure TTS Project Guide & Architectural Rules

> **Single Source of Truth cho AI Agents & Lập trình viên vào làm việc trên repository này.**
> Đọc kỹ file này trước khi sửa đổi bất kỳ đoạn code nào. Tuân thủ nghiêm ngặt các quy tắc CẤM / ĐÚNG.

---

## 1. Project Overview & Tech Stack
- **Mục tiêu**: Ứng dụng học từ vựng tiếng Anh giao diện chuẩn 100% Quizlet, tích hợp Azure Speech TTS phát âm chuẩn native và OpenCode Zen AI tự động sinh định nghĩa + ví dụ.
- **Backend**: Python 3.12+ / FastAPI / Uvicorn / `urllib` (scraper) / `httpx` (TTS REST client).
- **Frontend**: React 18 / Vite / Vanilla CSS (Dark mode Quizlet tokens: `#0a092d`, `#2e3856`, `#4255ff`).
- **Cache**: Local disk cache (`cache/audio/<md5>.mp3`) + Frontend in-memory Blob URL cache.

---

## 2. Tránh Vết Xe Đổ (Architectural Anti-Patterns)

### 2.1. Cào dữ liệu Quizlet & Vượt Cloudflare Bot Protection
- **Bối cảnh & Triệu chứng**: Quizlet dùng Cloudflare TLS JA3/JA4 fingerprinting. Dùng `httpx`, `requests`, `axios`, hoặc Playwright headless Chromium đều bị chặn lỗi `403 Forbidden` hoặc màn hình Turnstile Challenge.
- **CẤM**: 
  - KHÔNG dùng `httpx.get()` hoặc Playwright để scrape Quizlet URL.
  - KHÔNG query DOM selector `.SetPageTerms-terms` vì trang dùng Next.js hydration rỗng trong HTML tĩnh.
- **ĐÚNG**: 
  - Dùng standard library `urllib.request.Request` với Header User-Agent của Quizlet Mobile iOS App:
    `Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Quizlet/8.28`
  - Thực thi trong async context qua `asyncio.to_thread(urllib.request.urlopen, req)`.
  - Parse thẻ `<script id="__NEXT_DATA__">` và trích xuất `pageProps.dehydratedReduxStateKey.studyModesCommon.studiableData.studiableItems`.
- **Lệnh kiểm chứng**: `pytest backend/tests/test_scraper.py`

---

### 2.2. Xử lý âm thanh Azure TTS & Ký hiệu Loại từ (POS)
- **Bối cảnh & Triệu chứng**: Người học thường nhập từ kèm loại từ như `abandon (v)`, `acquisition (n)`. Nếu gửi nguyên chuỗi này lên Azure TTS, giọng đọc sẽ đọc to *"abandon open parenthesis v close parenthesis"*, gây ức chế cho người học.
- **CẤM**: KHÔNG gửi text thô từ card lên `/api/tts` mà không làm sạch.
- **ĐÚNG**: BẮT BUỘC gọi `cleanTextForTTS(text)` trong `frontend/src/services/termParser.js` để bóc tách toàn bộ tag `(n)`, `(v)`, `(adj)`, `(adv)` và dấu ngoặc trước khi gọi API audio.
- **Lệnh kiểm chứng**: `pytest backend/tests/test_tts.py`

---

### 2.3. Danh sách Giọng đọc Tiếng Anh (Voice Selection)
- **Bối cảnh**: Azure TTS có hàng chục giọng đọc, nhưng đa số giọng cũ nghe đều đều như robot. Người dùng yêu cầu chọn lọc 4 giọng đọc xuất sắc nhất để học tiếng Anh dễ nghe nhất.
- **CẤM**: Không hiển thị dropdown dài hàng chục giọng tiếng khác hoặc giọng robot chất lượng thấp.
- **ĐÚNG**: Cố định 4 giọng đọc chất lượng cao:
  1. `en-US-Nova:DragonHDLatestNeural` (US Nữ - DragonHD cao cấp, ngữ điệu tự nhiên)
  2. `en-US-ChristopherNeural` (US Nam - Trầm ấm, phát âm cực rõ)
  3. `en-GB-SoniaNeural` (UK Nữ - Chuẩn Received Pronunciation, thanh lịch)
  4. `en-GB-RyanNeural` (UK Nam - Rõ từng âm tiết)

---

### 2.4. Phân cấp hiển thị Thẻ từ vựng (Card Typography)
- **Bối cảnh**: Thẻ học từ vựng thường chứa: Từ chính + Loại từ + Câu ví dụ/Ngữ cảnh. Nếu hiển thị dồn vào một khối text sẽ rất khó học.
- **CẤM**: Không để text của thẻ tự động nối thành 1 dòng; Không chèn ký tự `->` trực tiếp trong mã nguồn JSX (gây crash compiler esbuild).
- **ĐÚNG**: 
  - Dùng `parseCardContent(text)` trong `termParser.js`.
  - Từ chính (Headword) hiển thị to nổi bật ở giữa.
  - Loại từ (POS) hiển thị thành badge nhỏ (pill style) bên dưới hoặc cạnh từ chính.
  - Câu ví dụ / ngữ cảnh hiển thị font nhỏ hơn, màu phụ `#939bb4`, tự động xuống dòng (`white-space: pre-line`).
  - Dùng mũi tên unicode `→` hoặc `&gt;` trong JSX.

---

### 2.5. Cơ chế Two-Tier Audio Cache
- **Bối cảnh**: Azure TTS tính phí theo ký tự và có độ trễ mạng khi phát lại từ vừa học.
- **CẤM**: Không gọi lại API TTS nếu từ đó đã được phát trong phiên học hoặc đã có trong cache disk.
- **ĐÚNG**:
  - Tier 1 (Client): `Map<cacheKey, blobUrl>` trong `frontend/src/services/storage.js` cho phép replay tức thì (0ms).
  - Tier 2 (Server): `cache/audio/<md5(voice:rate:text)>.mp3` trên server. Nếu file đã tồn tại, trả về ngay `FileResponse` với MIME `audio/mpeg` không gọi Azure Speech API.

---

## 3. Lệnh vận hành & Kiểm thử (Verification Commands)

| Tác vụ | Lệnh thực thi |
|---|---|
| Chạy toàn bộ hệ thống | `./run.sh` |
| Chạy unit test Backend | `backend/venv/bin/pytest backend/tests -v` |
| Kiểm thử Scraper Quizlet | `backend/venv/bin/pytest backend/tests/test_scraper.py -v` |
| Kiểm thử TTS & Cache | `backend/venv/bin/pytest backend/tests/test_tts.py -v` |
| Kiểm thử UI Playwright | `backend/venv/bin/python backend/tests/test_ui_playwright.py` |
| Build kiểm tra Frontend | `npm run build --prefix frontend` |
