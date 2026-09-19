# LESSONS.md — Cross-Session Technical Lessons & Gotchas

> Format: `- [YYYY-MM-DD] [Scope/Module] Root Cause -> Fix & Prevention`
> Rule: Check this file before making changes in these areas. Never repeat the same mistake.

## Quizlet Scraping & Network
- [2026-09-10] [Scraper/Cloudflare] `httpx` and Playwright headless Chromium triggered Cloudflare Bot Management / Turnstile (403 Forbidden & TLS JA3/JA4 fingerprinting) -> Dùng Python standard library `urllib.request.Request` với iOS Mobile User-Agent (`Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)... Quizlet/8.28`) chạy qua `asyncio.to_thread`. Cloudflare whitelist native mobile traffic mà không yêu cầu challenge JS.
- [2026-09-10] [Scraper/Redux] DOM query `.SetPageTerms-terms` thất bại vì Quizlet là client-side Next.js hydrate -> Parse `<script id="__NEXT_DATA__">` trích xuất `pageProps.dehydratedReduxStateKey -> studyModesCommon.studiableData.studiableItems`. Luôn có fallback tìm trong chuỗi JSON nếu structure schema bị thay đổi.

## Azure TTS & Audio Caching
- [2026-09-10] [TTS/Audio Synthesis] Azure TTS đọc to cả các ký hiệu loại từ trong ngoặc ví dụ `conversion (n)` đọc thành *"conversion open parenthesis n close parenthesis"* -> Tạo hàm `cleanTextForTTS()` dùng regex loại bỏ triệt để các tag loại từ `\((?:n|v|adj|adv|prep|conj|pron|phr|idiom|phrase)[^\)]*\)` và dấu ngoặc trước khi gửi payload SSML lên Azure.
- [2026-09-10] [TTS/Quota & Latency] Mỗi lần lật thẻ hoặc bấm phát âm mà gọi thẳng API Azure sẽ gây trễ (300-800ms) và tốn quota -> Xây dựng Two-Tier Cache: Backend lưu file mp3 vào `cache/audio/<md5>.mp3` theo hash `voice:rate:text`, Frontend lưu `Map<string, BlobURL>` trong session để phát lại tức thì (0ms) không gọi mạng lần hai.
- [2026-09-10] [TTS/Prefetch Optimization] Tải trước toàn bộ âm thanh khi người dùng mở bộ từ hoặc đổi giọng gây lãng phí lớn quota Azure TTS khi người dùng chỉ xem vài từ hoặc đổi giọng liên tục -> Xây dựng AudioPrefetchManager với Cửa sổ trượt 10 từ (Sliding Window: từ 1 tải 1-10, từ 2 tải 11) và Chế độ thử giọng 3 từ (Voice Trial Mode: khi đổi giọng chỉ tải 3 từ, người dùng chuyển 2 từ liên tiếp thì mới xác nhận ưng ý và kích hoạt lại cửa sổ trượt 10 từ). Đổi giọng mặc định toàn hệ thống sang `en-GB-SoniaNeural`.

## Frontend UI/UX & Vite Compiler
- [2026-09-10] [Frontend/Vite esbuild] Ký tự `->` đặt thẳng trong JSX gây crash `Unexpected token` khi build/hydrate -> CẤM viết `->` trực tiếp trong text JSX; BẮT BUỘC dùng unicode arrow `→` hoặc HTML entity `&gt;`.
- [2026-09-10] [Frontend/Card Typography] Thẻ Flashcard bị dính liền từ vựng và câu ví dụ thành một dòng dài không phân cách -> Bổ sung `white-space: pre-line`, tạo `termParser.js` tách riêng Headword (chữ to), Badge loại từ (pill nhỏ bên cạnh/dưới), và Example sentences (chữ phụ xuống dòng).
- [2026-09-10] [Frontend/Layout] Thanh navigation thẻ flashcard đặt nhầm phím tắt `[Space] Lật thẻ` vào giữa làm lệch các nút điều hướng Left/Right -> Tách riêng thanh phím tắt (Keyboard shortcuts bar) xuống cạnh dưới độc lập, giữ nguyên cụm điều hướng chính (Prev, Counter, Play Audio, Flip, Next) thẳng hàng và cân đối chuẩn Quizlet.
- [2026-09-10] [Frontend/State & IPA] Tự động điền ngầm IPA toàn bộ thẻ làm mất quyền kiểm soát của người dùng và cập nhật state card làm reset currentIndex thẻ về 0 -> Bỏ auto-enrich ngầm, thêm checkbox tùy chọn tạo IPA khi import, thêm nút tạo IPA tức thì trên từng thẻ; so sánh setId thay vì mảng cards để giữ nguyên index hiện tại khi cập nhật thuộc tính thẻ; luôn set `hasStarted=true` khi người dùng đánh giá thẻ trong TestMode để tránh nhảy về màn hình resume.
