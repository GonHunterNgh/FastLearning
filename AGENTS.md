# AGENTS.md — QuizFast Project Guide & Architectural Rules (Slim Canonical)

> **Single Source of Truth cho AI Agents & Lập trình viên trên repository này.**
> **Giới hạn dung lượng:** Giữ file này **< 20 KB** (dưới ngưỡng cắt 24 KB của Antigravity Desktop). Mọi lịch sử lỗi chi tiết, post-mortem và bối cảnh dài BẮT BUỘC ghi vào [LESSONS.md](./LESSONS.md) thay vì phình to file này.

---

## 1. Project Overview & Tech Stack
- **Mục tiêu**: Ứng dụng học từ vựng tiếng Anh kiến trúc **Folder-First**, phát âm đa tầng (**Server-side Kokoro-82M VPS** + Pre-gen nền + **Nginx `X-Accel-Redirect` Zero-CPU**, tùy chọn Kokoro On-Device Offline, Azure Speech fallback), 5 chế độ học (`Thẻ ghi nhớ`, `Trắc nghiệm`, `Ghép thẻ`, `Chính tả`, `Luyện nói Shadowing`), Từ điển tích hợp và trang **Lỗi & Góp ý cộng đồng**.
- **Backend**: Python 3.12+ / FastAPI / Uvicorn / SQLAlchemy (SQLite local, PostgreSQL prod) / `httpx` / `playwright` (Chromium anti-bot fallback).
- **Frontend**: React 18 / Vite 8 / Vanilla CSS (Light mặc định + Dark tokens qua CSS variables).
- **Audio & Cache**: Kokoro-82M VPS (`127.0.0.1:8880`) + Local disk cache (`cache/audio/<md5>.mp3`, giữ vĩnh viễn) + Kokoro ONNX Web Worker Offline + IndexedDB (`localAudioStorage.js`, LRU) + Frontend in-memory Blob cache (LRU 60).

---

## 2. Quy Tắc Bắt Buộc Tra Cứu `LESSONS.md` Theo Khu Vực (Index-First Rule)
**CẤM** sửa code hoặc fix bug ở bất kỳ module quan trọng nào khi chưa kiểm tra bài học cũ của đúng khu vực đó; **CẤM** đọc toàn bộ `LESSONS.md` (rất lớn, tốn context).

**Quy trình 3 bước bắt buộc:**
1. **Trước khi sửa khu vực A:** Đọc bảng **Mục lục Tra cứu Nhanh theo Khu vực (Topic Index)** ở đầu [LESSONS.md](./LESSONS.md) và chạy đúng lệnh `grep` lọc theo khu vực A (`Audio/TTS`, `Backend/Auth`, `Frontend/Mobile`, `Storage/Sync`, `Extension`, `Ops/CI`) để chỉ đọc các lỗi thuộc khu vực A.
2. **Trong lúc sửa:** Tuyệt đối không lặp lại nguyên nhân đã ghi nhận; giữ nguyên các hợp đồng test bảo vệ (`test_*.py`, `frontend/tests/*.test.js`).
3. **Sau khi fix root-cause:** Ghi ngay **1 dòng ngắn gọn** vào [LESSONS.md](./LESSONS.md) đúng chuẩn:
   `- [YYYY-MM-DD] [Khu vực/Module] Nguyên nhân gốc -> Cách sửa & quy tắc phòng ngừa`

---

## 2.5. Quy Chuẩn Thực Thi Bắt Buộc (Superpowers + Ponytail + agy-fast + RTK)
- **Superpowers (1% Auto-Use & TDD Iron Law):** Khi plugin có sẵn, trước khi thiết kế, debug, viết/sửa code hoặc báo hoàn thành, bắt buộc đọc `SKILL.md` tương ứng (`brainstorming`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`). Mọi bugfix/tính năng phải đi đúng chu trình **RED (viết test fail & chạy thấy đỏ) → GREEN (sửa tối thiểu để xanh) → REFACTOR → VERIFY (chạy lệnh kiểm thử thật trước khi khẳng định xong)** (nếu môi trường không có plugin, áp dụng thủ công đúng chu trình RED→GREEN→VERIFY này).
- **Ponytail 7 bậc (luôn bật `full`):** Kiểm tra lần lượt (1) YAGNI → (2) Có sẵn trong codebase → (3) Stdlib → (4) Native → (5) Dep sẵn có → (6) 1 dòng → (7) Code tối thiểu. Ưu tiên **xóa code chết & gom dùng chung** (không lặp bảng/hàm ở nhiều file) và không đẻ abstraction thừa.
- **Tối ưu tốc độ & token (`agy-fast` + `RTK`):** Dùng `quick_outline` (và `batch_search`/`apply_edits`/`run_checks` khi MCP mount đủ) trước khi đọc file lớn/nhiều file; tận dụng hook `RTK` tự nén output shell và gộp các lệnh độc lập vào 1 lượt (chỉ dùng `rtk bypass <cmd>` khi output bị cắt mất thông tin lỗi).

---

## 3. Quy Tắc Kiến Trúc Cốt Lõi (Invariant Rules — CẤM / ĐÚNG)

### 3.1. Cào Dữ Liệu Quizlet (Cloudflare / PerimeterX)
- **CẤM:** Query DOM tĩnh `.SetPageTerms-terms` hoặc chỉ dựa vào `urllib`.
- **ĐÚNG:** Thử nhanh `urllib`, tự động fallback sang Playwright Chromium headless (`--disable-blink-features=AutomationControlled`, `--no-sandbox`) và trích xuất JSON từ `<script id="__NEXT_DATA__">`.

### 3.2. Âm Thanh Đa Tầng, Làm Sạch POS & Cache Vĩnh Viễn
- **CẤM:** Gửi text thô chứa `(n)`, `(v)`, `(adj)` lên TTS; dùng regex POS khác nhau giữa cache key và SSML; thêm vòng dọn TTL xóa `cache/audio/`; gọi Azure khi đã có cache hoặc Server Kokoro đang chạy.
- **ĐÚNG:**
  - Giọng ưu tiên (US-first): `af_bella` (Mỹ mặc định), `af_heart` (Mỹ hạng A), `bf_emma` (Anh); sắc thái `articulate` (`0.92x`), `natural` (`1.0x`), `energetic` (`1.05x`); Azure (`en-US-JennyNeural` / `en-GB-SoniaNeural`) chỉ là fallback/BYOK.
  - Mọi đường phát/prefetch/SSML đi qua cùng helper `cleanTextForTTS()` / `clean_text_for_tts()`.
  - BYOK custom `speech_key` gắn hậu tố `key_hash` (12 ký tự sha256); ghi đĩa bắt buộc dùng `atomic_write_bytes` (`.tmp` → `os.replace`); quota 45 từ/phút (user), 10 từ/phút (guest), admin miễn trừ.

### 3.3. UI, Typography, Mobile Responsive & Event Safety
- **CẤM:** Hardcode `#ffffff` cho chữ nội dung (dùng `var(--text-primary)`); viết `->` trực tiếp trong JSX (dùng `→`); dùng `120vw` khi vuốt thẻ mobile; đổi `touch-action: pan-y` thành `none` trên `.card-perspective-box`; quên chặn event propagation trên nút con trong flashcard; đặt `overflow: hidden` kèm `line-height <= 1.25` làm cụt dấu tiếng Việt; dùng `backdrop-filter: blur(...)` trên mặt thẻ 3D mobile; truy cập biến `const`/`let` trước khi khai báo trong React (lỗi TDZ); nhét icon kẹp cùng chữ vào tab/nút chính có chữ.
- **ĐÚNG:**
  - Dùng `parseCardContent(text)` tách Headword / badge POS / câu ví dụ (`white-space: pre-line`).
  - Luôn kiểm tra cả **Mobile (`<= 768px`)** (1 cột, `env(safe-area-inset-top/bottom)`, nút không ngắt dòng cụt `white-space: nowrap`) và **Desktop (`> 768px`)**.
  - Nút con trong flashcard luôn chặn cả chuột & cảm ứng: `onClick={(e) => { e.stopPropagation(); ... }}` + `onTouchStart={(e) => e.stopPropagation()}`.
  - Form tạo thẻ theo **Ponytail Auto-Expanding Pattern**: khởi tạo 1 thẻ trống duy nhất, tự thêm thẻ khi thẻ cuối có dữ liệu, lọc thẻ rỗng khi submit.
  - Modal overlay `z-index: 1200` (cao hơn bottom tab bar); ưu tiên 1 dòng CSS toàn cục thay vì sửa hàng loạt JSX.

### 3.4. SRS, Thư Mục & Xóa An Toàn
- **CẤM:** Chặn người học khi bấm học tự do (`Thẻ ghi nhớ`); phạt hạ cấp SRS khi bấm "Chưa thuộc"; chạy confetti quá 1s (`ticks: 60, particleCount: 80`); xóa cascade bộ từ khi xóa thư mục mà không cho di chuyển/hoàn tác.
- **ĐÚNG:** Bấm "Chưa thuộc" chèn lại thẻ sau 2–10 vị trí trong phiên; tách riêng chế độ ôn từ đến hạn (`dueCount`) với học tự do; hỗ trợ chọn bộ từ linh hoạt trong mini-game và bảo toàn tính toàn vẹn thư mục.

### 3.5. Bảo Mật Backend & UTC Timestamp
- **CẤM:** Fetch URL ngoài allowlist Google Sheets (`docs.google.com`, `sheets.googleapis.com`); để JWT còn hiệu lực sau logout; cho Admin tự xóa/hạ quyền/thu hồi chính mình; trả `datetime.isoformat()` không có `'Z'` cho timestamp UTC (gây lệch +7h trên trình duyệt VN).
- **ĐÚNG:** Luôn kiểm tra `is_token_revoked(token, db=db)`, chặn admin self-lockout (`user_id != current_user.id` → 400), sanitize input/output, và không lộ `context_info`/`user_agent`/`email` trên API cộng đồng.

### 3.6. Kiểm Thử Kinh Tế & Vệ Sinh Script
- **CẤM:** Chạy full suite cho thay đổi hẹp 1 module; để lại script test tạm (`verify_*.py`, `artifacts/`) trong repo; viết test Playwright dựa vào bấm login thủ công lặp lại.
- **ĐÚNG:**
  - Phân loại diff: **Class A** (1 module) → test đúng file chạm + build/lint; **Class B** (shared logic) → thêm direct dependents; **Class C** (config/dep/migration) → full suite 1 lần cuối.
  - Playwright auth: inject `quizfast_user_v1` + `quizfast_token_v1` vào `localStorage` rồi reload (hoặc dùng token thật từ `/api/auth/login` khi test API có auth).

---

## 4. Quy Trình Nhánh Git & Watchdog Chờ 2 Bot Review (PR Review Watchdog Gate)
- **CẤM:** Commit/push hoặc merge trực tiếp vào `main` / `develop` khi chưa mở PR và chưa qua review sạch; để tồn đọng nhánh cũ đã merge.
- **ĐÚNG:**
  1. Tạo nhánh tính năng từ `develop` (`feat/...`, `fix/...`, `docs/...`), push và mở PR vào `develop` (`gh pr create --base develop`). Chỉ đẩy lên `main` khi User xác nhận đã test OK trên `develop`.
  2. Ngay sau khi mở PR, **comment tag đủ 2 bot** để kích hoạt review:
     ```
     @coderabbitai review
     @gon-review-bot review
     ```
  3. **Watchdog chờ bot review (5 phút/nhịp, tối đa 10 phút) & Vòng lặp tự động mở lại PR mới:** Sau khi mở PR và tag bot (`gon-review-bot` tự kích hoạt khi mở PR mới), đặt timer watchdog `schedule(DurationSeconds=300, TimerCondition='any')` (**5 phút/nhịp**, tối đa **2 nhịp = 10 phút**) và kiểm tra bằng `gh pr view <PR_NUMBER> --json reviews,comments` cùng `gh api repos/<owner>/<repo>/pulls/<PR_NUMBER>/comments`.
     - **Chỉ cần 1 bot review xong là đủ tiến hành** (khi `coderabbitai[bot]` bị rate-limit hoặc phản hồi chậm thì chỉ cần `gon-review-bot[bot]` trả review xong là đủ, không chờ thêm CodeRabbit). Nếu chưa có bot nào trả review sau nhịp 1 (5 phút) → gia hạn thêm 1 nhịp 300s (tổng 10 phút).
     - Khi có finding hợp lệ → sửa triệt để, chạy scoped test, push commit sửa, **đóng PR cũ và tạo LẠI một PR mới** vào `develop` (`gh pr close <OLD_PR>` → `gh pr create --base develop`) để kích hoạt auto-review sạch từ đầu, đặt lại watchdog 5 phút/nhịp và **tự động lặp lại chu trình sửa → mở PR mới → chờ review** cho đến khi review sạch (0 finding hợp lệ còn lại).
     - **Chỉ dừng vòng lặp và hỏi User** khi gặp vấn đề cần User can thiệp (quyết định sản phẩm/kiến trúc mơ hồ, breaking change, quota/quyền/bí mật ngoài phạm vi tự xử lý, hoặc hành động phá hủy). Nếu không có vướng mắc cần User → tự động chạy tiếp vòng lặp.
  4. **Dọn nhánh:** Sau khi PR đã merge vào `develop`, xóa nhánh cục bộ đã merge (`git branch -d <branch>`) để giữ danh sách nhánh gọn sạch.
  5. **Watchdog Subagents:** Khi dispatch subagents song song, đặt timer heartbeat **90s** (`schedule(DurationSeconds=90, TimerCondition='any')`), gọi `manage_subagents(Action='list')` kiểm tra `stateDetail` — chỉ `kill` khi thật sự treo/loop, tuyệt đối không kill khi đang chạy test/build.

---

## 5. Lệnh Vận Hành & Kiểm Thử (Verification Commands)

| Tác vụ | Lệnh thực thi |
|---|---|
| Release Gate (FE + BE + Playwright) | `bash scripts/test_release.sh` |
| AST & Quality Gate | `bash tools/quality_gate.sh` |
| Backend unit tests | `backend/venv/bin/pytest backend/tests -q` |
| Frontend unit tests | `cd frontend && npm test` |
| Frontend production build | `cd frontend && npm run build` |
| Kiểm tra review PR hiện tại | `gh pr view <num> --json state,reviews,comments` |

- **Kiểm tra VPS live (`quizfast-arm`):** Khi cần kiểm tra trạng thái service, log, dung lượng đĩa hoặc benchmark trực tiếp trên VPS, mở app **Davish** trên máy Mac để tự kết nối và kiểm tra (lưu ý file cấu hình `/opt/quizfast/quizfast.env` cần `sudo` khi đọc/sửa).
