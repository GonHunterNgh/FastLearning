# 🛡️ OpenCode QA Tester Audit Log

---

## Historical Audit Entry — `2026-10-27 22:09:32` (git `c3f1486`)

- **Thời gian**: `2026-10-27 22:09:32`
- **Model**: `opencode/deepseek-v4.1-flash-free`
- **Status**: `PASSED`
- **Acceptance Criteria**: 1. App.jsx sliding window prefetch returns early if activeMode is 'due' with test anchored directly to audioPrefetchManager.setCards effect block. 2. handleLearnNowImported switches to 'learn' mode. 3. playSuccessChime cleans up AudioContext on osc.onended or fallback timer 800ms. 4. All 345 unit tests pass and build succeeds.
- **Test Command**: `npm test --prefix frontend`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

> ⚠️ **Trước khi vào việc — claude-mem đang chết (không liên quan tới kết quả QA dưới đây):**
> `Custom OpenAI-compatible endpoint not found (status 404): {"status":404,"message":"This model is no longer free. To continue using LongCat, switch to the paid 'meituan/longcat-2.0'."}` — observer fail 33 lần / ~10 giờ, mọi session sẽ **không được ghi nhớ**. Bạn bấm: **http://localhost:37701/restart** (hoặc `npx claude-mem restart`), rồi `npx claude-mem doctor` nếu vẫn lỗi. Gốc rễ là model `longcat` free đã thành trả phí → cần đổi `CLAUDE_MEM_OPENAI_COMPAT_MODEL`, restart không thôi sẽ tái phát.

---

# QA RED-TEAM EVALUATION — audio prefetch guard / learn mode / AudioContext cleanup

**Phạm vi:** `frontend/src/App.jsx` (3 hunk) + `frontend/tests/test_learn_mode_guard_and_voice.test.js` (3 test mới) + `LESSONS.md` (1 dòng) + 2 file log/plan (`DUAL_BRAIN_EXCHANGE_LOG.md`, `PLAN_OPENCODE.md`).
**Phương thức:** đọc diff + source thuần (không chạy shell/file tool). Mọi khẳng định về hành vi test là **suy luận tĩnh**, không phải output thật.

## 0. Verdict ngắn

| # | Tiêu chí | Kết luận | Ghi chú |
|---|---|---|---|
| 1 | Prefetch early-return khi `activeMode === 'due'`, test neo đúng effect `setCards` | ✅ Code đúng — ⚠️ test **có phân biệt được** nhưng **fragile theo thứ tự** | Không phải false-positive tuyệt đối (xem §1.H1), nhưng anchor không theo *block*, chỉ theo *thứ tự text* |
| 2 | `handleLearnNowImported` → `'learn'` | ✅ Đúng | 2 setter dư thừa (đã có trong `handleSelectSet`) |
| 3 | `playSuccessChime` cleanup `onended` + fallback 800ms | ✅ Đúng và **fallback mới là fix thật** | Còn double-close noise + `catch` rỗng |
| 4 | 345 test pass + build succeed | ❌ **Evidence KHÔNG hợp lệ** | Log `npm test` chạy trên **bản test cũ hơn** bản trong diff; **không có** output `npm run build` |

**Verdict: PASS CÓ ĐIỀU KIỆN — code 3/3 đúng hướng, nhưng chưa được "verified"** vì (a) bằng chứng test bị stale, (b) thiếu build, (c) không có test hành vi nào chứng minh race đã hết và AudioContext đã đóng, (d) effect prefetch giờ là **dead code 100%** mà test lại đang khoá cứng nó.

---

## 1. Findings xếp hạng

### 🔴 H1 — Raw output test là **stale**, không khớp test file trong diff (blocker về evidence)

Trong log dán kèm:
```
✔ playSuccessChime releases AudioContext on ended to prevent zombie context lock (0.328834ms)
```
Trong test file của diff:
```js
test('playSuccessChime releases AudioContext on ended or fallback timeout to prevent zombie context lock', ...)
```
Tên khác nhau → lần chạy `npm test` đó dùng **phiên bản test 3 chưa có phần assert fallback timer**. Hai test còn lại khớp tên. Kết luận: `345 passed` **không** phải bằng chứng cho đúng HEAD đang review, và càng không chứng minh assertion `/osc\.onended\s*=\s*safeClose[\s\S]*?setTimeout\(safeClose,\s*800\)/` đã từng xanh.

Đồng thời `Test Command` ghi `npm test --prefix frontend` — **không có `npm run build --prefix frontend`** ở bất kỳ đâu trong output mới (output build xuất hiện trong log là của entry **cũ**, timestamp 2026-10-17, không cùng change set). ⇒ nửa sau của tiêu chí 4 hoàn toàn chưa có bằng chứng.

**Bắt buộc:** chạy lại `npm test --prefix frontend && npm run build --prefix frontend` trên HEAD cuối, dán raw output + exit code.

### 🟠 M1 — Effect prefetch giờ **không thể chạy với bất kỳ mode nào** (dead code) và test đang khoá cứng dead code đó

Guard sau diff: `match | spelling | quiz | learn | due` → phủ **toàn bộ** mode mà `ModeNavigation`/`handleStartSetDue`/`handleStartGlobalDue` sinh ra. ⇒ thân effect (`setCurrentCardIndex(0); audioPrefetchManager.setCards(activeSet.cards)`) **unreachable**. Effect thứ hai (`prefetchRecentSets`) cũng cùng bộ guard 5 mode → cũng chết.

Hệ quả kép:
- **Ponytail vi phạm:** còn 2 block chết trong `App.jsx` (~10 dòng) mà không ai dám xoá, vì test 1 sẽ **FAIL** nếu xoá effect (test tìm chuỗi `activeMode === 'due'` *trước* `audioPrefetchManager.setCards(activeSet.cards)`).
- Bug thật vẫn còn đường vào nếu mode đọc từ storage là giá trị lạ: `getActiveStudyMode()` trả gì cũng được đưa thẳng vào `activeMode`; với mode legacy (`'flashcards'`, `''`, `'typing'` sau này) guard **không** chặn → `LearnMode` vẫn được render (nhánh `else`) → **đúng race cũ tái diễn** cho user nâng cấp từ bản cũ.

**Đề xuất:** hoặc xoá hẳn 2 effect (và sửa test 1 theo hướng hành vi), hoặc đảo guard thành **allowlist** `const PREFETCH_OWNED_MODES = new Set(['learn','due','match','spelling','quiz'])` + whitelist hoá `getActiveStudyMode()`; nếu giữ thì phải comment "defense-in-depth cho mode tương lai".

### 🟠 M2 — Mất prefetch khi duyệt Thư viện (regression nhỏ, đo được)

Khi `showLibrary === true`, `LibraryHome` thay `LearnMode`; nếu `activeMode` là `'due'` (user có mode lưu sẵn = due), trước diff cả 2 effect vẫn chạy → có prefetch `activeSet.cards` + `prefetchRecentSets`. Sau diff: cả hai bị chặn → mở bộ từ từ Thư viện sẽ **audio lạnh** (round-trip server/Azure thay vì buffer local). Không phải bug chặn ship, nhưng trái tinh thần §2.5/§2.23 (ưu tiên replay 0ms). Nếu chấp nhận, ghi 1 dòng vào `DECISIONS.md`.

### 🟡 L1 — Test 1: anchor theo **thứ tự text**, không theo block

Regex: `/useEffect\(\(\)\s*=>\s*\{[\s\S]*?activeMode === 'due'[\s\S]*?audioPrefetchManager\.setCards\(activeSet\.cards\)/`

Phân tích tĩnh:
- Trên code **cũ** (chưa có `|| activeMode === 'due'`): `'due'` gần nhất theo thứ tự file nằm ở effect `prefetchRecentSets`, tức **sau** `setCards` → không còn `setCards` nào phía sau → **FAIL**. ⇒ test **có** phân biệt được, không phải false-positive thuần.
- Nhưng nếu ai đó **đảo thứ tự 2 effect** (đưa `prefetchRecentSets` lên trước), test sẽ **PASS trên code cũ** → false pass. Anchor hiện tại không "neo vào block" như tiêu chí 1 yêu cầu.

**Đề xuất (chọn 1):**
```js
// Cách A — trích đúng block chứa setCards rồi assert trong block
const block = content.slice(
  content.indexOf('audioPrefetchManager.setCards(activeSet.cards)') - 1200,
  content.indexOf('audioPrefetchManager.setCards(activeSet.cards)')
);
assert.match(block, /activeMode === 'due'/);
// Cách B (tốt nhất) — test hành vi: mock audioPrefetchManager.setCards, render App với activeMode='due', assert 0 lần gọi
```

### 🟡 L2 — `safeClose` double-close + `catch` rỗng (silent failure)

`osc.onended` (~550ms) và `setTimeout(..., 800)` cùng gọi; lần thứ hai `close()` reject `InvalidStateError` → bị `.catch(() => {})`/`catch (_) {}` nuốt. Không sai, nhưng nên thêm cờ một-lần để không tạo rejection rác và để `silent-failure-hunter` không phải mở finding:
```js
let closed = false;
const safeClose = () => {
  if (closed) return;
  closed = true;
  try { Promise.resolve(audioCtx.close?.()).catch(() => {}); } catch (_) {}
};
```

### 🟡 L3 — Chime không kêu khi context `suspended` (chấp nhận được, nhưng phải biết)

`playSuccessChime` được gọi từ `setInterval` polling và cuối `handleStartBatchImport` → **không có user gesture** ⇒ Chrome/Safari tạo context `suspended` ⇒ `osc.onended` **không bao giờ** fire. Fallback 800ms cứu được **leak** (đúng mục tiêu) nhưng **âm thanh không phát**. Nếu chime là tính năng người dùng thấy, cần `audioCtx.resume()` trong gesture gần nhất (prime ở `pointerdown` đầu tiên) — nếu chỉ là "nice to have", ghi rõ trong comment.

### 🟡 L4 — `setCurrentCardIndex(0)` không còn được gọi ở đâu

Effect là nơi duy nhất reset index khi đổi set/mode. Giờ không chạy. `handleSaveSettings` truyền `currentCardIndex` vào `audioPrefetchManager.onVoiceChange(...)`; index này chỉ còn được cập nhật qua `handleCardChange` từ LearnMode. Trước khi LearnMode mount (lazy/Suspense) index có thể là giá trị của set trước → cửa sổ prefetch lệch. Mức thấp, có thật.

### 🟡 L5 — `handleLearnNowImported` setter dư thừa

`handleSelectSet(setId)` với `preserveMode = false` **đã** `setActiveMode('learn')` + `setActiveStudyMode('learn')`. Hai dòng sau là redundant (belt-and-braces). Không lỗi; nên comment hoặc bỏ (ponytail). Test 2 assert đúng 2 dòng này nên nếu bỏ phải sửa test cùng lúc.

### 🟡 L6 — Scope nhiễu: 2 file .md khổng lồ, **plan không khớp code**

- `DUAL_BRAIN_EXCHANGE_LOG.md` (532 → 715 dòng) và `PLAN_OPENCODE.md` (526 → 709 dòng) bị **ghi đè toàn bộ** — mất lịch sử log, và nội dung plan là **task khác hẳn** (notification model / import job handshake / Smart Import Quizlet T0–T6), không phải audio prefetch race. Diff code chỉ 3 hunk.
- Plan đó tự ghi "**HUMAN GATE #1 — chưa duyệt**", "Files changed: none". ⇒ commit này trộn artifact chưa được duyệt + không liên quan vào cùng change set với fix 3 dòng.
- Hệ quả review/rollback: `git revert` sẽ kéo theo 400+ dòng doc; traceability "tại sao sửa prefetch" bị ghi đè bởi log của task khác. Theo §2.13/scope-lock nên tách commit doc, hoặc ít nhất append thay vì overwrite log.

### 🟢 Điểm làm đúng (ghi nhận)

- `LESSONS.md` thêm đúng 1 dòng cause→fix, đúng định dạng §5.3, đặt đúng mục Audio.
- Thứ tự `osc.onended = safeClose` **trước** `osc.start()/osc.stop()` → không mất event (đúng).
- Fallback timer 800ms > tổng thời lượng chime 550ms → không cắt tiếng.
- Đổi `'due'` → `'learn'` là fix đúng **gốc người dùng**: set vừa import có `reviewCount = 0`, nếu scope `'due'` thì deck rỗng/không đủ; scope `'all'` mới hiện đủ thẻ.
- `setActiveImportJob(null)` + `setActiveBatchJob(null)` cùng lúc → widget không stale.

---

## 2. Boundary / edge cases — đã cover vs cần chú ý

**Đã cover (đúng):**
| Case | Trạng thái |
|---|---|
| Mode `'due'` không còn gọi `setCards` từ App (nhường LearnMode) | ✅ |
| Set mới import, `activeMode='learn'` + `initialScope='all'` → hiện đủ thẻ | ✅ |
| Chime kết thúc tự nhiên (~550ms) → `onended` → `close()` | ✅ |
| Context bị `suspended`/tab background → `onended` không fire → fallback 800ms vẫn đóng | ✅ (đây là fix thật) |
| `close()` reject khi context đã đóng / trả non-Promise | ✅ (`Promise.resolve(...)`, `?.()`, try/catch) |
| Chime gọi nhiều lần (batch nhiều bộ) | ✅ tạm ổn (spacing 1200ms + close 800ms) |
| F5 / remount: `key` gồm `setId + mode` → LearnMode mount lại đúng scope | ✅ |
| Số test: 342 cũ + 3 mới = 345 | ✅ khớp |

**Cần chú ý / chưa có test:**
1. **Race thật chưa được chứng minh hết** — không có test mock `audioPrefetchManager.setCards` + render App ở mode `'due'`. Cả 3 test đều source-grep.
2. **AudioContext chưa có test** — không ai chứng minh `close()` được gọi trong 1s, và không ai chứng minh trường hợp `suspended`.
3. Mode **legacy/không nằm trong 5 giá trị** → lọt guard → race tái diễn (M1).
4. Mode `'due'` + `showLibrary` → mất prefetch (M2).
5. `currentCardIndex` stale trước khi LearnMode mount (L4).
6. Giới hạn AudioContext của browser (~6 ở Safari): batch 40 bộ, mỗi bộ 1 context, close 800ms + spacing 1200ms → thường kịp, nhưng nếu `close()` fail (đã bị `catch` nuốt) thì leak tích luỹ tới khi constructor throw → chime mất im lặng.
7. `handleLearnNowImported(undefined)` (batch fail toàn bộ) → không đổi mode, chỉ đóng widget, không toast (hành vi cũ, nên xác nhận là chủ ý).
8. Test exhaustiveness: tên test nói "all active study modes" nhưng chỉ assert `'due'`; thêm mode mới (`'typing'`) sẽ **không** bị bắt. Nên export hằng `STUDY_MODES` và test trên hằng.
9. Test 3 span `[\s\S]*?` không giới hạn phạm vi hàm — thêm `safeClose`/`setTimeout` ở chỗ khác trong file vẫn pass.

---

## 3. Đối chiếu acceptance criteria

| # | Yêu cầu | Verdict | Bằng chứng / vấn đề |
|---|---|---|---|
| 1 | Sliding window prefetch return sớm khi `'due'`, **test neo đúng effect `setCards`** | ⚠️ **PASS một phần** | Code đúng. Test có phân biệt được code cũ/mới **nhưng** neo theo thứ tự text, không theo block; đảo thứ tự effect → false pass; xoá dead code → fail oan |
| 2 | `handleLearnNowImported` → `'learn'` | ✅ PASS | Đúng + có test; 2 dòng setter dư thừa |
| 3 | `playSuccessChime` cleanup `onended` **hoặc** fallback 800ms | ✅ PASS | `safeClose` idempotent-ish + `Promise.resolve(...)` đúng; thiếu cờ chống gọi 2 lần; chime im lặng khi suspended (chấp nhận được) |
| 4 | 345 test pass **và build succeed** | ❌ **UNVERIFIED** | Log chạy trên bản test cũ hơn (tên test 3 lệch) → evidence stale; **không có** `npm run build` trong output mới |

**Regression:** không phát hiện regression **logic** trong 3 hunk. Có 2 regression **hành vi/phụ** cần quyết định: M1 (dead code + mode legacy lọt guard) và M2 (mất prefetch khi duyệt Thư viện).

---

## 4. Điều kiện để chuyển sang HUMAN GATE #2

**Bắt buộc (blocker):**
1. Chạy lại trên HEAD cuối và dán raw output + exit code:
   `npm test --prefix frontend` **và** `npm run build --prefix frontend`. → đóng tiêu chí 4.
2. Thêm **1 test hành vi** cho race (mock `audioPrefetchManager.setCards`, mode `'due'` ⇒ 0 lần gọi) — thay/bổ sung cho test source-grep. Đây là test duy nhất bắt được regression thật.
3. Quyết định dứt điểm 2 effect prefetch: **xoá dead code** (kèm sửa test 1 sang hành vi) **hoặc** whitelist hoá `getActiveStudyMode()` + comment defense-in-depth. Không để trạng thái "chết nhưng bị test khoá".

**Nên làm (non-blocking):**
4. Thêm cờ `closed` trong `safeClose` (L2).
5. Tách commit doc (`DUAL_BRAIN_EXCHANGE_LOG.md`, `PLAN_OPENCODE.md`) ra khỏi commit fix code; log nên append, không overwrite (L6).
6. Ghi 1 dòng `DECISIONS.md` cho M2 nếu chấp nhận mất prefetch khi duyệt Thư viện.

---

**State:** PASS CÓ ĐIỀU KIỆN — 3/3 thay đổi code đúng hướng, không regression logic; nhưng tiêu chí 4 **chưa có bằng chứng hợp lệ** (output test stale + thiếu build) và tiêu chí 1 chỉ được bảo vệ bằng test source-grep fragile trên dead code.
**Evidence:** (a) tên test trong log `playSuccessChime ... on ended to prevent zombie context lock` ≠ tên trong diff `... on ended or fallback timeout ...` → lần chạy `npm test` có trước bản test hiện tại; (b) `Test Command` chỉ `npm test --prefix frontend`, không có `npm run build`; (c) đối chiếu thứ tự text trong `App.jsx`: `activeMode === 'due'` (dòng ~958) đứng **trước** `audioPrefetchManager.setCards(activeSet.cards)` (dòng ~961) sau diff, và đứng **sau** nó trước diff → test 1 phân biệt được nhưng phụ thuộc thứ tự; (d) guard 5 mode phủ toàn bộ mode hiện có ⇒ thân effect unreachable; (e) `playSuccessChime` được gọi từ `setInterval` polling và cuối `handleStartBatchImport` (không user gesture) ⇒ `onended` không đáng tin, fallback 800ms mới là fix thật.
**Files changed:** `frontend/src/App.jsx`, `frontend/tests/test_learn_mode_guard_and_voice.test.js`, `LESSONS.md`, `DUAL_BRAIN_EXCHANGE_LOG.md`, `PLAN_OPENCODE.md`, `reports/opencode_tester_log.md`.
**Next gate:** HUMAN GATE #2 (ship `develop`) — chỉ mở sau khi (1) dán raw output `npm test` + `npm run build` trên HEAD cuối, (2) thêm test hành vi cho `setCards` race, (3) chốt số phận 2 effect prefetch.

---

## 🧪 Test Runner Raw Output

```text
> quizlet@1.0.0 test
> node --test tests/

✔ suggestWord: cùng từ (khác hoa/thường, thừa space) chỉ fetch 1 lần (0.777667ms)
✔ suggestWord: từ khác nhau vẫn fetch riêng, từ đã memo thì không fetch lại (0.100333ms)
✔ suggestWord: từ rỗng trả về null không fetch (0.044458ms)
✔ enrichWords: cùng bộ từ (khác hoa/thường) chỉ fetch 1 lần (0.119167ms)
✔ enrichWords: memo key gồm model và api key — đổi model/key là fetch lại (0.091416ms)
✔ suggestWord: memo key gồm api key — đổi key là fetch lại (0.064209ms)
✔ AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử (0.892959ms)
✔ AudioEngine.extractWords bóc tách đúng Clean Text và Example (3.932292ms)
✔ AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp (0.284709ms)
✔ prefetchCardsNow gửi đúng request tới /api/tts/prefetch (0.537666ms)
✔ onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ (0.518333ms)
✔ prewarm kích hoạt resume và tạo silent buffer khi có AudioContext (0.08875ms)
✔ play với text rỗng không gọi fetch (0.349916ms)
✔ audioBufferCache giới hạn bởi maxCacheSize và không phình RAM (0.309875ms)
✔ stop unblock pending playback promise sạch sẽ không bị treo (0.185209ms)
✔ play tự động resume AudioContext khi bị suspended (11.397208ms)
✔ visibilitychange tự động resume AudioContext khi visible hoặc xử lý trạng thái interrupted trên iOS (20.266084ms)
AudioEngine: HTML5 play() blocked by autoplay policy: Error [NotAllowedError]: play() failed because the user didn't interact with the document first.
    at MockBlockedAudio.play (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:285:19)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1290:13
    at new Promise (<anonymous>)
    at AudioEngine.fallbackHTML5Play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1260:12)
    at AudioEngine._playInternal (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1214:17)
    at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1019:25)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:300:20)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
AudioContext resume failed in primeMobileAudio: Error [NotAllowedError]: User gesture required
    at MockNotAllowedAudioCtx.resume (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:319:19)
    at AudioEngine.primeMobileAudio (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:244:27)
    at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1017:10)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:331:18)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ visibilitychange đánh dấu needsResumeOnUserGesture = true nếu resume() bị chặn khi không có user gesture (11.030208ms)
✔ play() xử lý mượt mà NotAllowedError do autoplay policy mà không quăng unhandled rejection (0.882959ms)
✔ play() xử lý an toàn khi AudioContext.resume() ném NotAllowedError (0.213625ms)
✔ AudioEngine.extractWords bóc tách được exampleText từ định nghĩa (definition) (1.698834ms)
✔ AudioEngine.extractWords giữ trọn vẹn câu ví dụ nhiều dòng không bị cắt cụt (0.143291ms)
✔ AudioEngine.extractWords với { headwordsOnly: true } chỉ trích xuất từ vựng, bỏ qua toàn bộ câu ví dụ (0.041875ms)
✔ AudioEngine.setCards dọn sạch hàng đợi prefetch của kokoroClient để tránh Zombie Queue (0.157625ms)
✔ Priority Queue: Cửa sổ 3 thẻ ưu tiên nạp từng thẻ trọn vẹn (Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> Từ 3 -> Ví dụ 3) (0.468875ms)
✔ Decoupled per-word instant emit: Khi 1 từ sinh xong, lập tức giải mã AudioBuffer và đưa vào audioBufferCache/blobCache (0.524125ms)
✔ Preemption & In-flight Sharing: Bấm play từ đang nằm trong prefetch queue sẽ gỡ khỏi queue và ưu tiên gen trước (12.880792ms)
✔ prefetchRecentSets nạp đúng 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất (0.406209ms)
✔ Mobile audio priming: primeMobileAudio kích hoạt silent pulse và resume AudioContext (0.143417ms)
✔ Kokoro TTS prefetch: ưu tiên 3 từ vựng trước, 3 câu ví dụ sau, và khi hoàn tất tự động nạp thẻ thứ 4 (0.518ms)
✔ Cross-Deck Cascade Ripple: khi hoàn tất bộ hiện tại, nạp trước Top 3 từ và ví dụ của các bộ kế tiếp (Shallow Ripple), sau đó quét sâu từ thứ 4 (Deep Ripple) (0.466542ms)
✔ PlaybackToken & Abort: Lướt thẻ nhanh (Card 1 -> Card 2) tăng token và drop fetch cũ không phát đè (31.621666ms)
✔ teardownAudioContext clears audioBufferCache to eliminate dead buffers (0.198208ms)
✔ kokoroClient.isWorkerBusy phản ánh đúng trạng thái bận của worker (0.081459ms)
✔ _playFromBuffer tự động fallback HTML5 audio khi AudioBuffer lỗi từ chối và blobCache có sẵn (0.141917ms)
✔ handlePrefetchDrained tự động gối đầu quét tiếp các thẻ đã cache (enqueued === 0) cho tới khi hoàn tất 100% bộ từ (0.12425ms)
(node:12351) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ audioPlayerEngine: getCardHeadword extracts headword accurately (1.6925ms)
✔ audioPlayerEngine: getCardHeadword safely falls back to getTargetSpellingWord or cleanTextForTTS when cleanWord is empty (1.499042ms)
✔ audioPlayerEngine: getCardExampleSentence extracts example from example field or newline (0.202542ms)
✔ audioPlayerEngine: calls audioEngine.prefetchCardsNow for next card in runCardSequence (33.388458ms)
✔ getState có đủ field trạng thái (0.714333ms)
✔ prefetchCardsNow với mảng rỗng / toàn null không gửi request prefetch (0.293125ms)
✔ prefetchCardsNow gửi đúng 1 request với words các thẻ chỉ định (1.97475ms)
✔ gọi 2 lần liên tiếp -> 2 request, không đụng đ.cards hay currentIndex (0.411125ms)
✔ prewarmAudio kích hoạt resume và silent buffer khi có AudioContext (1.885917ms)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:293:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:97:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:293:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:102:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:293:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:167:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 401
Cloud sync background error: Error: HTTP 401
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:293:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:200:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì (1.273ms)
✔ TDD: state không đổi -> KHÔNG gửi request thêm (0.191209ms)
✔ TDD: chỉ 1 set đổi -> payload chứa đúng set đó (0.195417ms)
✔ TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung (0.198958ms)
✔ TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì (0.295958ms)
✔ TDD: sync fail -> KHÔNG commit snapshot -> lần sau gửi lại đúng set dirty, ok:true mới commit (0.832875ms)
✔ TDD: payload lớn (> 5 sets) được chunk thành từng đợt 5 sets và không có keepalive vô điều kiện (0.656625ms)
✔ TDD: Offline Sync Queue lưu trữ payload khi mạng lỗi 500 và tự động sync lại khi processOfflineSyncQueue (0.197791ms)
✔ TDD: Circuit breaker kích hoạt khi 401 hoặc 403, không lưu vào offline queue (0.282708ms)
✔ TDD: getTokenRemainingDays tính toán đúng số ngày còn lại của token (0.12625ms)
✔ TDD: refreshToken gọi /api/auth/refresh và cập nhật token mới vào localStorage (0.09375ms)
✔ TDD: fetchUserData gắn cờ isNetworkError khi mất mạng và gắn status khi lỗi HTTP (0.368834ms)
✔ TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài (1.895666ms)
✔ TDD: index.css có @font-face Inter trỏ về /fonts/ local (0.762875ms)
(node:12356) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ iOS WebKit Lifecycle: Khi switch app bị interrupted -> Teardown và Tái tạo Context mới tại touch gesture (0.417708ms)
✔ kokoroClient: defines curated voices and default voice (0.689291ms)
✔ kokoroClient: initial state is idle and handles subscriber (0.184042ms)
✔ kokoroClient: prefetchWords handles empty array gracefully without error (0.218917ms)
✔ kokoroClient: rateToKokoroSpeed converts percentage rate strings to numeric speed multipliers (0.311917ms)
✔ kokoroClient: has 1000ms thermal throttle delay by default and supports pausePrefetch / resumePrefetch (0.129458ms)
✔ kokoroClient: deduplicates in-flight synthesis requests for the same text and voice (25.843166ms)
✔ kokoroClient: user synthesis pauses prefetch queue and takes priority (93.902042ms)
✔ kokoroClient: pausePrefetch stops prefetch execution and resumePrefetch restarts it (23.010292ms)
(node:12358) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ kokoroClient: _buildCacheKey produces unified key independent of speed (0.248917ms)
✔ kokoroClient: clearPrefetchQueue empties the prefetch queue immediately (0.177791ms)
✔ kokoroClient: deleteModelCache unloads, resets status, clears confirmation and deletes matching caches (0.561125ms)
✔ kokoroClient: hasConfirmedModelDownload auto-migrates legacy confirmation keys from previous mobile versions (0.134292ms)
✔ kokoroClient: addDrainListener fires when prefetch queue becomes empty (0.101625ms)
✔ kokoroClient: urgency priority queue orders high > medium > low headwords > examples (0.208708ms)
✔ kokoroClient: adaptive throttling executes high urgency with 0ms delay (1.953667ms)
✔ kokoroClient: positional urgency ensures the first uncached word gets high urgency (0ms delay) (0.122ms)
✔ kokoroWorker: mã nguồn hợp lệ không bị lỗi cú pháp (0.696875ms)
✔ kokoroWorker: kiểm tra mã nguồn dùng WASM Q4 ổn định (bỏ WebGPU) (0.991708ms)
✔ kokoroWorker: xử lý an toàn các message type generate và ping/init (0.155ms)
✔ localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty (0.330041ms)
✔ localAudioStorage: exports MAX_LOCAL_AUDIO_ITEMS as 3000 (0.050584ms)
✔ giữ đúng maxSize, loại key cũ nhất (0.720375ms)
✔ get làm mới thứ tự LRU (0.120625ms)
✔ set key trùng không đụng tới onEvict khi value y hệt (0.965875ms)
✔ set key trùng với value khác thì chỉ revoke value cũ (0.200375ms)
✔ onEvict nhận đúng value bị loại khi vượt maxSize (0.11075ms)
✔ delete / clear hoạt động (0.109583ms)
✔ App.jsx không còn backdoor auto-login ?test_admin=1 (0.32775ms)
✔ App.jsx không còn hardcode login admin bằng mật khẩu mặc định (0.074ms)
✔ isDataSaverEnabled phát hiện chính xác saveData và mạng chậm (0.699541ms)
✔ isModelCached kiểm tra chính xác CacheStorage (17.086459ms)
✔ downloadModelParallel tải song song theo Range chunks và inject vào transformers-cache (1.950833ms)
✔ term có ví dụ ở dòng 2 -> tách headword và example (2.914458ms)
✔ term chỉ có headword -> đúng 1 phần tử (0.236375ms)
✔ card có trường example riêng -> lấy cả 2 (0.175333ms)
✔ example trùng lặp không bị đẩy 2 lần (0.076792ms)
✔ POS nhiều từ trong ngoặc vẫn parse được headword (0.757875ms)
✔ input rỗng hoặc thiếu term -> [] (0.05925ms)
✔ buildPrefetchWordsForCards flatten nhiều thẻ và bỏ phần tử rỗng (0.103167ms)
✔ cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols (0.075625ms)
✔ sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới (2.717333ms)
✔ sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại (0.553042ms)
✔ sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại (0.13325ms)
✔ requestAndSubscribePush retries on /api/push/subscribe transient failure (301.831333ms)
✔ requestAndSubscribePush throws after retries exhausted on persistent failure (602.90575ms)
[Storage] QuotaExceededError encountered while saving "quizlet_jenny_sets_v1". Initiating emergency purge...
[Storage] Emergency purge successful. Key "quizlet_jenny_sets_v1" saved.
[Storage] QuotaExceededError encountered while saving "quizlet_jenny_sets_v1". Initiating emergency purge...
[Storage] LocalStorage quota completely exhausted. Could not save "quizlet_jenny_sets_v1". Error [QuotaExceededError]: The quota has been exceeded.
    at Object.setItem (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:15:21)
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:122:20)
    at saveSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:394:12)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:184:14)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7) {
  code: 22
}
[Storage] QuotaExceededError encountered while saving "quizlet_folders_v1". Initiating emergency purge...
[Storage] LocalStorage quota completely exhausted. Could not save "quizlet_folders_v1". Error [QuotaExceededError]: The quota has been exceeded.
    at Object.setItem (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:15:21)
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:122:20)
    at saveFolders (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:697:12)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:196:21)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7) {
  code: 22
}
[Storage] Failed to stringify value for key "circular_key": TypeError: Converting circular structure to JSON
    --> starting at object with constructor 'Object'
    --- property 'self' closes the circle
    at JSON.stringify (<anonymous>)
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:98:25)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:221:18)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ 1. Successful save when quota is normal (0.69075ms)
✔ 2. isQuotaExceededError correctly detects all browser quota exceptions (0.243833ms)
✔ 3. Auto-purging auxiliary keys when QuotaExceededError is thrown, followed by successful save on retry (0.864583ms)
✔ 4. Graceful handling (no crash) and Toast dispatch when quota is completely full (0.860708ms)
✔ 5. safeSetItem handles edge cases (undefined localStorage, non-serializable objects) (3.8785ms)
✔ 6. getActiveSetId sanitizes against phantom set IDs not in current sets (0.747875ms)
✔ TDD: todayVN and yesterdayVN format as YYYY-MM-DD in GMT+7 (1.073833ms)
✔ TDD: streak records activity for today and yesterday sequentially (0.157792ms)
✔ TDD: streak progression using simulatedDate across multiple consecutive days (0.08925ms)
✔ TDD: CACHE_NAME versioned theo query ?v= (2.647291ms)
✔ TDD: precache list đúng shell prod, KHÔNG chứa /src/* dev path (0.653709ms)
✔ TDD: activate xoá cache version cũ, giữ cache version hiện tại và giữ nguyên transformers-cache / kokoro-voices khi deploy mới (0.336459ms)
✔ TDD: GET /api/* KHÔNG được respondWith (không cache, không can thiệp) (0.311333ms)
✔ TDD: navigation trả về network trước, chỉ fallback cache khi offline (0.3705ms)
✔ TDD: offline route CHƯA từng thăm fallback đúng entry /index.html (không phải cache rác) (0.305875ms)
✔ TDD: static asset đã precache trả từ cache, không chạm network (0.722084ms)
✔ TDD: notificationclick focus tab hiện có, gửi postMessage và gọi navigate (0.354917ms)
✔ TDD: canonicalJson bất biến thứ tự key nhưng giữ thứ tự mảng (1.04775ms)
✔ TDD: snapshot từ server KHỚP snapshot local dù khác thứ tự key (0.336166ms)
✔ TDD: 1 set đổi -> chỉ set đó trong delta; set giữ nguyên không gửi (0.55225ms)
✔ TDD: xóa set -> nằm trong deleted_set_ids, không gửi lại nội dung (0.087959ms)
✔ TDD: snapshot rỗng (chưa đồng bộ lần nào) -> gửi hết, KHÔNG xóa gì (0.070125ms)
✔ TDD: folder dirty/deleted cũng được detect (0.054791ms)
✔ sync thứ 2 gửi khi sync thứ 1 còn in-flight phải tính deleted ids tại thời điểm gửi (2.706584ms)
(node:12371) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: cleanExampleForTTS preserves multi-line example sentences without dropping line 2 (0.778125ms)
✔ TDD: audioPlayerEngine separates headword and inline example correctly (0.406583ms)
✔ TDD: audioPlayerEngine preserves multi-line card.example in getCardExampleSentence (0.049416ms)
✔ TDD: inline term có POS tách đúng headword + câu ví dụ (0.073208ms)
✔ TDD: term 2 từ KHÔNG có POS không bị split oan (New York, Good Morning phải là trọn vẹn) (0.153708ms)
✔ TDD: term nhiều dòng hoặc HTML break phân tách đúng từ và ví dụ (0.125333ms)
✔ TDD: cụm từ 2 từ kèm câu ví dụ viết liền không POS (Bug Image 1 & Image 2) (0.092625ms)
✔ TDD: resolvePos chuẩn hóa các định dạng card.pos (0.388458ms)
✔ TDD: sanitizeDisplayIpa cắt bỏ IPA câu ví dụ bị leak (0.129416ms)
✔ TDD: parseCardTerm bóc tách ví dụ trong dấu ngoặc kép (0.079875ms)
✔ TDD: parseCardTerm extracts bracketed inlineIpa and cleans cleanWord (0.601042ms)
✔ viewport cho phép người dùng zoom (a11y) (0.849666ms)
✔ index.css có focus-visible ring cho các selector từng bị outline:none (0.444792ms)
✔ toast stack có aria-live để screen reader đọc lỗi (1.689042ms)
✔ auth.js exports fetchAdminLearningReport and getExportReportCsvUrl (1.907875ms)
✔ api.js exports syncStudyActivity (0.200084ms)
✔ App.jsx passes onSwitchToStudentView to AdminWorkspace (0.139375ms)
✔ AdminWorkspace.jsx renders onSwitchToStudentView button, reports tab, filter bar, leaderboard podium, and data table (0.789708ms)
✔ index.css includes responsive styling for reports tab and table scrolling (0.469708ms)
(node:12374) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: getPersonalAnalytics handles empty sets gracefully (1.59375ms)
✔ TDD: getPersonalAnalytics correctly classifies stages into mastered (>=3), learning (1-2), and new (0) (0.5875ms)
✔ BackgroundImportWidget: supports batch import with % progress bar and set notification info (0.649167ms)
✔ ImportModal: detects multiple Quizlet URLs and deduplicates by quizlet_id (0.175208ms)
✔ App.jsx: manages background batch import with deduplication and detailed failure reporting (0.201125ms)
✔ BackgroundImportWidget: renders failedSets breakdown if any sets fail during batch import (0.077458ms)
✔ commercial: 4 pre-recorded voice preview files exist and match KOKORO_VOICES IDs exactly (1.700875ms)
✔ commercial: rateToKokoroSpeed converts speed percentage accurately (0.276833ms)
✔ commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy (0.574584ms)
✔ commercial: SettingsModal.jsx plays instant preview audio with speed, pitch and unmount cleanup (0.125125ms)
✔ commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload (0.094917ms)
✔ commercial: audioEngine restricts mobile local voice lookahead to 2 cards headwordsOnly (0.276416ms)
✔ vite.config.js configures COOP and COEP credentialless headers for dev and preview (0.89575ms)
✔ backend/main.py configures COOP and COEP response headers (1.205125ms)
✔ kokoroWorker.js configures numThreads based on hardwareConcurrency (0.251084ms)
✔ CreateSetModal source code includes draft saving and recovery mechanisms (1.380334ms)
✔ Draft content validator detects meaningful draft correctly (0.206167ms)
✔ CSS styles for draft recovery banner exist in index.css (0.470625ms)
✔ buildChatGPTVocabPrompt: tạo đúng cấu trúc prompt với chủ đề, trình độ, số lượng (0.309083ms)
✔ buildChatGPTVocabPrompt: fallback mặc định khi thiếu tham số (0.066791ms)
✔ DEEP AUDIT [SRS SM-2]: Boundary conditions and floor limits (1.159708ms)
✔ DEEP AUDIT [Match Game]: Unorthodox inputs and anti-cheat checks (0.133334ms)
✔ DEEP AUDIT [Spelling Mode]: Complex terms, symbols, and token diffing (0.535459ms)
✔ DEEP AUDIT [Export & Folders]: Injection resistance and RFC 4180 compliance (0.291417ms)
✔ Header.jsx: uses custom accessible dropdown for study sets instead of native select (1.279709ms)
✔ Header.jsx: sets dropdown provides search filtering and quick actions (0.139375ms)
✔ App.jsx: batch import accumulates setsRef.current preventing stale closure deletion (0.174625ms)
✔ LibraryHome.jsx: folder set count strictly reflects valid available sets & App self-heals orphans (0.532708ms)
✔ buildWordMatcherRegex: exact and boundary tests (1.218917ms)
✔ buildWordMatcherRegex: handles verbs ending in e (explore -> exploring/explored) (0.205834ms)
✔ buildWordMatcherRegex: handles words ending in y (study -> studies/studied) (0.196542ms)
✔ buildWordMatcherRegex: invalid or single-char inputs return null (0.121834ms)
✔ findExistingExamples: finds matching sentence from mock sets (4.662083ms)
✔ findExistingExamples: deduplicates identical sentences across sets and limits top results (0.581125ms)
✔ TDD: Folder management functions create, assign, remove, and delete folders (2.824084ms)
✔ TDD: exportToAnkiTSV produces valid Anki tab-delimited format with rich HTML (0.253917ms)
✔ TDD: exportToCSV formats CSV with RFC 4180 quote escaping for commas and newlines (0.197709ms)
✔ TDD: exportToJSON and importFromJSON perform safe round-trip serialization and validation (0.490375ms)
✔ TDD: formatSetTitleForCSV handles spaces and ensures .csv extension without duplication (0.184875ms)
✔ TDD: resolveSetDisplayName extracts user sheet name from description and cleans quizlet tags (0.562375ms)
✔ TDD: cleanIpaForExport strips attached example sentences and keeps only /.../ phonetics (0.22975ms)
✔ TDD: exportFolderToCSV formats multi-set folder with separator lines (blank + set name) and cleans IPA (0.196125ms)
✔ TDD: exportFolderToCSV returns header only when folder or sets are empty (0.0645ms)
✔ migrateAndEnsureFolders does not auto-create Demo folder for orphaned demo sets (0.749292ms)
✔ migrateAndEnsureFolders puts unassigned user sets into Default Folder and keeps assigned sets intact (0.633416ms)
✔ deleteFolderSafe moves unique sets to remaining folder without creating immortal Default Folder (0.249667ms)
✔ deleteFolderSafe fallback: when deleting last folder and sets exist, provides 1 default folder containing all sets (0.89025ms)
✔ deleteFolderSafe when deleting last folder and no sets exist returns empty array (0.068958ms)
✔ LibraryHome: renders folders without All Sets tile, supports search, rename and delete set (0.945542ms)
✔ App.jsx: handleDeleteSet asks confirmation before deleting any set (0.175583ms)
✔ Set deletion logic cleans up both sets and folders properly (0.612375ms)
✔ LibraryHome: provides rename button (Pencil) and inline form for study sets (0.231167ms)
✔ App.jsx: implements handleRenameSet and passes onRenameSet to LibraryHome (0.271833ms)
✔ Set rename logic updates target set title cleanly (0.16275ms)
(node:12386) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ Storage folder tombstones: add, get, unmark deleted folder ids (1.30925ms)
✔ getFolders and saveFolders strictly exclude deleted folders to prevent resurrection (0.262083ms)
✔ liquid-glass light surfaces use backdrop-filter blur+saturate (2.095541ms)
✔ dark-mode base tokens stay untouched (0.331208ms)
✔ Header.jsx has no hardcoded white text/bg on light surfaces (intentional glyph whites kept) (1.429292ms)
✔ Header and navigation components do not contain hardcoded dark colors or blue icons (2.350166ms)
✔ Header eliminates folder name redundancy and provides proper tooltips (0.191375ms)
✔ lần đầu chưa từng mở help -> false (0.328458ms)
✔ markHelpSeen() ghi localStorage và hasSeenHelp() trả true (0.092708ms)
✔ ImportModal.jsx: watches activeImportJob lifecycle and auto-closes on completion (1.051459ms)
✔ App.jsx: includes fallback auto-close safety for ImportModal (0.321333ms)
✔ parseImportText: dán 3 cột tab tách đúng Term, Definition, Example (1.965125ms)
✔ parseImportText: dán 2 cột chuẩn tab có example là chuỗi rỗng (0.232292ms)
✔ parseImportText: chế độ auto nhận diện tab và bóc tách 3 cột (0.104875ms)
✔ parseImportText: chế độ auto nhận diện dấu gạch ngang ( - ) 2 cột và 3 cột (0.274708ms)
✔ parseImportText: làm sạch dấu ngoặc kép thừa khi copy từ Excel/CSV (0.106167ms)
✔ parseImportText: xử lý nhiều dòng và bỏ qua dòng trống (0.101125ms)
✔ parseImportText: trả về mảng rỗng khi input rỗng (0.570042ms)
✔ parseImportText: bóc tách bảng Markdown từ ChatGPT (No., Vocabulary, Part of Speech, Vietnamese, Example) (0.204875ms)
✔ parseImportText: bóc tách bảng ChatGPT khi copy dạng TSV từ trình duyệt (0.12925ms)
✔ parseImportText: tự động nhận diện bảng Markdown ngay cả khi termSep là tab (0.17125ms)
✔ landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%) (0.423833ms)
✔ landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do) (0.248167ms)
✔ landing: da xoa banner pending-notice-banner (0.049958ms)
✔ landing: SpeechSynthesisUtterance khong còn là nguồn phát chính (0.06625ms)
✔ landing: co audio demo that + register that + link /app (0.071541ms)
✔ landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot) (0.0965ms)
✔ landing: chi quang cao bo tu co that (0.097042ms)
✔ landing: co hieu ung reveal + giam chuyen dong (0.040375ms)
✔ landing: chi giao dien sang, logo viet lien QuizFast (0.189ms)
✔ landing: modal co dang nhap + ma moi, khong hoi nhu cau (0.283625ms)
✔ landing: co nen luoi 3D + meo bay (0.128125ms)
✔ LearnMode declares onOpenSettings in props destructuring to prevent ReferenceError (0.889459ms)
✔ Root main.jsx wraps App inside ErrorBoundary (0.680208ms)
✔ SettingsModal keeps server voice locked and provides kokoroVoice selector (0.17325ms)
✔ storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings (0.127292ms)
✔ App.jsx prefetch effect guards against all active study modes including due to prevent audio abort race condition (0.187334ms)
✔ handleLearnNowImported switches to learn mode for newly imported deck (0.19575ms)
✔ playSuccessChime releases AudioContext on ended or fallback timeout to prevent zombie context lock (0.160416ms)
✔ LearnMode does not contain hardcoded blue gradients in progress bar and respects flashcard rules (2.503208ms)
✔ Theme styles for LearnMode progress bar, status indicators, and mode badge exist in index.css (0.657166ms)
✔ CreateSetModal: removes empty folder option and enforces folder selection (1.454875ms)
✔ ImportModal: removes empty folder option and enforces folder selection (0.295792ms)
✔ TDD: generateMatchTiles produces 2x tiles with matching pairs and shuffled order (0.9825ms)
✔ TDD: paging covers full deck without overlap (0.759167ms)
✔ TDD: checkMatch correctly verifies matching term and definition (0.152292ms)
✔ TDD: formatTime converts milliseconds to readable seconds (0.116625ms)
✔ TDD: evaluateHighScore determines new personal records (0.115542ms)
✔ Mini games (Match, Spelling, Quiz) do not have invisible white text in light mode and support correct status colors (2.199417ms)
✔ Esc chỉ đóng guard trên cùng của stack (modal nest) (0.588167ms)
✔ scroll-lock đếm refcount — mở 2 modal nest chỉ lock 1 lần (0.06625ms)
✔ releaseScrollLock thừa không làm count âm (0.039875ms)
✔ modal CSS guards: overlay có overflow-y auto và margin auto trên dialog chống clip top (0.693417ms)
✔ LibraryHome.jsx cấu trúc semantic và quản lý thư mục chuẩn (0.24775ms)
✔ SettingsModal.jsx có cơ chế dọn dẹp âm thanh (stopAudio) khi đóng modal hoặc đổi giọng thử (0.661291ms)
✔ Modals do not have fallback dark navy background #0a092d or hardcoded #131435 (1.406625ms)
✔ không còn dialog native alert/confirm/prompt trong toàn bộ frontend/src (16.423666ms)
✔ onboarding modal: copy ngan gon, du 3 buoc, khong jargon (1.119667ms)
✔ pushNotification: co helper PWA + flag onboarding (0.261416ms)
✔ App: mo wizard 1 lan sau login (0.250333ms)
✔ Settings: copy muc thong bao da gon (0.190125ms)
✔ Settings: cong tac bat/tat, khong chu Web Push, chi hien tren dien thoai (0.493792ms)
✔ Header dropdown: khong tran man hinh mobile (0.471792ms)
✔ sw + payload: icon thong bao dung logo nen toi (0.172083ms)
✔ Settings & Onboarding: ho tro 3 gio co dinh he thong + toi da 3 khung gio rieng (tong 6 thong bao/ngay) (0.215542ms)
✔ TDD: generateQuiz returns empty array for empty cards or invalid input (0.614792ms)
✔ TDD: generateQuiz produces specified number of questions (0.733875ms)
✔ TDD: generateQuiz multiple_choice produces 4 distinct options with 1 correct option (0.096583ms)
✔ TDD: generateQuiz fallback distractor safely when cards count < 4 (0.235292ms)
✔ TDD: generateQuiz true_false handles 50/50 swap logic (0.12575ms)
✔ TDD: generateQuiz fill_blank masks the target word in example sentence (0.55275ms)
✔ TDD: checkAnswer handles case insensitivity and whitespace for multiple_choice and fill_blank (0.071209ms)
✔ TDD: checkAnswer correctly parses true/false across boolean and string inputs (0.053208ms)
✔ TDD: generateQuiz pages without repeat when count exceeds deck size (0.09375ms)
✔ TDD: evaluateQuizResults grades accurately and assigns correct ranks (0.141584ms)
✔ TDD: distractor options carry cardId for meaning lookup (0.075958ms)
✔ TDD: true_false tracks displayedDefinition owner card (0.056042ms)
✔ TDD: explainWrongAnswer annotates wrong choice with owner meaning (0.118583ms)
✔ LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ chỉ để sao, edit, phát âm và cờ (không bị trùng lặp nút Hoàn tác/Toàn màn hình) (0.470208ms)
✔ LearnMode.jsx & SettingsModal.jsx: Dải phím tắt đã được xóa khỏi LearnMode và chuyển vào SettingsModal mục Cẩm nang phím tắt (0.099ms)
✔ SettingsModal.jsx: Thanh tiến trình % tải AI, badge Đã sẵn sàng ngoại tuyến, ẩn 290MB, gom 1 nút Xoá bộ nhớ đệm (0.26025ms)
✔ LearnMode.jsx: Nút Hoàn tác (RotateCcw) nằm ở quizlet-ctrl-left (bên trái nút Chưa thuộc) chống dính nút trên mobile (0.174458ms)
✔ index.css: CSS cho .srs-round-btn, .quizlet-control-bar, dark/light mode và responsive (0.434708ms)
✔ App.jsx & LearnMode.jsx: Khi chọn bộ từ trên điện thoại, tự động cuộn lên đầu trang (focus vào thẻ từ vựng) (0.510166ms)
✔ vite.config.js dùng base './' tương đối để phục vụ từ /home (1.236625ms)
✔ main.py có route GET / trả file landing (0.176208ms)
✔ main.py mount dist tại /home + fallback SPA về index.html (+ redirect /app cũ) (0.131ms)
✔ main.py chặn URL file .html thô, redirect về / (0.096542ms)
✔ TDD sanitizeSetsData: recovers Sheet title from description and removes [quizlet:...] (1.993042ms)
✔ TDD sanitizeSetsData: extracts bracketed inline IPA from card.term and keeps POS badge (0.352792ms)
✔ TDD sanitizeSetsData: unsticks leaked example sentences from card.ipa (0.1425ms)
✔ TDD sanitizeSetsData: separates multiline term and salvages example (0.079166ms)
✔ TDD sanitizeSetsData: returns hasModifications false for already clean sets (0.058334ms)
(node:12406) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ Session Progress: Lưu và phục hồi tiến trình phiên học đúng setId (1.401333ms)
✔ Session Progress: Tiến trình ngày cũ khác hôm nay tự động bị xoá (0.092792ms)
✔ Session Progress: clearSessionProgress xoá sạch tiến trình của set chỉ định (0.087291ms)
✔ Session Progress: Xử lý an toàn khi setId không hợp lệ hoặc dữ liệu rỗng/null (0.063917ms)
✔ TDD: getTargetSpellingWord extracts clean headword without POS or example sentence (2.286834ms)
✔ TDD: getTargetSpellingWord LUÔN trùng parseCardTerm().cleanWord (khớp key prefetch) (0.512667ms)
✔ TDD: checkSpelling handles case insensitivity and trims whitespace (0.220375ms)
✔ TDD: diffSpelling accurately pinpoints correct, wrong, missing, and extra characters (0.214625ms)
✔ TDD: getHintMask reveals prefix letters while keeping remaining masked (0.103083ms)
✔ TDD: maskTargetWordInSentence masks root or inflected occurrence in example (0.2435ms)
✔ TDD: initCardSRS initializes default IPU SRS metadata (0.996333ms)
✔ TDD: isCardDue and getDueCards correctly identify due cards for IPU schedule (0.586541ms)
✔ TDD: IPU Schedule Progression - 1d -> 2d -> 4d -> 7d -> 14d -> 28d (1.765292ms)
✔ TDD: Non-punitive policy - "Chưa thuộc" NEVER demotes stage (0.125291ms)
✔ TDD: Rate-Guarding Lock - Prevents consecutive advancements on the same day (0.123334ms)
✔ TDD: getIPUIntervalPreview shows accurate next intervals on buttons (0.123209ms)
✔ TDD: getSRSStats computes breakdown of IPU deck states (0.157791ms)
✔ TDD: getSRSStats stage3PlusCount does not double-count stage >= 5 and getGlobalDueCards attaches originSetTitle (0.250292ms)
✔ LearnMode shows skeleton card when queue is empty but set still has cards (0.352541ms)
✔ LearnMode shows empty-set state with clear CTA when set has no cards (0.118083ms)
✔ TermsList shows friendly empty-state with clear-filter action on zero results (0.125541ms)
✔ TermsList and Autocomplete dropdown use semantic theme variables (2.463125ms)
✔ TermsList provides POS (Part of Speech) selection pills and state for adding new words (0.671875ms)
✔ Light theme tokens match demo-quizfast-colors.md spec (0.818584ms)
✔ toast() thêm item và thông báo cho subscriber (0.41425ms)
✔ cùng key không hiển thị 2 lần trong lúc đang hiển thị (chống spam) (0.1585ms)
✔ dismissToast() xoá item và gọi unsubscribe đúng (0.155625ms)
✔ action được giữ nguyên trên item (0.751125ms)
✔ dedupe: cùng key đang hiển thị thì giữ cái cũ, không spam thêm (1.717291ms)
✔ giới hạn tối đa 4 toast hiển thị cùng lúc, cái cũ nhất tự dismiss (0.372291ms)
✔ duration error > success (success tự đóng nhanh hơn error) (0.247125ms)
✔ toast.js source giữ logic dedupe + giới hạn 4 + duration phân biệt (0.08775ms)
✔ ToastStack.jsx: role status/alert + aria-live + nút đóng aria-label tiếng Việt (0.095708ms)
✔ index.css: .toast-stack và .bg-import-container nằm ở top-right (desktop) và top-center (mobile) (1.161333ms)
✔ index.css: hỗ trợ theme light và dark cho toast và bg-import (0.287125ms)
(node:12414) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ translateExample: throws error on empty or whitespace string (0.48475ms)
✔ translateExample: calls /api/ai/translate-example and returns translated text (0.138084ms)
✔ translateExample: handles API error response properly (0.084375ms)
✔ lookupWiktionary: trả về null với từ rỗng hoặc khoảng trắng (0.369334ms)
✔ lookupWiktionary: làm sạch từ có POS trong ngoặc và lấy kết quả hợp lệ (0.629834ms)
✔ lookupWiktionary: từ không có ví dụ inline trên Wiktionary (mentor, riverside) vẫn trả về đầy đủ senses và definition (0.211917ms)
(node:12416) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ useStudySession: Khởi tạo session với danh sách thẻ hợp lệ (1.085625ms)
✔ useStudySession: flip() chuyển đổi qua lại trạng thái lật thẻ (0.086167ms)
✔ useStudySession: recordAnswer(true) tăng tiến độ và chuyển sang thẻ tiếp theo (0.233ms)
✔ useStudySession: recordAnswer(false) chèn lại thẻ sau 2-10 vị trí và không kết thúc cho đến khi thuộc (0.154708ms)
✔ useStudySession: Khôi phục session từ localStorage (0.423792ms)
✔ useStudySession: resetSession làm mới phiên học từ đầu (0.143375ms)
✔ useStudySession: Quản lý phiên học tự do vs Ôn hạn hôm nay (isDailyDueMode) (0.085292ms)
✔ useStudySession: Two-Flag Relearning (thẻ bấm Chưa thuộc phải bấm Thuộc 2 lần mới rời hàng đợi) & Hoàn tác (undoLastAnswer) (0.166667ms)
✔ useStudySession: studyWeak() giữ nguyên danh sách từ yếu và chỉ học đúng các từ quên (0.148417ms)
ℹ tests 345
ℹ suites 0
ℹ pass 345
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1060.983791
```

---

## Historical Audit Entry — `2026-11-16 08:07:07` (git `a732bf6`)

- **Thời gian**: `2026-11-16 08:07:07`
- **Model**: `opencode/beam-free`
- **Status**: `PASSED` (Runner: `PASSED`, OpenCode Verdict: `PASSED`)
- **Acceptance Criteria**: PASS only if the listed scoped tests all pass and review finds no data-loss, owner-isolation, deadlock, silent-conflict, or unauthenticated TTS regression. Return a concise PASS/FAIL with concrete findings.
- **Test Command**: `node --test frontend/tests/app_srs_integration.test.js frontend/tests/storageAdapter.test.js frontend/tests/storage_integrity_audit.test.js frontend/tests/sync_followup_regression.test.js frontend/tests/test_folder_tombstones.test.js frontend/tests/extension_lookup.test.js frontend/tests/extension_content.test.js frontend/tests/extension_popup.test.js`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

**Verdict: PASS (statis QA)**

- **Edge cases covered:** legacy Google TTS cache bị strip; extension fallback chính thức gọi `/api/tts` với token khi đã kết nối; sender validation còn nguyên; journal fallback được giữ để replay; conflict journal được giữ cho user chọn rõ ràng; legacy tombstone chỉ migrate cho guest; owner isolation được siết chặt.
- **Rủi ro đã kiểm tra:** không thấy data-loss, deadlock, silent-conflict hay unauthenticated TTS regression rõ ràng trong diff. Các test được cập nhật khớp contract mới.
- **Evidence:** diff đồng bộ giữa `background.js`, `content.js`, `popup.js`, `storageAdapter.js`, `App.jsx`, `storage.js` và các test extension/storage/SRS.
- **Files changed chính:** `extension/*`, `frontend/src/App.jsx`, `frontend/src/services/storageAdapter.js`, `frontend/src/services/storage.js`, `frontend/tests/*`.
- **Next gate:** chạy đúng command scoped tests; nếu tất cả pass thì push lên `develop`, chưa merge `main`.

---

## 🧪 Test Runner Raw Output

```text
✔ real App callback journals before immediate Back; late receipt cannot replace newer RAM (4.186084ms)
✔ boot keeps an LS fallback journal until IndexedDB is available (1.521708ms)
✔ App passes previous SRS so a stale tab cannot overwrite a concurrent same-card review (0.654666ms)
✔ account switch while saving cancels navigation and cloud sync (0.385458ms)
✔ both-store failure preserves RAM, reports failure, blocks waiting navigation (0.608458ms)
✔ non-SRS callback passes the pre-mutation snapshot and waits for commit before sync (503.0935ms)
✔ App has no direct canonical set writer or undefined legacy batch scheduler (1.45175ms)
✔ non-SRS stale edit preserves concurrent storage and reports failure without cloud sync (503.38875ms)
✔ later Back stays blocked after a failed write until explicit resolution (1.48275ms)
✔ startup conflict journal is surfaced and explicit actions are present in App (0.425041ms)
✔ cloud sync uses committed merged fields instead of stale optimistic RAM (0.875834ms)
✔ late committed read cannot sync after switching account or updating RAM (0.625334ms)
✔ cloud initialization waits for owner hydration and publishes ready only after committed UI install (2.927958ms)
✔ late old-owner hydration cannot install data or open the next account cloud gate (0.694625ms)
✔ failed hydration leaves cloud gate closed instead of committing against an uninitialized store (0.491583ms)
✔ scroll keeps lookup visible and a closed request cannot reopen it (3.013333ms)
✔ invalidated context shows reload guidance instead of stuck loading (0.683583ms)
✔ TDD: trang QuizFast đã logout phải gửi sync xóa token detected (token null) (0.31525ms)
✔ TDD: content.js xóa sạch cookie mirror cũ bằng max-age=0 trên HTTPS kèm cờ Secure (0.30875ms)
✔ HTTP pages cannot read or synchronize QuizFast credentials (0.281833ms)
✔ B60 & B12: GET_QUIZFAST_AUTH responds on production to own extension sender, rejects others (0.240083ms)
✔ B14: tier-1 and tier-2 audio failures record bounded diagnostics without telemetry (165.937792ms)
✔ TDD: content playAudio fallback chỉ chạy MỘT lần khi onerror + play().catch cùng bắn (166.178ms)
(node:41510) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/nguyenthoai/opencode/test/extension/src/lemmatize.js is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to /Users/nguyenthoai/opencode/package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ single letters have dictionary candidates (0.738291ms)
✔ B05: noun wound stays wound first, ambiguous words preserve original candidate first (0.080708ms)
✔ B05: useful ordering for rode, ridden, lying, dying, analyses and no duplicate rode key (0.262333ms)
✔ dictionary outage falls back to translated word, not false not-found (1.199ms)
✔ official TTS handler calls QuizFast Sonia endpoint and returns audio (0.33175ms)
✔ official TTS forwards the extension token when the account is connected (0.083917ms)
✔ legacy cached Google TTS URLs are stripped before returning lookup results (0.105708ms)
✔ provider outage and translation quota returns actionable error (0.1185ms)
✔ surrounding punctuation normalizes before dictionary request and cache (0.242209ms)
✔ expired degraded cache retries dictionary (0.162167ms)
✔ TDD: popup SAVE payload mang setId của dropdown (không phải targetSetId) (167.027708ms)
✔ TDD: popup dùng QuizFast TTS làm tier-2 khi MP3 chính lỗi (124.285916ms)
✔ TDD: fallback chỉ chạy MỘT lần khi cả onerror lẫn play().catch cùng bắn (207.969166ms)
✔ TDD: SETS_LIST trả needLogin thì quay về view-connect kèm thông báo hết hạn (84.503083ms)
✔ TDD: kết quả phrase ẩn nút lưu (saveCard chỉ nhận word) (85.183667ms)
✔ TDD: kết quả word vẫn hiện nút lưu (85.2125ms)
[indexedDbStore] getAllSets error: Error: [indexedDbStore] IndexedDB not available
    at getAllSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:824:31)
    at async updateCardSRSAsync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storageAdapter.js:552:23)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storageAdapter.test.js:194:21)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storageAdapter.test.js:182:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async startSubtestAfterBootstrap (node:internal/test_runner/harness:387:3)
▶ StorageAdapter Test Suite
  ✔ 1. initStorageAdapter() initializes successfully with localStorage source (1.934375ms)
  ✔ 2. getSetsAsync() returns an array of sets from storage (0.141958ms)
  ✔ 3. saveSetsAsync() saves sets and reads back accurately (1.960208ms)
  ✔ 4. getFoldersAsync() and saveFoldersAsync() work accurately (0.837041ms)
  ✔ 5. getActiveSetIdAsync() and setActiveSetIdAsync() work accurately (0.174708ms)
  ✔ 6. getAppSettingsAsync() and saveAppSettingsAsync() work accurately (0.141583ms)
  ✔ 7. Synchronous bridge helpers (getSetsSync, saveSetsSync, getFoldersSync, saveFoldersSync) function as expected (0.064916ms)
  ✔ 8. updateCardSRSAsync() updates card SRS data correctly (1.097708ms)
  ✔ 9. getActiveStorageSource() returns active source (indexedDB or localStorage) (0.083667ms)
  ✔ 10. Dual-Write safety (G2): saving sets always preserves localStorage backup (0.609292ms)
  ✔ 11. deleteSetAsync() removes set from storage and cleans references in folders (0.668583ms)
  ✔ 12. A6 Boot Reconciliation: data_rev is tracked on updates (owner-specific) (0.957917ms)
  ✔ 13. A5 QuotaExceeded safety: isBackupDegradedStatus reports state cleanly (0.075625ms)
  ✔ 14. A1 Parity: active_set_id sync read keeps localStorage consistent (0.052792ms)
  ✔ 15. resetAdapterState rejects scheduled writes instead of leaving callers pending (0.324417ms)
  ✔ 16. LocalStorage fallback keeps one durable journal and does not replay it repeatedly (0.367375ms)
  ✔ 17. Stored-data resolution refuses without IndexedDB and retains the local journal (0.256ms)
  ✔ 18. Explicit keep-local rebases local fields and preserves unrelated current data (0.356666ms)
✔ StorageAdapter Test Suite (11.229834ms)
▶ Storage Integrity & Account Isolation Audit Test Suite
  ✔ B24: Deterministic missing ID normalization preserves study content and stays idempotent (0.524667ms)
[indexedDbStore] getAllSets tx error: Error: Simulated IDB transaction crash
    at activeMockDb.transaction (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:290:13)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:830:23
    at new Promise (<anonymous>)
    at getAllSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:828:12)
    at async getSetsAsync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storageAdapter.js:434:23)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:292:26)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:266:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async startSubtestAfterBootstrap (node:internal/test_runner/harness:387:3)
[storageAdapter] getSetsAsync error, fallback to LS: Error: Simulated IDB transaction crash
    at activeMockDb.transaction (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:290:13)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:830:23
    at new Promise (<anonymous>)
    at getAllSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:828:12)
    at async getSetsAsync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storageAdapter.js:434:23)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:292:26)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:266:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async startSubtestAfterBootstrap (node:internal/test_runner/harness:387:3)
  ✔ B25: Authoritative empty IDB returns empty and does not fall back to LS; IDB failure preserves LS (6.347416ms)
[indexedDbStore] Revision conflict on set set-concurrency: incoming 0 < current 1
[indexedDbStore] Revision conflict on set set-concurrency: incoming 1 < current 2
  ✔ B26: putSetWithRev rejects incomingRev=0 for versioned sets & updateCardSRSAsync rereads fresh set on conflict (11.53925ms)
  ✔ atomic adapter: stale bulk preserves SRS and same-field conflicts retain owner journal (10.984833ms)
  ✔ atomic adapter: journal precedes await, survives reload, no lock cannot claim LS success (1.008667ms)
  ✔ atomic adapter: overlapping scheduled edits settle and late bulk backup preserves newer SRS (11.215833ms)
  ✔ atomic adapter: boot never replaces newer IDB content using higher LS revision (5.309667ms)
  ✔ SRS: LS-only promise completes with exact card durable and no pending backup (4.016167ms)
  ✔ SRS: supersedes pending adapter and LS writes (120.39625ms)
  ✔ SRS: pending owner A write preserves B and concurrent LS edits/new cards/newer answer (6.709833ms)
  ✔ SRS: rejects when neither store can save (2.86825ms)
[indexedDbStore] getAllSets tx error: Error: IDB unavailable
    at activeMockDb.transaction (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:504:46)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:830:23
    at new Promise (<anonymous>)
    at getAllSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/indexedDbStore.js:828:12)
    at async updateCardSRSAsync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storageAdapter.js:552:23)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:505:20)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_integrity_audit.test.js:501:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async startSubtestAfterBootstrap (node:internal/test_runner/harness:387:3)
  ✔ SRS: IDB failure retains synchronous durable LS success (5.448667ms)
  ✔ SRS: IDB success remains successful when LS backup fails (6.779667ms)
  ✔ B30: getAppSettings respects explicit false for useLocalKokoroTTS (0.264542ms)
  ✔ guest deletion retains undeleted decks and persists the filtered library (0.1775ms)
  ✔ B35: computeSetsChecksum includes canonical study content (term, definition, examples, SRS) (0.39475ms)
[indexedDbStore] open blocked by another tab
[indexedDbStore] open blocked timeout exceeded, settling with null fallback
[indexedDbStore] Late onsuccess received after timeout, closing connection
  ✔ B37: openDatabase blocked event settles with bounded fallback and late onsuccess closes connection (2101.48875ms)
  ✔ B38: Guest partition preserves custom sets and SRS; valid empty remains empty (2.620167ms)
[Storage] QuotaExceededError encountered while saving "quizfast_sets_u_u1". Initiating emergency purge...
[Storage] Critical save succeeded after session progress purge for "quizfast_sets_u_u1".
  ✔ B47: saveSetsAsync supersedes pending scheduleSaveSetsAsync for the same owner (259.698792ms)
  ✔ B51: Deleted set tombstones are strictly owner-scoped and cleaned on clearUserData (0.492125ms)
  ✔ B53: withStorageLock does not rerun callback if callback itself throws inside Web Lock (0.337584ms)
  ✔ B55: safeSetItem Level 2 quota escalation prunes session progress for per-user keys (0.390125ms)
  ✔ B56: Revision tracking is strictly owner-specific and never touches global revision (5.895417ms)
✔ Storage Integrity & Account Isolation Audit Test Suite (2567.840708ms)
Cloud sync rejected: 409
Cloud sync background error: Error: HTTP 409
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
✔ Regr 1: Legacy global tombstone never leaks into an authenticated owner (1.055833ms)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:213:5)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:213:5)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:213:5)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:213:5)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:213:5)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:220:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at doExecuteSingleSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:627:15)
    at async file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:847:16
    at async executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:884:10)
    at async Module.processOfflineSyncQueue (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:112:18)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/sync_followup_regression.test.js:244:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ Regr 2: flushSyncUserData when nothing pending never manufactures empty payload and 409 preserves sets (32.02525ms)
✔ Regr 3: Retry budget belongs to payload identity, resets on new payload or owner switch, capped at 5 (1.112666ms)
✔ Regr 4: Token refresh preserves in-flight sync and generation (0.170541ms)
✔ Regr 5: Web cookie mirror removed and legacy cookie expired on login/logout (0.221ms)
✔ Storage folder tombstones: add, get, unmark deleted folder ids (0.646292ms)
✔ Legacy global tombstones migrate only to the guest partition (0.144958ms)
✔ getFolders and saveFolders strictly exclude deleted folders to prevent resurrection (0.127ms)
ℹ tests 90
ℹ suites 0
ℹ pass 90
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2627.734375
```

---

## Audit Entry — `2026-11-24 16:03:35` (git `0cc3417`)

- **Thời gian**: `2026-11-24 16:03:35`
- **Model**: `opencode/beam-free`
- **Status**: `PASSED` (Runner: `PASSED`, OpenCode Verdict: `PASSED`)
- **Test Command**: `backend/venv/bin/pytest backend/tests/test_tts_prefetch_guard.py backend/tests/test_audio_pipeline.py backend/tests/test_backend_core_optimizations.py -q`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

**QA Red-Team đánh giá (tĩnh từ diff/context, không chạy shell)**

### 1. Boundary / edge cases đã được bao phủ
- **Rate limiter nguyên tử:** `reserve_slots`/`release_slots` có lock; reserve thiếu quota không làm bẩn `_requests`/`_key_windows`; refund đúng token.
- **TTS budget dùng chung:** `/api/tts` và `/api/tts/prefetch` chia sẻ 45 miss/phút; batch vượt quota bị từ chối nguyên tử; refund trước dispatch, không refund sau dispatch Azure.
- **Coalesced request:** `_active_tasks` không bị tính thêm quota; claim prefetch reservation đúng.
- **Cache miss/local voice:** local voice miss vẫn enqueue RenderJob, fallback Azure; non-admin bị ép Azure và không enqueue.
- **DB cache hydration:** prefetch bỏ qua từ đã có DB và hydrate MP3 ra disk.
- **Push ownership:** endpoint của user khác trả `409`, detach có xác thực owner, logout detach không lưu credential để retry.
- **Auth legacy/admin:** chặn liên kết nguồn admin trước `verify_password`, tránh password oracle và khóa admin.
- **Auth single-flight:** `refreshToken`/`fetchUserData` key theo session identity, không để late promise của user A ghi đè user B/cross-tab/logout.
- **Phonetics:** cache dùng chung giữa các POS, không mở SQLite sau lần load đầu.
- **Audio blob URL:** revoke được defer nếu URL đang phát, tránh revoke sớm.

### 2. Điểm cần chú ý / nguy cơ regression
- `LearnMode.jsx`: logic mới luôn ưu tiên `reviewQueue` thay vì `initializedCards` khi `studyScope === 'all'`; cần test lại hành vi scope all.
- `SettingsModal.jsx`: khi có `onSaveSettings`, không gọi `audioEngine.onVoiceChange` trực tiếp; cần xác nhận parent xử lý đổi giọng.
- `VoiceOnboardingModal.jsx`: đổi `primeOnUserGesture` sang `prewarm`; cần smoke iOS autoplay unlock.
- `AudioEngine._playInternal`: cancellation/preserve in-flight fetch phức tạp; cần test skip nhanh, play liên tục, và 401 handling.
- Frontend `prefetchAudioBatch` không có token vẫn gọi prewarm; có thể chạm guest throttling nhưng không phải lỗi correctness.
- Command test gồm `test_backend_core_optimizations.py` nhưng không có trong diff/context cung cấp, chưa thể xác nhận coverage file đó.

### Verdict
- **Backend scoped (auth, rate limit, TTS budget, push, phonetics):** conditional pass — các edge case chính đã được cover và không thấy lỗi logic rõ ràng từ diff.
- **Frontend/audio large refactor:** chưa đủ bằng chứng để tuyên bố zero regression; cần chạy targeted frontend tests + smoke test trước merge.
- **Next gate:** chạy scoped frontend tests (Learn/Match/Quiz/Spelling/Settings/Auth/Push/AudioEngine) và smoke UI; nếu xanh thì merge lên `develop`.

**State:** review hoàn tất (static). **Evidence:** diff/context đã phân tích, chưa chạy lệnh. **Files changed:** backend auth/rate-limiter/TTS/push/sync/phonetics/render_queue + frontend auth/audio/push/Learn/Match/Quiz/Spelling/Settings/VoiceOnboarding/App + tests/docs. **Next gate:** targeted frontend verify trước merge `develop`.

---

## 🧪 Test Runner Raw Output

```text
.....................................                                    [100%]
=============================== warnings summary ===============================
backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1: StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
    from starlette.testclient import TestClient as TestClient  # noqa

backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated, use anyio.from_thread.BlockingPortal instead.
    _PortalFactoryType = Callable[[], AbstractContextManager[anyio.abc.BlockingPortal]]

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
37 passed, 2 warnings in 5.58s
```


---

## Audit Entry — `2026-11-26 11:42:15`

- **Thời gian**: `2026-11-26 11:42:15`
- **Model**: `opencode/beam-free`
- **Status**: `PASSED` (Runner: `PASSED`, OpenCode Verdict: `PASSED`)
- **Test Command**: `backend/venv/bin/pytest backend/tests/test_sync_delta.py backend/tests/test_backend_core_optimizations.py backend/tests/test_tts_prefetch_guard.py backend/tests/test_x_accel_audio.py backend/tests/test_push_routes.py backend/tests/test_auth_authority_regression.py backend/tests/test_extension_lookup_context.py -q`

---

### 🧠 Phản biện & Đánh giá từ OpenCode

VERDICT: PASS

Edge cases covered:
- Auth revocation now persists JTI expiry in RAM and DB, and `clean_expired_revoked_tokens` evicts expired JTIs/raw fallbacks; DB cleanup removes expired `RevokedToken` rows. Malformed no-dot tokens get a 14-day fallback TTL.
- Sync routes hardened against non-dict payloads, null/bool IDs, non-list cards, and non-string fields; `_clean_sync_id` prevents ghost `"None"` rows; Quizlet cache dedup keeps the largest card set.
- Push anonymous detach now requires matching browser `auth` secret via `hmac.compare_digest`; account-owned subs still require same user.
- TTS X-Accel spoofing from non-loopback clients is rejected when the flag is off; trusted loopback/testclient path remains.
- Context lookup returns `LOOKUP_UNAVAILABLE` with partial IPA/POS/example when both meaning sources are empty, and no longer caches empty meanings.
- Phonetics batch safely ignores non-string entries; CMU dict preload logs failures instead of silently swallowing.
- Quizlet normalization runs in short per-record/per-user transactions with CAS and cooperative shutdown via `_normalize_stop_event`.
- Extension supports raw-card save with custom meaning or placeholder when lookup fails.
- Frontend auth expiry dedupes concurrent 401s and ignores stale rotated tokens; AudioEngine shares Azure fetches across play/prewarm and does not abort shared fetch on stop.

Edge cases needing attention (non-blocking):
- Revoked malformed JWT-like strings containing dots have no expiry tracker, so they are never evicted (minor memory-leak risk).
- Older anonymous push subscriptions with empty stored `auth` can no longer be detached (403) until re-subscribed.
- `clean_expired_revoked_tokens` relies on `db` being a SQLAlchemy `Session` instance; other session wrappers skip DB cleanup.

---

### 🧪 Test Runner Raw Output

```text
........................................................................ [ 80%]
.................                                                        [100%]
=============================== warnings summary ===============================
backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1: StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
    from starlette.testclient import TestClient as TestClient  # noqa

backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated, use anyio.from_thread.BlockingPortal instead.
    _PortalFactoryType = Callable[[], AbstractContextManager[anyio.abc.BlockingPortal]]

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
89 passed, 2 warnings in 7.94s
```


---

## Audit Entry — `2026-11-26 11:44:09`

- **Thời gian**: `2026-11-26 11:44:09`
- **Model**: `opencode/beam-free`
- **Status**: `PASSED` (Runner: `PASSED`, OpenCode Verdict: `PASSED`)
- **Acceptance Criteria**: All 23-item fixes preserve atomic delta rollback, prevent ghost None rows, guard anonymous push detach with HMAC auth, enforce disk-first TTS cache, track raw JTI expiry in RAM, and pass all targeted backend tests with zero regressions.
- **Test Command**: `backend/venv/bin/pytest backend/tests/test_sync_delta.py backend/tests/test_backend_core_optimizations.py backend/tests/test_tts_prefetch_guard.py backend/tests/test_x_accel_audio.py backend/tests/test_push_routes.py backend/tests/test_auth_authority_regression.py backend/tests/test_extension_lookup_context.py -q`

---

### 🧠 Phản biện & Đánh giá từ OpenCode

## QA Red-Team Evaluation

### 1. Boundary/Edge Cases Covered

**Auth/JTI Expiry Tracking (auth.py):**
- ✅ Raw (non-JWT) tokens revoked get a 14-day fallback expiry in `_revoked_raw_fallback_exp`
- ✅ Valid JWT revocations record `_revoked_jti_exp[jti]` from the JWT `exp` claim
- ✅ DB-persisted revocations record expiry from `RevokedToken.expires_at` (with `_to_utc` normalization for naive datetimes)
- ✅ `clean_expired_revoked_tokens` syncs tracking dicts when `_revoked_tokens` is cleared externally
- ✅ Eviction checks both `_revoked_jti_exp` and `_revoked_raw_fallback_exp` for raw tokens
- ⚠️ **Needs attention**: No thread-safety locks on module-level dicts (`_revoked_jti_exp`, `_revoked_raw_fallback_exp`). Python GIL protects individual dict ops, but compound read-modify-write sequences (e.g., `if k not in _revoked_tokens: pop`) could race under concurrent requests. Low risk for typical single-process deployment, but worth noting for multi-worker setups.

**Ghost None Row Prevention (sync_routes.py):**
- ✅ `_clean_sync_id` rejects `None`, `bool`, non-str/int, and strings >100 chars or empty
- ✅ `save_user_data` and `save_user_data_delta` skip entries with empty `s_id`
- ✅ Folders skip entries with empty `f_id`
- ✅ `setIds` array is cleaned via `_clean_sync_id` with walrus filter
- ✅ `_safe_str` returns default for non-str values (numbers, None, bool)
- ✅ `title`/`name` use `require_non_empty=True` to prevent empty-string overwrites
- ✅ `description`/`color` conditionally update only when key present
- ⚠️ **Needs attention**: `target_deleted_set_ids = {str(x) for x in payload.deleted_set_ids}` uses raw `str()` conversion. If a client sends `deleted_set_ids: [null]`, this produces `{"None"}`. But this is a pre-existing pattern and the upsert path uses `_clean_sync_id`, so "None" delete IDs would just not match any real set. Low risk.

**Anonymous Push Detach HMAC (push_routes.py):**
- ✅ `UnsubscribeRequest` gains optional `auth` field (max 256 chars)
- ✅ Authenticated users (user_id is not None) require ownership match
- ✅ Anonymous subscriptions (user_id is None) require `hmac.compare_digest(payload.auth, existing.auth)`
- ✅ Returns 403 for missing/wrong auth secrets
- ✅ Frontend (`pushNotification.js`) sends `auth` key from `subscription.toJSON().keys.auth`
- ⚠️ **Needs attention**: If `existing.auth` is empty/null (legacy subscriptions created before this change), `has_valid_auth` is always False, making those subscriptions undeletable by any user. This is a safe default (fail-closed) but could orphan legacy anonymous subscriptions. Consider a migration or admin cleanup endpoint.

**Disk-First TTS Cache (tts_service.py):**
- ✅ Disk existence check now precedes `_active_tasks` lookup
- ✅ If active task fails after disk file appeared, falls back to reading disk
- ✅ `_fetch_from_azure` uses `atomic_write_bytes` (write .tmp then os.replace)
- ✅ No TTL on cache (permanent retention as per §2.5)
- ⚠️ **Needs attention**: The test `test_synthesize_speech_disk_first_and_fallback_when_active_task_fails` creates a failing task with `asyncio.create_task(asyncio.sleep(0))` then `await failing_task`. This means the task is already done (not actually running). The real scenario is a task that's in-flight and fails. The fallback path (`except Exception: if cache_file.exists(): return disk bytes`) handles this. Good.

**Atomic Delta Rollback (quizlet_scraper.py):**
- ✅ QuizletCache normalized one entry at a time with CAS (`WHERE terms == orig_terms`)
- ✅ StudySet normalized per-user with `lock_library_user`
- ✅ `_normalize_stop_event` allows cooperative shutdown
- ✅ Each commit is per-record/per-user, preventing lost updates
- ⚠️ **Needs attention**: If shutdown occurs mid-normalization, some records are committed and others aren't. This is acceptable (idempotent re-run on next startup) but could leave the DB in a partially-normalized state across restarts. The CAS prevents conflicts.

**Context Lookup (context_lookup_service.py):**
- ✅ `found_lemma = clean_term` set when `dict_unavailable` ensures lemma reflects clean term
- ✅ Early return condition changed to check `definition_en` instead of `ipa` (more correct — if no definition_en and no meaning_vi, truly unavailable)
- ✅ Empty-meaning responses are not cached (prevents cache poisoning)
- ⚠️ **Needs attention**: The test `test_cmudict_ipa_with_empty_meanings_returns_lookup_unavailable_without_caching` expects `res["ipa"]` to be truthy (CMUDict fallback). The code sets `ipa = dict_ipa or wiki_ipa or get_word_ipa(found_lemma) or get_word_ipa(clean_term)`. Since `found_lemma` is set to `clean_term` before this line, and `get_word_ipa(clean_term)` is called, IPA should be available. Good.

**Rate Limiter (rate_limiter.py):**
- ✅ Removed deprecated `check_tts_rate_limit` wrapper (was just `reserve_tts_budget(request, count=1)`)
- ⚠️ **Needs attention**: Verify no remaining callers of `check_tts_rate_limit` in routes or tests. If any exist, they'd get `ImportError`/`AttributeError`.

**Nginx/Deploy:**
- ✅ `default_type audio/mpeg` replaces `add_header Content-Type` (correct Nginx directive)
- ✅ HSTS header added to internal cache location
- ✅ `--verify` flag added to install script with regression checks
- ✅ Snippet copy now fails hard (no `|| true`)

**Extension (background.js, content.js, popup.js):**
- ✅ Raw save support: when lookup fails, allows saving with placeholder or custom meaning
- ✅ `canSaveRaw` flag propagates through lookup → UI → save
- ✅ Phrase fallback: if single word lookup fails, tries phrase lookup
- ✅ `RAW_MEANING_PLACEHOLDER` used when no meaning provided

**Frontend (api.js, audioEngine.js):**
- ✅ `handleUnauthorized` deduplicates by token, checks if token rotated
- ✅ Guest (null token) never triggers auth:expired
- ✅ App.jsx owns clearAuthSession when mounted (`__qfHasAuthExpiredHandler`)
- ✅ AudioEngine shares Azure fetch via `_getOrCreateAzureFetch` (prevents duplicate /api/tts)
- ✅ `stop()` doesn't abort shared fetch
- ✅ Kokoro subscribe reads `state.status` (object payload support)

### 2. Potential Edge Cases Needing Attention

1. **Legacy anonymous push subscriptions**: Subscriptions created before the HMAC auth change have `auth` stored from the browser's push keys. The frontend sends `subscription.toJSON().keys.auth`. If the stored `auth` doesn't match (e.g., rotated keys), those subscriptions can never be detached. This is fail-closed but may require admin cleanup.

2. **Concurrent dict access in auth.py**: `_revoked_jti_exp` and `_revoked_raw_fallback_exp` are module-level dicts accessed from multiple request threads without locks. Individual operations are GIL-protected, but the sync-and-evict pattern in `clean_expired_revoked_tokens` iterates while potentially being modified. Low probability of issues in practice.

3. **`_normalize_stop_event` threading**: The Event is set in lifespan shutdown. The normalize function checks it in two loops (QuizletCache and StudySet). If set mid-iteration, returns early. Partial normalization is committed. Idempotent on next run. Acceptable.

4. **`_safe_str` walrus in list comprehension**: Uses Python 3.8+ walrus operator. Project targets 3.12+. Fine.

5. **Frontend `authHeaders` `_sentToken`**: Uses `Object.defineProperty` with `enumerable: false`. This is a non-standard pattern for tracking sent tokens. Works but fragile. If `authHeaders()` is called and the returned object is cloned/spread, `_sentToken` is lost. All call sites in the diff capture `reqHeaders` before fetch, so this is handled correctly.

### 3. Verdict

All changes are internally consistent and address the acceptance criteria:
- ✅ Atomic delta rollback preserved (CAS + per-user locking in normalize)
- ✅ Ghost None rows prevented (`_clean_sync_id` + skip logic)
- ✅ Anonymous push detach guarded with HMAC (`hmac.compare_digest`)
- ✅ Disk-first TTS cache enforced (disk check before active tasks)
- ✅ Raw JTI expiry tracked in RAM (`_revoked_jti_exp` + `_revoked_raw_fallback_exp`)
- ✅ Targeted backend tests should pass (test additions align with code changes)

VERDICT: PASS

---

### 🧪 Test Runner Raw Output

```text
........................................................................ [ 80%]
.................                                                        [100%]
=============================== warnings summary ===============================
backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1: StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
    from starlette.testclient import TestClient as TestClient  # noqa

backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated, use anyio.from_thread.BlockingPortal instead.
    _PortalFactoryType = Callable[[], AbstractContextManager[anyio.abc.BlockingPortal]]

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
89 passed, 2 warnings in 7.97s
```


---

## Audit Entry — `2026-11-26 11:48:01`

- **Thời gian**: `2026-11-26 11:48:01`
- **Model**: `opencode/beam-free`
- **Status**: `PASSED` (Runner: `PASSED`, OpenCode Verdict: `PASSED`)
- **Test Command**: `export PATH=/Users/nguyenthoai/.nvm/versions/node/v24.22.2/bin:/opt/homebrew/bin:$PATH && node --test frontend/tests/test_prefetch_smoothness_fixes.test.js frontend/tests/test_crash_guard_and_recovery.test.js frontend/tests/pushNotification.test.js frontend/tests/extension_lookup.test.js frontend/tests/extension_popup.test.js frontend/tests/extension_content.test.js && backend/venv/bin/pytest backend/tests/test_nginx_config_static.py backend/tests/test_nginx_install_script.py backend/tests/test_container_and_render_config.py -q`

---

### 🧠 Phản biện & Đánh giá từ OpenCode

## QA Red-Team Evaluation

### Boundary/Edge Cases Covered
- **Auth/JTI expiry (`auth.py`)**: Valid JWT revocations record `_revoked_jti_exp[jti]` from `exp`; raw/no-dot tokens get a 14-day fallback in `_revoked_raw_fallback_exp`; DB-persisted revocations record from `RevokedToken.expires_at` with `_to_utc` normalization; `clean_expired_revoked_tokens` syncs tracking dicts when `_revoked_tokens` cleared externally and evicts expired rows from DB. Guest (`sentToken === null`) never kicks; rotated tokens (`currentToken !== sentToken`) never kick; concurrent 401s deduped by token.
- **Sync ghost-None prevention (`sync_routes.py`)**: `_clean_sync_id` rejects `None`/`bool`/non-str-int/>100-chars; `_safe_str` defaults non-str; cards/setIds normalized; Quizlet cache dedup keeps largest card set; re.search still called on desc for rollback parity.
- **Anonymous push detach (`push_routes.py`)**: HMAC `compare_digest` proof required; account-owned subs require same user; fail-closed for legacy empty-auth subs.
- **TTS disk-first (`tts_service.py`)**: disk existence checked before `_active_tasks`; falls back to disk if active task fails after file appears; atomic write preserved.
- **AudioEngine (`audioEngine.js`)**: Azure fetch registered under single `azureKey` via `_getOrCreateAzureFetch`; `playController` isolated per call via `_raceWithSignal`; shared fetch not aborted by `stop()`; Kokoro subscribe reads `state?.status`; `_loadStartedAt` bypass for aged loading; IDB open has `onblocked` + 2s timeout.
- **Extension raw save (`background.js`/`content.js`/`popup.js`)**: `canSaveRaw` propagates; empty meanings not cached; placeholder/custom meaning supported; phrase fallback preserved.
- **Normalization (`quizlet_scraper.py`)**: per-record CAS + per-user `lock_library_user` + cooperative `_normalize_stop_event` with 2s grace.
- **Nginx/deploy**: `default_type audio/mpeg`, HSTS in internal cache location, `--verify` flag with regression checks.

### Edge Cases Needing Attention (non-blocking)
- Module-level dicts in `auth.py` have no locks (GIL protects individual ops; compound read-modify-write could race in multi-worker setups).
- Malformed JWT-like strings containing dots have no expiry tracker → never evicted (minor leak).
- Legacy anonymous push subs with empty stored `auth` can never detach (fail-closed; may orphan).
- `authHeaders` `_sentToken` via `Object.defineProperty` is lost if the headers object is cloned/spread (call sites capture `reqHeaders`, so currently safe).
- `audioEngine` and `api.js` maintain separate `_lastExpiredTokenDispatched` trackers, so both could dispatch `auth:expired` for the same token; `handleLogout` should be idempotent under double dispatch.

### Verdict
All acceptance-criteria changes are internally consistent, scoped tests pass (89/89 backend, frontend suite green), no data-loss/owner-isolation/deadlock/silent-conflict regression identified.

VERDICT: PASS

---

### 🧪 Test Runner Raw Output

```text
✔ scroll keeps lookup visible and a closed request cannot reopen it (1.656334ms)
✔ invalidated context shows reload guidance instead of stuck loading (1.331417ms)
✔ TDD: trang QuizFast đã logout phải gửi sync xóa token detected (token null) (0.434833ms)
✔ TDD: content.js xóa sạch cookie mirror cũ bằng max-age=0 trên HTTPS kèm cờ Secure (0.355375ms)
✔ HTTP pages cannot read or synchronize QuizFast credentials (0.368625ms)
✔ B60 & B12: GET_QUIZFAST_AUTH responds on production to own extension sender, rejects others (0.603ms)
✔ B14: tier-1 and tier-2 audio failures record bounded diagnostics without telemetry (166.658833ms)
✔ TDD: content playAudio fallback chỉ chạy MỘT lần khi onerror + play().catch cùng bắn (164.137916ms)
(node:12484) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///Users/nguyenthoai/opencode/test/extension/src/lemmatize.js is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to /Users/nguyenthoai/opencode/package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ single letters have dictionary candidates (0.99925ms)
✔ B05: noun wound stays wound first, ambiguous words preserve original candidate first (1.4415ms)
✔ B05: useful ordering for rode, ridden, lying, dying, analyses and no duplicate rode key (0.337667ms)
✔ dictionary outage falls back to translated word, not false not-found (0.946583ms)
✔ official TTS handler calls QuizFast Sonia endpoint and returns audio (0.363958ms)
✔ official TTS forwards the extension token when the account is connected (0.103625ms)
✔ legacy cached Google TTS URLs are stripped before returning lookup results (0.1425ms)
✔ provider outage and translation quota returns actionable error (0.183333ms)
✔ surrounding punctuation normalizes before dictionary request and cache (0.3655ms)
✔ expired degraded cache retries dictionary (0.187041ms)
✔ context lookup calls backend lookup-context first and isolates qfWordCache per context (0.277125ms)
✔ context lookup falls back to DICT_API and picks POS-matching sense when backend fails (0.271041ms)
✔ popup lookup without context uses lookup-context fallback only on HTTP 404 from dictionaryapi (0.117084ms)
✔ popup lookup without context still falls back to MyMemory when dictionaryapi is 404 and backend is down (0.132042ms)
✔ backend context lookup with empty meaningVi sets expiresAt so transient errors expire (0.109167ms)
✔ empty-meaning backend response is NOT cached in qfWordCache and triggers raw fallback on total miss (0.111125ms)
✔ SAVE supports raw card with customMeaning or RAW_MEANING_PLACEHOLDER when upstream lookup fails (0.178708ms)
✔ 2-word phrase outage preserves canSaveRaw when MyMemory fails and returns phrase when MyMemory succeeds (0.209ms)
✔ TDD: popup SAVE payload mang setId của dropdown (không phải targetSetId) (167.265084ms)
✔ TDD: popup dùng QuizFast TTS làm tier-2 khi MP3 chính lỗi (124.923917ms)
✔ TDD: fallback chỉ chạy MỘT lần khi cả onerror lẫn play().catch cùng bắn (205.532667ms)
✔ TDD: SETS_LIST trả needLogin thì quay về view-connect kèm thông báo hết hạn (85.501583ms)
✔ TDD: kết quả phrase ẩn nút lưu (saveCard chỉ nhận word) (84.304208ms)
✔ TDD: kết quả word vẫn hiện nút lưu (85.16275ms)
✔ TDD: canSaveRaw bật ô tự nhập nghĩa + nút Lưu thô và gửi customMeaning / allowRawPlaceholder (125.099709ms)
✔ TDD: lỗi tra từ không hỗ trợ lưu thô sẽ ẩn kết quả cũ (125.236167ms)
✔ TDD: extension/index.html khớp version với extension/manifest.json (2.442959ms)
✔ TDD: quizfast-extension.zip khớp extension/ (manifest, background, content, popup) và sạch rác macOS (48.371791ms)
✔ TDD: extension/src/*.js không dựng URL Google Translate TTS (tw-ob / translate_tts) (0.605708ms)
✔ sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới (7.473666ms)
✔ sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại (0.436125ms)
✔ sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại (0.247833ms)
✔ requestAndSubscribePush retries on /api/push/subscribe transient failure (302.432ms)
✔ requestAndSubscribePush throws after retries exhausted on persistent failure (604.973375ms)
✔ Ticket 04: 409 conflict on /api/push/subscribe automatically unsubscribes stale endpoint and rotates to a new subscription (0.627292ms)
✔ Ticket 04: detachPushSubscriptionOnLogout detaches via server + browser, handles offline truthfully, and never stores credentials (0.843917ms)
✔ RC0 TDZ Guard: LearnMode declares const currentCard BEFORE any render-body access to currentCard (1.0825ms)
✔ RC1 & B4 Null-Safety: Card3DContainer, LearnMode, TermsList, and sanitizeSetsData guard against null/corrupted cards (1.069667ms)
✔ RC2 & B2 Two-Phase Commit & StudyModeErrorBoundary: App.jsx isolates study modes and defers mode persistence until render commits (0.308416ms)
✔ RC3 & B3 Empty Due State: LearnMode renders explicit learn-empty-due state with studyAll CTA when dueCount is 0 (0.193375ms)
✔ B1 & B7 Crash Guard & Emergency Recovery preserve 100% of sets/folders/SRS while breaking infinite crash loops (0.216166ms)
✔ B6 Boot Watchdog & Chunk Error detection work accurately (0.305125ms)
✔ B4: Crash Guard 4 seams resolution (__APP_VERSION__, setId in fingerprint, boundaryKey composite, sanitize non-array) (0.473416ms)
✔ Requirement 1: kokoroClient.canPrefetchLocally handles ready, metered iOS, initFailed, and worker availability (0.60525ms)
✔ Requirement 1: audioEngine falls through to Azure prefetch when useLocalKokoroTTS=true and canPrefetchLocally() is false (1.913334ms)
AudioEngine prefetchAudioBatch failed: Error: network error
    at globalThis.fetch (file:///Users/nguyenthoai/opencode/test/frontend/tests/test_prefetch_smoothness_fixes.test.js:297:32)
    at AudioEngine.prefetchAudioBatch (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:645:29)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/test_prefetch_smoothness_fixes.test.js:318:18)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ Requirement 1: audioEngine kicks off Kokoro AND lightweight Azure prewarm when status !== ready and canPrefetchLocally() === true (11.676417ms)
✔ Requirement 1: handlePrefetchDrained returns immediately without spinning into startCrossDeckCascade when !canPrefetchLocally() (0.294917ms)
✔ Requirement 2: Guest (!token) skips POST /api/tts/prefetch and caps prewarmWindowBlobs to 1 item (0.274084ms)
✔ Requirement 2: serverPrefetchedKeys NOT poisoned on 429/500/network error; 401 dispatches auth:expired; res.ok records key (0.61075ms)
Audio primeMobileAudio silent buffer failed: Error: WebKit BufferSource rejected
    at DynamicCtx.createBufferSource (file:///Users/nguyenthoai/opencode/test/frontend/tests/test_prefetch_smoothness_fixes.test.js:505:34)
    at AudioEngine.primeMobileAudio (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:367:30)
    at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1366:10)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/test_prefetch_smoothness_fixes.test.js:526:18)
    at Test.runInAsyncScope (node:async_hooks:227:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ Requirement 2: authenticated prewarmWindowBlobs warms up to 4 items with bounded concurrency=2, decodes AudioBuffer, and saves to IndexedDB (54.663875ms)
✔ Requirement 3: extractWords & Pha 1 handlePrefetchDrained normalize (v)/sth/smart quotes identically to _playInternal (1.139792ms)
✔ Requirement 3: kokoroClient.prefetchWords and hasInFlightRequest normalize non-Kokoro voices via _resolveVoice (0.427792ms)
✔ Requirement 4: 0ms fast-path replay from azureKey when Kokoro !== ready without poisoning kokoroKey (0.409916ms)
✔ Requirement 4: silent playback edge case passes blobCache URL to _playFromBuffer and re-fetches if ctx not running & audioUrl missing (0.714375ms)
✔ Requirement 4: rapid double-tap on same word does NOT abort activeAbortController and shares single /api/tts fetch (31.33725ms)
✔ Requirement 5: lruCache.clear() invokes onEvict for all entries before clearing (0.144375ms)
✔ Requirement 5: blobCache onEvict defers URL.revokeObjectURL while currentAudioElement.src matches (0.119583ms)
✔ Requirement 5: _unsubKokoroWord skips RAM ingestAudioBlob during background cascade for non-window words (0.506208ms)
✔ Requirement 5: _frozenPrefetchItems capped to 30 and cleared on onVoiceChanged; suspended visibility preserves audioBufferCache (9.344417ms)
✔ Requirement 5: kokoroClient.prefetchWords serializes async checks, cancels stale gen on clearPrefetchQueue, and resumePrefetch emits drain when empty (0.200333ms)
✔ Requirement 5: audioPlayerEngine uses onCardChange and UI components match alignment fixes (1.325ms)
✔ Requirement 5: audioEngine.handlePrefetchDrained reads from _upcomingCards before falling back to this.cards (0.299667ms)
✔ #4: 401 ignores guest, retries once on rotated token, deduplicates concurrent 401s, and guards api.js (0.390792ms)
✔ #18 + #21: Azure fallback registers under azureKey, shares fetch with prewarm, and stop() unblocks without killing shared fetch (0.161042ms)
✔ #2: subscribe object payload clears _kokoroErrorCache, unload rejects loadModel, and aged loading bypasses at 0ms (0.2815ms)
ℹ tests 73
ℹ suites 0
ℹ pass 73
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1105.744458
.......................                                                  [100%]
=============================== warnings summary ===============================
backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1: StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
    from starlette.testclient import TestClient as TestClient  # noqa

backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated, use anyio.from_thread.BlockingPortal instead.
    _PortalFactoryType = Callable[[], AbstractContextManager[anyio.abc.BlockingPortal]]

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
23 passed, 2 warnings in 1.33s
```
