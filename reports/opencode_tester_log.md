# 🛡️ OpenCode QA Tester Audit Log

- **Thời gian**: `2026-10-17 16:08:18`
- **Model**: `opencode/space-bunny-free`
- **Status**: `PASSED`
- **Test Command**: `npm --prefix frontend test`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

# QA Red-Team Review — Kokoro Consent-Gate / Toggle Lifecycle / Model-Delete Diff

**Method note:** verdict is derived from the diff text only. Where a finding depends on code outside the hunks (e.g. `confirmDialog` internals, `loadModel()` callers, worker status transitions), it is marked **[VERIFY]** — it must be confirmed against the repo before acceptance. Test-suite evidence is taken from the runner log embedded in the diff.

---

## 1. Boundary / Edge Cases

### ✅ Correctly handled in this diff

| Case | Evidence |
|---|---|
| User cancels the download prompt | `if (!confirmed) return;` sits **before** any state mutation — no partial toggle, no orphan `setModelDownloadConfirmed(true)`. Correct ordering. |
| Consent-gate regression for existing users (accepted old 80 MB build) | `KOKORO_CONFIRM_STORAGE_KEY` bumped to `quizfast_kokoro_q4_confirmed_v2`. Old consents no longer auto-authorize the larger artifact. **Fixes prior blocking finding.** |
| Legacy key cleanup | `setModelDownloadConfirmed(false)` now also `removeItem('quizfast_kokoro_80mb_confirmed_v1')`. |
| Cache API absent (Node/SSR/test env) | `typeof caches !== 'undefined'` guard retained; inner `caches.keys` availability re-checked. |
| Per-cache delete throwing (Safari private mode) | Per-name `try/catch` inside the loop, so one bad cache no longer aborts the rest. |
| **Unconditional "success" on a phantom cache** | `deletedAny` is now set only when `caches.delete()` actually returns `true`; the old bare `return true` is gone. **Client-level fix confirmed.** |
| UI/constant drift on model size | Both dialog message and delete message interpolate `~${KOKORO_MODEL_SIZE_MB} MB`. Hardcoded `~290 MB` removed from the toast. **Fixes prior finding.** |
| Service-worker hazard | Worker `postMessage({type:'unload'})` retained *before* `terminate()` — a client-side `postMessage` alone would not evict the SW-controlled `transformers-cache` entry reliably. Order is correct. |
| Jargon leak in new copy | `✔ commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy` still passes — the new prompt says "gói mô hình AI", not "Kokoro/ONNX". Correctly navigated. |
| Test runner actually covers touched files | Log shows `node --test tests/` (glob) and the new assertions' host test + new `deleteModelCache` test both in the run. `tests 281 / pass 281 / fail 0`. **Prior "false PASS" caveat closed.** |

---

### ⚠️ Needs attention — new defects introduced by *this* diff

**1. `[BLOCKING]` Double-tap on the toggle → double `confirmDialog` + a permanently leaked pending promise.**
`handleToggleKokoro` became `async` and now `await`s **before** it mutates state. A second tap during the open dialog recomputes `nextVal = !settings.useLocalKokoroTTS` from the **still-unmodified** value, so `nextVal` is `true` again and a second prompt is opened. Depending on `confirmDialog` implementation **[VERIFY]**: either the two invocations share one prompt and one promise never resolves (that handler invocation silently no-ops → **"toggle does nothing"** user bug), or both resolve and `loadModel()` runs twice → duplicate worker. The old synchronous handler was immune to this. Needs a re-entrancy guard (`disabled` on the switch while pending, or a ref flag).

**2. `[BLOCKING — unverified hazard]` `worker.terminate()` vs. in-flight generation → silent no-audio or hung queue.**
`terminate()` kills the realm synchronously; any promise awaiting a worker reply never settles. `postMessage` is now effectively moot (the message will never be handled). Two concrete risks:
- The idle-unload path still exists (`✔ commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload` passes), so **`unload()` → `terminate()` runs from a timer**. **[VERIFY]** whether `status` is reset to `idle` when the idle timer fires. If status stays `'ready'` with `this.worker = null`, the next `generate()` calls `postMessage` on a **terminated** worker — which is a silent no-op, *not* a throw. Result: **no audio, no error toast, no diagnostic.** Worst failure mode in the whole diff.
- `deleteModelCache()` calls `unload()` while a prefetch/generation may be live. Killed generations leave pending entries — the repo already has a documented *"Zombie Queue"* failure mode (see `audioEngine.setCards` test), so this is a known hazard class, not theoretical.

**3. `[SHOULD FIX]` The UI discards the now-truthful `deletedAny` and turns the toggle off regardless.**
`handleDeleteKokoroModel` does `await kokoroClient.deleteModelCache()` and **ignores the boolean**, then unconditionally `handleChange('useLocalKokoroTTS', false)` + success toast. If nothing matched (nothing downloaded, renamed cache, quota-blocked delete), the user gets *"Đã xóa mô hình AI và tắt giọng đọc tự nhiên"* while the model is still on disk — and loses their setting. This is precisely the prior **blocking** finding, half-fixed: the client now reports truth, the UI throws it away. Minimum: branch on the return value (or on `kokoroState.status` before/after) and only flip the toggle when a real deletion occurred.

**4. `[SHOULD FIX]` Delete-during-download race is still open.**
No busy guard. `handleDeleteKokoroModel` does not check `kokoroState.status === 'downloading'`. `terminate()` stops JS execution but does **not** roll back HTTP responses already in flight — the browser can still commit them to Cache Storage after the delete, so the ~290 MB re-materializes seconds later with a success toast already shown.

**5. `[SHOULD FIX]` Toggle-off does not cancel an in-flight download, but toggle-on now *starts* one.**
The handler eagerly fires `loadModel()`. Turning the toggle back off flips the setting but leaves the download running to completion. No cancel affordance anywhere. (Not a regression vs. the old effect-driven start, but the diff moves the start into user-visible code and adds no cancel, so the gap is now attributable.)

**6. `[NIT]` Duplicate-download risk from double entry point.**
`handleChange('useLocalKokoroTTS', true)` may re-trigger a parent effect that also calls `loadModel()`, in addition to the explicit call in the handler. **[VERIFY]** that `loadModel()` is idempotent / guarded by `status`, or there will be two workers.

**7. `[NIT]` `unload()` still postMessages before terminating** — one of the two is redundant. Ponytail: drop the `postMessage`, or (if graceful in-worker disposal is genuinely wanted) move `terminate()` behind a worker ack. Right now the code expresses an intent it doesn't implement.

**8. `[NIT]` Legacy key literal hardcoded** (`'quizfast_kokoro_80mb_confirmed_v1'`) inside the setter instead of a named constant, and the `true` branch never clears it. Cosmetic; dead weight only.

**9. `[NIT]` Broadened cache regex `/transformers|kokoro|onnx/i`** now runs unconditionally alongside two hardcoded names. Harmless today (Kokoro is the only transformers.js consumer) but it widens collateral blast radius for any future model cached under a matching name.

---

## 2. Test Completeness

**What improved:** the log shows a real behavioral test now exists — `✔ deleteModelCache unloads, resets status, clears confirmation and deletes matching caches`. The prior "most important new code is untested" gap is closed for the happy path.

**What is still missing:**

- **All three new assertions are source-regex presence checks**, e.g. `handleToggleKokoro[\s\S]*?kokoroClient\.loadModel\(\)`. The lazy, unbounded `[\s\S]*?` matches **across function boundaries** — delete `loadModel()` from the handler and the assertion still passes by matching a later unrelated occurrence. This is the exact false-positive class already flagged in the adjacent `handleSelectMode` test. These tests document intent; they do not guard it.
- **No assertion for the cancel path** — nothing pins `if (!confirmed) return;` *before* `handleChange` / `setModelDownloadConfirmed`. Swapping the two lines keeps all tests green while corrupting state on cancel.
- **No assertion for the v1→v2 key bump** — the re-consent fix is exactly the kind of thing that silently regresses when someone renames a constant. One line would lock it.
- **No assertion for `worker.terminate()`** and none for the status-desync scenario in #2 — the highest-risk new line in the diff is untested.
- **No test for `deleteModelCache()` returning `false` when nothing matched** — the branch the UI is supposed to consume, and the one that decides whether finding #3 is a bug or a non-issue.
- **No test for double-tap re-entrancy** on the now-async `handleToggleKokoro`.
- Asserted-tokens-only checks would not have caught any of findings #1, #2, #3, #4 — i.e. the suite's green run is **not** evidence the consent lifecycle works.

**Evidence mismatch:** `reports/opencode_tester_log.md` in this commit analyzes an unrelated change (*Cuộn lên Đầu Trang / scrollToTop* in App.jsx/LearnMode.jsx) and returns a PASS for that. **There is no QA verdict covering the diff under review.** The attached report is a stale artifact and should not be cited as sign-off. It also contains visibly corrupted output (`ThGene-tone`, `chỉ口红 xác nhận`, `phương pháp dispenser`, `LỗiRegExp`), which further weakens it as evidence.

---

## 3. Verdict

**FAIL — do not accept on this diff alone.** It is a clear net improvement (consent keying, size-constant interop, truthful client return value, real behavioral test, verified runner scope), but two of the three prior blocking items are only partially closed and the diff introduces two new untested hazards.

**Minimum to flip to PASS:**

1. Re-entrancy guard on the async toggle (disable switch while the prompt is open, or a ref flag) — closes #1.
2. Resolve the `terminate()` + status question: confirm the idle-unload path and `deleteModelCache()` set status back to a non-`'ready'` state before/after killing the worker, and that pending generations settle rather than hang. If they cannot settle cheaply, drop `terminate()` from the idle path and keep it only for explicit delete. — closes #2.
3. Consume `deleteModelCache()`'s boolean: only flip `useLocalKokoroTTS` off and only claim success when something was actually deleted. — closes #3.
4. Guard delete while `status === 'downloading'`, or explicitly document/accept the re-materialization race. — closes #4.
5. Replace the three regex assertions with behavior tests (cancel-does-not-mutate, re-entrancy, `false`-when-absent, v2-key pinning) — otherwise the green suite proves nothing about the flows it claims to protect.
6. Attach a QA verdict for *this* diff; drop or re-generate the stale `scrollToTop` report.

**Non-blocking follow-ups:** cancel affordance for an in-flight download; `loadModel()` idempotency check; drop the now-moot `postMessage` before `terminate()`; extract the legacy key literal to a constant; keep `onnx` out of the cache regex unless a second consumer exists.

---

## 🧪 Test Runner Raw Output

```text
> quizlet@1.0.0 test
> node --test tests/

✔ suggestWord: cùng từ (khác hoa/thường, thừa space) chỉ fetch 1 lần (0.382333ms)
✔ suggestWord: từ khác nhau vẫn fetch riêng, từ đã memo thì không fetch lại (0.065959ms)
✔ suggestWord: từ rỗng trả về null không fetch (0.037167ms)
✔ enrichWords: cùng bộ từ (khác hoa/thường) chỉ fetch 1 lần (0.104917ms)
✔ enrichWords: memo key gồm model và api key — đổi model/key là fetch lại (0.080041ms)
✔ suggestWord: memo key gồm api key — đổi key là fetch lại (0.063584ms)
✔ AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử (0.791042ms)
✔ AudioEngine.extractWords bóc tách đúng Clean Text và Example (1.481625ms)
✔ AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp (0.355958ms)
✔ prefetchCardsNow gửi đúng request tới /api/tts/prefetch (0.933542ms)
✔ onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ (0.887291ms)
✔ prewarm kích hoạt resume và tạo silent buffer khi có AudioContext (0.834083ms)
✔ play với text rỗng không gọi fetch (0.191375ms)
✔ audioBufferCache giới hạn bởi maxCacheSize và không phình RAM (0.07875ms)
✔ stop unblock pending playback promise sạch sẽ không bị treo (0.076ms)
✔ play tự động resume AudioContext khi bị suspended (12.177917ms)
✔ visibilitychange tự động resume AudioContext khi visible hoặc xử lý trạng thái interrupted trên iOS (11.041083ms)
AudioEngine: HTML5 play() blocked by autoplay policy: Error [NotAllowedError]: play() failed because the user didn't interact with the document first.
    at MockBlockedAudio.play (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:284:19)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:941:13
    at new Promise (<anonymous>)
    at AudioEngine.fallbackHTML5Play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:911:12)
    at AudioEngine._playInternal (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:866:17)
    at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:716:25)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:299:20)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
✔ visibilitychange đánh dấu needsResumeOnUserGesture = true nếu resume() bị chặn khi không có user gesture (11.472208ms)
✔ play() xử lý mượt mà NotAllowedError do autoplay policy mà không quăng unhandled rejection (0.790917ms)
✔ play() xử lý an toàn khi AudioContext.resume() ném NotAllowedError (0.18675ms)
✔ AudioEngine.extractWords bóc tách được exampleText từ định nghĩa (definition) (1.522417ms)
✔ AudioEngine.extractWords giữ trọn vẹn câu ví dụ nhiều dòng không bị cắt cụt (0.093834ms)
✔ AudioEngine.extractWords với { headwordsOnly: true } chỉ trích xuất từ vựng, bỏ qua toàn bộ câu ví dụ (0.035125ms)
✔ AudioEngine.setCards dọn sạch hàng đợi prefetch của kokoroClient để tránh Zombie Queue (0.205ms)
✔ Priority Queue: Cửa sổ 3 thẻ nạp TẤT CẢ 3 từ chính (headwords) trước, sau đó mới nạp 3 câu ví dụ (examples) (0.354708ms)
✔ Decoupled per-word instant emit: Khi 1 từ sinh xong, lập tức giải mã AudioBuffer và đưa vào audioBufferCache/blobCache (0.48375ms)
✔ Preemption & In-flight Sharing: Bấm play từ đang nằm trong prefetch queue sẽ gỡ khỏi queue và ưu tiên gen trước (11.816334ms)
✔ prefetchRecentSets nạp đúng 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất (0.365542ms)
✔ Mobile audio priming: primeMobileAudio kích hoạt silent pulse và resume AudioContext (0.161167ms)
Headword playback error: [TypeError: Failed to parse URL from /api/tts] {
  [cause]: TypeError: Invalid URL
      at new URL (node:internal/url:899:25)
      at new Request (node:internal/deps/undici/undici:13018:25)
      at fetch (node:internal/deps/undici/undici:13982:25)
      at fetch (node:internal/deps/undici/undici:18947:10)
      at fetch (node:internal/bootstrap/web/exposed-window-or-worker:85:12)
      at file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:809:32
      at AudioEngine._playInternal (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:839:9)
      at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:716:25)
      at playAudio (file:///Users/nguyenthoai/opencode/test/frontend/src/services/api.js:43:22)
      at AudioPlayerEngine.runCardSequence (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioPlayerEngine.js:259:15) {
    code: 'ERR_INVALID_URL',
    input: '/api/tts'
  }
}
(node:52251) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ audioPlayerEngine: getCardHeadword extracts headword accurately (1.54775ms)
✔ audioPlayerEngine: getCardHeadword safely falls back to getTargetSpellingWord or cleanTextForTTS when cleanWord is empty (1.270875ms)
✔ audioPlayerEngine: getCardExampleSentence extracts example from example field or newline (0.220292ms)
✔ audioPlayerEngine: calls audioEngine.prefetchCardsNow for next card in runCardSequence (12.061ms)
✔ getState có đủ field trạng thái (0.662708ms)
✔ prefetchCardsNow với mảng rỗng / toàn null không gửi request prefetch (0.606459ms)
✔ prefetchCardsNow gửi đúng 1 request với words các thẻ chỉ định (2.085916ms)
✔ gọi 2 lần liên tiếp -> 2 request, không đụng đ.cards hay currentIndex (0.589417ms)
✔ prewarmAudio kích hoạt resume và silent buffer khi có AudioContext (1.803583ms)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:217:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:97:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
Cloud sync rejected: 500
Cloud sync background error: Error: HTTP 500
    at executeCloudSync (file:///Users/nguyenthoai/opencode/test/frontend/src/services/auth.js:217:15)
    at async TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/authSyncDelta.test.js:102:3)
    at async Test.run (node:internal/test_runner/test:1409:7)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì (1.470167ms)
✔ TDD: state không đổi -> KHÔNG gửi request thêm (0.150041ms)
✔ TDD: chỉ 1 set đổi -> payload chứa đúng set đó (0.148416ms)
✔ TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung (0.158792ms)
✔ TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì (0.314208ms)
✔ TDD: sync fail -> KHÔNG commit snapshot -> lần sau gửi lại đúng set dirty, ok:true mới commit (1.221ms)
✔ TDD: payload lớn (> 5 sets) được chunk thành từng đợt 5 sets và không có keepalive vô điều kiện (1.00525ms)
✔ TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài (0.329583ms)
✔ TDD: index.css có @font-face Inter trỏ về /fonts/ local (0.299458ms)
✔ kokoroClient: defines curated voices and default voice (0.350541ms)
✔ kokoroClient: initial state is idle and handles subscriber (0.06575ms)
✔ kokoroClient: prefetchWords handles empty array gracefully without error (0.073667ms)
✔ kokoroClient: rateToKokoroSpeed converts percentage rate strings to numeric speed multipliers (0.148291ms)
✔ kokoroClient: has 1000ms thermal throttle delay by default and supports pausePrefetch / resumePrefetch (0.090125ms)
✔ kokoroClient: deduplicates in-flight synthesis requests for the same text and voice (22.75475ms)
✔ kokoroClient: user synthesis pauses prefetch queue and takes priority (97.960042ms)
✔ kokoroClient: pausePrefetch stops prefetch execution and resumePrefetch restarts it (22.292167ms)
✔ kokoroClient: _buildCacheKey produces unified key independent of speed (0.312541ms)
✔ kokoroClient: clearPrefetchQueue empties the prefetch queue immediately (0.106541ms)
✔ kokoroClient: deleteModelCache unloads, resets status, clears confirmation and deletes matching caches (0.264709ms)
(node:52255) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ kokoroWorker: mã nguồn hợp lệ không bị lỗi cú pháp (0.920792ms)
✔ kokoroWorker: kiểm tra mã nguồn có kiểm tra WebGPU và fallback WASM q4 (0.894084ms)
✔ kokoroWorker: xử lý an toàn các message type generate và ping/init (0.158167ms)
✔ localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty (0.636375ms)
✔ localAudioStorage: exports MAX_LOCAL_AUDIO_ITEMS as 3000 (0.170458ms)
✔ giữ đúng maxSize, loại key cũ nhất (0.353542ms)
✔ get làm mới thứ tự LRU (0.053417ms)
✔ set key trùng không đụng tới onEvict khi value y hệt (0.66875ms)
✔ set key trùng với value khác thì chỉ revoke value cũ (0.209167ms)
✔ onEvict nhận đúng value bị loại khi vượt maxSize (0.125417ms)
✔ delete / clear hoạt động (0.06275ms)
✔ App.jsx không còn backdoor auto-login ?test_admin=1 (0.287333ms)
✔ App.jsx không còn hardcode login admin bằng mật khẩu mặc định (0.067542ms)
✔ term có ví dụ ở dòng 2 -> tách headword và example (2.482208ms)
✔ term chỉ có headword -> đúng 1 phần tử (0.33375ms)
✔ card có trường example riêng -> lấy cả 2 (0.278583ms)
✔ example trùng lặp không bị đẩy 2 lần (0.1655ms)
✔ POS nhiều từ trong ngoặc vẫn parse được headword (0.97575ms)
✔ input rỗng hoặc thiếu term -> [] (0.062958ms)
✔ buildPrefetchWordsForCards flatten nhiều thẻ và bỏ phần tử rỗng (0.109666ms)
✔ cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols (0.0635ms)
✔ sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới (2.739125ms)
✔ sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại (0.334167ms)
✔ sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại (0.235959ms)
[Storage] QuotaExceededError encountered while saving "quizlet_jenny_sets_v1". Initiating emergency purge...
[Storage] Emergency purge successful. Key "quizlet_jenny_sets_v1" saved.
[Storage] QuotaExceededError encountered while saving "quizlet_jenny_sets_v1". Initiating emergency purge...
[Storage] LocalStorage quota completely exhausted. Could not save "quizlet_jenny_sets_v1". Error [QuotaExceededError]: The quota has been exceeded.
    at Object.setItem (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:15:21)
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:118:20)
    at saveSets (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:276:12)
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
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:118:20)
    at saveFolders (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:527:12)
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
    at safeSetItem (file:///Users/nguyenthoai/opencode/test/frontend/src/services/storage.js:94:25)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/storage_quota.test.js:221:18)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    at Test.postRun (node:internal/test_runner/test:1542:19)
    at Test.run (node:internal/test_runner/test:1467:12)
    at async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
✔ 1. Successful save when quota is normal (0.782792ms)
✔ 2. isQuotaExceededError correctly detects all browser quota exceptions (0.18475ms)
✔ 3. Auto-purging auxiliary keys when QuotaExceededError is thrown, followed by successful save on retry (0.787375ms)
✔ 4. Graceful handling (no crash) and Toast dispatch when quota is completely full (0.542ms)
✔ 5. safeSetItem handles edge cases (undefined localStorage, non-serializable objects) (3.634167ms)
✔ TDD: CACHE_NAME versioned theo query ?v= (1.219375ms)
✔ TDD: precache list đúng shell prod, KHÔNG chứa /src/* dev path (0.570083ms)
✔ TDD: activate xoá cache version cũ, giữ cache version hiện tại (0.303916ms)
✔ TDD: GET /api/* KHÔNG được respondWith (không cache, không can thiệp) (0.335125ms)
✔ TDD: navigation trả về network trước, chỉ fallback cache khi offline (0.357041ms)
✔ TDD: offline route CHƯA từng thăm fallback đúng entry /index.html (không phải cache rác) (0.304958ms)
✔ TDD: static asset đã precache trả từ cache, không chạm network (0.704875ms)
✔ TDD: canonicalJson bất biến thứ tự key nhưng giữ thứ tự mảng (0.3475ms)
✔ TDD: snapshot từ server KHỚP snapshot local dù khác thứ tự key (0.120958ms)
✔ TDD: 1 set đổi -> chỉ set đó trong delta; set giữ nguyên không gửi (0.522625ms)
✔ TDD: xóa set -> nằm trong deleted_set_ids, không gửi lại nội dung (0.084375ms)
✔ TDD: snapshot rỗng (chưa đồng bộ lần nào) -> gửi hết, KHÔNG xóa gì (0.068ms)
✔ TDD: folder dirty/deleted cũng được detect (0.058ms)
✔ sync thứ 2 gửi khi sync thứ 1 còn in-flight phải tính deleted ids tại thời điểm gửi (3.458375ms)
(node:52266) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: cleanExampleForTTS preserves multi-line example sentences without dropping line 2 (3.262458ms)
✔ TDD: audioPlayerEngine separates headword and inline example correctly (0.397ms)
✔ TDD: audioPlayerEngine preserves multi-line card.example in getCardExampleSentence (0.049542ms)
✔ TDD: inline term có POS tách đúng headword + câu ví dụ (0.069292ms)
✔ TDD: term 2 từ KHÔNG có POS không bị split oan (New York, Good Morning phải là trọn vẹn) (0.117167ms)
✔ TDD: term nhiều dòng hoặc HTML break phân tách đúng từ và ví dụ (0.065583ms)
✔ TDD: cụm từ 2 từ kèm câu ví dụ viết liền không POS (Bug Image 1 & Image 2) (0.0455ms)
✔ viewport cho phép người dùng zoom (a11y) (0.525875ms)
✔ index.css có focus-visible ring cho các selector từng bị outline:none (0.448625ms)
✔ toast stack có aria-live để screen reader đọc lỗi (0.596208ms)
✔ auth.js exports fetchAdminLearningReport and getExportReportCsvUrl (1.142666ms)
✔ api.js exports syncStudyActivity (0.123708ms)
✔ App.jsx passes onSwitchToStudentView to AdminWorkspace (0.122167ms)
✔ AdminWorkspace.jsx renders onSwitchToStudentView button, reports tab, filter bar, leaderboard podium, and data table (0.2395ms)
✔ index.css includes responsive styling for reports tab and table scrolling (0.305ms)
(node:52270) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: getPersonalAnalytics handles empty sets gracefully (1.431375ms)
✔ TDD: getPersonalAnalytics correctly classifies stages into mastered (>=3), learning (1-2), and new (0) (0.745792ms)
✔ BackgroundImportWidget: supports batch import with % progress bar and set notification info (0.383583ms)
✔ ImportModal: detects multiple Quizlet URLs and deduplicates by quizlet_id (0.155834ms)
✔ App.jsx: manages background batch import with deduplication and detailed failure reporting (0.16825ms)
✔ BackgroundImportWidget: renders failedSets breakdown if any sets fail during batch import (0.069917ms)
✔ commercial: 4 pre-recorded voice preview files exist and match KOKORO_VOICES IDs exactly (1.24275ms)
✔ commercial: rateToKokoroSpeed converts speed percentage accurately (0.26075ms)
✔ commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy (0.31375ms)
✔ commercial: SettingsModal.jsx plays instant preview audio with speed, pitch and unmount cleanup (0.181541ms)
✔ commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload (0.171583ms)
✔ commercial: audioEngine restricts mobile local voice lookahead to 2 cards headwordsOnly (0.595ms)
✔ vite.config.js configures COOP and COEP credentialless headers for dev and preview (0.484625ms)
✔ backend/main.py configures COOP and COEP response headers (0.724791ms)
✔ kokoroWorker.js configures numThreads based on hardwareConcurrency (0.260417ms)
✔ CreateSetModal source code includes draft saving and recovery mechanisms (0.739542ms)
✔ Draft content validator detects meaningful draft correctly (0.084958ms)
✔ CSS styles for draft recovery banner exist in index.css (0.251917ms)
✔ DEEP AUDIT [SRS SM-2]: Boundary conditions and floor limits (0.958708ms)
✔ DEEP AUDIT [Match Game]: Unorthodox inputs and anti-cheat checks (0.109125ms)
✔ DEEP AUDIT [Spelling Mode]: Complex terms, symbols, and token diffing (0.906292ms)
✔ DEEP AUDIT [Export & Folders]: Injection resistance and RFC 4180 compliance (0.275375ms)
✔ Header.jsx: uses custom accessible dropdown for study sets instead of native select (1.611084ms)
✔ Header.jsx: sets dropdown provides search filtering and quick actions (0.14225ms)
✔ App.jsx: batch import accumulates setsRef.current preventing stale closure deletion (0.158959ms)
✔ LibraryHome.jsx: folder set count strictly reflects valid available sets & App self-heals orphans (0.233375ms)
✔ buildWordMatcherRegex: exact and boundary tests (1.048583ms)
✔ buildWordMatcherRegex: handles verbs ending in e (explore -> exploring/explored) (0.223375ms)
✔ buildWordMatcherRegex: handles words ending in y (study -> studies/studied) (0.100375ms)
✔ buildWordMatcherRegex: invalid or single-char inputs return null (0.057084ms)
✔ findExistingExamples: finds matching sentence from mock sets (3.051875ms)
✔ findExistingExamples: deduplicates identical sentences across sets and limits top results (0.295667ms)
✔ TDD: Folder management functions create, assign, remove, and delete folders (0.994ms)
✔ TDD: exportToAnkiTSV produces valid Anki tab-delimited format with rich HTML (0.122417ms)
✔ TDD: exportToCSV formats CSV with RFC 4180 quote escaping for commas and newlines (0.488333ms)
✔ TDD: exportToJSON and importFromJSON perform safe round-trip serialization and validation (0.305958ms)
✔ LibraryHome: source code provides All Sets view with count, search and delete confirmation (2.624959ms)
✔ App.jsx: handleDeleteSet asks confirmation before deleting any set (0.304208ms)
✔ Set deletion logic cleans up both sets and folders properly (0.4985ms)
✔ LibraryHome: provides rename button (Pencil) and inline form for study sets (0.123708ms)
✔ App.jsx: implements handleRenameSet and passes onRenameSet to LibraryHome (0.132916ms)
✔ Set rename logic updates target set title cleanly (0.075167ms)
✔ liquid-glass light surfaces use backdrop-filter blur+saturate (1.245459ms)
✔ dark-mode base tokens stay untouched (0.220791ms)
✔ Header.jsx has no hardcoded white text/bg on light surfaces (intentional glyph whites kept) (1.172ms)
✔ Header and navigation components do not contain hardcoded dark colors or blue icons (1.134958ms)
✔ Header eliminates folder name redundancy and provides proper tooltips (0.341958ms)
✔ lần đầu chưa từng mở help -> false (0.596667ms)
✔ markHelpSeen() ghi localStorage và hasSeenHelp() trả true (0.191209ms)
✔ ImportModal.jsx: watches activeImportJob lifecycle and auto-closes on completion (0.747083ms)
✔ App.jsx: includes fallback auto-close safety for ImportModal (0.131417ms)
✔ parseImportText: dán 3 cột tab tách đúng Term, Definition, Example (0.397917ms)
✔ parseImportText: dán 2 cột chuẩn tab có example là chuỗi rỗng (0.078584ms)
✔ parseImportText: chế độ auto nhận diện tab và bóc tách 3 cột (0.818583ms)
✔ parseImportText: chế độ auto nhận diện dấu gạch ngang ( - ) 2 cột và 3 cột (0.286125ms)
✔ parseImportText: làm sạch dấu ngoặc kép thừa khi copy từ Excel/CSV (0.111084ms)
✔ parseImportText: xử lý nhiều dòng và bỏ qua dòng trống (0.098ms)
✔ parseImportText: trả về mảng rỗng khi input rỗng (0.603917ms)
✔ landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%) (0.368709ms)
✔ landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do) (0.176375ms)
✔ landing: da xoa banner pending-notice-banner (0.04675ms)
✔ landing: SpeechSynthesisUtterance khong còn là nguồn phát chính (0.067ms)
✔ landing: co audio demo that + register that + link /app (0.071709ms)
✔ landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot) (0.085291ms)
✔ landing: chi quang cao bo tu co that (0.086125ms)
✔ landing: co hieu ung reveal + giam chuyen dong (0.045375ms)
✔ landing: chi giao dien sang, logo viet lien QuizFast (0.070291ms)
✔ landing: modal co dang nhap + ma moi, khong hoi nhu cau (0.107708ms)
✔ landing: co nen luoi 3D + meo bay (0.060208ms)
✔ LearnMode declares onOpenSettings in props destructuring to prevent ReferenceError (0.583916ms)
✔ Root main.jsx wraps App inside ErrorBoundary (0.229125ms)
✔ SettingsModal locks Azure voice to Sonia and removes voice selector dropdown (0.809709ms)
✔ storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings (0.214167ms)
✔ LearnMode does not contain hardcoded blue gradients in progress bar and respects flashcard rules (0.6965ms)
✔ Theme styles for LearnMode progress bar, status indicators, and mode badge exist in index.css (0.234833ms)
✔ TDD: generateMatchTiles produces 2x tiles with matching pairs and shuffled order (0.398833ms)
✔ TDD: paging covers full deck without overlap (0.490334ms)
✔ TDD: checkMatch correctly verifies matching term and definition (0.131458ms)
✔ TDD: formatTime converts milliseconds to readable seconds (0.092667ms)
✔ TDD: evaluateHighScore determines new personal records (0.10475ms)
✔ Mini games (Match, Spelling, Quiz) do not have invisible white text in light mode and support correct status colors (1.598042ms)
✔ Esc chỉ đóng guard trên cùng của stack (modal nest) (0.557666ms)
✔ scroll-lock đếm refcount — mở 2 modal nest chỉ lock 1 lần (0.075834ms)
✔ releaseScrollLock thừa không làm count âm (0.040375ms)
✔ modal CSS guards: overlay có overflow-y auto và margin auto trên dialog chống clip top (0.65675ms)
✔ LibraryHome.jsx cấu trúc semantic và quản lý thư mục chuẩn (0.591584ms)
✔ SettingsModal.jsx có cơ chế dọn dẹp âm thanh (stopAudio) khi đóng modal hoặc đổi giọng thử (0.698209ms)
✔ Modals do not have fallback dark navy background #0a092d or hardcoded #131435 (0.463958ms)
✔ không còn dialog native alert/confirm/prompt trong toàn bộ frontend/src (10.013041ms)
✔ onboarding modal: copy ngan gon, du 3 buoc, khong jargon (1.210708ms)
✔ pushNotification: co helper PWA + flag onboarding (0.127625ms)
✔ App: mo wizard 1 lan sau login (0.121709ms)
✔ Settings: copy muc thong bao da gon (0.089208ms)
✔ Settings: cong tac bat/tat, khong chu Web Push, chi hien tren dien thoai (0.278458ms)
✔ Header dropdown: khong tran man hinh mobile (0.294917ms)
✔ sw + payload: icon thong bao dung logo nen toi (0.198ms)
✔ TDD: generateQuiz returns empty array for empty cards or invalid input (0.617833ms)
✔ TDD: generateQuiz produces specified number of questions (0.640709ms)
✔ TDD: generateQuiz multiple_choice produces 4 distinct options with 1 correct option (0.09425ms)
✔ TDD: generateQuiz fallback distractor safely when cards count < 4 (0.205083ms)
✔ TDD: generateQuiz true_false handles 50/50 swap logic (0.114667ms)
✔ TDD: generateQuiz fill_blank masks the target word in example sentence (0.497542ms)
✔ TDD: checkAnswer handles case insensitivity and whitespace for multiple_choice and fill_blank (0.071834ms)
✔ TDD: checkAnswer correctly parses true/false across boolean and string inputs (0.053458ms)
✔ TDD: generateQuiz pages without repeat when count exceeds deck size (0.100416ms)
✔ TDD: evaluateQuizResults grades accurately and assigns correct ranks (0.151875ms)
✔ TDD: distractor options carry cardId for meaning lookup (0.079625ms)
✔ TDD: true_false tracks displayedDefinition owner card (0.057375ms)
✔ TDD: explainWrongAnswer annotates wrong choice with owner meaning (0.118792ms)
✔ LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ chỉ để sao, edit, phát âm và cờ (không bị trùng lặp nút Hoàn tác/Toàn màn hình) (0.940459ms)
✔ LearnMode.jsx & SettingsModal.jsx: Dải phím tắt đã được xóa khỏi LearnMode và chuyển vào SettingsModal mục Cẩm nang phím tắt (0.195542ms)
✔ SettingsModal.jsx: Thanh tiến trình % tải Kokoro và badge Đã sẵn sàng ngoại tuyến (0.40825ms)
✔ LearnMode.jsx: Nút Hoàn tác (RotateCcw) nằm ở quizlet-ctrl-left (bên trái nút Chưa thuộc) chống dính nút trên mobile (0.314792ms)
✔ index.css: CSS cho .srs-round-btn, .quizlet-control-bar, dark/light mode và responsive (0.734458ms)
✔ App.jsx & LearnMode.jsx: Khi chọn bộ từ trên điện thoại, tự động cuộn lên đầu trang (focus vào thẻ từ vựng) (0.722ms)
✔ vite.config.js dùng base './' tương đối để phục vụ từ /home (0.359625ms)
✔ main.py có route GET / trả file landing (0.18775ms)
✔ main.py mount dist tại /home + fallback SPA về index.html (+ redirect /app cũ) (0.104042ms)
✔ main.py chặn URL file .html thô, redirect về / (0.078125ms)
(node:52297) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ Session Progress: Lưu và phục hồi tiến trình phiên học đúng setId (2.188625ms)
✔ Session Progress: Tiến trình ngày cũ khác hôm nay tự động bị xoá (0.197583ms)
✔ Session Progress: clearSessionProgress xoá sạch tiến trình của set chỉ định (0.192958ms)
✔ Session Progress: Xử lý an toàn khi setId không hợp lệ hoặc dữ liệu rỗng/null (0.151125ms)
✔ TDD: getTargetSpellingWord extracts clean headword without POS or example sentence (1.89525ms)
✔ TDD: getTargetSpellingWord LUÔN trùng parseCardTerm().cleanWord (khớp key prefetch) (0.45375ms)
✔ TDD: checkSpelling handles case insensitivity and trims whitespace (0.115709ms)
✔ TDD: diffSpelling accurately pinpoints correct, wrong, missing, and extra characters (0.226541ms)
✔ TDD: getHintMask reveals prefix letters while keeping remaining masked (0.114916ms)
✔ TDD: maskTargetWordInSentence masks root or inflected occurrence in example (0.287083ms)
✔ TDD: initCardSRS initializes default IPU SRS metadata (1.37525ms)
✔ TDD: isCardDue and getDueCards correctly identify due cards for IPU schedule (0.589583ms)
✔ TDD: IPU Schedule Progression - 1d -> 2d -> 4d -> 7d -> 14d -> 28d (1.267458ms)
✔ TDD: Non-punitive policy - "Chưa thuộc" NEVER demotes stage (0.072167ms)
✔ TDD: Rate-Guarding Lock - Prevents consecutive advancements on the same day (0.066958ms)
✔ TDD: getIPUIntervalPreview shows accurate next intervals on buttons (0.069792ms)
✔ TDD: getSRSStats computes breakdown of IPU deck states (0.088833ms)
✔ TDD: getSRSStats stage3PlusCount does not double-count stage >= 5 and getGlobalDueCards attaches originSetTitle (0.145292ms)
✔ LearnMode shows skeleton card when queue is empty but set still has cards (0.319542ms)
✔ LearnMode shows empty-set state with clear CTA when set has no cards (0.110791ms)
✔ TermsList shows friendly empty-state with clear-filter action on zero results (0.116333ms)
✔ TermsList and Autocomplete dropdown use semantic theme variables (1.616167ms)
✔ Light theme tokens match demo-quizfast-colors.md spec (1.332958ms)
✔ toast() thêm item và thông báo cho subscriber (0.381166ms)
✔ cùng key không hiển thị 2 lần trong lúc đang hiển thị (chống spam) (0.082417ms)
✔ dismissToast() xoá item và gọi unsubscribe đúng (0.054125ms)
✔ action được giữ nguyên trên item (0.602208ms)
✔ dedupe: cùng key đang hiển thị thì giữ cái cũ, không spam thêm (1.997167ms)
✔ giới hạn tối đa 4 toast hiển thị cùng lúc, cái cũ nhất tự dismiss (0.601209ms)
✔ duration error > success (success tự đóng nhanh hơn error) (0.318417ms)
✔ toast.js source giữ logic dedupe + giới hạn 4 + duration phân biệt (0.088125ms)
✔ ToastStack.jsx: role status/alert + aria-live + nút đóng aria-label tiếng Việt (0.082542ms)
(node:52305) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ translateExample: throws error on empty or whitespace string (0.465875ms)
✔ translateExample: calls /api/ai/translate-example and returns translated text (0.150542ms)
✔ translateExample: handles API error response properly (0.10225ms)
✔ lookupWiktionary: trả về null với từ rỗng hoặc khoảng trắng (0.351375ms)
✔ lookupWiktionary: làm sạch từ có POS trong ngoặc và lấy kết quả hợp lệ (0.615292ms)
✔ lookupWiktionary: từ không có ví dụ inline trên Wiktionary (mentor, riverside) vẫn trả về đầy đủ senses và definition (0.211041ms)
(node:52307) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ useStudySession: Khởi tạo session với danh sách thẻ hợp lệ (0.987083ms)
✔ useStudySession: flip() chuyển đổi qua lại trạng thái lật thẻ (0.077875ms)
✔ useStudySession: recordAnswer(true) tăng tiến độ và chuyển sang thẻ tiếp theo (0.198875ms)
✔ useStudySession: recordAnswer(false) chèn lại thẻ sau 2-10 vị trí và không kết thúc cho đến khi thuộc (0.148042ms)
✔ useStudySession: Khôi phục session từ localStorage (0.50725ms)
✔ useStudySession: resetSession làm mới phiên học từ đầu (0.135875ms)
✔ useStudySession: Quản lý phiên học tự do vs Ôn hạn hôm nay (isDailyDueMode) (0.078958ms)
✔ useStudySession: Two-Flag Relearning (thẻ bấm Chưa thuộc phải bấm Thuộc 2 lần mới rời hàng đợi) & Hoàn tác (undoLastAnswer) (0.167875ms)
ℹ tests 281
ℹ suites 0
ℹ pass 281
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8061.640459
```
