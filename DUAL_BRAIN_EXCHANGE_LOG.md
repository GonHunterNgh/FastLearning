# Fast Dual-Brain Log (Antigravity ↔ OpenCode)
- **Thời gian**: `2026-10-27 12:06:32` (`102.77s`)
- **OpenCode Model**: `opencode/deepseek-v4.1-flash-free`
- **Task**: Yêu cầu: 1. Quét và che giấu/xóa sạch toàn bộ thông tin công nghệ nội bộ phía Frontend UI, Network API responses, bundle assets, landing page (Kokoro TTS, Azure Speech, ONNX, dung lượng ~290MB, quota Azure, các đoạn text lộ cách thức hoạt động cho dev khác). 2. UI Cài đặt Âm thanh trong SettingsModal.jsx: Bỏ hẳn toggle bật/tắt phát âm offline/online (hệ thống tự động phát local và fast fallback sang server TTS, user không cần bật tắt), xóa sạch từ Azure khỏi toàn bộ UI, giữ nguyên chọn giọng đọc + tốc độ + nút nghe thử, ẩn hoàn toàn con số 290MB, và gom 3 nút xóa bộ nhớ (xóa từ, xóa model, xóa tất cả) thành ĐÚNG 1 NÚT duy nhất 'Xóa bộ nhớ đệm'. 3. Phân tích rủi ro Pre-Mortem, xử lý backward compatibility (localStorage, IndexedDB keys, sets data) và lập kế hoạch thực hiện từng bước.

---

## Kế hoạch và Phân tích từ OpenCode
# Báo cáo trước khi vào việc

> ⚠️ **Claude-mem đang ngắt ghi bộ nhớ** (không ảnh hưởng task này, nhưng cần bạn bấm restart):
> `Custom OpenAI-compatible endpoint not found (status 404): {"status":404,"message":"This model is no longer free. To continue using LongCat, switch to the paid 'meituan/longcat-2.0'."}`
> → Bấm: http://localhost:37701/restart (hoặc `npx claude-mem restart`). Mình không tự restart worker.

Theo yêu cầu: **không gọi tool, không đọc file, xuất trực tiếp**. Vì vậy mọi tên file/đường dẫn dưới đây là *giả thuyết có căn cứ từ `AGENTS.md` của repo* — Phase 0 của kế hoạch là bước xác nhận bằng `grep` trước khi sửa. Không dispatch subagent/lane nào trong lượt này.

---

# KẾ HOẠCH KIẾN TRÚC: "ZERO-TECH-DISCLOSURE" + TÁI CẤU TRÚC UI ÂM THANH

**ID:** `wave-3-audio-privacy-ux`
**Branch:** `develop` · **Gate:** HUMAN GATE #1 (plan) → HUMAN GATE #2 (ship)
**Class:** **B** (cross-cutting: UI + network contract + cache keys) — không phải C vì không đổi dependency/migration.

---

## 0. SCOPE LOCK

### 0.1 Mục tiêu (must-haves)

| # | Mục tiêu | Tiêu chí nghiệm thu (binary) |
|---|---|---|
| G1 | Không còn **bất kỳ** chuỗi nào tiết lộ engine/thương hiệu/dung lượng trong UI, copy, aria-label, meta, toast, error message | Guard test scan `dist/` trả về **0 hit** với bộ regex cấm |
| G2 | API response công khai không chứa tên engine, provider, byte-size, quota nội bộ | Response snapshot test: chỉ còn `{available, capabilities{...}, retryAfterSeconds}` |
| G3 | `SettingsModal` bỏ toggle offline/online; hệ thống tự quyết engine | Không còn control toggle trong DOM; 4 test hành vi auto-policy pass |
| G4 | UI không còn chữ "Azure"/"Kokoro"/"ONNX"/"290 MB" | Guard test + Playwright text-assert |
| G5 | Giữ nguyên chọn giọng + tốc độ + nút nghe thử | Playwright: đổi giọng → phát → assert 1 request `/api/tts` (hoặc local) thành công |
| G6 | 3 nút xóa gộp thành **1 nút "Xóa bộ nhớ đệm"** | Chỉ 1 button; xóa đúng 3 phạm vi client; **không** tạo đường xóa cache server |
| G7 | Zero mất dữ liệu người dùng cuối | Migration shim: đọc key cũ → map sang state mới; test migrate 5 key cũ |

### 0.2 Non-goals (chống scope creep)

- ❌ **Không** chống devtools/network sniffing. Mục tiêu là *không tiết lộ bằng văn bản*, không phải bảo mật. Không mã hóa model, không random tên file mỗi build (phá cache CDN).
- ❌ **Không** đổi schema `sets` / card JSON.
- ❌ **Không** đổi định dạng cache key `md5(voice:rate:text)` — đụng vào là mất toàn bộ cache đã trả phí (AGENTS §2.5).
- ❌ **Không** thêm endpoint/đường xóa `cache/audio/` phía server (AGENTS §2.5: "không tái thêm bất kỳ đường xoá cache nào").
- ❌ **Không** đổi voice ID gửi lên API (chỉ đổi **nhãn hiển thị**).
- ❌ Không refactor `kokoroWorker.js` logic; chỉ đổi tên file + copy.

### 0.3 Ràng buộc bất khả xâm phạm (từ AGENTS.md)

1. `cleanTextForTTS()` là cửa duy nhất trước khi gọi audio (§2.2).
2. Key parity: prefetch text == play text == SSML text (§2.5).
3. `atomic_write_bytes` cho mọi ghi file audio server (§2.5).
4. BYOK `key_hash` namespace giữ nguyên (§2.5).
5. Responsive 2 đầu ≥/≤ 768px, `var(--text-primary)` (§2.6).
6. Nút con trong card phải `stopPropagation` (§2.8).
7. Không commit `verify_*.py`, `artifacts/` (§2.13).
8. Playwright inject `quizfast_user_v1` + `quizfast_token_v1` (§2.11) → **tên key này không được đổi**.

---

## 1. LEAK SURFACE INVENTORY — 7 tầng rò rỉ

Đây là phần quan trọng nhất: hầu hết các lần "ẩn tech" thất bại vì chỉ sửa JSX. Liệt kê đủ 7 tầng:

| Tầng | Ví dụ rò rỉ điển hình | Nơi cần soát |
|---|---|---|
| **L1 — UI text trực tiếp** | "Kokoro On-Device TTS", "Azure Speech fallback", "~290MB", "Quota 45 từ/phút" | `SettingsModal.jsx`, `LibraryHome`, `Card`, `Lobby`, empty-state, tooltip `title=`, `alt=`, `aria-label=`, `placeholder=` |
| **L2 — Copy gián tiếp** | "Đang tải model AI 290MB…", "Đang dùng giọng cloud", "Bộ nhớ đệm model ONNX" | Toast, confirm dialog, error state, skeleton text, help modal, changelog, FAQ, onboarding, footer |
| **L3 — Network response** | `{"engine":"kokoro","provider":"azure","modelBytes":304087040,"quotaPerMinute":45}` | `/api/tts`, `/api/tts/status`, `/api/tts/prefetch`, `/api/health`, `/api/config`, header `X-Cache-Engine` |
| **L4 — Schema disclosure** | `/openapi.json`, `/docs`, `/redoc` lộ toàn bộ tên field + docstring tiếng Anh mô tả Azure | `FastAPI(docs_url=..., openapi_url=...)` — **phải tắt ở prod** |
| **L5 — Bundle/assets** | `dist/assets/kokoroWorker-abc123.js`, `/models/kokoro-v1.0-int4.onnx`, `sourcemap`, `VITE_AZURE_*` inline | `vite.config.js`, `index.html` preload, `manifest.webmanifest`, `sw.js` precache list, `import.meta.env` |
| **L6 — Console/log/error** | `console.log('[azure-tts] key ok')`, stacktrace `azure.cognitiveservices.speech` | `api.js`, `kokoroWorker.js`, global error boundary, Sentry/analytics breadcrumb + event name `tts_engine=kokoro` |
| **L7 — Metadata/hạ tầng** | `<meta name="description">`, `og:`, `Server: uvicorn`, `X-Powered-By`, CSP report, `robots.txt` trỏ `/docs` | `index.html`, response headers, nginx/uvicorn config |

### 1.1 Bộ regex "forbidden tokens" (nguồn sự thật duy nhất)

```js
// frontend/tests/no-tech-disclosure.test.js  (node --test, Class A)
export const FORBIDDEN = [
  /\bazure\b/i, /cognitiveservices/i, /\bspeech\s*services?\b/i,
  /\bkokoro\b/i, /\bonnx\b/i, /\bwasm\s*simd\b/i, /\bq4\b|\bint4\b/i,
  /290\s*mb|304[,.]?087[,.]?040|\bmb\b\s*(model|giọng)/i,
  /quota/i, /rate\s*limit\s*(azure|tts)/i,
  /fallback\s*(server|cloud|azure)/i,
  /offline\s*(tts|voice|engine)/i,
];
// scan: frontend/src/**/*.{js,jsx,css,json} + frontend/dist/**/*.{js,css,html,json}
// allowlist: file license/NOTICE, .md docs, backend/**
```

> **Quy tắc vàng:** mọi từ bị cấm phải **có trong allowlist kèm lý do** hoặc biến mất. Không có ngoại lệ "chỉ comment thôi".

### 1.2 Lệnh kiểm kê (Phase 0 — chạy thật, không đoán)

```bash
cd /Users/nguyenthoai/opencode/test
# 1) Toàn bộ hit trong source frontend
grep -rniE "azure|kokoro|onnx|int4|290\s?mb|quota|speech service|wasm" frontend/src frontend/index.html frontend/public
# 2) Hit trong build output (bằng chứng thật sự người dùng thấy)
npm run build --prefix frontend && grep -rniE "azure|kokoro|onnx|290|quota" frontend/dist
# 3) Hit phía server (response/error/docstring)
grep -rniE "azure|kokoro|onnx|provider|engine" backend --include=*.py -l
# 4) Voice ID vs label
grep -rn "SoniaNeural\|local-nu-anh-nhe" frontend/src backend
# 5) Key lưu trữ hiện tại (compat)
grep -rn "localStorage\.\(get\|set\|remove\)Item" frontend/src | sed 's/.*Item(//' | cut -d, -f1 | sort -u
grep -rn "indexedDB.open\|objectStore\|createObjectStore" frontend/src
```

**Đầu ra Phase 0 = bảng L1–L7 đã điền + danh sách key chính xác.** Không sửa dòng nào trước khi có bảng này.

---

## 2. KIẾN TRÚC CHE GIẤU — 3 ranh giới (không phải 30 chỗ sửa lẻ)

Nguyên tắc Ponytail: **một cửa** cho mỗi loại thông tin, thay vì rải `if` khắp nơi.

### 2.1 Ranh giới A — Copy Layer (build-time)

Tạo **một** file duy nhất `frontend/src/copy/audioCopy.js`:

```js
// Nhãn hiển thị DUY NHẤT cho audio. Không nơi nào khác được viết chuỗi audio.
export const AUDIO_COPY = {
  sectionTitle: 'Âm thanh',
  voiceLabel: 'Giọng đọc',
  speedLabel: 'Tốc độ',
  speedSlow: 'Chậm', speedNormal: 'Bình thường', speedFast: 'Nhanh',
  testButton: 'Nghe thử',
  testSample: 'Good morning',           // câu mẫu, đã qua cleanTextForTTS
  cacheSectionTitle: 'Bộ nhớ đệm',
  cacheHint: 'Âm thanh đã tải và giọng đọc lưu trên thiết bị này.',
  clearButton: 'Xóa bộ nhớ đệm',
  clearConfirmTitle: 'Xóa bộ nhớ đệm?',
  clearConfirmBody: 'Toàn bộ âm thanh đã lưu và giọng đọc tải sẵn trên thiết bị này sẽ bị xóa. Từ vựng và học phần của bạn KHÔNG bị ảnh hưởng. Bạn sẽ cần tải lại khi nghe lần tới.',
  clearing: 'Đang xóa…',
  cleared: 'Đã xóa bộ nhớ đệm',
  preparingVoice: 'Đang chuẩn bị giọng đọc…',   // thay cho "tải 290MB"
  voiceReady: 'Giọng đọc đã sẵn sàng',
  voiceUnavailable: 'Không phát được âm thanh. Vui lòng thử lại.',
  retryAfter: (s) => `Vui lòng thử lại sau ${s} giây.`,
};
```

**Quy tắc lint (thêm vào guard test):** trong `frontend/src/components/**` cấm literal chứa `/(giọng|âm thanh|audio)/i` ngoài file copy — tránh copy trôi nổi. (Ponytail: chỉ bật rule này cho folder components, không toàn repo.)

### 2.2 Ranh giới B — Voice Catalog: tách **label** khỏi **id**

Đây là mấu chốt backward-compat. UI hiển thị tiếng Việt, API vẫn nhận id cũ 100%.

```js
// frontend/src/services/voiceCatalog.js
export const VOICE_CATALOG = [
  { id: 'en-GB-SoniaNeural',  label: 'Anh – Nữ (chuẩn)' },   // id KHÔNG đổi
  { id: 'local-nu-anh-nhe',   label: 'Anh – Nữ, nhẹ nhàng' },
  { id: 'local-nu-my-tre',    label: 'Mỹ – Nữ, trẻ' },
  { id: 'local-nam-my-teen',  label: 'Mỹ – Nam, trẻ' },
];
export const DEFAULT_VOICE_ID = 'en-GB-SoniaNeural';
export const labelOf = (id) => VOICE_CATALOG.find(v => v.id === id)?.label ?? VOICE_CATALOG[0].label;
```

**Test bắt buộc:** `assert(request.body.text !== undefined && VOICE_CATALOG.some(v => v.id === request.body.voice))` — cấm gửi label lên network. Cache key vẫn là `md5(voice:rate:text)` với `voice` = id → **không mất 1 byte cache nào**.

### 2.3 Ranh giới C — Public DTO (server-side allowlist)

Thay vì "xóa field khỏi dict" (dễ tái phát khi ai đó thêm field), dùng **allowlist DTO** — field mới mặc định không lộ:

```python
# backend/schemas/audio_public.py
from pydantic import BaseModel

class AudioCapabilities(BaseModel):
    canPlay: bool = True
    canCacheLocally: bool = True   # true/false, KHÔNG nói "kokoro"
    canPrefetch: bool = True

class AudioStatusPublic(BaseModel):
    available: bool
    capabilities: AudioCapabilities
    retryAfterSeconds: int | None = None
    # KHÔNG có: engine, provider, modelBytes, quota, voiceCount, region
```

Áp dụng cho: `/api/tts/status` (nếu có), `/api/health`, `/api/config`, và **mọi error body**.

```python
# backend/main.py (hoặc middleware) — exception sanitizer
GENERIC_AUDIO_ERROR = {"code": "audio_unavailable", "message": "Không phát được âm thanh."}
# map: ProviderError/SDK exception -> log full nội bộ (logger.exception) -> trả GENERIC
# Cấm: str(exc) vào response, cấm `detail=str(e)` của FastAPI cho route audio
```

**Tắt schema disclosure ở prod:**

```python
app = FastAPI(
    docs_url="/docs" if settings.env != "production" else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.env != "production" else None,
)
```

+ kiểm tra static mount không list directory cho `/models`, `/cache`.

### 2.4 Bundle hardening (`vite.config.js` + renames)

| Việc | Chi tiết | Lý do |
|---|---|---|
| `build.sourcemap = false` (prod) | hoặc `'hidden'` + upload riêng | sourcemap phục hồi nguyên comment/JSX |
| Tên worker trung tính | `git mv frontend/src/workers/kokoroWorker.js frontend/src/workers/voiceWorker.js` | tên file xuất hiện trong Network tab & `dist/assets/` |
| `output.chunkFileNames` | `'assets/v-[hash].js'`, `entryFileNames: 'assets/app-[hash].js'` | tên chunk mặc định lấy từ module name |
| Xóa mọi `VITE_*` không cần | đặc biệt key/region | `import.meta.env` bị inline vĩnh viễn vào bundle |
| `manifest.webmanifest` | `name/short_name` không chứa engine | |
| `sw.js` precache | chỉ precache app shell, **không** precache model; đặt `CACHE_VERSION` mới | tránh user thấy bundle cũ có chữ Azure 7 ngày |
| `index.html` | bỏ `<link rel="preload" as="fetch" href="/models/...">`, bỏ meta description kỹ thuật | |

> **Quyết định (Ponytail):** chỉ `git mv` **1 file worker**. Không rename hàng loạt, không hash tên model (phá HTTP cache + CDN, đổi lấy lợi ích ~0 vì devtools vẫn thấy).

---

## 3. ĐẶC TẢ UI MỚI — `SettingsModal.jsx` (Audio Section)

### 3.1 Trước → Sau

| Trước | Sau |
|---|---|
| Toggle "Phát âm offline" / "Ưu tiên online" | **Xóa hẳn**. Không thay bằng control nào. |
| Dropdown giọng (kèm mô tả "Azure Neural", "Kokoro 290MB") | Dropdown 4 nhãn tiếng Việt từ `VOICE_CATALOG`, mô tả ≤ 6 từ |
| Text "~290MB" / progress "Đang tải 290MB model" | `preparingVoice` → progress **%** thuần, hoặc ẩn hoàn toàn nếu < 1.5s |
| Nút "Xóa từ đã lưu" / "Xóa model" / "Xóa tất cả" | **1 nút**: `Xóa bộ nhớ đệm` |
| Ghi chú "Azure quota 45 từ/phút" | Không có. Chỉ hiện `retryAfter` khi thực sự bị chặn, dạng câu tự nhiên |
| Tốc độ slider `-50%..+50%` | Giữ nguyên (map sang `rate` y hệt — không đổi payload) |
| Nút "Nghe thử" | Giữ nguyên vị trí, đổi nhãn theo copy layer |

### 3.2 Component contract (giữ nhỏ)

```jsx
// SettingsModal.jsx — audio section
const [voiceId, setVoiceId] = useState(getVoicePreference());   // có migration
const [rate, setRate]       = useState(getRatePreference());     // y hệt key cũ
const [clearState, setClearState] = useState('idle');            // idle|confirm|clearing|done

<AudioSection>
  <label>{AUDIO_COPY.voiceLabel}</label>
  <select value={voiceId} onChange={...}>          // value = id, text = label
    {VOICE_CATALOG.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
  </select>

  <label>{AUDIO_COPY.speedLabel}</label>
  <input type="range" min={-50} max={50} step={10} value={rate} .../>
  <span>{rateLabel(rate)}</span>                    // "Chậm / Bình thường / Nhanh"

  <button onClick={handleTest}>{AUDIO_COPY.testButton}</button>

  <div className="settings-hint">{AUDIO_COPY.cacheHint}</div>
  <button className="btn-danger-outline" onClick={() => setClearState('confirm')}>
    {clearState === 'clearing' ? AUDIO_COPY.clearing : AUDIO_COPY.clearButton}
  </button>
</AudioSection>
```

**A11y / mobile (AGENTS §2.6, §2.12):**
- `onClick` của mọi nút audio: `e.stopPropagation()` nếu nằm trong card (§2.8).
- Modal `z-index: 1200` + `padding-bottom: env(safe-area-inset-bottom)`.
- `select`/`button` mobile: `width: 100%; white-space: nowrap;`.
- Nút xóa dùng `aria-describedby` trỏ tới `cacheHint` (mô tả phạm vi) — thay cho việc user phải đoán.
- Không dùng màu đỏ-only để báo nguy hiểm: kèm icon + text.

### 3.3 Hành vi nút "Xóa bộ nhớ đệm" — hợp nhất 3 phạm vi, KHÔNG đụng server

```js
// frontend/src/services/clearAudioCache.js
export async function clearAudioCache() {
  const report = { memory: 0, indexed: 0, voice: 0, failed: [] };
  try { report.memory = revokeAllBlobUrls(); } catch (e) { report.failed.push('memory'); }
  try { report.indexed = await localAudioStorage.clearAll(); } catch (e) { report.failed.push('indexed'); }
  try { report.voice = await voiceWorker.clearArtifacts(); } catch (e) { report.failed.push('voice'); }
  return report;   // UI: nếu failed.length -> toast "Đã xóa một phần, thử lại"
}
```

| Phạm vi | Nguồn | Xóa? | Ghi chú |
|---|---|---|---|
| Blob URL trong RAM (LRU 60) | `api.js` | ✅ | revoke để giải phóng |
| IndexedDB audio | `localAudioStorage.js` | ✅ | giữ nguyên **tên DB/store** |
| Artifacts giọng đọc (Cache Storage / OPFS) | `voiceWorker.js` | ✅ | lần sau tự tải lại |
| `cache/audio/*.mp3` server | backend | ❌ **TUYỆT ĐỐI KHÔNG** | AGENTS §2.5 — cache server là vĩnh viễn, đã trả phí |
| Sets / cards / tài khoản | `storage.js` | ❌ | khác biệt rõ trong confirm text |

**Không có nút "Xóa tất cả" kiêm xóa dữ liệu học.** Nếu bản cũ có nút đó xóa cả sets → **phải giữ** đường xóa dữ liệu học ở nơi khác (Account/Danger zone) chứ không gộp vào đây, tránh "mất oan học phần". → **Open question #1** (xem §10).

### 3.4 Auto Engine Policy (thay toggle) — "local-first nhưng không bao giờ bắt user chờ"

```js
// frontend/src/services/enginePolicy.js
export function decideEngine(ctx) {
  // ctx = { supportsWorker, storageQuotaOk, modelReady, saveData,
  //         effectiveType, onWifi, legacyPrefersServer }
  if (!ctx.supportsWorker || !ctx.storageQuotaOk) return 'server';
  if (ctx.legacyPrefersServer) return 'server';                 // tôn trọng user cũ
  if (ctx.saveData || ['slow-2g','2g','3g'].includes(ctx.effectiveType)) return 'server';
  if (ctx.modelReady) return 'local';                            // instant, 0ms
  return ctx.onWifi ? 'server+warm' : 'server';                  // warm ngầm, phát ngay bằng server
}
```

Bất biến (invariants) — mỗi cái 1 test:

| ID | Bất biến |
|---|---|
| I1 | Lần phát đầu tiên **luôn** < 1.5s: nếu model chưa sẵn → server, không chặn |
| I2 | `local` lỗi/timeout 2.5s → fallback server **ngay trong cùng lần gọi**, user không thấy lỗi |
| I3 | Sau 3 lần local fail liên tiếp → `degraded=true` cho hết session, không thử lại |
| I4 | `saveData` hoặc mạng chậm → **không bao giờ** tải artifact giọng đọc |
| I5 | `legacyPrefersServer` (từ key cũ) → luôn server, không hiện UI giải thích |
| I6 | Fallback **không** log tech ra console production; chỉ `logger.debug` bị strip |

> Đây là chỗ `silent-failure-hunter` sẽ soi: fallback ngầm là *đúng* về UX nhưng phải có **telemetry nội bộ** (counter, không PII, không tên engine trong event name public) để không mất khả năng debug.

---

## 4. BACKWARD COMPATIBILITY MATRIX

| Tài sản | Rủi ro nếu đổi | Quyết định | Cơ chế |
|---|---|---|---|
| `localStorage` **setting giọng** (vd `quizfast_voice_v1`) | User nghe giọng khác đột ngột | **GIỮ NGUYÊN KEY** | Không đổi tên. Chỉ map id→label khi render. |
| `localStorage` **tốc độ** | Mất cài đặt | GIỮ NGUYÊN KEY | — |
| `localStorage` **toggle offline cũ** (`*_offline_*`) | User từng tắt offline (tiết kiệm data) nay bị tải 290MB | **GIỮ key, đọc 1 lần, map thành `legacyPrefersServer`** | `migrateAudioPrefs()`: đọc → nếu `false` thì `legacyPrefersServer=true`; **không xóa key** (rollback an toàn) |
| `quizfast_user_v1`, `quizfast_token_v1` | Vỡ toàn bộ Playwright (§2.11) | **CẤM ĐỔI** | Guard test assert 2 key tồn tại trong `storage.js` |
| `quizfast_*` khác (sets, folders, recent, session progress) | Mất dữ liệu học | **CẤM ĐỔI** | Không chạm |
| **IndexedDB** `dbName` + `storeName` | Mất cache audio → tải lại hàng loạt | **CẤM ĐỔI** (`open(name, version)` giữ nguyên) | Chỉ đổi *nhãn UI* nói về nó |
| **Cache key** `md5(voice:rate:text)` | Mất 100% cache + lệch SSML parity | **CẤM ĐỔI** | Voice **id** không đổi; `cleanTextForTTS` không đổi |
| **Cache Storage / OPFS** tên artifact giọng | Tải lại model | GIỮ tên vật lý, chỉ đổi tên **file source JS** | Không đổi URL model |
| `sets` JSON schema | Vỡ import/export | **KHÔNG CHẠM** | — |
| API contract `/api/tts` | Client cũ (PWA cache) gửi field lạ | **Additive-only**: không xóa field request; response chỉ *bớt* field không dùng | Version banner không cần |
| Service Worker cache cũ | User thấy chữ Azure thêm nhiều ngày | **BẮT BUỘC** bump `CACHE_VERSION` + `skipWaiting` | Verify: hard-reload → text biến mất |
| Playwright selectors theo text | Test đỏ hàng loạt | Chuyển sang `data-testid="audio-voice"`… | Update test **cùng commit** |
| Snapshot response cũ | Test fail | Regenerate snapshot, review diff bằng mắt | — |

**Migration shim (1 file, ~30 dòng, có test):**

```js
// frontend/src/services/migrateAudioPrefs.js
const LEGACY_OFFLINE_KEYS = ['quizfast_tts_offline_v1', 'quizfast_offline_enabled']; // xác nhận ở Phase 0
export function migrateAudioPrefs(store = localStorage) {
  if (store.getItem('quizfast_audio_prefs_v') === '2') return;         // idempotent
  let prefersServer = false;
  for (const k of LEGACY_OFFLINE_KEYS) {
    const v = store.getItem(k);
    if (v === 'false' || v === '0') prefersServer = true;              // user từng tắt offline
  }
  store.setItem('quizfast_audio_legacy_server', prefersServer ? '1' : '0');
  store.setItem('quizfast_audio_prefs_v', '2');
  // KHÔNG xóa key cũ -> rollback về build trước vẫn hoạt động
}
```

---

## 5. KẾ HOẠCH STEP-BY-STEP

### Phase 0 — Inventory & Baseline (không sửa code) · 30–45 phút
| Bước | Việc | Evidence |
|---|---|---|
| 0.1 | Chạy 5 lệnh grep ở §1.2, điền bảng L1–L7 | paste raw output vào `.scratch/work/wave-3-audio-privacy-ux.md` |
| 0.2 | Liệt kê chính xác key localStorage/IndexedDB + tên file worker + `docs_url` hiện tại | danh sách key |
| 0.3 | Baseline gate: `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py -q` + `node --test frontend/tests/*.test.js` + `npm run build --prefix frontend` | 3 exit code = 0 |
| 0.4 | Viết work item + **HUMAN GATE #1** | — |

> Chưa qua G1 thì **không** sửa file nào.

### Phase 1 — Guard test trước (TDD đỏ) · 45 phút · Class A
| Bước | Việc | Acceptance |
|---|---|---|
| 1.1 | `frontend/tests/no-tech-disclosure.test.js` với `FORBIDDEN` §1.1 + allowlist rỗng ban đầu | Test **FAIL**, in ra đúng danh sách hit (đỏ vì lý do đúng) |
| 1.2 | `frontend/tests/audio-prefs-migration.test.js` (5 case: key vắng, `'false'`, `'0'`, idempotent, key lạ) | FAIL |
| 1.3 | `backend/tests/test_audio_public_contract.py`: assert response keys ⊆ allowlist | FAIL |
| 1.4 | `frontend/tests/engine-policy.test.js`: I1–I6 | FAIL |

### Phase 2 — Server sanitize (độc lập, có thể song song) · 60 phút · Class B
| Bước | Việc | File (xác nhận P0) | Acceptance |
|---|---|---|---|
| 2.1 | Thêm `AudioStatusPublic` + `AudioCapabilities` | `backend/schemas/audio_public.py` | 1.3 xanh |
| 2.2 | Route audio trả DTO allowlist; bỏ field `engine/provider/*Bytes` | `backend/routers/tts.py` (hoặc tương đương) | snapshot diff reviewed |
| 2.3 | Exception sanitizer cho route audio + `/api/health` | `backend/main.py` | test: raise `RuntimeError("azure key invalid")` → client chỉ thấy `audio_unavailable` |
| 2.4 | `docs_url/openapi_url=None` khi `env=production` | `backend/main.py` | `curl -s -o /dev/null -w '%{http_code}' localhost:8000/openapi.json` → 404 (prod) |
| 2.5 | Rà static mount `/models`, `/cache` không list dir | `backend/main.py` | `curl /models/` → 404 |
| 2.6 | Gate: `pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_audio_public_contract.py -q` | exit 0 |

### Phase 3 — Copy Layer + Voice Catalog · 60 phút · Class B
| Bước | Việc | Acceptance |
|---|---|---|
| 3.1 | Tạo `copy/audioCopy.js`, `services/voiceCatalog.js` | lint không literal trong components |
| 3.2 | Thay toàn bộ chuỗi audio trong `SettingsModal.jsx` + toast + error boundary bằng `AUDIO_COPY` | Guard test còn hit = 0 với `frontend/src` (trừ allowlist) |
| 3.3 | `select` dùng `value=id`, `text=label`; **không** đổi state lưu trữ | 1.2 + Playwright: đổi giọng → request body `voice` ∈ ids |
| 3.4 | Xóa mọi `console.log` có tech trong `api.js`, worker → `logger.debug` (strip ở prod) | `grep -n "console.log" frontend/src` sạch |

### Phase 4 — Auto Engine Policy (bỏ toggle) · 90 phút · Class B
| Bước | Việc | Acceptance |
|---|---|---|
| 4.1 | `services/enginePolicy.js` + `migrateAudioPrefs.js` | 1.2 & 1.4 xanh |
| 4.2 | Gọi `migrateAudioPrefs()` 1 lần trong `App` bootstrap (trước khi đọc pref) | idempotent test |
| 4.3 | `playAudio()` dùng `decideEngine()`; fallback trong cùng call, timeout 2.5s | manual: DevTools offline-switch → vẫn phát |
| 4.4 | Xóa UI toggle (JSX + CSS + state + handler) — **xóa cả test cũ** liên quan | `grep -rn "toggle.*offline\|offline.*toggle" frontend/src` = 0 |
| 4.5 | Progress text dùng `%`/`preparingVoice`, không MB | Guard test |
| 4.6 | Telemetry counter nội bộ: `fallback_count`, `local_fail_count` (không tên engine trong event public) | unit test gọi 1 lần/fallback |

### Phase 5 — Gộp 3 nút xóa · 60 phút · Class B
| Bước | Việc | Acceptance |
|---|---|---|
| 5.1 | `services/clearAudioCache.js` (3 phạm vi, report lỗi từng phần) | unit test: giả lập 1 store throw → `failed=['indexed']`, không throw |
| 5.2 | Confirm dialog 2 bước (`idle → confirm → clearing → done`), text nêu rõ "học phần không bị ảnh hưởng" | Playwright: click → confirm → toast |
| 5.3 | Xóa 3 handler/JSX cũ; **giữ** đường xóa dữ liệu học ở Danger zone (nếu có) | `grep -c "Xóa bộ nhớ đệm"` = 1 |
| 5.4 | Assert **không** có fetch tới endpoint xóa cache server | test: spy `fetch` không gọi `/clean-cache` |

### Phase 6 — Bundle & Asset hardening · 45 phút · Class **C** (build config)
| Bước | Việc | Acceptance |
|---|---|---|
| 6.1 | `git mv kokoroWorker.js voiceWorker.js` + sửa import/`new Worker(new URL(...))` | build xanh |
| 6.2 | `vite.config.js`: `sourcemap:false` (prod), `chunkFileNames`, `entryFileNames` trung tính | `ls frontend/dist/assets` không chứa `kokoro|azure` |
| 6.3 | Bỏ preload model trong `index.html`; làm sạch `manifest.webmanifest` | grep dist = 0 |
| 6.4 | Bump `CACHE_VERSION` trong `sw.js` + `skipWaiting` | hard-reload thấy text mới |
| 6.5 | Gate: `npm run build --prefix frontend` + `grep -rniE "azure|kokoro|onnx|290|quota" frontend/dist` → **0 hit** | exit 0 + empty grep |

### Phase 7 — Verify & Ship · 45 phút
| Bước | Việc | Acceptance |
|---|---|---|
| 7.1 | Scoped gate: `pytest backend/tests/test_tts.py test_audio_pipeline.py test_audio_public_contract.py -q` ∥ `node --test frontend/tests/*.test.js` ∥ `npm run build --prefix frontend` | 3 exit 0, raw output lưu |
| 7.2 | Playwright (diff đụng UI flow → **bắt buộc**): mở Settings → 0 chuỗi cấm; đổi giọng+tốc độ → nghe thử OK; xóa bộ nhớ đệm → toast; 375px + 1440px | screenshot 2 breakpoint |
| 7.3 | Review song song: `code-reviewer` + `react-reviewer` + `silent-failure-hunter` (+`security-reviewer` vì chạm exception sanitization) — chỉ giữ issue ≥ 80/100 | verdict |
| 7.4 | **HUMAN GATE #2** → commit `develop` (Conventional), cập nhật `LESSONS.md` + `REGRESSION.md` | `git log -1` |

**Tổng:** ~7–9 giờ làm việc thực tế, 1 gate giữa (sau P0).

### 7.5 Rollback plan (từng phase độc lập)

| Phase | Rollback |
|---|---|
| P2 server | revert DTO file + route (client cũ vẫn chạy vì response chỉ bớt field) |
| P3 copy | revert 1 file `audioCopy.js` + modal |
| P4 policy | `legacyPrefersServer` + key cũ **vẫn còn** → revert code là về hành vi cũ ngay |
| P5 clear | handler cũ vẫn tồn tại trong git history; cache key không đổi → dữ liệu không mất |
| P6 bundle | revert `vite.config.js` + `git mv` ngược; bump lại `CACHE_VERSION` |

**Không có bước nào là one-way door.** Đó là lý do giữ key localStorage cũ thay vì xóa.

---

## 6. PRE-MORTEM — "6 tháng sau, dự án này thất bại vì…"

> Giả định thất bại xảy ra. Truy nguyên: điều gì đã giết nó?

| # | Kịch bản thất bại | Xác suất | Tác động | Dấu hiệu sớm (detection) | Giảm thiểu (đã nằm trong plan) |
|---|---|---|---|---|---|
| **F1** | Bỏ toggle → user 4G bị **tự động tải ~290MB**, hoá đơn data tăng, review 1★ "app ngốn data" | **Cao** | Cao | Session đầu tiên: `transferSize` lớn trên `effectiveType=4g` không wifi | I1 + I4 + `saveData`; model chỉ warm khi `onWifi && idle`; **không bao giờ** chặn phát nhạc chờ model |
| **F2** | User từng **tắt offline** (để tiết kiệm pin/data) nay bị bật lại ngầm → pin tụt, máy nóng | Cao | Trung bình | Khiếu nại "máy nóng khi mở app" | `legacyPrefersServer` mapping (§4) + I5. **Đây là case dễ bị bỏ sót nhất.** |
| **F3** | Gộp 3 nút → user tưởng xóa luôn **học phần**, hoặc ngược lại tưởng xóa được cache server nhưng vẫn tốn quota | Trung bình | **Cao** (mất dữ liệu / mất tiền) | Support ticket "mất bộ từ" / "vẫn bị trừ quota" | Confirm text **nêu rõ 2 chiều**: "âm thanh trên thiết bị sẽ xóa; học phần KHÔNG bị ảnh hưởng"; nút đỏ-outline không phải primary; không đụng server cache |
| **F4** | Xóa artifacts giọng đọc mà **không** xóa metadata "ready" → app tưởng có model, phát lỗi câm | Trung bình | Cao | `voiceReady=true` nhưng synth fail liên tục | `clearAudioCache()` phải set `modelReady=false` **atomically** sau khi xóa; test: clear → play → phải fallback server, không im lặng |
| **F5** | Guard test bị **allowlist rỗng dần** (mỗi lần ai đó thêm exception) → tech rò lại sau 3 tháng | **Cao** | Trung bình | Allowlist > 5 entry | Mỗi entry allowlist **bắt buộc** comment lý do + ngày; CI fail nếu allowlist > 5; review rule trong `REGRESSION.md` |
| **F6** | Đổi `voice` label thành id lẫn lộn → gửi label lên API → **cache miss toàn bộ**, quota Azure bốc hơi | Trung bình | **Rất cao** (tiền thật) | `cache/audio` bắt đầu sinh file mới hàng loạt; `md5` khác | Test 3.3 (chặn label trên network); tuyệt đối không đổi `clean_text_for_tts`; review diff `md5(` diff-phải-rỗng |
| **F7** | PWA/service worker tiếp tục serve bundle cũ → user vẫn thấy "Azure" và vẫn có toggle trong nhiều ngày, bug report "sửa rồi mà không thấy đổi" | **Cao** | Trung bình | Text cũ xuất hiện sau deploy | Bump `CACHE_VERSION` + `skipWaiting` + verify hard-reload trong P7.2 |
| **F8** | Playwright/unit test đỏ hàng loạt vì selector theo text → dev **tắt test** để build xanh | Trung bình | Cao (mất lưới an toàn) | Số test bị `.skip` tăng | Chuyển sang `data-testid` **trước** khi đổi copy (P3.1 đặt testid, P3.2 đổi text) |
| **F9** | Ẩn quá tay → mất luôn **trạng thái lỗi có ích**; user bấm nghe không ra tiếng, không biết vì sao | Trung bình | Trung bình | Tỉ lệ "im lặng" tăng, không có message | `voiceUnavailable` + `retryAfter(s)` vẫn tồn tại (không tech, nhưng **có thông tin hành động được**); `silent-failure-hunter` review bắt buộc |
| **F10** | Tắt `/docs` ở prod nhưng quên staging → staging lộ, screenshot bị chia sẻ | Thấp | Trung bình | `/openapi.json` trả 200 trên staging | Điều kiện `env != 'production'` **và** thêm staging vào kiểm tra P7; hoặc tắt mặc định, bật bằng env `ENABLE_DOCS=1` |
| **F11** | Sanitize exception quá rộng → **mất khả năng debug** sự cố thật (429 vs 401 vs 500 đều thành `audio_unavailable`) | Trung bình | Trung bình | Không phân biệt được lỗi trong log | Log **đầy đủ** server-side với `request_id`; client chỉ nhận `code` + `retryAfterSeconds`; `/api/tts` trả header `X-Request-Id` để support đối chiếu |
| **F12** | Vi phạm AGENTS §2.5 do "tiện tay" thêm endpoint xóa cache server trong lúc gộp nút | Thấp | **Rất cao** (mất cache đã trả phí vĩnh viễn) | Xuất hiện route `clean-cache` | Test 5.4 spy `fetch`; rule: **bất kỳ PR nào chạm `cache/audio` → security+python reviewer bắt buộc** |
| **F13** | Rename worker/model file làm **hỏng cache CDN** hoặc 404 trên deployment cũ (asset cũ bị xóa) | Thấp | Cao | 404 trên `/models/*` sau deploy | Chỉ rename **source JS**, không rename URL model; deploy giữ asset cũ ≥ 7 ngày |
| **F14** | Ẩn tên thư viện vi phạm **license attribution** (Apache-2.0 NOTICE) | Thấp | Trung bình (pháp lý) | Thiếu `NOTICE`/`LICENSES` | Giữ nguyên file license trong repo; chỉ ẩn trong **UI**, không ẩn trong distribution files; allowlist guard test cho `**/LICENSE*`, `**/NOTICE*` |
| **F15** | Pre-mortem bỏ sót **landing page** deploy riêng (domain khác, repo con) → vẫn lộ text | Trung bình | Trung bình | grep landing repo | Phase 0 bổ sung: xác nhận landing page nằm ở đâu (`frontend/` hay repo/CDN riêng); nếu riêng → task 0.5 |

**Top 3 phải chốt trước khi code:** **F6** (mất tiền), **F3/F12** (mất dữ liệu/cache), **F1/F2** (trải nghiệm + data user). Ba cái này quyết định kiến trúc, không phải chi tiết.

---

## 7. TEST & EVIDENCE PLAN (Scoped Gate — AGENTS §2.18)

| Gate | Lệnh | Khi nào |
|---|---|---|
| **A** | `node --test frontend/tests/no-tech-disclosure.test.js frontend/tests/audio-prefs-migration.test.js frontend/tests/engine-policy.test.js` | Sau mỗi phase 1,3,4,5 |
| **B** | `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_audio_pipeline.py backend/tests/test_audio_public_contract.py -q` | Sau phase 2, và cuối |
| **B'** | `node --test frontend/tests/*.test.js` | Cuối |
| **C** | `npm run build --prefix frontend` + `grep` dist + **1 lần** full `pytest backend/tests` | Chỉ ở P6/P7 (đổi build config) |
| **UI** | `backend/venv/bin/python backend/tests/test_ui_playwright.py` (2 breakpoint) | P7 |
| **E2E evidence** | `curl -s localhost:8000/api/tts/status | jq 'keys'` ⊆ `["available","capabilities","retryAfterSeconds"]` | P7 |
| **Leak evidence** | `grep -rniE "azure|kokoro|onnx|290|quota" frontend/dist` → rỗng | P6/P7 |

Không chạy full suite trước P6. Reviewer chỉ **verify evidence + đọc diff**, không replay matrix (§2.18).

Dọn rác sau khi xong (§2.13): `rm -rf backend/tests/verify_*.py artifacts`.

---

## 8. NHỮNG GÌ CHẤP NHẬN (accepted risks)

1. **Devtools vẫn thấy** model file lớn và worker → chấp nhận. Không phải mục tiêu bảo mật.
2. **Không có toggle = không có escape hatch cho user** → bù bằng auto policy + `?debug=audio` chỉ ở `import.meta.env.DEV`.
3. **Telometry nội bộ vẫn ghi tên engine server-side** → chấp nhận (không public), cần cho vận hành.
4. **Cache key không đổi** → giữ nguyên "hình dạng" dữ liệu, đây là *feature* không phải nợ.

---

## 9. ĐỊNH NGHĨA "XONG" (Definition of Done)

- [ ] `grep` forbidden trên `frontend/dist` = **0 hit**
- [ ] `/openapi.json` = 404 khi prod; `/docs` = 404
- [ ] Response `/api/tts/status` keys ⊆ allowlist (snapshot test)
- [ ] 0 toggle offline trong DOM; 4 test policy xanh
- [ ] 1 nút `Xóa bộ nhớ đệm`; 0 fetch tới endpoint xóa cache server
- [ ] `cache/audio/` **không bị** bất kỳ code path mới nào chạm tới (review diff)
- [ ] Voice id không đổi; `git diff` trên `clean_text_for_tts` / `md5(` = rỗng
- [ ] Playwright 375px + 1440px xanh, screenshot đính kèm
- [ ] `LESSONS.md` + `REGRESSION.md` cập nhật

---

## 10. CÂU HỎI MỞ (kèm mặc định nếu bạn không trả lời)

| # | Câu hỏi | Mặc định mình sẽ làm |
|---|---|---|
| **Q1** | Nút "Xóa tất cả" hiện tại có xóa **cả học phần/tài khoản** không? Nếu có, sau khi gộp thì đường xóa dữ liệu học để ở đâu? | **Giữ** đường xóa dữ liệu học ở Danger zone riêng; nút gộp **chỉ** client audio cache (an toàn hơn) |
| **Q2** | Landing page nằm chung repo `frontend/` hay deploy riêng? | Coi như chung; Phase 0.5 xác nhận, nếu riêng thì tách task |
| **Q3** | Toggle cũ lưu bằng key nào? (`quizfast_tts_offline_v1`?) | Phase 0 grep ra key thật, rồi viết shim; nếu không tìm thấy key thì bỏ F2 |

---

**Trạng thái:** `PLAN_READY` — chưa sửa file nào (đúng yêu cầu "không dùng tool").
**Bằng chứng:** phân tích dựa trên `AGENTS.md` của repo (§2.2, 2.3, 2.5, 2.6, 2.11, 2.13, 2.18) — Phase 0 sẽ thay giả thuyết bằng grep output thật.
**File dự kiến chạm:** `SettingsModal.jsx`, `copy/audioCopy.js`, `services/{voiceCatalog,enginePolicy,migrateAudioPrefs,clearAudioCache}.js`, `services/api.js`, `workers/voiceWorker.js` (renamed), `index.html`, `vite.config.js`, `sw.js`, `backend/schemas/audio_public.py`, `backend/main.py`, route TTS, + 4 file test.
**Cổng kế tiếp:** **HUMAN GATE #1** — bạn duyệt plan này (đặc biệt 3 quyết định: Q1, F1/F2 policy, và việc **không** đụng `cache/audio` server) thì mình chạy Phase 0 → 7 liền mạch.
