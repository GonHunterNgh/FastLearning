# Báo cáo Audit Cache & Chi phí Azure TTS — 2026-09-30

> Scope: hệ thống 2-tier audio cache (client blob/buffer + server disk `cache/audio/`), đường gọi `/api/tts`, `/api/tts/prefetch`, rate limit liên quan.
> Phương pháp: đọc code thật (không đoán), đo dữ liệu thật từ DB `backend/data/quizfast.db` và ổ đĩa `cache/audio/` (150 file, 8.1 MB).
> **Chưa fix dòng nào** — đây là báo cáo phân tích root cause, fix chờ duyệt.

---

## 1. Số liệu đo được (bộ BT18 — 30 từ)

| Đường gọi | Ký tự tổng | Ghi chú |
|---|---|---|
| 30 headword (play bấm loa mặt trước) | **351** | avg 11.7/từ |
| 30 câu ví dụ (play bấm loa ví dụ) | 1.349 | |
| Prefetch gửi lên server (term thô đã `cleanTextForTTS`) | **1.730** | term thô = `headword + ví dụ` |
| Prefetch cửa sổ 10 từ đầu | 650 | |
| Term thô chưa clean | 1.849 | |

Chi phí Azure (~$16/1M ký tự): headword-only **$0.0056/bộ**, prefetch **$0.0277/bộ** (gấp ~5×).

Toàn DB: 51 key khác nhau — 30/51 key prefetch không khớp bất kỳ key play nào (**dead cache 59%**).

---

## 2. Kiến trúc cache hiện tại & key của từng tầng

| Tầng | Vị trí | Key | Có chứa rate? | Có chứa pitch? |
|---|---|---|---|---|
| T1 `audioBufferCache` | `api.js:45` | `` `${text.toLowerCase()}__${voice}__${rate}` `` | ✅ | ❌ |
| T1 `audioBlobCache` (LRU 60) | `api.js:6` | giống trên | ✅ | ❌ |
| T1 `prefetchedCacheKeys` | `api.js:43` | giống trên (Set) | ✅ | ❌ |
| T2 disk `cache/audio/<md5>.mp3` | `tts_service.py:33-36` | `md5(f"{text}_{rate}_{pitch}".lower() + "_" + voice)` | ✅ | ✅ |

Key format 2 tầng **khác nhau nhưng各自 deterministic** → không phải bug. Bug nằm ở **đoạn text** đưa vào key (xem BUG-1).

---

## 3. BUG (xếp theo mức độ)

### BUG-1 🔴 CRITICAL — Prefetch gửi sai text → cache key lệch hoàn toàn với play

**Root cause:** `audioPrefetchManager.js:96` làm:
```js
const rawWords = slice.map((c) => c.term).filter(Boolean);
```
`c.term` của BT18 là **2 dòng**: `adapt (v)\nThis movie was adapted...`. Sau `cleanTextForTTS` thành 1 chuỗi `"adapt This movie was adapted..."`.

Trong khi `playAudio` chỉ phát `parsedFront.cleanWord` = `"adapt"` (`FlashcardViewer.jsx:237`, `LearnMode.jsx:620`).

**Chứng cứ (đo thật):**
- BT18: `prefetch ∩ play_headword = 0/30`, `prefetch ∩ example = 0/30` → **30/30 file prefetch vô dụng**.
- Toàn DB: 51 key prefetch → 0 key nào khớp key example; chỉ 21/51 khớp headword (những set không có ví dụ inline).
- Ổ đĩa: 150 file → 45 file là "word + example" (do prefetch sinh), 30 file headword (do play sinh), **18 file chết xác nhận** (full-term-only, không key nào đọc lại).

**Hậu quả:**
1. Prefetch **không giúp gì** cho phát âm — mỗi lần bấm loa vẫn miss server cache → gọi Azure thật.
2. Azure bị tính **2 lần** cho cùng 1 thẻ (1 lần full-sentence prefetch + 1 lần headword play).
3. 18+ file rác nằm chờ 15 ngày TTL mới bị xoá.

**Fix (1-2 dòng):** `audioPrefetchManager.js:96`
```js
const rawWords = slice
  .map((c) => { const p = parseCardTerm(c.term); return [p.cleanWord, p.exampleText].filter(Boolean); })
  .flat().filter(Boolean);
```
(Prefetch cả headword lẫn example để phủ đủ 2 nút bấm loa.)

---

### BUG-2 🔴 HIGH — Frontend không gửi `Authorization` cho TTS → người đã đăng nhập vẫn bị 429 ở 10 req/phút

**Root cause:** `bypass_authenticated=True` (`main.py:271`) chỉ bypass khi có header `Bearer` hợp lệ (`rate_limiter.py:75-91`). Nhưng cả 3 chỗ gọi TTS đều **không đính kèm token**:
- `api.js:158` (`/api/tts` play)
- `api.js:275` (`/api/tts/prefetch`)
- `api.js:290` (prefetch head-3)

→ Người dùng đã đăng nhập bị đối xử **y như người lạ**: 10 req/phút.

**Chứng cứ:** `test_ddos_and_rate_limit.py:46` (`test_authenticated_user_bypasses_rate_limit`) **pass được vì test tự gắn** `Authorization: Bearer ...` — test ≠ thực tế, tạo false confidence. `test_anonymous_tts_rate_limited` (dòng 63) chứng minh req thứ 11 = 429.

**Hậu quả (chuỗi lỗi):** BUG-1 làm prefetch không nạp sẵn → mỗi thẻ mới = 1 req `/api/tts` → bấm nhanh ~11 thẻ trong 1 phút → **429 → `throw` → hiện lỗi âm thanh** cho người học. Nặng hơn khi đổi giọng (trial mode head-3 cũng tiêu quota).

**Fix:** đính kèm token vào 3 chỗ trên (đã có helper token ở `api.js:485+`).

---

### BUG-3 🔴 HIGH (tiền + bảo mật) — `/api/tts/prefetch` và `/api/tts/clean-cache` không có rate limit, không auth

- `main.py:328` (`prefetch`) và `main.py:346` (`clean-cache`) **không gắn `@rate_limit`**, không `Depends` auth.
- `prefetch_words` cho phép `max_length=100` từ/lần (`main.py:323`) → 1 script lặp vô hạn = gọi Azure không giới hạn, tốn tiền trực tiếp.
- `clean-cache` cho phép **xoá sạch** cache 15 ngày bất kỳ lúc nào → ép re-synthesis toàn bộ → phối hợp với prefetch = vòng đốt tiền.
- Trong khi đó endpoint **tiết kiệm tiền nhất** (`prefetch`, unlimited) lại open, còn endpoint **chống lộn xộn** (`/api/tts`) mới limit → **limit đặt ngược**.

**Fix:** gắn `@rate_limit(...)` cho cả 2 + yêu cầu Bearer token; cân nhắc giới hạn tổng số từ prefetch/phút.

---

### BUG-4 🟠 MEDIUM — Đánh dấu `prefetchedCacheKeys` trước khi request thành công

`api.js:268-271` mark key vào Set **ngay trước** khi `fetch('/api/tts/prefetch')` chạy; nếu request fail (mạng, 429, 500) thì catch chỉ `console.warn` (`api.js:311-313`) và **không rollback**.

→ Cả phiên, các từ đó bị `filter` ở `api.js:260` loại khỏi mọi lần prefetch sau → **prefetch chết im lặng** cho tới khi reload trang.

**Fix:** mark sau khi `res.ok`, hoặc xoá key trong `catch`.

---

### BUG-5 🟠 MEDIUM — `audioBufferCache` không có giới hạn (memory leak)

`api.js:45` — chỉ `set` (`api.js:177`), **không eviction, không clear**, không tái lập khi đổi giọng. Trong khi `audioBlobCache` có LRU 60.

Ước lượng: AudioBuffer ~150-400 KB/thẻ (voice + example 2-4s) → phiên học dài nhiều bộ có thể phình hàng chục MB; không bao giờ được giải phóng cho tới khi F5.

**Fix:** LRU cap (vd. 60, đồng bộ với blob cache) hoặc clear khi `onVoiceChange`.

---

### BUG-6 🟠 MEDIUM (bảo mật) — `speech_region` không validate → SSRF / URL injection

`main.py:280-284` nhận `req.speech_region` từ client rồi truyền thẳng vào `tts_service.py:136`:
```python
url = f"https://{self.speech_region}.tts.speech.microsoft.com/cognitiveservices/v1"
```
`validate_ssml_params` chỉ validate `voice/rate/pitch` (`tts_service.py:17-31`), **không validate region**. Client gửi `speech_region="attacker.tld#"` → host bị đổi, server thành proxy gọi ra ngoài (kèm key header).

**Fix:** whitelist region theo regex `^[a-zA-Z0-9\-]+$` (hoặc chỉ cho phép 1 danh sách Azure region cố định).

---

### BUG-7 🟡 LOW-MEDIUM — Cache Quizlet match theo substring → lấy nhầm bộ từ

`quizlet_scraper.py:250-253`:
```python
(StudySet.id.like(f"%{quizlet_id}%"))
| (StudySet.description.like(f"%{quizlet_id}%"))
```
ID `"123"` khớp substring `"1234"`, và khớp cả khi ID chỉ xuất hiện vô tình trong mô tả → **lấy nhầm bộ từ của người khác** và còn ghi ngược vào `quizlet_cache` (`quizlet_scraper.py:265`), làm cache chung bị nhiễm dữ liệu sai vĩnh viễn (không TTL).

**Fix:** match exact (`==` / `description LIKE '%[quizlet:<id>:%'` — đã có sẵn pattern chuẩn ở nhánh thứ 2).

---

### BUG-8 🟡 LOW — Chống đốt tiền không nhất quán: 300 ký tự vs 500 ký tự vs không giới hạn

- `main.py:273` chặn `>300` ký tự cho `/api/tts`.
- Pydantic `max_length=500` (`main.py:225`) → mâu thuẫn nội tại (301-500 trả 400 của handler thay vì 422).
- `/api/tts/prefetch` **không giới hạn độ dài từng từ** → lọt lỗ đúng cái được thiết kế để chặn đốt tiền.
- Nguy cơ thật: thẻ có example >300 ký tự → bấm loa ví dụ **luôn 400**, trong khi prefetch vẫn sinh file được.

---

### BUG-9 🟡 LOW — Ghi file cache không nguyên tử

`tts_service.py:153`: `cache_file.write_bytes(data)` ghi thẳng vào file cuối. Nếu process chết giữa chừng → file mp3 cụt, nhưng `cache_file.exists()` vẫn `True` → **phát lỗi audio vĩnh viễn** cho tới khi TTL 15 ngày xoá.

**Fix:** ghi `*.tmp` rồi `os.replace()` (atomic).

---

### BUG-10 ⚪ INFO — Hai điểm nhỏ khác

- `main.py:291` `get_cached_file()` + `synthesize_speech()` (`tts_service.py:110`) → **stat disk 2 lần**/request.
- Khi client truyền `speech_key`, `main.py:281` **new TTSService mỗi request** → mất dedup `_active_tasks` (`tts_service.py:119`) → request đồng thời cùng text vẫn gọi Azure 2 lần.
- `audioBlobCache` LRU revoke URL (`api.js:23`) có thể cắt audio đang phát nếu key vừa bị dùng lại bị đẩy ra (rủi ro thấp).
- `fetchBatchPhonetics` (`api.js:413`) không memoize client → mỗi thẻ 1 POST; server tính local bằng `eng_to_ipa` nên chỉ tốn network, không tốn tiền.

---

## 4. Ma trận kiểm thử hiện có (khoảng trống)

| Hành vi | Test hiện có | Đủ? |
|---|---|---|
| 429 khi anonymous | `test_ddos_and_rate_limit.py:63` | ✅ |
| Bypass khi có token | `test_ddos_and_rate_limit.py:46` | ⚠️ test tự gắn token, **frontend không gắn** → false pass |
| Chặn >300 ký tự | `test_ddos_and_rate_limit.py:80` | ✅ |
| Prefetch gửi đúng số từ / voice trial | `test_prefetch_playwright.py` | ✅ |
| **Prefetch → play tái sử dụng cache (không gọi Azure lần 2)** | ❌ không có | **chính là BUG-1** |
| Prefetch fail → retry được | ❌ | BUG-4 |
| `/api/tts/prefetch` bị rate limit | ❌ | BUG-3 |

---

## 5. Đề xuất thứ tự fix

1. **BUG-1** (`audioPrefetchManager.js:96`) — 1-2 dòng, gỡ 50% chi phí thừa + 59% cache chết.
2. **BUG-2** (`api.js:158,275,290`) — gắn Bearer token, hết 429 oan.
3. **BUG-3** — thêm `@rate_limit` + auth cho `prefetch`/`clean-cache`.
4. **BUG-4, BUG-5** — rollback mark + LRU cho buffer cache.
5. **BUG-6, BUG-7, BUG-8, BUG-9** — hardening, làm theo đợt.
6. Thêm test hồi quy: *prefetch xong, play lại → `X-Audio-Cached: true`, không tăng số file trên disk*.

---

## 6. Tóm tắt 1 dòng

Prefetch đang gửi **"từ + câu ví dụ"** còn play đọc **"căng bản từ"** → 0/30 key trùng (30/30 file rác, Azure tính gấp đôi), cộng thêm frontend **không gửi token** nên mọi lượt phát âm đầu tiên vẫn nằm trong hạn mức 10 req/phút của người lạ → lỗi âm thanh khi học nhanh. Fix tối thiểu 2 chỗ, cộng 3 endpoint TTS chưa được rate limit.
