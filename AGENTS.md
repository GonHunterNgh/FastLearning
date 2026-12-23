# AGENTS.md — Quizlet Azure TTS Project Guide & Architectural Rules

> **Single Source of Truth cho AI Agents & Lập trình viên vào làm việc trên repository này.**
> Đọc kỹ file này trước khi sửa đổi bất kỳ đoạn code nào. Tuân thủ nghiêm ngặt các quy tắc CẤM / ĐÚNG.

---

## 1. Project Overview & Tech Stack
- **Mục tiêu**: Ứng dụng học từ vựng tiếng Anh giao diện chuẩn 100% Quizlet, kiến trúc Thư mục dẫn đầu (Folder-First), tích hợp bộ phát âm đa tầng (Server-side Kokoro-82M trên VPS + Pre-gen tuần tự + Nginx Zero-CPU, tùy chọn Kokoro On-Device Offline, và Azure Speech TTS fallback) cùng AI tự động sinh định nghĩa + ví dụ.
- **Backend**: Python 3.12+ / FastAPI / Uvicorn / `urllib` (scraper) / `httpx` (TTS REST client) / `playwright` (Chromium anti-bot fallback).
- **Frontend**: React 18 / Vite / Vanilla CSS (Light theme mặc định chuẩn Quizlet kết hợp Dark mode tokens qua CSS variables).
- **Audio & Cache**: In-browser Kokoro ONNX Web Worker (~290MB Q4) + IndexedDB `localAudioStorage.js` (LRU eviction) + Local disk cache (`cache/audio/<md5>.mp3`) + Frontend in-memory Blob/PCM cache.

---

## 2. Tránh Vết Xe Đổ (Architectural Anti-Patterns)

### 2.1. Cào dữ liệu Quizlet & Vượt Cloudflare / PerimeterX Bot Protection
- **Bối cảnh & Triệu chứng**: Quizlet sử dụng Cloudflare TLS JA3/JA4 fingerprinting kết hợp PerimeterX (`px-captcha`). Các thư viện `urllib`, `httpx`, `requests`, `axios` đều bị Cloudflare chặn lỗi `403 Forbidden`.
- **CẤM**: 
  - KHÔNG query DOM selector `.SetPageTerms-terms` vì trang dùng Next.js hydration rỗng trong HTML tĩnh.
  - KHÔNG chỉ dựa vào `urllib` vì Cloudflare hiện đã block triệt để các thư viện HTTP thuần.
- **ĐÚNG**: 
  - Thử nhanh qua `urllib.request.Request` trước (độ trễ thấp nếu không bị chặn).
  - Tự động fallback sang Playwright Chromium headless với cờ anti-detection:
    `--disable-blink-features=AutomationControlled`, `--no-sandbox`, User-Agent máy tính thật và viewport chuẩn.
  - Parse thẻ `<script id="__NEXT_DATA__">` trích xuất `pageProps.dehydratedReduxStateKey.studyModesCommon.studiableData.studiableItems`.
- **Lệnh kiểm chứng**: `pytest backend/tests/test_ai_and_scraper.py -v`

---

### 2.2. Xử lý âm thanh Azure TTS & Ký hiệu Loại từ (POS)
- **Bối cảnh & Triệu chứng**: Người học thường nhập từ kèm loại từ như `abandon (v)`, `acquisition (n)`. Nếu gửi nguyên chuỗi này lên Azure TTS, giọng đọc sẽ đọc to *"abandon open parenthesis v close parenthesis"*, gây ức chế cho người học.
- **CẤM**: KHÔNG gửi text thô từ card lên `/api/tts` mà không làm sạch.
- **ĐÚNG**: BẮT BUỘC gọi `cleanTextForTTS(text)` trong `frontend/src/services/termParser.js` để bóc tách toàn bộ tag `(n)`, `(v)`, `(adj)`, `(adv)` và dấu ngoặc trước khi gọi API audio.
- **Lệnh kiểm chứng**: `pytest backend/tests/test_tts.py`

---

### 2.3. Danh sách Giọng đọc Tiếng Anh & Server-Side Kokoro-82M Primary (Ưu tiên Giọng Mỹ)
- **Bối cảnh**: Hệ thống ưu tiên **Server-side Kokoro-82M ONNX trên VPS** (`quizfast-kokoro.service` trên `127.0.0.1:8880` + `quizfast-audio-pregen.service` chạy tuần tự nền) kết hợp **Nginx `X-Accel-Redirect` Zero-CPU** để vừa 0đ chi phí cloud vừa không tốn RAM/CPU/pin trên máy người dùng. Kokoro On-Device Web Worker được giữ làm tùy chọn chế độ Offline.
- **CẤM**: Không hiển thị dropdown dài hàng chục giọng tiếng khác hoặc giọng robot chất lượng thấp; không gọi Azure khi đã có file cache hoặc Server Kokoro đang hoạt động.
- **ĐÚNG**: 
  - **Giọng chuẩn (ưu tiên giọng Mỹ)**: `af_bella` (🇺🇸 Nữ Mỹ — Mặc định), `af_heart` (🇺🇸 Nữ Mỹ — Hạng A), `bf_emma` (🇬🇧 Nữ Anh).
  - **3 sắc thái (Emotion)**: `articulate` (Rõ âm đuôi & trọng âm — `0.92x`), `natural` (Tự nhiên — `1.0x`), `energetic` (Hào hứng — `1.05x`).
  - **Azure Fallback**: `en-US-JennyNeural` (US) / `en-GB-SoniaNeural` (UK) chỉ dùng khi Server Kokoro không khả dụng hoặc user tự nhập BYOK.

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

### 2.5. Cơ chế Two-Tier Audio Cache & Quota Bảo Vệ
- **Bối cảnh**: Azure TTS tính phí theo ký tự và có độ trễ mạng khi phát lại từ vừa học.
- **CẤM**: Không gọi lại API TTS nếu từ đó đã được phát trong phiên học hoặc đã có trong cache disk. Không gửi `card.term` thô lên prefetch (gây lệch key với playAudio). Không thiết lập vòng dọn dẹp cache TTL (làm mất audio vĩnh viễn đã trả phí). Không dùng regex POS riêng trong SSML khác với cache key.
- **ĐÚNG**:
  - Tier 1 (Client): `Map<cacheKey, blobUrl>` (giới hạn LRU 60 phần tử) trong `frontend/src/services/api.js` cho phép replay tức thì (0ms).
  - Tier 2 (Server): `cache/audio/<md5(voice:rate:text)>.mp3` trên server. Nếu file đã tồn tại, trả về ngay `FileResponse` với MIME `audio/mpeg` không gọi Azure Speech API.
  - **Key equality rule & SSML Parity**: Text gửi lên `/api/tts/prefetch`, text mà `playAudio` phát, và text tạo SSML BẮT BUỘC đi qua cùng helper `clean_text_for_tts()` / `buildPrefetchWords()`. Triệt tiêu hoàn toàn control-char và khoảng trắng thừa để key trùng 100% với SSML (chống poison cache vĩnh viễn).
  - **BYOK Namespace**: Custom `speech_key` BẮT BUỘC gắn hậu tố `key_hash` (12 ký tự sha256) vào cache key để tách biệt không gian cache; Server key giữ nguyên hash cũ 100% để bảo toàn toàn bộ files có sẵn.
  - **Quota Rate Limit**: 45 từ/phút đối với người dùng đăng nhập (`user:{id}:tts`), 10 từ/phút đối với khách (`guest:{ip}:tts`), admin miễn trừ. Trả về header chuẩn `Retry-After`. Từ chối sớm văn bản rỗng hoặc chỉ chứa tag POS.
  - **Không có TTL**: Cache `cache/audio/` giữ vĩnh viễn, endpoint `/api/tts/clean-cache` và vòng dọn 15 ngày đã bị xoá — không tái thêm bất kỳ đường xoá cache nào.
  - **Atomic Write**: Mọi file audio ghi đĩa phải dùng `atomic_write_bytes` (ghi ra `.tmp` rồi `os.replace`) để tránh tình trạng đứt mạng/sập process để lại file mp3 cụt.

### 2.6. Quy tắc Responsive Dual-Platform (Mobile & Desktop/Windows)
- **Bối cảnh**: Học viên sử dụng xen kẽ giữa điện thoại di động (lướt học nhanh trên xe bus, công viên) và máy tính / Windows (học tập trung, làm bài kiểm tra). Bất kỳ thay đổi giao diện nào chỉ làm cho một bên mà quên bên kia sẽ làm vỡ trải nghiệm của người dùng.
- **CẤM**: 
  - KHÔNG sử dụng các kích thước chiều rộng cố định bằng pixel lớn (ví dụ: `width: 260px`, `grid-template-columns: 260px 1fr`) mà không có media query responsive.
  - KHÔNG hardcode màu chữ `#ffffff` trên các thành phần nội dung (sẽ bị vô hình khi người dùng ở Light mode hoặc nền trắng). Luôn dùng `var(--text-primary)`.
  - KHÔNG ép nhiều cột input (`3fr 2fr`) trên màn hình điện thoại khiến chữ bị co rúm, cắt cụt.
- **ĐÚNG**:
  - Khi chỉnh sửa UI, BẮT BUỘC kiểm tra cả 2 chế độ:
    1. **Mobile (<= 768px)**: Layout 1 cột (`1fr`), tối ưu không gian chạm, chữ tự co giãn, padding hợp lý, không tràn ngang.
    2. **Desktop / Windows (> 768px)**: Tận dụng không gian đa cột, hiển thị danh mục và chi tiết song song, giữ phím tắt bàn phím.
  - Mọi modal và form đều phải có CSS responsive riêng biệt.

---

### 2.7. Ngăn Chặn Nhảy Trang & Tràn Canvas Mobile Khi Vuốt Thẻ (Mobile Swipe & Viewport Containment)
- **Bối cảnh & Triệu chứng**: Khi vuốt thẻ flashcard sang trái/phải trên mobile, animation `@keyframes` dùng `120vw` làm tràn chiều rộng canvas toàn trang, khiến trình duyệt kéo giãn layout và nhảy trang giật cục xuống danh sách từ bên dưới. Cử chỉ vuốt tay cũng vô tình cuộn trang lên xuống.
- **CẤM**: KHÔNG dùng đơn vị `vw` vượt quá `100vw` trong CSS animation thẻ trên mobile; KHÔNG bỏ lơ sự kiện `touchmove` mặc định của trình duyệt.
- **ĐÚNG**:
  - Dùng `%` tương đối (`105%`) để thẻ bay ra ngoài nhưng bị giới hạn hoàn toàn trong container.
  - Đặt `overflow-x: clip;` trên `.card-perspective-box`; giữ `touch-action: pan-y` (KHÔNG đổi thành `none` — `none` giết cuộn dọc native trên mobile vì thẻ cao 440px che gần hết viewport).
  - Gắn listener `touchmove` non-passive trên DOM element với `e.preventDefault()` để khóa hoàn toàn cuộn trang trong lúc vuốt thẻ.

---

### 2.8. Chặn Lan Truyền Sự Kiện Trên Các Nút Con Trong Thẻ (In-card Event Propagation)
- **Bối cảnh & Triệu chứng**: Thẻ Flashcard có sự kiện lật bài (`handleFlip`) khi click vào mặt thẻ. Bên trong thẻ chứa các nút tương tác: Nghe loa, Đánh dấu sao, Quick Edit, Tạo IPA. Nếu không chặn lan truyền sự kiện, khi chạm/click vào các nút này, sự kiện nảy lên thẻ cha khiến thẻ vừa kích hoạt nút vừa bị lật úp/mở hoặc kích hoạt swipe ngoài ý muốn.
- **CẤM**: KHÔNG viết `onClick={handler}` đơn thuần trên các nút bấm con nằm trong thẻ Flashcard.
- **ĐÚNG**: BẮT BUỘC chặn cả click chuột lẫn touch trên màn hình cảm ứng:
  ```jsx
  onClick={(e) => { e.stopPropagation(); handleAction(); }}
  onTouchStart={(e) => e.stopPropagation()}
  ```

---

### 2.9. Tối Giản Form Nhập Liệu Theo Ponytail (Auto-Expanding Card Pattern)
- **Bối cảnh & Triệu chứng**: Khi tạo học phần mới, hiển thị sẵn 3-5 thẻ trống gây choán toàn bộ màn hình điện thoại, người dùng phải cuộn mỏi tay hoặc phải liên tục với tay tìm bấm nút "Thêm thẻ mới".
- **CẤM**: KHÔNG khởi tạo danh sách nhiều thẻ rỗng ban đầu (`[createEmptyCard(1), 2, 3]`). KHÔNG bắt người dùng phải bấm nút Add thủ công cho từng từ.
- **ĐÚNG**:
  - Khởi tạo mảng chỉ **1 thẻ duy nhất** (`[createEmptyCard(1)]`).
  - Dùng helper `ensureTrailingEmptyCard`: Tự động append thêm thẻ mới ngay khi thẻ cuối cùng có nhập liệu (`term.trim() || definition.trim()`).
  - Hàm submit tự động lọc sạch các thẻ rỗng dự phòng: `cards.filter(c => c.term.trim() && c.definition.trim())`.
  - Reset form về 1 thẻ khi đóng/mở lại modal qua `useEffect([isOpen])`.

---

### 2.10. Ưu Tiên 1 Dòng CSS Toàn Cục Thay Vì Sửa Hàng Loạt JSX (Ponytail Global Styling)
- **Bối cảnh & Triệu chứng**: Khi cần ẩn/hiện hoặc đổi style của một phần tử xuất hiện ở nhiều nơi (như nhãn loại từ tiếng Việt "động từ", "danh từ" bên cạnh `(v)`, `(n)`), nếu sửa ở JSX sẽ phải can thiệp hàng chục file/component, tốn hàng trăm dòng diff và dễ bỏ sót.
- **CẤM**: KHÔNG sửa hàng loạt component JSX khi vấn đề có thể giải quyết dứt điểm ở tầng stylesheet.
- **ĐÚNG**: Dùng đúng 1 dòng CSS utility toàn cục trong `index.css`:
  ```css
  .pos-label-vi { display: none !important; }
  ```

---

### 2.11. Xử Lý Auth Session Trong Kiểm Thử Tự Động Playwright
- **Bối cảnh & Triệu chứng**: Các tính năng quản trị, tạo học phần, import đều yêu cầu đăng nhập (`currentUser`). Nếu Playwright mở trang unauthenticated sẽ bị chặn bởi modal đăng nhập `requireAuth`, gây timeout `Locator.wait_for`.
- **CẤM**: KHÔNG viết test Playwright dựa vào click form login thủ công mỗi lần chạy gây chậm và flaky.
- **ĐÚNG**: Inject session trực tiếp vào `localStorage` qua `page.evaluate()` rồi reload trước khi test tính năng:
  ```python
  page.evaluate("""() => {
      localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner', full_name: 'Học viên' }));
      localStorage.setItem('quizfast_token_v1', 'mock_token');
  }""")
  page.reload(wait_until="networkidle")
  ```

### 2.12. Tối Ưu Nút Thao Tác & Điều Hướng Di Động (Mobile Button Wrapping & Mode Navigation)
- **Bối cảnh & Triệu chứng**: Thanh điều hướng di động cố định đáy màn hình (`MobileBottomNav`) chiếm diện tích lớn và có `z-index: 1000` đè lên chân các modal (che nút Xong). Các nút trong modal (như *Thêm học phần từ bộ đã có*, *Tạo mới*) bị ép co hẹp dẫn đến ngắt dòng làm gãy từ (*"bộ đã \n có"*, *"Tạo \n mới"*).
- **CẤM**: KHÔNG dùng thanh điều hướng đáy cố định che phủ modal; KHÔNG để các nút hành động tự động ngắt dòng chữ cụt lủn trên di động.
- **ĐÚNG**:
  - Chuyển 3 nút chế độ học (Học tập, Ghép thẻ, Chính tả) thành thanh segmented pill đặt trực tiếp phía trên khung thẻ từ (`ModeNavigation.jsx`).
  - Đặt `white-space: nowrap !important;` và trên mobile (<= 768px) cho các nút xếp chồng dọc 100% độ rộng với padding hợp lý.
  - Modal overlay luôn có `z-index: 1200` và chân modal có padding chứa `env(safe-area-inset-bottom)` để nút "Xong" luôn nổi 100% không bị che khuất.

---

### 2.13. Quy Tắc Dọn Rác Script Test Sau Khi Kiểm Thử (Ephemeral Test Script Cleanup - Ponytail Hygiene)
- **Bối cảnh & Triệu chứng**: Khi kiểm thử Playwright, nếu tạo các script ad-hoc/one-off (`verify_*.py`) và thư mục ảnh test `artifacts/` trong repo rồi bỏ quên lại, repository sẽ bị phình to, lộn xộn mã nguồn và gây xao nhãng với bộ test chính quy (`test_*.py`).
- **CẤM**: KHÔNG commit hoặc để lại các file script ad-hoc (`verify_*.py`, `tmp_*.py`) và thư mục rác `artifacts/` trong thư mục dự án sau khi đã hoàn thành xác thực.
- **ĐÚNG**:
  - Lưu ảnh bằng chứng vào thư mục brain artifact (`<appDataDir>/brain/<conversation-id>/`) để báo cáo trong `walkthrough.md`.
  - BẮT BUỘC xoá sạch mọi file script kiểm thử tạm trước khi báo cáo kết thúc:
    ```bash
    rm -rf backend/tests/verify_*.py artifacts
    ```
  - Bộ kiểm thử chính thức của repository luôn chỉ nằm trong các file chuẩn `test_*.py`.

---

### 2.14. Phân Tách Học Tự Do & Ôn Hạn Spaced Repetition (SRS Daily Due & Flexible Mini-Game Decks)
- **Bối cảnh & Triệu chứng**: Người học cần phân tách rõ giữa nhu cầu học tự do và nhu cầu ôn luyện theo lịch trình Spaced Repetition (SRS). Nếu gộp chung hoặc ngăn cản học sinh học bộ từ khi không có từ đến hạn sẽ làm gãy trải nghiệm người dùng. Tương tự, nếu mini-game Ghép thẻ / Chính tả bị khóa cứng vào 1 bộ từ thì học sinh không thể củng cố các từ vừa học.
- **CẤM**:
  - KHÔNG chặn hoặc ép buộc người học khi họ bấm `[ 🧠 Học tập ]` (luôn cho phép học tự do toàn bộ thẻ của học phần đang mở).
  - KHÔNG để animation pháo hoa confetti chạy quá 1.0 giây gây lag hoặc che lấp màn hình kết quả (BẮT BUỘC đặt `ticks: 60, particleCount: 80`).
  - KHÔNG phạt hạ cấp độ SRS khi người học chọn "Chưa thuộc" (nhưng phải chèn lại thẻ vào sau 2-10 vị trí trong hàng đợi phiên học để học sinh bắt buộc phải gặp lại và bấm Thuộc mới được kết thúc).
- **ĐÚNG**:
  - Tách riêng nút `[ 🔥 Ôn hôm nay ({dueCount}) ]`: Chỉ khi ấn vào nút này thì mới lọc đúng các từ đến hạn hôm nay theo Spaced Repetition.
  - Tích hợp **Deck Selector** trong sảnh chờ Lobby của Ghép thẻ & Chính tả (cho phép chọn: Bộ hiện tại, Các từ vừa học gần nhất, hoặc Bộ khác).
  - Luôn lưu `recentLearnedCards` vào local storage và cung cấp nút `[ 🔄 Ôn lại các từ vừa học ]` ngay trên màn hình hoàn tất phiên học.

---

### 2.15. Quy Tắc Nhánh Git (Git Branch Workflow: Develop First & Approval Gate)
- **Bối cảnh & Triệu chứng**: Đẩy code trực tiếp lên `main` sau mỗi task nhỏ dễ đưa lỗi chưa qua kiểm duyệt vào nhánh chính.
- **CẤM**: 
  - TUYỆT ĐỐI KHÔNG commit hoặc push trực tiếp lên `main` trừ khi người dùng đã test OK và ra chỉ thị tường minh.
  - KHÔNG dùng nhánh `test` làm nơi đẩy code mặc định nữa (chỉ dùng khi cần môi trường thử nghiệm riêng).
- **ĐÚNG**:
  - Mọi công việc, bản cập nhật mới, tính năng mới sau khi hoàn thành và vượt qua kiểm thử BẮT BUỘC push 100% lên nhánh `develop`:
    ```bash
    git checkout develop
    git add <files>
    git commit -m "feat/fix: <description>"
    git push origin develop
    ```
  - Chỉ đẩy sang `main` khi User xác nhận đã test OK trên `develop` ("Đã test OK trên develop, đẩy lên main giúp tôi").
  - Quy tắc thường trực (user 2026-10-10): xong 1 feature cần test là push ngay lên `develop`, không dồn nhiều feature mới push.

---

### 2.16. Mô Hình Mặc Định: Manager-Orchestrator & Watchdog Liveness Heartbeat
- **Bối cảnh & Triệu chứng**: Đọc và sửa hàng chục file trực tiếp trong cửa sổ chat chính làm context phình to (100k-200k tokens), gây tốn chi phí và làm AI bị loãng chú ý (Attention Drift). Nếu subagent bị kẹt do interactive prompt hoặc loop thì session bị đơ. Ngược lại, nếu kill cứng nhắc đúng 90s khi subagent đang chạy test/build sẽ làm gãy công việc.
- **CẤM**: 
  - KHÔNG đọc hàng chục file code vào context chính khi giải quyết task đa file (> 1 file).
  - KHÔNG dispatch subagents mà không đặt Watchdog timer giám sát.
  - TUYỆT ĐỐI KHÔNG kill subagent đúng 90s nếu subagent vẫn đang chạy bình thường, không bị nghẽn/treo.
- **ĐÚNG**:
  - Antigravity hoạt động như **Manager / Orchestrator**: Context chính luôn tinh gọn (< 25k tokens), phân rã task thành các nhóm file độc lập và giao việc cho **Subagents song song (Parallel dispatch)**.
  - BẮT BUỘC đặt **Watchdog Timer 90s** (`schedule(DurationSeconds=90, TimerCondition='any')`) ngầm mỗi khi dispatch subagents như một nhịp heartbeat kiểm tra sinh tồn.
  - Khi timer 90s kích hoạt: Gọi `manage_subagents(Action='list')` bắt mạch `stateDetail`. Nếu subagent vẫn đang tiến triển (đang chạy tool, chạy test suite, build code) -> BẮT BUỘC gia hạn thêm timer 90s. CHỈ gọi `manage_subagents(Action='kill')` khi subagent bị kẹt loop, đơ không sinh output hoặc chờ input ảo.

---

### 2.17. Kích Hoạt Thinking With OpenCode Cho Vấn Đề Phức Tạp & Giữ OpenCode Cho Kiểm Thử QA
- **Bối cảnh & Triệu chứng**: Khi gặp bài toán hóc búa, trade-off kiến trúc (ví dụ: tối ưu cache, cấu trúc dữ liệu, vượt bot detection, phân luồng), nếu 1 AI tự nghĩ tự làm dễ sinh ra thiên kiến (bias) hoặc bỏ sót rủi ro. Tuy nhiên, gửi prompt phân tích quá dài, đa câu hỏi cho OpenCode CLI sẽ gây timeout (>120s) và treo process.
- **CẤM**: 
  - KHÔNG tự ý chốt kiến trúc phức tạp khi chưa có phân tích Pre-Mortem rủi ro.
  - KHÔNG gửi prompt phân tích đa nhiệm cồng kềnh cho OpenCode CLI làm nghẽn tiến trình.
- **ĐÚNG**:
  - OpenCode chỉ chuyên trách kiểm thử độc lập (QA Tester / Red Team Reviewer) với chi phí 0đ: kiểm thử git diff, bắt lỗi biên, chạy test chéo.
  - Mọi prompt giao cho OpenCode BẮT BUỘC phải chia nhỏ (chunked prompts), đơn nhiệm, có tiêu chí pass/fail nhị phân rõ ràng để hoàn thành nhanh dưới 30s.

---

### 2.18. Quy Tắc Test Kinh Tế (Scoped Test Gates & Parallel Verification)
- **Bối cảnh & Triệu chứng**: Trong 3 plan (P0/P1/P2), reviewer bị lệnh "chạy lại cả 4 gate vì không tin report" → mỗi task chạy toàn bộ suite 4-16 lần, ~200 lần chạy test cho ~4.700 dòng diff, phung phí token/thời gian. Test những phần không đụng tới = mua sự an toàn bằng tiền.
- **CẤM**:
  - KHÔNG chạy full suite cho thay đổi phạm vi hẹp (sửa 1 file/module → chỉ chạy test của file/module đó).
  - KHÔNG chạy Playwright/e2e khi diff không đụng UI flow (CSS-only, backend-only → bỏ qua e2e).
  - KHÔNG ra lệnh reviewer "re-run all gates / don't trust the report" — reviewer chỉ verify evidence + chạy tối đa 1-2 test có thể bắt lỗi của diff đó; thiếu evidence → hỏi implementer lấy output, không tự replay cả matrix.
  - KHÔNG chạy song song nhưng tuần tự các gate độc lập (backend ∥ frontend ∥ build phải chạy cùng lúc).
  - KHÔNG để bug lặp lại 2 lần: root cause fix xong BẮT BUỘC ghi 1 dòng vào `LESSONS.md` ngay trong task đó (ledger `.superpowers/` không tính); trước khi sửa khu vực đó phải đọc `LESSONS.md`.
- **ĐÚNG**:
  - **Phân loại diff trước khi test**: (A) local 1 file/module → test của code đổi + lint/typecheck; (B) shared logic (auth, sync, cache key, hook/util dùng lại) → test direct dependents; (C) dependency/build config/migration/global format → full suite MỘT LẦN ở final gate.
  - Câu hỏi quyết định: *"Test nào sẽ FAIL nếu thay đổi này sai?"* — chạy đúng test đó.
  - Implementer chạy gate MỘT LẦN, ghi raw output vào report; reviewer spot-check đối chiếu output + đọc diff.
  - Gate độc lập giao subagent/nhánh tool call song song trên cùng HEAD, gộp kết quả 1 verdict.
  - Test mới: kiểm tra đã có test cover behavior này chưa — chỉ viết test cho dòng/behavior THAY ĐỔI.

---

### 2.19. Mô Hình Kết Hợp 4 Trụ Cột: Coder, Reviewer, Memory & Dual-Tier Tester
- **Bối cảnh**: Tách bạch tuyệt đối các vai trò trong chu trình phát triển phần mềm, không dẫm chân lên nhau:
  1. 👑 **Lead Developer / Coder (Antigravity)**: Lập kế hoạch, đọc kỹ code/CodeGraph, trực tiếp viết và sửa code (surgical diff, ponytail).
  2. 🛡️ **Architecture & Fresh-Eyes Reviewer (OpenCode)**: Đảm nhận Co-Thinking phản biện Pre-Mortem và Cold Code Review ở Phase P6.
  3. 🧠 **Persistent Memory (claude-mem MCP)**: Đồng bộ context, observations và memory xuyên suốt các phiên làm việc của Antigravity và OpenCode.
  4. 🧪 **QA Tester Architecture (OpenCode Full & Local Thinking)**:
     - **Mặc định (Default - Khi User không nói gì)**: Sử dụng **OpenCode Tester Full** (chạy qua OpenCode Bridge `opencode_bridge.py`), thẩm định tính đúng đắn và sinh test case với chi phí 0đ.
     - **Khi User chỉ định "test bằng local" / "local tester"**: Kích hoạt **Local Tester (LM Studio Mellum 2.1 Thinking tại `http://127.0.0.1:1234`)** chạy qua `lmstudio_tester.py` để suy luận logic sâu và kiểm thử 100% offline.
     - **Quy tắc nghiệm thu**: Chỉ khi Tester trả về `"status": "PASSED"`, Antigravity mới được đánh dấu hoàn thành và push code lên nhánh `develop`.
- **Quy tắc phân luồng kiểm thử theo phạm vi (Tiered Testing Directive - 2026-10-11)**:
  1. ⚡ **Frontend / UI / CSS / Trải nghiệm người dùng**: Antigravity tự kiểm thử trực tiếp (Fast Lane: chạy node test, lint, vite build) trong vài giây để tối ưu tốc độ phản hồi cao nhất, không cần chờ tester bên ngoài.
  2. 🛡️ **Backend / Logic cốt lõi / API tốn phí (TTS, AI) / Quyền hạn & Dữ liệu**: BẮT BUỘC có sự can thiệp kiểm thử độc lập từ Tester (mặc định OpenCode Tester Full, hoặc Local Tester khi được yêu cầu) để thẩm định git diff, bắt lỗi biên và tránh điểm mù.

---

### 2.20. Cơ Chế Lưu Trữ & Phục Hồi Phiên Học Dở Dang (Session Progress Persistence & F5 Resilience)
- **Bối cảnh & Triệu chứng**: Người học đang học dở 10/30 từ, khi vô tình F5, reload trang hoặc chuyển tab điện thoại, ứng dụng bắt học lại từ đầu (deterministically từ thẻ 1 `a while`), gây ức chế.
- **CẤM**: KHÔNG để `reviewQueue` hoàn toàn là state tạm thời trong RAM mà không có cơ chế persistence; KHÔNG lưu ID thẻ dạng hỗn hợp (vừa number vừa string) gây lệch map lookup; KHÔNG ép nạp lại phiên cũ nếu người dùng chuyển đổi scope (`due` sang `all`).
- **ĐÚNG**:
  - Tích hợp `saveSessionProgress(setId, { remainingCardIds, studiedCardIds, scope, date })` và `getSessionProgress(setId)` trong `storage.js` với TTL 7 ngày.
  - Chuẩn hóa 100% ID thẻ thành chuỗi cắt khoảng trắng `String(id).trim()`. Lọc khử trùng lặp (deduplicate) bằng `Set` ở cả chiều lưu và chiều nạp.
  - Luôn lưu `scope: studyScope` và kiểm tra `(!saved.scope || saved.scope === scope)` trước khi nạp lại.
  - Bổ sung nút **[ 🔄 Học lại từ đầu ]** khi phát hiện phiên dở dang (`reviewedCount > 0 || reviewQueue.length < initialQueueCount`) để người học chủ động làm mới khi cần.

---

### 2.21. Tối Ưu Tốc Độ Kiểm Thử Red-Team: OpenCode Verification vs Local Thinking
- **Bối cảnh & Triệu chứng**: Local Tester sử dụng LLM tư duy (Thinking model 12B) offline trên máy người dùng, sinh hàng ngàn tokens Chain-of-Thought mỗi lần chạy (90s - 150s/lượt). Nếu gọi Local Tester lặp đi lặp lại sau mỗi chỉnh sửa nhỏ, thời gian chờ sẽ kéo dài hàng giờ và ngốn 100% tài nguyên CPU/RAM máy.
- **CẤM**: KHÔNG gọi Local Tester lặp đi lặp lại liên tục cho từng mẩu diff nhỏ (diff hunks); KHÔNG phụ thuộc vào việc Tester "đoán mò" diff khi thiếu ngữ cảnh file.
- **ĐÚNG**:
  - **OpenCode Tester Full (Mặc định)**: Sử dụng làm Tester chính cho việc kiểm thử tự động, sinh test case và chạy test runner thực tế (`opencode_bridge.py --mode test`). Tốc độ phản hồi cực nhanh (5 - 15s), kiểm chứng trực tiếp trên lệnh chạy test (`subprocess.run`), 0đ token context chính.
  - **Local Tester Thinking (Khi được yêu cầu)**: Chỉ kích hoạt khi User ra chỉ thị rõ ràng ("test bằng local"). Khi dùng Local Tester, Lead Developer BẮT BUỘC phải hoàn thiện dứt điểm toàn bộ file, chạy qua test suite nội bộ trước, sau đó mới gọi Local Tester 1 lần duy nhất để tổng duyệt.

---

### 2.22. Kiến Trúc Thư Mục Dẫn Đầu & Xóa An Toàn (Folder-First Architecture & Safe Folder Deletion)
- **Bối cảnh & Triệu chứng**: Trước đây có ô gốc "All Sets" khiến người dùng lẫn lộn giữa thư mục và toàn bộ học phần; khi xóa một thư mục có thể làm mồ côi (orphan) hoặc mất vĩnh viễn các bộ từ bên trong.
- **CẤM**: KHÔNG tái tạo lại ô root "All Sets"; KHÔNG xóa cascade các học phần con khi xóa thư mục mà không có sự đồng ý của người dùng; KHÔNG xóa dữ liệu mà không có cơ chế hoàn tác (Undo).
- **ĐÚNG**:
  - Kiến trúc Folder-First: Mọi học phần đều thuộc về một thư mục cụ thể; hiển thị danh sách thư mục trực quan (`LibraryHome.jsx`, `FolderModal.jsx`).
  - Khi xóa một thư mục: Tự động di chuyển toàn bộ học phần con sang thư mục mặc định (`defaultFolder`) và hiển thị thông báo Toast có nút **[ Hoàn tác (Undo) ]**.
  - Kiếm tra tính toàn vẹn: Không để sót bất kỳ học phần nào mồ côi không có thư mục cha.

---

### 2.23. Mobile iOS Safe-Area Barrier & Vietnamese Diacritics Clipping (Học từ kinh nghiệm thực tế AIO English & QuizFast)
- **Bối cảnh & Triệu chứng**: Khi ẩn header chung của QuizFast trên mobile lúc học bài, thanh điều khiển `study-set-header-bar` bị đẩy thẳng vào vùng notch/Dynamic Island (Y=0 đến 54px) và bị iOS Safari system blur đè lên làm mờ chữ; đồng thời tiêu đề `h1` có `overflow: hidden` và `line-height: 1.25` với `padding-top: 0` làm các ký tự tiếng Việt có dấu kép xếp chồng nhau (như `ổ` trong `buổi`) bị cắt cụt mép trên trông như bị mờ; các phần tử có `backdrop-filter: blur(...)` trên mobile làm WebKit rò rỉ GPU blur layer đè lên nửa trên khối thẻ ghi nhớ 3D.
- **CẤM**:
  - KHÔNG để nội dung hay tiêu đề trang học trôi nổi dạng div trong suốt khi không có header chung.
  - KHÔNG dùng `overflow: hidden` kèm `line-height <= 1.25` và `padding-top: 0` trên các tiêu đề tiếng Việt (bị chém cụt dấu hỏi/ngã).
  - KHÔNG dùng `backdrop-filter: blur(...)` trên các thành phần phẳng liền kề không gian 3D (như `mode-tabs-container`, `card-face`) trên mobile.
- **ĐÚNG**:
  - Khi ẩn header chung trên mobile, component đầu trang (như `study-set-header-bar`) BẮT BUỘC trở thành **thanh vách ngăn đặc chuẩn native iOS**: `position: sticky; top: 0; z-index: 100; background: #ffffff; padding-top: max(12px, calc(10px + env(safe-area-inset-top, 0px)));` để che chắn 100% vùng Dynamic Island khi cuộn trang.
  - Tiêu đề tiếng Việt BẮT BUỘC có `line-height >= 1.4` và `padding-top >= 4px` (kèm `padding-bottom >= 4px`) để bảo toàn nguyên vẹn 100% dấu thanh tiếng Việt xếp chồng.
  - Toàn bộ `card-face` và `mode-tabs-container` dùng `background` đặc và `backdrop-filter: none !important;`.

### 2.24. Đường Ống Âm Thanh Kokoro On-Device & Hàng Đợi Ưu Tiên (On-Device Kokoro Pipeline & Priority Queue)
- **Bối cảnh & Triệu chứng**: Nạp hàng loạt cả từ chính và câu ví dụ cùng lúc khiến Web Worker bị quá tải, gây nghẽn hàng đợi phát âm và tăng đột biến dung lượng RAM.
- **CẤM**: KHÔNG gom toàn bộ từ và ví dụ vào một batch đơn lẻ; KHÔNG gọi API đám mây khi file âm thanh đã có trong IndexedDB hoặc bộ đệm RAM.
- **ĐÚNG**:
  - Chuẩn hóa dùng Kokoro Q4 INT4 (~290MB onnx) qua Web Worker (`kokoroWorker.js`).
  - Hàng đợi ưu tiên (Priority Queue): Tổng hợp và phát âm cặp từ vựng chính trước, sau đó mới tổng hợp các câu ví dụ phụ.
  - Bộ nhớ cục bộ IndexedDB (`localAudioStorage.js`) có cơ chế tự động dọn dẹp LRU eviction khi vượt quá giới hạn dung lượng.
  - Bật audio priming ngay từ cử chỉ chạm màn hình đầu tiên để vượt qua rào cản Safari/iOS Autoplay policy.

---

### 2.25. Chặn SSRF Trong Nhập Dữ Liệu Google Sheets (SSRF Guard & Host Allowlist)
- **Bối cảnh & Triệu chứng**: Người dùng có thể nhập URL tùy ý vào bộ nhập Google Sheets (`POST /api/parse-google-sheet`), có nguy cơ trỏ tới loopback (`127.0.0.1`), metadata cloud (`169.254.169.254`) hoặc mạng nội bộ.
- **CẤM**: KHÔNG gửi HTTP request tới bất kỳ host nào nằm ngoài domain Google Sheets chính thức.
- **ĐÚNG**:
  - BẮT BUỘC kiểm tra host của URL trong `backend/services/sheet_service.py`: chỉ cho phép `docs.google.com` hoặc `sheets.googleapis.com`.
  - Từ chối ngay lập tức mã 400 Bad Request nếu URL chứa IP nội bộ, loopback hoặc scheme không phải HTTPS.

---

### 2.26. Thu Hồi Token Xác Thực & Chống Admin Tự Khóa (Token Revocation & Admin Self-Lockout Guard)
- **Bối cảnh & Triệu chứng**: Khi người dùng đăng xuất, JWT token vẫn còn hạn sử dụng có thể bị kẻ gian dùng lại nếu bị đánh cắp; Admin có thể vô tình bấm hạ quyền hoặc xóa chính tài khoản của mình gây tê liệt quyền quản trị hệ thống.
- **CẤM**: KHÔNG để JWT token tiếp tục hợp lệ sau khi người dùng bấm Đăng xuất; KHÔNG cho phép Admin tự thu hồi quyền, tự hạ vai trò hoặc tự xóa tài khoản của chính mình.
- **ĐÚNG**:
  - Bổ sung `revoke_token(token)` và `is_token_revoked(token)` với in-memory set trong `backend/auth.py`, tự động dọn các token đã hết hạn (`clean_expired_revoked_tokens`).
  - Endpoint `POST /api/auth/logout` đưa token vào blacklist ngay lập tức.
  - Mọi thao tác admin (`revoke`, `toggle-role`, `delete`) BẮT BUỘC kiểm tra `user_id != current_user.id`, nếu vi phạm trả về 400 Bad Request.

---

### 2.27. Chống Lỗi Khởi Tạo Biến TDZ & Quy Chuẩn Thiết Kế Icon/Chữ (TDZ Safety & Icon Minimalism)
- **Bối cảnh & Triệu chứng**:
  - Truy cập biến `const` hay `let` trong thân component React trước dòng khai báo lexical gây `ReferenceError: Cannot access 'X' before initialization` (Temporal Dead Zone - TDZ), làm trắng trang toàn bộ SPA ngay cả khi người dùng tải lại trang.
  - Lạm dụng icon đứng kẹp cùng hàng với chữ (như icon trước "Thẻ ghi nhớ", "Trắc nghiệm", "Tạo mới") gây rối mắt và làm giảm tính chuyên nghiệp của giao diện.
- **CẤM**:
  - KHÔNG truy cập bất kỳ biến `const`/`let` nào trước dòng khai báo trong thân component React (vi phạm TDZ). Nếu cần kiểm tra điều kiện modal/dialog, hãy chuyển vào bên trong callback handler (sự kiện) hoặc gọi hàm hook `hasOpenModal()`, `document.querySelector(...)`.
  - KHÔNG đặt icon đứng cùng hàng với chữ trên các nút, tab hoặc nhãn điều hướng chính (như `ModeNavigation`, `LibraryHome` create buttons).
- **ĐÚNG**:
  - Chỉ dùng icon đứng đơn lẻ (không kèm chữ) để thay thế chữ trong các trường hợp tiện ích chuyên biệt (Nút Đóng ✕, Nút Loa 🔊, Cài đặt ⚙️, Trợ giúp ❓, Quay lại ←, Đổi theme 🌙/☀️).
  - Các nút, tab và nhãn có chữ BẮT BUỘC hiển thị chữ thuần túy, sạch sẽ, rõ ràng (kèm badge số lượng nếu có).

---

## 3. Lệnh vận hành & Kiểm thử (Verification Commands)

| Tác vụ | Lệnh thực thi |
|---|---|
| Chạy toàn bộ hệ thống | `./run.sh` |
| Chạy unit test Backend | `backend/venv/bin/pytest backend/tests -v` |
| Chạy unit test Frontend | `node --test frontend/tests/*.test.js` |
| Kiểm thử Scraper Quizlet | `backend/venv/bin/pytest backend/tests/test_scraper.py backend/tests/test_ai_and_scraper.py -v` |
| Kiểm thử TTS & Cache | `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py -v` |
| Kiểm thử Auth & Admin Kick Guard | `backend/tests/test_admin_kick.py backend/tests/test_auth_and_db.py -v` |
| Kiểm thử UI Playwright | `backend/venv/bin/python backend/tests/test_ui_playwright.py` |
| Build kiểm tra Frontend | `npm run build --prefix frontend` |
| Chạy OpenCode Tester Full | `python3 ~/.gemini/config/skills/opencode-bridge/scripts/opencode_bridge.py --mode test --files <files> --test-cmd "<command>"` |
| Chạy QA Tester (LM Studio) | `./backend/tools/run_tester.sh --mode diff` |
| Chạy Test Suite qua QA Tester | `./backend/tools/run_tester.sh --mode test --test-cmd "backend/venv/bin/pytest backend/tests/test_tts.py -q"` |

---

## 4. Agent Skills & Domain Layout

### Issue Tracker
- Local Markdown issues & specs tracked in `.scratch/`. Chi tiết tại [issue-tracker.md](file:///Users/nguyenthoai/opencode/test/docs/agents/issue-tracker.md).

### Domain Docs
- Single-context domain layout: [GLOSSARY.md](file:///Users/nguyenthoai/opencode/test/GLOSSARY.md) tại root và các quyết định kiến trúc tại [docs/adr/](file:///Users/nguyenthoai/opencode/test/docs/adr/). Chi tiết tại [domain.md](file:///Users/nguyenthoai/opencode/test/docs/agents/domain.md).
