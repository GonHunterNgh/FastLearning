# 🛡️ OpenCode QA Tester Audit Log

- **Thời gian**: `2026-10-17 19:13:37`
- **Model**: `opencode/space-bunny-free`
- **Status**: `PASSED`
- **Acceptance Criteria**: Adaptive Throttling 0ms for next card, Deck Isolation Guard in App.jsx, Cross-Deck Cascade Ripple Lookahead in audioEngine.js
- **Test Command**: `npm --prefix frontend test`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

# QA Red-Team Evaluation — Adaptive Throttling / Deck Isolation / Cross-Deck Cascade

**Basis:** static analysis of the supplied diff text only (no execution, per instruction). Every finding below is a traced code path, not an observed failure. Where a claim depends on code outside the hunks it is tagged **[VERIFY]**.

**Verdict: CHANGES REQUESTED — not acceptable as-is.** 4 blockers, 6 major. The cascade state machine is structurally sound, but the acceptance criteria are each only *partially* met, and the evidence attached to this diff is internally inconsistent (§0).

---

## 0. Evidence integrity — read this before trusting the log

The diff includes `reports/opencode_tester_log.md` whose runner output **does not correspond to this diff**. Three concrete, checkable discrepancies:

| # | Discrepancy | Why it matters |
|---|---|---|
| E1 | Runner reports `tests 281 → 287` (**+6**); this diff adds **4** tests (`audioEngine.test.js` +1, `kokoroClient.test.js` +3). | The delta cannot be produced by this diff. |
| E2 | `✔ kokoroClient: positional urgency ensures the first uncached word gets high urgency (0ms delay)` is **absent from the runner output** although it exists in the diff. | One of the three new tests appears never to have run, yet the log claims `pass 287 / fail 0`. |
| E3 | Output contains tests absent from the diff (`hasConfirmedModelDownload auto-migrates legacy…`, `addDrainListener fires when prefetch queue becomes empty`) that are missing from the old side of the same log. | The "old" side is not the pre-image of this diff either — the log was assembled across at least three revisions. |

**Consequence:** a green `287/287` from this artifact certifies nothing about this diff. Per `AGENTS.md` §5.3 / verification-before-completion, the raw output must be regenerated from this exact tree before any sign-off. (`node --test tests/` *does* glob the two files, so the earlier "tests may not run" concern is closed — that much is fine.)

### 0.1 Reconciliation with the prior audit embedded in the diff

The previous report in this diff analyzes an **earlier revision**. Do not "re-fix" these — they are already fixed in the text I was given:

| Prior finding | Status in this diff | Evidence |
|---|---|---|
| **B1** urgency keyed on `i` (breaks on warm cache) | **ALREADY FIXED** — now `enqueuedHeadwordCount`, incremented only on a successful enqueue | `kokoroClient.js` urgency ternary uses `enqueuedHeadwordCount === 0/1` |
| **B2** cascade unbounded, no cap | **ALREADY FIXED** — `nextSets = nextSets.slice(0, 4)` + guard comment | `startCrossDeckCascade` |
| **M2** cascade stalls when a dispatch enqueues nothing | **ALREADY FIXED** — deep loop `while`s past cached cards (`enqueued === 0` → `continue`) | comment "Nếu thẻ này đã có sẵn trong IndexedDB cache… tiếp tục duyệt" |
| **M3** `low` hardcoded 800/900ms | **ALREADY FIXED** — `low` → `this._throttleDelayMs` | throttle block |
| **M1** fallback re-prefetches the active deck | **PARTIALLY FIXED** — `!= null` id filter now excludes it; residual issues re-rated below | fallback branch |
| **B3 / B4 / M4 / M5 / M6** | **STILL OPEN** — re-derived below, plus two new blockers neither report found | — |

---

## 1. Blockers

### B1 — `setAllSets` silently ignores a null/undefined id: stale anchor **and** no reset

```js
if (activeSetId !== null && activeSetId !== undefined) { … this.activeSetId = activeSetId; }
```

`App.jsx` calls `audioPrefetchManager.setAllSets(sets, activeSet?.id)`. When no deck is selected, `activeSet?.id` is `undefined` → the whole block is skipped. Two consequences:

1. **Stale anchor (old B4):** `this.activeSetId` keeps the previous deck's id, so `startCrossDeckCascade` anchors on a deck the user is no longer in and slices "next decks" relative to it.
2. **No reset:** the cascade-reset branch is inside the same `if`, so a deselect never resets `_cascadePhase`. Combined with **M6** below, the feature can die permanently.

The desired semantic is "assign, and reset when the anchor changes":```js
this.activeSetId = activeSetId ?? null;
if (this.activeSetId !== prev) { /* reset cascade */ }
```

---

### B2 — The async cascade clobbers the reset performed by `setCards` across an `await`  *(not in any prior report)*

`setCards` resets `_cascadePhase`/`_cascadeNextSets`/indices (documented as the fix for the "Zombie Queue" class). But `startCrossDeckCascade` is `async` and **mutates that same shared state after an `await`**, with no re-validation:

```
deep loop: index=0 → await prefetchWordsPriority(s17_w4)
   ↕ user switches deck here
setCards(newDeck)  → clearPrefetchQueue(), phase='idle', _cascadeNextSets=[]
 ↕ await resolves, enqueued>0 → return   … or enqueued===0 → while loop over [] → phase='done'
```

Final state: `_cascadePhase === 'done'` on a **brand-new deck session** whose `handlePrefetchDrained` therefore short-circuits forever (neither `'idle'` nor `'deep'` branch is taken). The user experiences "cascading silently stops after a while" with zero diagnostics. This is a state-clobber race, not a tuning issue.

Fix (ponytail): a generation token captured at entry and re-checked after every `await` —

```js
const gen = ++this._cascadeGen;
… const enqueued = await …;
if (gen !== this._cascadeGen) return;   // setCards bumps _cascadeGen
```

---

### B3 — Deck Isolation Guard is one-sided: it blocks the small path and leaves the large one open

```jsx
if (activeMode === 'match' || … ) return;   // guards prefetchRecentSets ONLY
useEffect(() => { audioPrefetchManager.setAllSets(sets, activeSet?.id); }, [sets, activeSet?.id]); // NOT guarded
```

The effect immediately above the guard — `audioPrefetchManager.setCards(activeSet.cards)`, deps `[activeSet?.id, activeMode]` — is also unguarded, so in mini-game modes: `setCards` fills the queue → drain fires → `handlePrefetchDrained` passes the `useLocalKokoroTTS` gate → `startCrossDeckCascade()` runs with a fully populated `allSets`. **The guard removes the old 2-deck × 2-word preload and leaves the new 4-deck × all-cards path wide open in exactly the modes it was written to protect.** An entire acceptance criterion is one-sided, and has **zero tests**.

Two further **[VERIFY]** items that decide whether the guard is even correct:

- **`activeMode === 'due'`** — per `AGENTS.md` §2.14, `due` is a `studyScope`, not an `activeMode`. If so this clause is dead code.
- **`activeMode === 'learn'`** — if `'learn'` is a real `activeMode`, the guard *also* disables the pre-existing warm-start preload in the **main learning mode**, a silent regression on the most important screen. The stated intent ("Deck Isolation" = stop cross-deck bleed in mini-games) does not require blocking `'learn'`.
- `typeof audioPrefetchManager.setAllSets === 'function'` **fails open**. If `audioPrefetchManager` is a wrapper rather than the `AudioEngine` instance, the whole feature is a silent no-op in production while tests (which call `engine.setAllSets` directly) stay green. Confirm forwarding, or drop the `typeof` guard so a missing method is loud.

---

### B4 — Cascade depth is unbounded; only the *deck count* is capped

```js
nextSets = nextSets.slice(0, 4);          // caps decks …
…
while (this._cascadeDeepSetIndex < this._cascadeNextSets.length) { … }  // … but walks EVERY card of all 4
```

Four decks × ~30 cards × (1 headword + 1 example) ≈ **240 synthesis jobs**, versus the path it replaces (`prefetchRecentSets(sets, activeSet?.id, 2)` = 2 decks × 2 words ≈ 4 jobs). That is roughly a **60× increase in background synthesis**, on a local WASM/WebGPU Kokoro model, at the exact moment the file's own deleted comment documents a thermal problem.

Compounding:

- `_processPrefetchQueue` and on-demand synthesis **share the worker**. A background queue this deep can starve the request the learner is actually waiting on — the exact regression class the deck-isolation work exists to prevent.
- The `high` tier sets `delayMs = 0` **and** the `if (delayMs > 0)` guard skips the `setTimeout` entirely → the loop no longer yields a *macrotask*, chaining purely through microtasks, so the browser cannot paint between items (visible hitch on low-end phones).
- The tight deep `while` can issue hundreds of `hasLocalAudio` IndexedDB reads inside a single call when a deck is already fully cached.

Minimum: bound the **total** item budget (e.g. 12–20 cards across the ripple), not just the deck count, and record the thermal decision in an ADR/`LESSONS.md`.

Secondary: cascade orders decks by **library array order**, while the path it replaces ordered by **recency** — a silent semantic change to what gets warmed next.

---

## 2. Major

**M1 — `high` urgency has no global budget, and the counter resets per call.**
`enqueuedHeadwordCount` is local to each `prefetchWords` invocation. Any caller that prefetches **one card per call** assigns `high` (0 ms) to *every* card's first headword — i.e. the throttle is fully bypassed for the common path, with no cap on consecutive zero-delay items. Decide explicitly: is "next card" per-call or per-deck? Then cap zero-delay runs (floor for item *N*, or a per-deck high-urgency budget).

**M2 — The test that is supposed to prove the B1 fix is vacuous.**
`positional urgency ensures the first uncached word gets high urgency` runs against an **empty** queue, where `i`-based logic (`i===0→high, i===1→medium, i===2→low`) produces the identical result. It would pass against the buggy version it is meant to guard. The regression case requires a word that is **already cached** (or in-flight/queued) so it is skipped, and the assertion that the *next* word gets `high`. Stub `hasLocalAudio` for `words[0]` or seed `_prefetchQueue`, then assert `queue[0].urgency === 'high'` and `queue[0].word === 'words[1]'`. This is the single highest-value missing test.

**M3 — Test-coverage holes (tiered by value).**

| Case | Status |
|---|---|
| The `slice(0, 4)` deck cap | **0 coverage** — test has only 2 decks behind the anchor, so removing the cap keeps it green |
| `currentIdx === -1` fallback branch (`s.cards === this.cards` reference equality fails under a filtered `due` array) | **0 coverage** — includes decks *before* the anchor, unlike the primary branch |
| numeric vs string id (`16` vs `'16'`) matching | **0 coverage** |
| Warm-cache positional urgency (M2) | **0 coverage** |
| `medium` = 200 ms and `low` = `_throttleDelayMs` throttling | **0 coverage — 2 of 3 tiers untested** |
| `urgency` absent (legacy queue item) → `_throttleDelayMs` path | **0 coverage** — `getUrgencyWeight` falls back to `isHeadword ? 1 : 0`, so **any** other writer of `_prefetchQueue` silently changes rank **[VERIFY all write sites]** |
| `options.urgency` override; `exampleUrgency`; item objects `{text}` / `{}` / `null` / non-string `word` | 0 coverage |
| Cascade with `useLocalKokoroTTS:false`, empty/non-array `allSets`, anchor is the last deck, malformed sets | **0 coverage** |
| **App.jsx Deck Isolation Guard** | **0 coverage — a full acceptance criterion is untested** |
| `audioPrefetchManager.setAllSets` actually being wired through App.jsx | **0 coverage** (test bypasses App by calling `engine.setAllSets`) |
| Integrated `setCards → prefetch → drain → cascade` | **0 coverage** — the test hand-assigns `engine.cards` / `engine.lookaheadIndex` |
| B2 (reset clobbered across `await`) | **0 coverage** |
| Cross-burst ordering (see M4) | **0 coverage** |

**M4 — Cross-burst ordering changes the "window headwords first" contract.**
Insertion is `findIndex(it => weight(it) < itemWeight)`. A *new* burst's first word is `high` (weight 3) and is spliced in **before** the previous burst's `medium`/`low` headwords. Stable within equal weights (traced), tiers are respected — but the previous window's remaining headwords are now interleaved with the next card's. Existing tests pass only because they use a single burst, so this is invisible today. Confirm it is intended and pin it with a two-burst test.

**M5 — `_cascadePhase = 'shallow'` is dead state.** It is assigned and then unconditionally overwritten with `'deep'` **before any `await`**. No branch ever tests for `'shallow'`, and `getState().cascadePhase` can never report it — yet the test name and comments describe a shallow/deep phase machine that does not exist. Delete it or make it real.

**M6 — `setAllSets` reset keyed on strict `!==`.** With B1 fixed, `this.activeSetId ?? null` + strict compare resets correctly for `16` vs `'16'`… but a set whose `id` legitimately toggles type across a sync payload would reset the cascade on every re-sync. Use normalized comparison (as the anchor lookup already does with `String(s.id) === String(activeSetId)`) so the reset and the lookup agree.

---

## 3. Minor / Nit

1. **Flaky, self-contradictory timing assertion.** `assert.ok(totalDuration < 150)` under a comment saying `(< 80ms)`. Prefer capturing the `setTimeout` durations actually requested (e.g. wrap/patch `setTimeout`) and assert the computed delay — deterministic, no wall clock.
2. **Low-fidelity throttling test.** `worker.postMessage` resolves `pendingRequests` **synchronously**, so the real per-item IndexedDB read/write inside `_processPrefetchQueue` never runs. The test can pass while production still has meaningful per-item latency.
3. **Cascade `done` step asserts only `cascadePhase`.** It never asserts that no further `prefetchWordsPriority` calls occur — an off-by-one in deep-card advancement would pass.
4. **`exampleUrgency` has no caller and no test.** A caller passing `'high'` would zero-throttle entire example sentences (the longest jobs).
5. **`for (let i = 0; …)`** — `i` is now unused for urgency; `for…of` is cleaner.
6. **Thermal rationale deleted, not relocated.** The replaced comment recorded a measured result ("duty cycle 98% → <50%, 85°C → 50-60°C"). The tuned value is correctly preserved for `low`, but the knowledge is now gone. Reject the deletion: move it to `LESSONS.md`/ADR. Also confirm `_throttleDelayMs` really is "1000ms desktop / 1200ms mobile" as the new comment claims **[VERIFY]**.
7. **LRU churn risk.** `MAX_LOCAL_AUDIO_ITEMS = 3000` with oldest-first eviction; a 240-item cascade burst pushes eviction toward older entries — potentially the active deck's own audio for heavy users. Watch, not blocker, until measured.
8. **No re-entrancy guard on `startCrossDeckCascade`.** Two drains in the same tick both see `'idle'` and both enqueue shallow; `cacheKey` dedupe bounds the damage to duplicated `hasLocalAudio` reads. Cheap guard: bail if phase ≠ `'idle'` at entry **and** set phase synchronously before the first `await`.
9. **Locality:** `getUrgencyWeight` and `extractWords`-twice-per-card live inside `prefetchWords`/the shallow builder. Fine at 4×3 cards; the shallow pass also calls `extractWords(card, {})` immediately after `extractWords(card, {headwordsOnly:true})` on every card.

---

## 4. Verdict against the acceptance criteria

| Criterion | Verdict | Basis |
|---|---|---|
| **Adaptive Throttling 0 ms for next card** | **Partial** | Works on a cold cache, and the warm-cache index bug *is* fixed (M2 shows it is untested). But "next card" is defined **per prefetch call**, so with per-card calls every card's first headword is 0 ms and the brake disappears (M1); 2 of 3 tiers have no tests. No regression to existing callers. |
| **Deck Isolation Guard in App.jsx** | **Not satisfied** | One-sided — blocks the small path, leaves the cascade open in the very modes it targets (B3). Zero tests. Possible dead `'due'` clause and a likely-unintended `'learn'` clause. Possible silent no-op if `setAllSets` is not forwarded. |
| **Cross-Deck Cascade Ripple Lookahead** | **Structurally correct, operationally unsafe** | Phase machine, short-deck skip (`deepCardIndex = 3`), cap, malformed-set guards all trace correctly. But: stale anchor (B1), reset clobbered across `await` (B2), unbounded depth (B4), dead `shallow` state (M5), fallback-branch semantics drift, and library-order instead of recency. |

### Minimum to flip to PASS

1. `setAllSets`: assign unconditionally (`?? null`) and reset on anchor change — normalise the comparison. → B1/M6
2. Add a generation token re-checked after every `await` in `startCrossDeckCascade`; bump it in `setCards`. → B2
3. Make the guard cover `setCards` + `setAllSets` too, or state explicitly that mini-games are meant to cascade; confirm the real `activeMode` values and drop `'due'` if it is a `studyScope`. → B3
4. Cap the cascade on a **total item budget**, not just deck count; restore the thermal rationale to `LESSONS.md`/ADR. → B4
5. Add the four missing tests, in this order: warm-cache positional urgency (M2) → App.jsx guard + `setAllSets` wiring → `slice(0,4)` cap + `currentIdx === -1` fallback → `medium`/`low` throttling tiers. → M2/M3
6. Regenerate `reports/opencode_tester_log.md` from this exact tree with raw output; the current artifact is internally inconsistent (§0).

### `LESSONS.md` candidates once fixed
- Prefetch scheduling must key urgency on **enqueue-delta**, never on input-array position — cached/in-flight items shift position.
- An `async` state machine that mutates shared indices across `await` must re-validate against a generation token, or a concurrent `setCards` reset silently strands it.
- A guard that blocks the old path but not the new one is **not** isolation — new paths inherit the requirement automatically.
- Never delete a comment that encodes a measurement (thermal duty cycle / °C); relocate it.

*Non-blocking, for the backlog:* `exampleUrgency` has no caller (delete it or test it), the `for…of` cleanup, and the double `extractWords` pass in the shallow builder.

---

## 🧪 Test Runner Raw Output

```text
> quizlet@1.0.0 test
> node --test tests/

✔ suggestWord: cùng từ (khác hoa/thường, thừa space) chỉ fetch 1 lần (1.952791ms)
✔ suggestWord: từ khác nhau vẫn fetch riêng, từ đã memo thì không fetch lại (0.087708ms)
✔ suggestWord: từ rỗng trả về null không fetch (0.04275ms)
✔ enrichWords: cùng bộ từ (khác hoa/thường) chỉ fetch 1 lần (0.118458ms)
✔ enrichWords: memo key gồm model và api key — đổi model/key là fetch lại (0.24875ms)
✔ suggestWord: memo key gồm api key — đổi key là fetch lại (0.084542ms)
✔ AudioEngine khởi tạo với giọng mặc định và cache LRU 60 phần tử (0.880042ms)
✔ AudioEngine.extractWords bóc tách đúng Clean Text và Example (1.5645ms)
✔ AudioEngine.extractWords loại bỏ thẻ rỗng và trùng lặp (0.438167ms)
✔ prefetchCardsNow gửi đúng request tới /api/tts/prefetch (1.216084ms)
✔ onCardChange trượt cửa sổ 10 từ và thoát trial mode sau 2 thẻ (1.457083ms)
✔ prewarm kích hoạt resume và tạo silent buffer khi có AudioContext (0.224792ms)
✔ play với text rỗng không gọi fetch (0.344ms)
✔ audioBufferCache giới hạn bởi maxCacheSize và không phình RAM (0.105ms)
✔ stop unblock pending playback promise sạch sẽ không bị treo (0.098125ms)
✔ play tự động resume AudioContext khi bị suspended (10.710291ms)
✔ visibilitychange tự động resume AudioContext khi visible hoặc xử lý trạng thái interrupted trên iOS (10.696ms)
AudioEngine: HTML5 play() blocked by autoplay policy: Error [NotAllowedError]: play() failed because the user didn't interact with the document first.
    at MockBlockedAudio.play (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:285:19)
    at file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1107:13
    at new Promise (<anonymous>)
    at AudioEngine.fallbackHTML5Play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1077:12)
    at AudioEngine._playInternal (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1032:17)
    at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:882:25)
    at TestContext.<anonymous> (file:///Users/nguyenthoai/opencode/test/frontend/tests/audioEngine.test.js:300:20)
    at Test.runInAsyncScope (node:async_hooks:226:14)
    at Test.run (node:internal/test_runner/test:1402:25)
    at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
✔ visibilitychange đánh dấu needsResumeOnUserGesture = true nếu resume() bị chặn khi không có user gesture (12.620167ms)
✔ play() xử lý mượt mà NotAllowedError do autoplay policy mà không quăng unhandled rejection (0.81825ms)
✔ play() xử lý an toàn khi AudioContext.resume() ném NotAllowedError (0.181084ms)
✔ AudioEngine.extractWords bóc tách được exampleText từ định nghĩa (definition) (1.447709ms)
✔ AudioEngine.extractWords giữ trọn vẹn câu ví dụ nhiều dòng không bị cắt cụt (0.130667ms)
✔ AudioEngine.extractWords với { headwordsOnly: true } chỉ trích xuất từ vựng, bỏ qua toàn bộ câu ví dụ (0.055833ms)
✔ AudioEngine.setCards dọn sạch hàng đợi prefetch của kokoroClient để tránh Zombie Queue (0.22625ms)
✔ Priority Queue: Cửa sổ 3 thẻ nạp TẤT CẢ 3 từ chính (headwords) trước, sau đó mới nạp 3 câu ví dụ (examples) (0.714ms)
✔ Decoupled per-word instant emit: Khi 1 từ sinh xong, lập tức giải mã AudioBuffer và đưa vào audioBufferCache/blobCache (1.129208ms)
✔ Preemption & In-flight Sharing: Bấm play từ đang nằm trong prefetch queue sẽ gỡ khỏi queue và ưu tiên gen trước (12.356041ms)
✔ prefetchRecentSets nạp đúng 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất (0.216ms)
✔ Mobile audio priming: primeMobileAudio kích hoạt silent pulse và resume AudioContext (0.075292ms)
✔ Kokoro TTS prefetch: ưu tiên 3 từ vựng trước, 3 câu ví dụ sau, và khi hoàn tất tự động nạp thẻ thứ 4 (0.219708ms)
✔ Cross-Deck Cascade Ripple: khi hoàn tất bộ hiện tại, nạp trước Top 3 từ và ví dụ của các bộ kế tiếp (Shallow Ripple), sau đó quét sâu từ thứ 4 (Deep Ripple) (0.503125ms)
Headword playback error: [TypeError: Failed to parse URL from /api/tts] {
  [cause]: TypeError: Invalid URL
      at new URL (node:internal/url:899:25)
      at new Request (node:internal/deps/undici/undici:13018:25)
      at fetch (node:internal/deps/undici/undici:13982:25)
      at fetch (node:internal/deps/undici/undici:18947:10)
      at fetch (node:internal/bootstrap/web/exposed-window-or-worker:85:12)
      at file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:975:32
      at AudioEngine._playInternal (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:1005:9)
      at AudioEngine.play (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioEngine.js:882:25)
      at playAudio (file:///Users/nguyenthoai/opencode/test/frontend/src/services/api.js:43:22)
      at AudioPlayerEngine.runCardSequence (file:///Users/nguyenthoai/opencode/test/frontend/src/services/audioPlayerEngine.js:259:15) {
    code: 'ERR_INVALID_URL',
    input: '/api/tts'
  }
}
(node:82234) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ audioPlayerEngine: getCardHeadword extracts headword accurately (2.095708ms)
✔ audioPlayerEngine: getCardHeadword safely falls back to getTargetSpellingWord or cleanTextForTTS when cleanWord is empty (1.38575ms)
✔ audioPlayerEngine: getCardExampleSentence extracts example from example field or newline (0.169167ms)
✔ audioPlayerEngine: calls audioEngine.prefetchCardsNow for next card in runCardSequence (16.338083ms)
✔ getState có đủ field trạng thái (1.014708ms)
✔ prefetchCardsNow với mảng rỗng / toàn null không gửi request prefetch (0.140708ms)
✔ prefetchCardsNow gửi đúng 1 request với words các thẻ chỉ định (1.325917ms)
✔ gọi 2 lần liên tiếp -> 2 request, không đụng đ.cards hay currentIndex (0.230167ms)
✔ prewarmAudio kích hoạt resume và silent buffer khi có AudioContext (1.699834ms)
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
✔ TDD: lần sync đầu gửi toàn bộ set qua /api/sync/delta, không xóa gì (4.770916ms)
✔ TDD: state không đổi -> KHÔNG gửi request thêm (0.158291ms)
✔ TDD: chỉ 1 set đổi -> payload chứa đúng set đó (0.153666ms)
✔ TDD: xóa 1 set -> payload mang deleted_set_ids, không gửi lại nội dung (0.121542ms)
✔ TDD: fetchUserData nạp snapshot -> sync kế tiếp với cùng data không gửi gì (0.248917ms)
✔ TDD: sync fail -> KHÔNG commit snapshot -> lần sau gửi lại đúng set dirty, ok:true mới commit (1.210792ms)
✔ TDD: payload lớn (> 5 sets) được chunk thành từng đợt 5 sets và không có keepalive vô điều kiện (0.793958ms)
✔ TDD: index.html KHÔNG còn trỏ tới Google Fonts origin ngoài (0.859125ms)
✔ TDD: index.css có @font-face Inter trỏ về /fonts/ local (0.931667ms)
✔ kokoroClient: defines curated voices and default voice (0.765375ms)
✔ kokoroClient: initial state is idle and handles subscriber (0.146375ms)
✔ kokoroClient: prefetchWords handles empty array gracefully without error (0.30275ms)
✔ kokoroClient: rateToKokoroSpeed converts percentage rate strings to numeric speed multipliers (0.390875ms)
✔ kokoroClient: has 1000ms thermal throttle delay by default and supports pausePrefetch / resumePrefetch (0.212167ms)
✔ kokoroClient: deduplicates in-flight synthesis requests for the same text and voice (23.180625ms)
✔ kokoroClient: user synthesis pauses prefetch queue and takes priority (96.729291ms)
(node:82238) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ kokoroClient: pausePrefetch stops prefetch execution and resumePrefetch restarts it (23.926708ms)
✔ kokoroClient: _buildCacheKey produces unified key independent of speed (0.1735ms)
✔ kokoroClient: clearPrefetchQueue empties the prefetch queue immediately (0.097791ms)
✔ kokoroClient: deleteModelCache unloads, resets status, clears confirmation and deletes matching caches (0.321708ms)
✔ kokoroClient: hasConfirmedModelDownload auto-migrates legacy confirmation keys from previous mobile versions (0.066083ms)
✔ kokoroClient: addDrainListener fires when prefetch queue becomes empty (0.048833ms)
✔ kokoroClient: urgency priority queue orders high > medium > low headwords > examples (0.096041ms)
✔ kokoroClient: adaptive throttling executes high urgency with 0ms delay (0.108792ms)
✔ kokoroClient: positional urgency ensures the first uncached word gets high urgency (0ms delay) (0.046291ms)
✔ kokoroWorker: mã nguồn hợp lệ không bị lỗi cú pháp (0.508666ms)
✔ kokoroWorker: kiểm tra mã nguồn có kiểm tra WebGPU và fallback WASM q4 (0.462417ms)
✔ kokoroWorker: xử lý an toàn các message type generate và ping/init (0.082291ms)
✔ localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty (0.318208ms)
✔ localAudioStorage: exports MAX_LOCAL_AUDIO_ITEMS as 3000 (0.125417ms)
✔ giữ đúng maxSize, loại key cũ nhất (0.336416ms)
✔ get làm mới thứ tự LRU (0.053083ms)
✔ set key trùng không đụng tới onEvict khi value y hệt (0.663791ms)
✔ set key trùng với value khác thì chỉ revoke value cũ (0.205125ms)
✔ onEvict nhận đúng value bị loại khi vượt maxSize (0.110375ms)
✔ delete / clear hoạt động (0.091083ms)
✔ App.jsx không còn backdoor auto-login ?test_admin=1 (0.552708ms)
✔ App.jsx không còn hardcode login admin bằng mật khẩu mặc định (0.1275ms)
✔ term có ví dụ ở dòng 2 -> tách headword và example (1.536041ms)
✔ term chỉ có headword -> đúng 1 phần tử (0.190666ms)
✔ card có trường example riêng -> lấy cả 2 (0.152792ms)
✔ example trùng lặp không bị đẩy 2 lần (0.144583ms)
✔ POS nhiều từ trong ngoặc vẫn parse được headword (0.806542ms)
✔ input rỗng hoặc thiếu term -> [] (0.043291ms)
✔ buildPrefetchWordsForCards flatten nhiều thẻ và bỏ phần tử rỗng (0.081625ms)
✔ cleanTextForTTS must strip unclosed parentheses, delimiter POS, and study symbols (0.052542ms)
✔ sub cũ khác VAPID key server -> huỷ sub cũ, đăng ký mới, lưu endpoint mới (1.708459ms)
✔ sub cũ cùng VAPID key -> giữ nguyên, không đăng ký lại (0.147208ms)
✔ sub cũ không có applicationServerKey -> coi như khác key, đăng ký lại (0.106667ms)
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
✔ 1. Successful save when quota is normal (0.879583ms)
✔ 2. isQuotaExceededError correctly detects all browser quota exceptions (0.2255ms)
✔ 3. Auto-purging auxiliary keys when QuotaExceededError is thrown, followed by successful save on retry (0.784666ms)
✔ 4. Graceful handling (no crash) and Toast dispatch when quota is completely full (0.946584ms)
✔ 5. safeSetItem handles edge cases (undefined localStorage, non-serializable objects) (4.736667ms)
✔ TDD: CACHE_NAME versioned theo query ?v= (1.832708ms)
✔ TDD: precache list đúng shell prod, KHÔNG chứa /src/* dev path (0.617208ms)
✔ TDD: activate xoá cache version cũ, giữ cache version hiện tại (0.331959ms)
✔ TDD: GET /api/* KHÔNG được respondWith (không cache, không can thiệp) (0.294375ms)
✔ TDD: navigation trả về network trước, chỉ fallback cache khi offline (0.332166ms)
✔ TDD: offline route CHƯA từng thăm fallback đúng entry /index.html (không phải cache rác) (0.660542ms)
✔ TDD: static asset đã precache trả từ cache, không chạm network (1.18ms)
✔ TDD: canonicalJson bất biến thứ tự key nhưng giữ thứ tự mảng (0.363084ms)
✔ TDD: snapshot từ server KHỚP snapshot local dù khác thứ tự key (0.125667ms)
✔ TDD: 1 set đổi -> chỉ set đó trong delta; set giữ nguyên không gửi (0.702541ms)
✔ TDD: xóa set -> nằm trong deleted_set_ids, không gửi lại nội dung (0.200125ms)
✔ TDD: snapshot rỗng (chưa đồng bộ lần nào) -> gửi hết, KHÔNG xóa gì (0.125583ms)
✔ TDD: folder dirty/deleted cũng được detect (0.114458ms)
✔ sync thứ 2 gửi khi sync thứ 1 còn in-flight phải tính deleted ids tại thời điểm gửi (3.468542ms)
(node:82249) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: cleanExampleForTTS preserves multi-line example sentences without dropping line 2 (0.666375ms)
✔ TDD: audioPlayerEngine separates headword and inline example correctly (0.372959ms)
✔ TDD: audioPlayerEngine preserves multi-line card.example in getCardExampleSentence (0.046125ms)
✔ TDD: inline term có POS tách đúng headword + câu ví dụ (0.064ms)
✔ TDD: term 2 từ KHÔNG có POS không bị split oan (New York, Good Morning phải là trọn vẹn) (0.110375ms)
✔ TDD: term nhiều dòng hoặc HTML break phân tách đúng từ và ví dụ (0.065167ms)
✔ TDD: cụm từ 2 từ kèm câu ví dụ viết liền không POS (Bug Image 1 & Image 2) (0.048583ms)
✔ viewport cho phép người dùng zoom (a11y) (0.4675ms)
✔ index.css có focus-visible ring cho các selector từng bị outline:none (0.449583ms)
✔ toast stack có aria-live để screen reader đọc lỗi (0.999334ms)
✔ auth.js exports fetchAdminLearningReport and getExportReportCsvUrl (1.054375ms)
✔ api.js exports syncStudyActivity (0.22275ms)
✔ App.jsx passes onSwitchToStudentView to AdminWorkspace (0.193167ms)
✔ AdminWorkspace.jsx renders onSwitchToStudentView button, reports tab, filter bar, leaderboard podium, and data table (0.40525ms)
✔ index.css includes responsive styling for reports tab and table scrolling (0.493583ms)
(node:82252) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ TDD: getPersonalAnalytics handles empty sets gracefully (1.330334ms)
✔ TDD: getPersonalAnalytics correctly classifies stages into mastered (>=3), learning (1-2), and new (0) (0.676667ms)
✔ BackgroundImportWidget: supports batch import with % progress bar and set notification info (0.6965ms)
✔ ImportModal: detects multiple Quizlet URLs and deduplicates by quizlet_id (0.312417ms)
✔ App.jsx: manages background batch import with deduplication and detailed failure reporting (0.272042ms)
✔ BackgroundImportWidget: renders failedSets breakdown if any sets fail during batch import (0.12775ms)
✔ commercial: 4 pre-recorded voice preview files exist and match KOKORO_VOICES IDs exactly (1.145875ms)
✔ commercial: rateToKokoroSpeed converts speed percentage accurately (0.237875ms)
✔ commercial: SettingsModal.jsx does not display Kokoro or ONNX in user-facing UI copy (0.317166ms)
✔ commercial: SettingsModal.jsx plays instant preview audio with speed, pitch and unmount cleanup (0.177333ms)
✔ commercial: kokoroWorker enforces Q4 for mobile and implements 3-minute idle RAM unload (0.140042ms)
✔ commercial: audioEngine restricts mobile local voice lookahead to 2 cards headwordsOnly (1.826833ms)
✔ vite.config.js configures COOP and COEP credentialless headers for dev and preview (0.90925ms)
✔ backend/main.py configures COOP and COEP response headers (0.832208ms)
✔ kokoroWorker.js configures numThreads based on hardwareConcurrency (0.204333ms)
✔ CreateSetModal source code includes draft saving and recovery mechanisms (1.695334ms)
✔ Draft content validator detects meaningful draft correctly (0.218125ms)
✔ CSS styles for draft recovery banner exist in index.css (0.452208ms)
✔ DEEP AUDIT [SRS SM-2]: Boundary conditions and floor limits (3.430875ms)
✔ DEEP AUDIT [Match Game]: Unorthodox inputs and anti-cheat checks (0.218416ms)
✔ DEEP AUDIT [Spelling Mode]: Complex terms, symbols, and token diffing (0.826125ms)
✔ DEEP AUDIT [Export & Folders]: Injection resistance and RFC 4180 compliance (0.590417ms)
✔ Header.jsx: uses custom accessible dropdown for study sets instead of native select (2.238917ms)
✔ Header.jsx: sets dropdown provides search filtering and quick actions (0.201708ms)
✔ App.jsx: batch import accumulates setsRef.current preventing stale closure deletion (0.161667ms)
✔ LibraryHome.jsx: folder set count strictly reflects valid available sets & App self-heals orphans (0.265416ms)
✔ buildWordMatcherRegex: exact and boundary tests (0.430417ms)
✔ buildWordMatcherRegex: handles verbs ending in e (explore -> exploring/explored) (0.220333ms)
✔ buildWordMatcherRegex: handles words ending in y (study -> studies/studied) (0.224625ms)
✔ buildWordMatcherRegex: invalid or single-char inputs return null (0.106583ms)
✔ findExistingExamples: finds matching sentence from mock sets (3.798125ms)
✔ findExistingExamples: deduplicates identical sentences across sets and limits top results (0.71125ms)
✔ TDD: Folder management functions create, assign, remove, and delete folders (2.487833ms)
✔ TDD: exportToAnkiTSV produces valid Anki tab-delimited format with rich HTML (0.235208ms)
✔ TDD: exportToCSV formats CSV with RFC 4180 quote escaping for commas and newlines (0.6195ms)
✔ TDD: exportToJSON and importFromJSON perform safe round-trip serialization and validation (0.632667ms)
✔ LibraryHome: source code provides All Sets view with count, search and delete confirmation (1.546875ms)
✔ App.jsx: handleDeleteSet asks confirmation before deleting any set (0.340666ms)
✔ Set deletion logic cleans up both sets and folders properly (0.651792ms)
✔ LibraryHome: provides rename button (Pencil) and inline form for study sets (0.207042ms)
✔ App.jsx: implements handleRenameSet and passes onRenameSet to LibraryHome (0.208541ms)
✔ Set rename logic updates target set title cleanly (0.120333ms)
✔ liquid-glass light surfaces use backdrop-filter blur+saturate (1.23025ms)
✔ dark-mode base tokens stay untouched (0.764625ms)
✔ Header.jsx has no hardcoded white text/bg on light surfaces (intentional glyph whites kept) (2.230708ms)
✔ Header and navigation components do not contain hardcoded dark colors or blue icons (1.316917ms)
✔ Header eliminates folder name redundancy and provides proper tooltips (0.191166ms)
✔ lần đầu chưa từng mở help -> false (0.308542ms)
✔ markHelpSeen() ghi localStorage và hasSeenHelp() trả true (0.093209ms)
✔ ImportModal.jsx: watches activeImportJob lifecycle and auto-closes on completion (0.97375ms)
✔ App.jsx: includes fallback auto-close safety for ImportModal (0.1515ms)
✔ parseImportText: dán 3 cột tab tách đúng Term, Definition, Example (0.396042ms)
✔ parseImportText: dán 2 cột chuẩn tab có example là chuỗi rỗng (0.068792ms)
✔ parseImportText: chế độ auto nhận diện tab và bóc tách 3 cột (0.33225ms)
✔ parseImportText: chế độ auto nhận diện dấu gạch ngang ( - ) 2 cột và 3 cột (0.10975ms)
✔ parseImportText: làm sạch dấu ngoặc kép thừa khi copy từ Excel/CSV (0.05225ms)
✔ parseImportText: xử lý nhiều dòng và bỏ qua dòng trống (0.057416ms)
✔ parseImportText: trả về mảng rỗng khi input rỗng (0.24175ms)
✔ landing: khong con claim chua kiem chung (gap 3 lan / 3 giay / 90%) (0.421583ms)
✔ landing: khong nhac tien bac (Mien phi / free / Plus / phi / gia / dat do) (0.200833ms)
✔ landing: da xoa banner pending-notice-banner (0.047917ms)
✔ landing: SpeechSynthesisUtterance khong còn là nguồn phát chính (0.065417ms)
✔ landing: co audio demo that + register that + link /app (0.075042ms)
✔ landing: tu de hieu, khong jargon (Azure / Spaced Repetition / Collocations / Tru cot) (0.088166ms)
✔ landing: chi quang cao bo tu co that (0.091083ms)
✔ landing: co hieu ung reveal + giam chuyen dong (0.043292ms)
✔ landing: chi giao dien sang, logo viet lien QuizFast (0.165458ms)
✔ landing: modal co dang nhap + ma moi, khong hoi nhu cau (0.235417ms)
✔ landing: co nen luoi 3D + meo bay (0.237167ms)
✔ LearnMode declares onOpenSettings in props destructuring to prevent ReferenceError (1.452792ms)
✔ Root main.jsx wraps App inside ErrorBoundary (0.434416ms)
✔ SettingsModal locks Azure voice to Sonia and removes voice selector dropdown (0.984333ms)
✔ storage.js enforces en-GB-SoniaNeural as default and migrates all old voice settings (0.238542ms)
✔ LearnMode does not contain hardcoded blue gradients in progress bar and respects flashcard rules (0.781083ms)
✔ Theme styles for LearnMode progress bar, status indicators, and mode badge exist in index.css (0.2515ms)
✔ TDD: generateMatchTiles produces 2x tiles with matching pairs and shuffled order (0.694542ms)
✔ TDD: paging covers full deck without overlap (0.647042ms)
✔ TDD: checkMatch correctly verifies matching term and definition (0.064625ms)
✔ TDD: formatTime converts milliseconds to readable seconds (0.055709ms)
✔ TDD: evaluateHighScore determines new personal records (0.056708ms)
✔ Mini games (Match, Spelling, Quiz) do not have invisible white text in light mode and support correct status colors (1.678333ms)
✔ Esc chỉ đóng guard trên cùng của stack (modal nest) (1.280917ms)
✔ scroll-lock đếm refcount — mở 2 modal nest chỉ lock 1 lần (0.076833ms)
✔ releaseScrollLock thừa không làm count âm (0.044084ms)
✔ modal CSS guards: overlay có overflow-y auto và margin auto trên dialog chống clip top (0.805958ms)
✔ LibraryHome.jsx cấu trúc semantic và quản lý thư mục chuẩn (0.2455ms)
✔ SettingsModal.jsx có cơ chế dọn dẹp âm thanh (stopAudio) khi đóng modal hoặc đổi giọng thử (0.956083ms)
✔ Modals do not have fallback dark navy background #0a092d or hardcoded #131435 (0.42475ms)
✔ không còn dialog native alert/confirm/prompt trong toàn bộ frontend/src (14.271834ms)
✔ onboarding modal: copy ngan gon, du 3 buoc, khong jargon (0.988792ms)
✔ pushNotification: co helper PWA + flag onboarding (0.119583ms)
✔ App: mo wizard 1 lan sau login (0.135042ms)
✔ Settings: copy muc thong bao da gon (0.091875ms)
✔ Settings: cong tac bat/tat, khong chu Web Push, chi hien tren dien thoai (0.269916ms)
✔ Header dropdown: khong tran man hinh mobile (0.243042ms)
✔ sw + payload: icon thong bao dung logo nen toi (0.069959ms)
✔ TDD: generateQuiz returns empty array for empty cards or invalid input (1.303083ms)
✔ TDD: generateQuiz produces specified number of questions (1.666334ms)
✔ TDD: generateQuiz multiple_choice produces 4 distinct options with 1 correct option (0.210834ms)
✔ TDD: generateQuiz fallback distractor safely when cards count < 4 (0.474625ms)
✔ TDD: generateQuiz true_false handles 50/50 swap logic (0.287209ms)
✔ TDD: generateQuiz fill_blank masks the target word in example sentence (1.341416ms)
✔ TDD: checkAnswer handles case insensitivity and whitespace for multiple_choice and fill_blank (0.223667ms)
✔ TDD: checkAnswer correctly parses true/false across boolean and string inputs (0.134791ms)
✔ TDD: generateQuiz pages without repeat when count exceeds deck size (0.307125ms)
✔ TDD: evaluateQuizResults grades accurately and assigns correct ranks (0.330334ms)
✔ TDD: distractor options carry cardId for meaning lookup (0.169208ms)
✔ TDD: true_false tracks displayedDefinition owner card (0.122459ms)
✔ TDD: explainWrongAnswer annotates wrong choice with owner meaning (0.154625ms)
✔ LearnMode.jsx: card-header-bar trên cả 2 mặt thẻ chỉ để sao, edit, phát âm và cờ (không bị trùng lặp nút Hoàn tác/Toàn màn hình) (0.508708ms)
✔ LearnMode.jsx & SettingsModal.jsx: Dải phím tắt đã được xóa khỏi LearnMode và chuyển vào SettingsModal mục Cẩm nang phím tắt (0.196916ms)
✔ SettingsModal.jsx: Thanh tiến trình % tải Kokoro và badge Đã sẵn sàng ngoại tuyến (0.398875ms)
✔ LearnMode.jsx: Nút Hoàn tác (RotateCcw) nằm ở quizlet-ctrl-left (bên trái nút Chưa thuộc) chống dính nút trên mobile (0.296625ms)
✔ index.css: CSS cho .srs-round-btn, .quizlet-control-bar, dark/light mode và responsive (0.570417ms)
✔ App.jsx & LearnMode.jsx: Khi chọn bộ từ trên điện thoại, tự động cuộn lên đầu trang (focus vào thẻ từ vựng) (0.55725ms)
✔ vite.config.js dùng base './' tương đối để phục vụ từ /home (0.496542ms)
✔ main.py có route GET / trả file landing (0.220208ms)
✔ main.py mount dist tại /home + fallback SPA về index.html (+ redirect /app cũ) (0.117416ms)
✔ main.py chặn URL file .html thô, redirect về / (0.084042ms)
(node:82279) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ Session Progress: Lưu và phục hồi tiến trình phiên học đúng setId (2.221416ms)
✔ Session Progress: Tiến trình ngày cũ khác hôm nay tự động bị xoá (0.112375ms)
✔ Session Progress: clearSessionProgress xoá sạch tiến trình của set chỉ định (0.095209ms)
✔ Session Progress: Xử lý an toàn khi setId không hợp lệ hoặc dữ liệu rỗng/null (0.067708ms)
✔ TDD: getTargetSpellingWord extracts clean headword without POS or example sentence (2.171375ms)
✔ TDD: getTargetSpellingWord LUÔN trùng parseCardTerm().cleanWord (khớp key prefetch) (0.308166ms)
✔ TDD: checkSpelling handles case insensitivity and trims whitespace (0.066125ms)
✔ TDD: diffSpelling accurately pinpoints correct, wrong, missing, and extra characters (0.110625ms)
✔ TDD: getHintMask reveals prefix letters while keeping remaining masked (0.058541ms)
✔ TDD: maskTargetWordInSentence masks root or inflected occurrence in example (0.183542ms)
✔ TDD: initCardSRS initializes default IPU SRS metadata (1.140917ms)
✔ TDD: isCardDue and getDueCards correctly identify due cards for IPU schedule (0.368791ms)
✔ TDD: IPU Schedule Progression - 1d -> 2d -> 4d -> 7d -> 14d -> 28d (0.861125ms)
✔ TDD: Non-punitive policy - "Chưa thuộc" NEVER demotes stage (0.122458ms)
✔ TDD: Rate-Guarding Lock - Prevents consecutive advancements on the same day (0.116917ms)
✔ TDD: getIPUIntervalPreview shows accurate next intervals on buttons (0.125834ms)
✔ TDD: getSRSStats computes breakdown of IPU deck states (0.155875ms)
✔ TDD: getSRSStats stage3PlusCount does not double-count stage >= 5 and getGlobalDueCards attaches originSetTitle (0.204792ms)
✔ LearnMode shows skeleton card when queue is empty but set still has cards (0.661041ms)
✔ LearnMode shows empty-set state with clear CTA when set has no cards (0.19575ms)
✔ TermsList shows friendly empty-state with clear-filter action on zero results (0.206167ms)
✔ TermsList and Autocomplete dropdown use semantic theme variables (1.945834ms)
✔ Light theme tokens match demo-quizfast-colors.md spec (0.7725ms)
✔ toast() thêm item và thông báo cho subscriber (0.384834ms)
✔ cùng key không hiển thị 2 lần trong lúc đang hiển thị (chống spam) (0.078875ms)
✔ dismissToast() xoá item và gọi unsubscribe đúng (0.052167ms)
✔ action được giữ nguyên trên item (0.599708ms)
✔ dedupe: cùng key đang hiển thị thì giữ cái cũ, không spam thêm (1.655042ms)
✔ giới hạn tối đa 4 toast hiển thị cùng lúc, cái cũ nhất tự dismiss (0.708125ms)
✔ duration error > success (success tự đóng nhanh hơn error) (0.505833ms)
✔ toast.js source giữ logic dedupe + giới hạn 4 + duration phân biệt (0.175708ms)
✔ ToastStack.jsx: role status/alert + aria-live + nút đóng aria-label tiếng Việt (0.154708ms)
(node:82287) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ translateExample: throws error on empty or whitespace string (0.490417ms)
✔ translateExample: calls /api/ai/translate-example and returns translated text (0.154625ms)
✔ translateExample: handles API error response properly (0.096208ms)
✔ lookupWiktionary: trả về null với từ rỗng hoặc khoảng trắng (0.393375ms)
✔ lookupWiktionary: làm sạch từ có POS trong ngoặc và lấy kết quả hợp lệ (0.683083ms)
✔ lookupWiktionary: từ không có ví dụ inline trên Wiktionary (mentor, riverside) vẫn trả về đầy đủ senses và definition (0.218375ms)
(node:82289) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ useStudySession: Khởi tạo session với danh sách thẻ hợp lệ (0.986917ms)
✔ useStudySession: flip() chuyển đổi qua lại trạng thái lật thẻ (0.095125ms)
✔ useStudySession: recordAnswer(true) tăng tiến độ và chuyển sang thẻ tiếp theo (0.278ms)
✔ useStudySession: recordAnswer(false) chèn lại thẻ sau 2-10 vị trí và không kết thúc cho đến khi thuộc (0.191458ms)
✔ useStudySession: Khôi phục session từ localStorage (0.540167ms)
✔ useStudySession: resetSession làm mới phiên học từ đầu (0.147042ms)
✔ useStudySession: Quản lý phiên học tự do vs Ôn hạn hôm nay (isDailyDueMode) (0.084208ms)
✔ useStudySession: Two-Flag Relearning (thẻ bấm Chưa thuộc phải bấm Thuộc 2 lần mới rời hàng đợi) & Hoàn tác (undoLastAnswer) (0.174125ms)
ℹ tests 288
ℹ suites 0
ℹ pass 288
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8066.321583
```
