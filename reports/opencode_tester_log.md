# 🛡️ OpenCode QA Tester Audit Log

- **Thời gian**: `2026-10-17 15:24:58`
- **Model**: `opencode/deepseek-v4.1-flash-free`
- **Status**: `PASSED`
- **Test Command**: `npm --prefix frontend test`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

# QA Red-Team Review — Kokoro Q4 / Model-Delete / Cache-Cap Diff

Analyzed from the diff text only (no repo access). Two **blocking** findings, several should-fix, and the test changes are largely tautological — see verdict.

## 1. Boundary / edge cases

### Covered (good)
| Case | Where |
|---|---|
| `caches` undefined (Node/SSR/test env) | `typeof caches !== 'undefined'` guard in `deleteModelCache` |
| Cache API throws (Safari private mode, quota) | `try/catch` swallows and falls through |
| User must re-confirm the download after model deletion | `setModelDownloadConfirmed(false)` |
| Local offline **audio** preserved on model delete | Confirm copy is explicit; audio lives in IndexedDB `quizfast_local_tts_v1`, not Cache Storage — correct |
| Delete aborted by user | `if (!confirmed) return` |
| "Dọn cache" vs "Xóa model" disambiguated | New `title=` on the audio-cache button — good |
| WebGPU→WASM fallback dtype consistency | Worker fallback + `kokoroClient._getFallbackInstance` both moved to `q4` |

### Needs attention (edge cases the diff does not handle)

1. **Unconditional success on a phantom cache — BLOCKING.** `deleteModelCache()` deletes `'transformers-cache'` and `'kokoro-voices'`, then `return true` no matter what `caches.delete()` returned. `caches.delete()` returns `false` for a missing cache without throwing. `'kokoro-voices'` is very likely not a real cache name (HF assets in transformers.js v3 all land in `transformers-cache`). If the name changed/versioned, the model is **not** deleted but the toast says *"Đã xóa mô hình AI và giải phóng ~290MB"*. Fix: enumerate `await caches.keys()` and match `/transformers|kokoro/`, and/or return the real delete results so the toast can branch.

2. **Button rendered unconditionally — BLOCKING (false-positive UX).** The new "Xóa model" button sits **after** the `)}` that closes the conditional block wrapping "Dọn cache". It therefore renders even when no model was ever downloaded/already deleted — click → "Đã giải phóng ~290MB" when nothing existed. Gate it on `status === 'ready'` (or "downloaded") like the neighboring cache button.

3. **Delete-during-download race.** Nothing shows the button is disabled while `status === 'downloading'`. `unload()` on a main-thread client does not prove the in-flight worker fetch is aborted; the download can complete and re-populate `transformers-cache` seconds after deletion → the ~290MB "comes back". Needs a busy guard + verify worker-side abort.

4. **Main-thread unload ≠ worker RAM reclaimed.** The model actually lives in `kokoroWorker.js`'s `ttsInstance`. `deleteModelCache()` calls `this.unload()` (client side) only. If the worker still holds the instance, the "thu hồi RAM" claim in the comment is false and next `generate` may silently reuse in-memory weights, or re-download. No `postMessage` to force worker unload. (Idle `IDLE_UNLOAD_MS` may eventually cover it — verify.)

5. **`status = 'idle'` semantics.** If the UI treats `'idle'` as "ready to synthesize", a generate right after delete hits a deleted model. It should be a distinct `'unloaded'`/`'not-downloaded'` state so the UI offers re-download instead.

6. **Consent regression via stale key.** `KOKORO_CONFIRM_STORAGE_KEY = 'quizfast_kokoro_80mb_confirmed_v1'` is unchanged, and existing users already have it set. A user who accepted the **80 MB** model is **never shown the new ~290 MB confirm dialog** and silently receives a ~3.3× larger download. If the size genuinely jumps to 290, the key/version (and thus the consent gate) must change.

7. **`wasm_q8` → `wasm_q4` rename.** Any consumer that compares `currentDevice === 'wasm_q8'` (UI badge, telemetry, other tests) breaks. Must grep for `wasm_q8` repo-wide.

8. **`MAX_LOCAL_AUDIO_ITEMS` 300 → 3000.** 10× cap. No boundary test that eviction actually fires at item 3001, and no handling shown for `QuotaExceededError` when IndexedDB hits the (Safari/iOS especially) quota. The only test asserts the constant — a tautology.

9. **Over-broad cache wipe.** Deleting the shared `transformers-cache` will also evict any *other* transformers.js/HF model the app may cache. Confirm Kokoro is the only consumer, or scope the delete.

10. **Hardcoded size strings bypass the existing guard.** The diff adds `~290 MB` as a **literal** in both the confirm `message` and the success `toast`, while the same number exists as `KOKORO_MODEL_SIZE_MB` and the existing test forbids exactly this drift (`doesNotMatch /~42 MB/`, `match /~\$\{KOKORO_MODEL_SIZE_MB\} MB/`). New hardcodes slip past that regex — interop with `${KOKORO_MODEL_SIZE_MB}`.

11. **The dtype/size claim is self-contradictory — BLOCKING (correctness of intent).** The diff raises the size **88 → 290 MB** while simultaneously:
    - rewriting the worker comment from *"Q8 ~88 MB, tiết kiệm 70% bộ nhớ"* to *"Q4 ~290 MB, tương thích mượt mà"*, and
    - labelling q4 as the mobile-friendly choice.
    Q4 (int4) is expected to be **smaller** than Q8 (int8), not 3.3× larger. If the 290 number is the real measured q4 download, then switching q8→q4 makes download/RAM **worse** and the comments are an inversion. If the 290 is wrong, the toast is wrong. Either way the rationale and the metric disagree. Verify the actual on-disk size per dtype (`onnx-community/Kokoro-82M-ONNX` — `model_quantized.onnx` vs `model_q4.onnx`) before accepting; if the goal was footprint, `q4f16` is the usual pick, not plain `q4`.

## 2. Test completeness

- **`deleteModelCache()` has zero behavioral tests.** No assertion that it unloads, resets status/progress, resets the confirm flag, deletes the right caches, or returns `false`/throws-path correctly. The most important new code in the diff is untested.
- The SettingsModal checks are **source-regex only** (`/handleDeleteKokoroModel/`, `/Xóa model/`) — they pass even if the handler is broken (e.g., the unconditional-button bug above is invisible to them).
- `content.includes('q4')` in `kokoroWorker.test.js` is a weak substring assert — it would pass with a single remaining `q4` anywhere (including `q4f16`). Prefer asserting the specific call sites / count.
- `test_commercial_whitelabel.test.js` name says "for mobile devices", but plain `dtype: 'q4'` is now used for mobile **and** desktop-WASM — semantic drift; the test no longer pins mobile-specific behavior.
- No test asserts the size constant is used in the user-facing strings (see #10).
- **Runner caveat:** `npm --prefix frontend test` must actually include the four touched spec files (`kokoroClient`, `kokoroWorker`, `localAudioStorage`, `test_commercial_whitelabel`, `test_quizlet_toolbar_and_kokoro_progress`). Note the repo's own documented frontend command lists only a curated 4-file set that excludes these; if the `npm test` script enumerates files rather than globbing `tests/`, a green run could be a **false PASS**. Confirm the glob/precedence before trusting the result.

## Verdict

**FAIL — not ready to accept on this diff alone.** The feature is plausible but has two hard defects (unconditional "success" + always-rendered delete button), a likely-wrong size/quality rationale (q8→q4 that *grows* the artifact to ~290 MB while claiming optimization), a consent-gate regression via the stale `80mb` key, and a worker-side RAM/race gap. The tests that were changed are constant/substring tautologies and add **no** behavioral coverage for the new public method — so a passing `npm test` cannot be taken as evidence that the delete flow works.

Minimum to flip to PASS: (a) make delete verify real cache deletion and report truthfully; (b) gate/hide the button on downloaded state and block during download; (c) message/version the confirm key so existing 80 MB consents re-consent; (d) reconcile the q4 size claim with measured bytes (and pick `q4f16` if footprint was the goal); (e) add one behavioral test for `deleteModelCache` (deletes matched caches, resets state, false when absent) and an eviction boundary test at 3000; (f) grep `wasm_q8` / other `~88` and `290` literals; (g) confirm `npm --prefix frontend test` includes the changed files.

---

## 🧪 Test Runner Raw Output

```text
> quizlet@1.0.0 test
> node --test tests/

✔ suggestWord: cùng từ (khác hoa/thường, thừa space) chỉ fetch 1 lần (0.432792ms)
✔ suggestWord: từ khác nhau vẫn fetch riêng, từ đã memo thì không fetch lại (0.070416ms)
✔ suggestWord: từ rỗng trả về null không fetch (0.041708ms)
✔ enrichWords: cùng bộ từ (khác hoa/thường) chỉ fetch 1 lần (0.10925ms)
✔ enrichWords: memo key gồm model và api key — đổi model/key là fetch lại (0.078916ms)
✔ suggestWord: memo key gồm api key — đổi key là fetch lại (0.109125ms)
✔ AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử (0.396042ms)
✔ AudioEngine.extractWords bóc tách đúng Clean Text và Example (0.796167ms)
✔ AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp (0.197667ms)
✔ prefetchCardsNow gửi đúng request tới /api/tts/prefetch (0.484375ms)
✔ onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ (0.421709ms)
✔ prewarm kích hoạt resume và tạo silent buffer khi có AudioContext (0.146125ms)
✔ play với text rỗng không gọi fetch (0.429166ms)
✔ audioBufferCache giới hạn bởi maxCacheSize và không phình RAM (0.098792ms)
✔ stop unblock pending playback promise sạch sẽ không bị treo (0.200167ms)
✔ play tự động resume AudioContext khi bị suspended (11.044208ms)
✔ visibilitychange tự động resume AudioContext khi visible hoặc xử lý trạng thái interrupted trên iOS (10.659542ms)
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
✔ visibilitychange đánh dấu needsResumeOnUserGesture = true nếu resume() bị chặn khi không có user gesture (11.106666ms)
✔ play() xử lý mượt mà NotAllowedError do autoplay policy mà không quăng unhandled rejection (1.041791ms)
✔ play() xử lý an toàn khi AudioContext.resume() ném NotAllowedError (0.223875ms)
✔ AudioEngine.extractWords bóc tách được exampleText từ định nghĩa (definition) (1.725416ms)
✔ AudioEngine.extractWords giữ trọn vẹn câu ví dụ nhiều dòng không bị cắt cụt (0.170125ms)
✔ AudioEngine.extractWords với { headwordsOnly: true } chỉ trích xuất từ vựng, bỏ qua toàn bộ câu ví dụ (0.065834ms)
✔ AudioEngine.setCards dọn sạch hàng đợi prefetch của kokoroClient để tránh Zombie Queue (0.393709ms)
✔ Priority Queue: Cửa sổ 3 thẻ nạp TẤT CẢ 3 từ chính (headwords) trước, sau đó mới nạp 3 câu ví dụ (examples) (0.673583ms)
✔ Decoupled per-word instant emit: Khi 1 từ sinh xong, lập tức giải mã AudioBuffer và đưa vào audioBufferCache/blobCache (1.133958ms)
✔ Preemption & In-flight Sharing: Bấm play từ đang nằm trong prefetch queue sẽ gỡ khỏi queue và ưu tiên gen trước (12.385417ms)
✔ prefetchRecentSets nạp đúng 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất (0.282875ms)
✔ Mobile audio priming: primeMobileAudio kích hoạt silent pulse và resume AudioContext (0.084209ms)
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
(node:43604) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ audioPlayerEngine: getCardHeadword extracts headword accurately (1.741333ms)
✔ audioPlayerEngine: getCardHeadword safely falls back to getTargetSpellingWord or cleanTextForTTS when cleanWord is empty (1.297083ms)
✔ audioPlayerEngine: getCardExampleSentence extracts example from example field or newline (0.163125ms)
✔ audioPlayerEngine: calls audioEngine.prefetchCardsNow for next card in runCardSequence (14.33575ms)
✔ getState có đủ field trạng thái (0.350125ms)
✔ prefetchCardsNow với mảng rỗng / toàn null không gửi request prefetch (0.252916ms)
✔ prefetchCardsNow gửi đúng 1 request với words các thẻ chỉ định (2.692917ms)
✔ gọi 2 lần liên tiếp -> 2 request, không đụng đ.cards hay currentIndex (0.535333ms)
✔ prewarmAudio kích hoạt resume và silent buffer khi có AudioContext (1.960208ms)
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
✔ TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì (1.581375ms)
✔ TDD: state không đổi -> KHÔNG gửi request thêm (0.154125ms)
✔ TDD: chỉ 1 set đổi -> payload chứa đúng set đó (0.150208ms)
✔ TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung (0.119833ms)
✔ TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì (0.248125ms)
✔ TDD: sync fail -> KHÔNG commit snapshot -> lần sau gửi lại đúng set dirty, ok:true mới commit (1.323125ms)
✔ TDD: payload lớn (> 5 sets) được chunk thành từng đợt 5 sets và không có keepalive vô điều kiện (0.229625ms)
✔ TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài (0.546916ms)
✔ TDD: index.css có @font-face Inter trỏ về /fonts/ local (2.666333ms)
✔ kokoroClient: defines curated voices and default voice (0.3665ms)
✔ kokoroClient: initial state is idle and handles subscriber (0.064209ms)
✔ kokoroClient: prefetchWords handles empty array gracefully without error (0.078ms)
✔ kokoroClient: rateToKokoroSpeed converts percentage rate strings to numeric speed multipliers (0.162792ms)
✔ kokoroClient: has 1000ms thermal throttle delay by default and supports pausePrefetch / resumePrefetch (0.084167ms)
✔ kokoroClient: deduplicates in-flight synthesis requests for the same text and voice (21.230958ms)
✔ kokoroClient: user synthesis pauses prefetch queue and takes priority (94.176833ms)
✔ kokoroClient: pausePrefetch stops prefetch execution and resumePrefetch restarts it (22.2165ms)
✔ kokoroClient: _buildCacheKey produces unified key independent of speed (0.154583ms)
✔ kokoroClient: clearPrefetchQueue empties the prefetch queue immediately (0.093916ms)
✔ kokoroWorker: mã nguồn hợp lệ không bị lỗi cú pháp (0.840208ms)
✔ kokoroWorker: kiểm tra mã nguồn có kiểm tra WebGPU và fallback WASM q4 (0.639ms)
✔ kokoroWorker: xử lý an toàn các message type generate và ping/init (0.114167ms)
✔ localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty (0.726583ms)
✔ localAudioStorage: exports MAX_LOCAL_AUDIO_ITEMS as 3000 (0.100834ms)
✔ giữ đúng maxSize, loại key cũ nhất (0.335583ms)
✔ get làm mới thứ tự LRU (0.053167ms)
✔ set key trùng không đụng tới onEvict khi value y hệt (0.682459ms)
✔ set key trùng với value khác thì chỉ revoke value cũ (0.112625ms)
✔ onEvict nhận đúng value bị loại khi vượt maxSize (0.062083ms)
✔ delete / clear hoạt động (0.080375ms)
✔ App.jsx không còn backdoor auto-login ?test_admin=1 (0.294625ms)
✔ App.jsx không còn hardcode login admin bằng mật khẩu mặc định (0.067666ms)
✔ term có ví dụ ở dòng 2 -> tách headword và example (1.658708ms)
✔ term chỉ có headword -> đúng 1 phần tử (0.36175ms)
✔ card có trường example riêng -> lấy cả 2 (0.321667ms)
✔ example trùng lặp không bị đẩy 2 lần (0.169416ms)
✔ POS nhiều từ trong ngoặc vẫn parse được headword (1.041083ms)
✔ input rỗng hoặc thiếu term -> [] (0.063584ms)
✔ buildPrefetchWordsForCards flatten nhiều thẻ và bỏ phần tử rỗng (0.100125ms)
✔ cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols (0.153083ms)
✔ sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới (3.822084ms)
✔ sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại (0.375375ms)
✔ sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại (0.336ms)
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
✔ 1. Successful save when quota is normal (0.787375ms)
✔ 2. isQuotaExceededError correctly detects all browser quota exceptions (0.2095ms)
✔ 3. Auto-purging auxiliary keys when QuotaExceededError is thrown, followed by successful save on retry (0.833041ms)
✔ 4. Graceful handling (no crash) and Toast dispatch when quota is completely full (0.844ms)
✔ 5. safeSetItem handles edge cases (undefined localStorage, non-serializable objects) (5.558083ms)
✔ TDD: CACHE_NAME versioned theo query ?v= (2.043ms)
✔ TDD: precache list đúng shell prod, KHÔNG chứa /src/* dev path (0.601792ms)
✔ TDD: activate xoá cache version cũ, giữ cache version hiện tại (0.520458ms)
✔ TDD: GET /api/* KHÔNG được respondWith (không cache, không can thiệp) (0.878666ms)
✔ TDD: navigation trả về network trước, chỉ fallback cache khi offline (0.923417ms)
✔ TDD: offline route CHƯA từng thăm fallback đúng entry /index.html (không phải cache rác) (0.65775ms)
✔ TDD: static asset đã precache trả từ cache, không chạm network (1.344875ms)
✔ TDD: canonicalJson bất biến thứ tự key nhưng giữ thứ tự mảng (0.510833ms)
✔ TDD: snapshot từ server KHỚP snapshot local dù khác thứ tự key (0.127292ms)
✔ TDD: 1 set đổi -> chỉ set đó trong delta; set giữ nguyên không gửi (0.678666ms)
✔ TDD: xóa set -> nằm trong deleted_set_ids, không gửi lại nội dung (0.14075ms)
✔ TDD: snapshot rỗng (chưa đồng bộ lần nào) -> gửi hết, KHÔNG xóa gì (0.124416ms)
✔ TDD: folder dirty/deleted cũng được detect (0.109833ms)
✔ sync thứ 2 gửi khi sync thứ 1 còn in-flight phải tính deleted ids tại thời điểm gửi (3.434458ms)
(node:43619) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: cleanExampleForTTS preserves multi-line example sentences without dropping line 2 (1.50625ms)
✔ TDD: audioPlayerEngine separates headword and inline example correctly (0.570416ms)
✔ TDD: audioPlayerEngine preserves multi-line card.example in getCardExampleSentence (0.061ms)
✔ TDD: inline term có POS tách đúng headword + câu ví dụ (0.078875ms)
✔ TDD: term 2 từ KHÔNG có POS không bị split oan (New York, Good Morning phải là trọn vẹn) (0.125333ms)
✔ TDD: term nhiều dòng hoặc HTML break phân tách đúng từ và ví dụ (0.068667ms)
✔ TDD: cụm từ 2 từ kèm câu ví dụ viết liền không POS (Bug Image 1 & Image 2) (0.049042ms)
✔ viewport cho phép người dùng zoom (a11y) (0.350167ms)
✔ index.css có focus-visible ring cho các selector từng bị outline:none (0.421083ms)
✔ toast stack có aria-live để screen reader đọc lỗi (1.133375ms)
✔ auth.js exports fetchAdminLearningReport and getExportReportCsvUrl (2.109083ms)
✔ api.js exports syncStudyActivity (0.282084ms)
✔ App.jsx passes onSwitchToStudentView to AdminWorkspace (0.277709ms)
✔ AdminWorkspace.jsx renders onSwitchToStudentView button, reports tab, filter bar, leaderboard podium, and data table (0.986042ms)
✔ index.css includes responsive styling for reports tab and table scrolling (0.458584ms)
(node:43622) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: getPersonalAnalytics handles empty sets gracefully (1.890042ms)
✔ TDD: getPersonalAnalytics correctly classifies stages into mastered (>=3), learning (1-2), and new (0) (0.997125ms)
✔ BackgroundImportWidget: supports batch import with % progress bar and set notification info (0.595292ms)
✔ ImportModal: detects multiple Quizlet URLs and deduplicates by quizlet_id (0.425959ms)
✔ App.jsx: manages background batch import with deduplication and detailed failure reporting (0.180666ms)
✔ BackgroundImportWidget: renders failedSets breakdown if any sets fail during batch import (0.075875ms)
✔ commercial: 4 pre-recorded voice preview files exist and match KOKORO_VOICES IDs exactly (1.476334ms)
✔ commercial: rateToKokoroSpeed converts speed percentage accurately (0.150041ms)
✔ commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy (0.344375ms)
✔ commercial: SettingsModal.jsx plays instant preview audio with speed, pitch and unmount cleanup (0.110167ms)
✔ commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload (0.097459ms)
✔ commercial: audioEngine restricts mobile local voice lookahead to 2 cards headwordsOnly (0.540125ms)
✔ vite.config.js configures COOP and COEP credentialless headers for dev and preview (0.678541ms)
✔ backend/main.py configures COOP and COEP response headers (0.851917ms)
✔ kokoroWorker.js configures numThreads based on hardwareConcurrency (0.216292ms)
✔ CreateSetModal source code includes draft saving and recovery mechanisms (1.30575ms)
✔ Draft content validator detects meaningful draft correctly (0.099083ms)
✔ CSS styles for draft recovery banner exist in index.css (0.304083ms)
✔ DEEP AUDIT [SRS SM-2]: Boundary conditions and floor limits (1.249708ms)
✔ DEEP AUDIT [Match Game]: Unorthodox inputs and anti-cheat checks (0.120917ms)
✔ DEEP AUDIT [Spelling Mode]: Complex terms, symbols, and token diffing (0.454625ms)
✔ DEEP AUDIT [Export & Folders]: Injection resistance and RFC 4180 compliance (0.53975ms)
✔ Header.jsx: uses custom accessible dropdown for study sets instead of native select (1.8925ms)
✔ Header.jsx: sets dropdown provides search filtering and quick actions (0.146125ms)
✔ App.jsx: batch import accumulates setsRef.current preventing stale closure deletion (0.148542ms)
✔ LibraryHome.jsx: folder set count strictly reflects valid available sets & App self-heals orphans (0.550375ms)
✔ buildWordMatcherRegex: exact and boundary tests (0.449292ms)
✔ buildWordMatcherRegex: handles verbs ending in e (explore -> exploring/explored) (0.084292ms)
✔ buildWordMatcherRegex: handles words ending in y (study -> studies/studied) (0.08325ms)
✔ buildWordMatcherRegex: invalid or single-char inputs return null (0.048167ms)
✔ findExistingExamples: finds matching sentence from mock sets (2.685292ms)
✔ findExistingExamples: deduplicates identical sentences across sets and limits top results (0.225875ms)
✔ TDD: Folder management functions create, assign, remove, and delete folders (1.225417ms)
✔ TDD: exportToAnkiTSV produces valid Anki tab-delimited format with rich HTML (0.124333ms)
✔ TDD: exportToCSV formats CSV with RFC 4180 quote escaping for commas and newlines (0.448042ms)
✔ TDD: exportToJSON and importFromJSON perform safe round-trip serialization and validation (0.29425ms)
✔ LibraryHome: source code provides All Sets view with count, search and delete confirmation (1.552375ms)
✔ App.jsx: handleDeleteSet asks confirmation before deleting any set (0.213084ms)
✔ Set deletion logic cleans up both sets and folders properly (0.675625ms)
✔ LibraryHome: provides rename button (Pencil) and inline form for study sets (0.255667ms)
✔ App.jsx: implements handleRenameSet and passes onRenameSet to LibraryHome (0.249083ms)
✔ Set rename logic updates target set title cleanly (0.131459ms)
✔ liquid-glass light surfaces use backdrop-filter blur+saturate (1.645416ms)
✔ dark-mode base tokens stay untouched (0.450292ms)
✔ Header.jsx has no hardcoded white text/bg on light surfaces (intentional glyph whites kept) (1.346667ms)
✔ Header and navigation components do not contain hardcoded dark colors or blue icons (2.128042ms)
✔ Header eliminates folder name redundancy and provides proper tooltips (0.228875ms)
✔ lần đầu chưa từng mở help -> false (0.548291ms)
✔ markHelpSeen() ghi localStorage và hasSeenHelp() trả true (0.18825ms)
✔ ImportModal.jsx: watches activeImportJob lifecycle and auto-closes on completion (0.930208ms)
✔ App.jsx: includes fallback auto-close safety for ImportModal (0.156417ms)
✔ parseImportText: dán 3 cột tab tách đúng Term, Definition, Example (0.722959ms)
✔ parseImportText: dán 2 cột chuẩn tab có example là chuỗi rỗng (0.096916ms)
✔ parseImportText: chế độ auto nhận diện tab và bóc tách 3 cột (0.675167ms)
✔ parseImportText: chế độ auto nhận diện dấu gạch ngang ( - ) 2 cột và 3 cột (0.2555ms)
✔ parseImportText: làm sạch dấu ngoặc kép thừa khi copy từ Excel/CSV (0.129584ms)
✔ parseImportText: xử lý nhiều dòng và bỏ qua dòng trống (0.091875ms)
✔ parseImportText: trả về mảng rỗng khi input rỗng (0.475625ms)
✔ landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%) (0.757666ms)
✔ landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do) (0.312584ms)
✔ landing: da xoa banner pending-notice-banner (0.086875ms)
✔ landing: SpeechSynthesisUtterance khong còn là nguồn phát chính (0.210709ms)
✔ landing: co audio demo that + register that + link /app (0.177958ms)
✔ landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot) (0.239041ms)
✔ landing: chi quang cao bo tu co that (0.198208ms)
✔ landing: co hieu ung reveal + giam chuyen dong (0.117042ms)
✔ landing: chi giao dien sang, logo viet lien QuizFast (0.16125ms)
✔ landing: modal co dang nhap + ma moi, khong hoi nhu cau (0.206291ms)
✔ landing: co nen luoi 3D + meo bay (0.101166ms)
✔ LearnMode declares onOpenSettings in props destructuring to prevent ReferenceError (1.124708ms)
✔ Root main.jsx wraps App inside ErrorBoundary (0.331625ms)
✔ SettingsModal locks Azure voice to Sonia and removes voice selector dropdown (0.521875ms)
✔ storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings (0.117625ms)
✔ LearnMode does not contain hardcoded blue gradients in progress bar and respects flashcard rules (0.826875ms)
✔ Theme styles for LearnMode progress bar, status indicators, and mode badge exist in index.css (0.248875ms)
✔ TDD: generateMatchTiles produces 2x tiles with matching pairs and shuffled order (0.955292ms)
✔ TDD: paging covers full deck without overlap (0.576ms)
✔ TDD: checkMatch correctly verifies matching term and definition (0.09725ms)
✔ TDD: formatTime converts milliseconds to readable seconds (0.176667ms)
✔ TDD: evaluateHighScore determines new personal records (0.167833ms)
✔ Mini games (Match, Spelling, Quiz) do not have invisible white text in light mode and support correct status colors (3.245417ms)
✔ Esc chỉ đóng guard trên cùng của stack (modal nest) (0.786ms)
✔ scroll-lock đếm refcount — mở 2 modal nest chỉ lock 1 lần (0.068625ms)
✔ releaseScrollLock thừa không làm count âm (0.041ms)
✔ modal CSS guards: overlay có overflow-y auto và margin auto trên dialog chống clip top (0.745542ms)
✔ LibraryHome.jsx cấu trúc semantic và quản lý thư mục chuẩn (0.263042ms)
✔ SettingsModal.jsx có cơ chế dọn dẹp âm thanh (stopAudio) khi đóng modal hoặc đổi giọng thử (0.59475ms)
✔ Modals do not have fallback dark navy background #0a092d or hardcoded #131435 (0.9915ms)
✔ không còn dialog native alert/confirm/prompt trong toàn bộ frontend/src (19.156291ms)
✔ onboarding modal: copy ngan gon, du 3 buoc, khong jargon (1.395583ms)
✔ pushNotification: co helper PWA + flag onboarding (0.134709ms)
✔ App: mo wizard 1 lan sau login (0.123666ms)
✔ Settings: copy muc thong bao da gon (0.11675ms)
✔ Settings: cong tac bat/tat, khong chu Web Push, chi hien tren dien thoai (0.505458ms)
✔ Header dropdown: khong tran man hinh mobile (0.24575ms)
✔ sw + payload: icon thong bao dung logo nen toi (0.077625ms)
✔ TDD: generateQuiz returns empty array for empty cards or invalid input (0.694417ms)
✔ TDD: generateQuiz produces specified number of questions (0.672833ms)
✔ TDD: generateQuiz multiple_choice produces 4 distinct options with 1 correct option (0.095458ms)
✔ TDD: generateQuiz fallback distractor safely when cards count < 4 (0.212458ms)
✔ TDD: generateQuiz true_false handles 50/50 swap logic (0.286041ms)
✔ TDD: generateQuiz fill_blank masks the target word in example sentence (1.291625ms)
✔ TDD: checkAnswer handles case insensitivity and whitespace for multiple_choice and fill_blank (0.346ms)
✔ TDD: checkAnswer correctly parses true/false across boolean and string inputs (0.267583ms)
✔ TDD: generateQuiz pages without repeat when count exceeds deck size (0.396875ms)
✔ TDD: evaluateQuizResults grades accurately and assigns correct ranks (0.402416ms)
✔ TDD: distractor options carry cardId for meaning lookup (0.189208ms)
✔ TDD: true_false tracks displayedDefinition owner card (0.117708ms)
✔ TDD: explainWrongAnswer annotates wrong choice with owner meaning (0.236916ms)
✔ LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ chỉ để sao, edit, phát âm và cờ (không bị trùng lặp nút Hoàn tác/Toàn màn hình) (0.898ms)
✔ LearnMode.jsx & SettingsModal.jsx: Dải phím tắt đã được xóa khỏi LearnMode và chuyển vào SettingsModal mục Cẩm nang phím tắt (0.240167ms)
✔ SettingsModal.jsx: Thanh tiến trình % tải Kokoro và badge Đã sẵn sàng ngoại tuyến (0.400834ms)
✔ LearnMode.jsx: Nút Hoàn tác (RotateCcw) nằm ở quizlet-ctrl-left (bên trái nút Chưa thuộc) chống dính nút trên mobile (0.350083ms)
✔ index.css: CSS cho .srs-round-btn, .quizlet-control-bar, dark/light mode và responsive (0.777833ms)
✔ vite.config.js dùng base './' tương đối để phục vụ từ /home (0.690875ms)
✔ main.py có route GET / trả file landing (0.153083ms)
✔ main.py mount dist tại /home + fallback SPA về index.html (+ redirect /app cũ) (0.104959ms)
✔ main.py chặn URL file .html thô, redirect về / (0.074166ms)
(node:43649) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ Session Progress: Lưu và phục hồi tiến trình phiên học đúng setId (1.824667ms)
✔ Session Progress: Tiến trình ngày cũ khác hôm nay tự động bị xoá (0.099208ms)
✔ Session Progress: clearSessionProgress xoá sạch tiến trình của set chỉ định (0.12425ms)
✔ Session Progress: Xử lý an toàn khi setId không hợp lệ hoặc dữ liệu rỗng/null (0.124333ms)
✔ TDD: getTargetSpellingWord extracts clean headword without POS or example sentence (2.373125ms)
✔ TDD: getTargetSpellingWord LUÔN trùng parseCardTerm().cleanWord (khớp key prefetch) (0.575417ms)
✔ TDD: checkSpelling handles case insensitivity and trims whitespace (0.13325ms)
✔ TDD: diffSpelling accurately pinpoints correct, wrong, missing, and extra characters (0.2675ms)
✔ TDD: getHintMask reveals prefix letters while keeping remaining masked (0.078916ms)
✔ TDD: maskTargetWordInSentence masks root or inflected occurrence in example (0.184417ms)
✔ TDD: initCardSRS initializes default IPU SRS metadata (1.008667ms)
✔ TDD: isCardDue and getDueCards correctly identify due cards for IPU schedule (0.311417ms)
✔ TDD: IPU Schedule Progression - 1d -> 2d -> 4d -> 7d -> 14d -> 28d (1.066625ms)
✔ TDD: Non-punitive policy - "Chưa thuộc" NEVER demotes stage (0.0555ms)
✔ TDD: Rate-Guarding Lock - Prevents consecutive advancements on the same day (0.06275ms)
✔ TDD: getIPUIntervalPreview shows accurate next intervals on buttons (0.266ms)
✔ TDD: getSRSStats computes breakdown of IPU deck states (0.195959ms)
✔ TDD: getSRSStats stage3PlusCount does not double-count stage >= 5 and getGlobalDueCards attaches originSetTitle (0.270166ms)
✔ LearnMode shows skeleton card when queue is empty but set still has cards (0.761875ms)
✔ LearnMode shows empty-set state with clear CTA when set has no cards (0.112583ms)
✔ TermsList shows friendly empty-state with clear-filter action on zero results (0.115583ms)
✔ TermsList and Autocomplete dropdown use semantic theme variables (1.629ms)
✔ Light theme tokens match demo-quizfast-colors.md spec (1.509625ms)
✔ toast() thêm item và thông báo cho subscriber (0.385417ms)
✔ cùng key không hiển thị 2 lần trong lúc đang hiển thị (chống spam) (0.07525ms)
✔ dismissToast() xoá item và gọi unsubscribe đúng (0.053209ms)
✔ action được giữ nguyên trên item (0.710666ms)
✔ dedupe: cùng key đang hiển thị thì giữ cái cũ, không spam thêm (1.076375ms)
✔ giới hạn tối đa 4 toast hiển thị cùng lúc, cái cũ nhất tự dismiss (0.298833ms)
✔ duration error > success (success tự đóng nhanh hơn error) (0.222375ms)
✔ toast.js source giữ logic dedupe + giới hạn 4 + duration phân biệt (0.076292ms)
✔ ToastStack.jsx: role status/alert + aria-live + nút đóng aria-label tiếng Việt (0.074ms)
(node:43657) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ translateExample: throws error on empty or whitespace string (0.512708ms)
✔ translateExample: calls /api/ai/translate-example and returns translated text (0.157959ms)
✔ translateExample: handles API error response properly (0.104167ms)
✔ lookupWiktionary: trả về null với từ rỗng hoặc khoảng trắng (0.393375ms)
✔ lookupWiktionary: làm sạch từ có POS trong ngoặc và lấy kết quả hợp lệ (0.68325ms)
✔ lookupWiktionary: từ không có ví dụ inline trên Wiktionary (mentor, riverside) vẫn trả về đầy đủ senses và definition (0.293833ms)
(node:43659) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ useStudySession: Khởi tạo session với danh sách thẻ hợp lệ (1.323042ms)
✔ useStudySession: flip() chuyển đổi qua lại trạng thái lật thẻ (0.098417ms)
✔ useStudySession: recordAnswer(true) tăng tiến độ và chuyển sang thẻ tiếp theo (0.210291ms)
✔ useStudySession: recordAnswer(false) chèn lại thẻ sau 2-10 vị trí và không kết thúc cho đến khi thuộc (0.163625ms)
✔ useStudySession: Khôi phục session từ localStorage (0.551ms)
✔ useStudySession: resetSession làm mới phiên học từ đầu (0.180083ms)
✔ useStudySession: Quản lý phiên học tự do vs Ôn hạn hôm nay (isDailyDueMode) (0.097166ms)
✔ useStudySession: Two-Flag Relearning (thẻ bấm Chưa thuộc phải bấm Thuộc 2 lần mới rời hàng đợi) & Hoàn tác (undoLastAnswer) (0.214ms)
ℹ tests 279
ℹ suites 0
ℹ pass 279
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8067.756791
```
