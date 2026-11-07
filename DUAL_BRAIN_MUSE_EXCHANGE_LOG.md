# DUAL-BRAIN MUSE EXCHANGE LOG — QuizFast Mobile UI/UX, 60–120fps Performance, Logic Bug Audit & Public Landing Remake

- **Date:** 2026-11-06
- **Project:** QuizFast (`/Users/nguyenthoai/opencode/test`)
- **Branch:** `develop`
- **Muse Thread URL:** https://muse.ai/thread/0379f68d-392b-4dc4-8e81-dc386c420178
- **Participants:**
  - **Brain A (Antigravity — Lead Architect & Orchestrator):** Backed by 3 specialized subagents (`react-reviewer`, `performance-optimizer`, `code-explorer`).
  - **Brain B (Muse AI / Iggy — Red Team & Chaos Reviewer):** Independent Plan B author, Pre-Mortem risk challenger, and consensus verifier.
- **Final Verdict:** `STATUS: UNANIMOUS_CONSENSUS ✅` (Achieved after Round 2 for B1–B3, Round 3 for B4 Landing Remake, and Round 5 for P6 Code Review & D1–D3 Resolution)

---

## 4. Phase 4 — Round 4 & 5: P6 Fresh-Eyes Source Code Review & Resolution

### Round 4 — P6 Fresh-Eyes Review Feedback from Muse AI (Iggy):
- **Status:** `PASSED WITH DEFERRED NOTES`
- **Strengths Verified:** Ref-driven drag 0 re-render, rating lock 600ms, modal shortcut guard with IME, shared deck selector, storage coalescing + synchronous flush, landing page truth in advertising (no "0ms").
- **3 Critical Seams Caught by Fresh-Eyes (D1–D3):**
  1. **D1 (`useStudySession.js`):** Dependency `[sessionRef.current]` was a React anti-pattern (refs are non-reactive). Recommended subscribing on reactive keys `[currentSetId, currentScope, isFirstCardLoad]` with cleanup.
  2. **D2 (`App.jsx`):** `clearShareParam()` ran before checking if `fetchSharedSet` succeeded. Recommended only clearing URL parameter if set was found and loaded successfully.
  3. **D3 (`LearnMode.jsx`):** `occurrenceKey` based on `reviewedCount` could decrement on undo or stay same on skip. Recommended a monotonically increasing counter incrementing on rate, undo, and card change.

### Round 5 — Resolution & Final Sign-Off from Muse AI:
- **D1 Fixed:** `useStudySession.js` subscription effect switched to `[currentSetId, currentScope, isFirstCardLoad]` with cleanup `unsubscribe()`.
- **D2 Fixed:** `App.jsx` only executes `clearShareParam()` inside `if (existing)` and `if (found)`; error/not-found preserves URL query parameter for error diagnostics.
- **D3 Fixed:** `LearnMode.jsx` introduced `cardPresentationIdRef.current` (monotonically increasing sequence ID incremented on rate, undo, and card change), generating `occurrenceKey = \`${currentCard.id}:pres_${cardPresentationIdRef.current}\``.
- **Final Verdict from Iggy:**
  > `"STATUS: UNANIMOUS_CONSENSUS ✅ — P6 Review chính thức PASSED. D1 đóng (reactive keys + cleanup chuẩn), D2 đóng (clearShareParam chỉ chạy khi nạp thành công), D3 đóng (bộ đếm trình chiếu đơn điệu không bao giờ đi lùi). Master Plan v2 (B1–B4) + 3 fix D1–D3 đã đủ điều kiện trình Thoại duyệt."`


---

## 1. Phase 1 — Dual-Independent Initial Proposals (No Anchoring)

### 1.1 Brain A (Antigravity) Independent Proposal Summary (`.scratch/live/plan_a_antigravity.md`)
- **Pillar 1 — Logic & State Sync Fixes (7 verified bugs):**
  1. `App.jsx:341-373`: Sticky URL `?open_set=` / `?share_set=` loop in `useEffect([sets])` yanking user back to shared set on every card edit/rate.
  2. `useStudySession.js:594-601`: Stale `useEffect(..., [])` subscription when `sessionRef.current` is recreated on set/scope switch.
  3. `LearnMode.jsx:582-693` & `SRSFeedbackBar.jsx`: 220ms swipe animation race condition allowing concurrent button tap / keyboard rate (`ratingLockRef` needed).
  4. `LearnMode.jsx:738-801`: Global `keydown` listener leaking `Space`/`1`/`2`/`E` shortcuts behind open modals (`SettingsModal`, `ImportModal`, `QuickAddModal`).
  5. `useStudySession.js:424-441`: `syncWithCards` not updating `this.totalCards` on delete and ignoring `this.scope` (`starred`/`weak`) on add.
  6. `MatchMode.jsx:246-264`: Dead-end lockout when current set has `< 4` cards because the deck selector dropdown is hidden behind the early return.
  7. `LearnMode.jsx:394-397`: Autoplay audio staying silent when the last remaining card repeats with the same `currentCard.id`.
- **Pillar 2 — 60–120fps Mobile Smoothness (4 bottlenecks):**
  1. `LearnMode.jsx:658` & `Card3DContainer.jsx:45-63`: `setDragOffset(diffX)` on every `touchmove` pixel triggering 60–120 React re-renders/sec + stale `dragOffset` closure on fast flicks.
  2. `index.css:155-173, 1181-1184`: `backdrop-filter: blur(14px) saturate(160%)` on `[data-theme="light"] .card-face` + redundant nested `transform-style: preserve-3d`.
  3. `TermsList.jsx:928`: Unvirtualized `.term-card-row` list below active flashcard (`content-visibility: auto; contain-intrinsic-size: auto 84px`).
  4. `storage.js:792-850`: Synchronous `JSON.stringify(all)` + `localStorage.setItem` on every card flip/rate.
- **Pillar 3 — iOS Safari & Android UI/UX Ergonomics:**
  1. Prevent iOS Safari auto-zoom (`font-size: 16px` on mobile inputs/selects/textareas).
  2. `viewport-fit=cover` in `index.html`, `100dvh` modals, and fix `index.css:5143` overwriting `.modal-footer` `env(safe-area-inset-bottom)`.
  3. Restore `.mode-back-btn` (`← Thư viện`) on mobile (`index.css:4832`), enlarge touch targets to `>= 44×44px`, stop `touchstart` propagation on Star button, and declutter `QuizMode` mobile playing header.

### 1.2 Brain B (Muse AI / Iggy) Independent Proposal Summary (Thread Message #107)
- **Track 1 — Mobile Ergonomics:**
  - Single-thumb zone discipline on 375–430px viewports (`min-height: 48px`, `gap >= 8px` on `SRSFeedbackBar`).
  - Elimination of scroll-vs-swipe conflicts (`touch-action: pan-y` on card stage) and iOS edge swipe conflict (`24px` edge guard).
  - Keyboard-aware layout (`100dvh`) in `SpellingMode`, `QuizMode`, `QuickAddModal`, and `CreateSetModal` + `font-size: 16px` on all inputs.
  - Above-the-fold focus in `LibraryHome`: "Continue Studying" + decks first instead of burying decks under marketing showcases.
- **Track 2 — 60–120fps Frame-Budget Engineering:**
  - Ref-driven gesture pipeline (`dragOffsetRef` + direct DOM `style.transform`) with zero React state updates during `touchmove`.
  - 3D flip compositor isolation: strip `backdrop-filter` and dynamic shadows during `preserve-3d` flips.
  - Non-blocking storage persistence with `visibilitychange` / `pagehide` synchronous flush.
- **Track 3 — State Machine & Logic Integrity:**
  - Explicit transition lock (`IDLE -> FLIPPING -> SWIPING -> COMMITTING -> ADVANCING`) so double-taps cannot skip two cards.
  - Deck/mode switch teardown cancelling pending timers and audio TTS.
  - Idempotent URL boot (`handledShareParamRef`) so `?open_set=` only runs once.

---

## 2. Phase 2 — Round 2 Cross-Critique & Pre-Mortem Synthesis

### Key Refinements Adopted in Round 2 (`STATUS: UNANIMOUS_CONSENSUS ✅`):
1. **Pre-Mortem P1 (`ratingLockRef` Deadlock Guard):** Always release `ratingLockRef.current = false` inside `try ... finally` AND arm a 600ms safety fallback timer cleared on card change or unmount.
2. **Pre-Mortem P2 (Non-Blocking `saveSessionProgress` vs F5 Reload Race):** Maintain an in-memory map for instant synchronous reads while coalescing disk writes (150ms) and registering `visibilitychange` (`hidden`) + `pagehide` listeners to flush synchronously before tab close/reload.
3. **Pre-Mortem P3 (`content-visibility: auto` Scroll Jump Guard):** Apply `content-visibility: auto; contain-intrinsic-size: auto 84px;` to `.term-card-row`, and disable it (`content-visibility: visible`) when a search/filter query is active in `TermsList`.
4. **Architectural Dryness:** Extract a single `matchesStudyScope(card, scope, todayStr)` helper in `useStudySession.js` and a single shared `LobbyDeckSelector.jsx` component used by both `MatchMode` and `SpellingMode`.

---

## 3. Phase 3 — Round 3 Scope Update (Commit `6d42bd7` + Public Main Landing Page Remake `Phase B4`)

### Prompt Sent to Muse AI:
- Verified user's new commit `6d42bd7` (`feat(ui): remake landing decks section with 4 study modes showcase and clean study workspace`), which removed `<QuizFastHeroStage />` and `<QuizFastModeShowcase />` from `LibraryHome.jsx`.
- Proposed **Phase B4**:
  1. Place the **Animated Study Video Stage** (Stageshow cursor walkthrough: cursor clicks speaker -> soundwaves -> clicks card to flip 3D 180deg -> clicks `✓ Đã thuộc (+1 ngày)` -> streak rolls `7 → 8` -> slides to next card, with interactive click-to-flip & real audio preview) right into the Hero section of `frontend/public/landing-quizfast-public.html` (served at `/`).
  2. Remake `frontend/public/landing-quizfast-public.html` with accurate, current QuizFast product features and mobile-first 60–120fps polish (`viewport-fit=cover`, `16px` auth modal inputs, 0 horizontal overflow at 375px/390px).

### Muse AI (Iggy) Round 3 Verdict (`STATUS: UNANIMOUS_CONSENSUS ✅`):
> "Xác nhận từ Iggy — `STATUS: UNANIMOUS_CONSENSUS ✅` cho Phase B4, kèm 1 binding note và 3 rủi ro bổ sung:
> - **Về `6d42bd7`:** Đồng ý 0 xung đột — nó đã làm xong nửa `/home` của B5 (gỡ `HeroStage` + `ModeShowcase` khỏi `LibraryHome`). Phần B5 còn lại (gom action bar, thứ tự nội dung) giữ nguyên; luật showcase theo trạng thái giờ áp sang landing: trang public là đất của guest nên showcase về đúng nhà.
> - **Binding note — câu chữ capability:** KHÔNG ghi `"TTS 0ms"` lên landing. 0ms là không thể về vật lý, và dự án vừa trả giá vì claim không kiểm chứng được (vụ Oxford 3000). Viết **"Phát âm AI ngay trên máy, chạy offline, gần như tức thì"** — mạnh mà vẫn đúng sự thật.
> - **Pre-mortem bổ sung (P4–P6):**
>   1. **P4:** Audio preview chỉ phát sau cử chỉ user (nút play/loa) — autoplay có tiếng bị mọi trình duyệt chặn; animation mô phỏng chạy không tiếng thì được.
>   2. **P5:** Dừng mô phỏng khi cuộn khuất (`IntersectionObserver`) hoặc khi tab ẩn (`visibilitychange`) và chỉ dùng `transform`/`opacity` — cấm animation chạm layout, nếu không trang public sẽ lag cuộn trên máy yếu.
>   3. **P6:** Hero Stage phải init sau first paint (`requestIdleCallback` / `requestAnimationFrame`) để không đánh cắp LCP của landing; landing giữ thuần HTML tĩnh, không kéo React bundle vào `/`."


---

## 4. Phase 4 — Crash Guard, Emergency Recovery & Defense-in-Depth (Post-Deploy Production Incident)

### 4.1 Bối Cảnh Sự Cố & Triệu Chứng
- **Hiện tượng**: User đăng nhập vào chế độ Chính tả (`SpellingMode`), sau đó bấm tab "Flashcard" trong thanh điều hướng `ModeNavigation`. Ngay lập tức màn hình bị crash sập về ErrorBoundary trắng với thông báo: *"Đã xảy ra lỗi giao diện (có thể do bản cập nhật vừa được tải). Vui lòng tải lại trang để tiếp tục."*
- **Điểm nghẽn nghiêm trọng**: Bấm F5 hoặc bấm nút "Tải lại trang" không giải quyết được (bị kẹt vĩnh viễn trong vòng lặp reload), không có nút Đăng xuất (Logout) hay nút Khôi phục an toàn.

### 4.2 Tiến Trình Đề Xuất Độc Lập & Tranh Luận (Rounds 1–3)
- **Round 1 (Dual-Independent Initial Proposals)**:
  - **Antigravity (Plan A)**: Đề xuất hệ thống cứu hộ trong ErrorBoundary (nút Logout, Reset safe mode, copy mã lỗi), bọc `StudyModeErrorBoundary` riêng quanh vùng học để bảo vệ Header/Navigation, và vá lỗi dereference `currentCard.id` trong `Card3DContainer.jsx` & `TermsList.jsx`.
  - **Muse AI (Plan B - Red Team)**: Độc lập đề xuất hệ thống phòng vệ 4 tầng: Tầng -1 Boot Watchdog ngoài React, Tầng 0 Crash Guard chống lặp vô hạn bằng cờ `qf_safe_mode=1`, Tầng 1 Granular Boundaries tách biệt, Tầng 2 Fallback UI 3 nút độc lập. Vạch trần 5 giả thuyết gốc rễ (RC1-RC5), yêu cầu cơ chế Two-Phase Commit khi chuyển mode và namespacing session progress.
- **Round 2 (Cross-Examination & Binding Amendments)**:
  - Antigravity hợp nhất Plan A & Plan B.
  - Muse AI phản biện gắt gao và đưa ra **7 Binding Amendments (B1–B7)**:
    1. **B1**: Safe Mode phải là Library-only, tuyệt đối không mount bất kỳ study mode nào.
    2. **B2**: Two-Phase Commit phải có `modeSwitchGenerationRef` chống race condition khi user click chuyển tab nhanh; fallback reset cả RAM state của `App.jsx`.
    3. **B3**: EmptyState tường minh cho scope 'due' rỗng ("Không có từ nào đến hạn hôm nay 🎉" + CTA "Ôn tập toàn bộ thẻ"), không tự ý đổi mode hay đổ toàn bộ thẻ phá vỡ chu kỳ SRS.
    4. **B4**: Sanitize 2 tuyến (Tuyến 1 tại biên nạp dữ liệu `filter(c => c && c.id)` + Tuyến 2 tại consumer).
    5. **B5**: Hard reload dùng chuẩn Promise `caches.keys().then(keys => Promise.all(...))` và await hoàn tất mới reload; flag chống loop theo `build_version` + 60s cooldown.
    6. **B6**: Watchdog không dùng timeout cố định gây báo động giả do mạng chậm, chỉ kích hoạt khi có `window.onerror` từ bundle nội bộ trước `window.__QF_BOOTED__`.
    7. **B7**: Crash Guard đếm theo fingerprint `(tên lỗi + mode + setId)` tại StudyModeErrorBoundary/Root; cả 3 nút thoát đều dọn counter khi khôi phục thành công.
- **Round 3 (Consensus Confirmation)**:
  - Antigravity tiếp thu 100% 7 điểm B1–B7.
  - Muse AI chính thức cấp: **`STATUS: UNANIMOUS_CONSENSUS ✅`**.


---

## 5. Phase 5 — Verification of Iggy's 12-Item Brief (2026-11-07), Codebase Audit at HEAD `ca925e0`, Counter-Analyses & Master Implementation Plan

- **Date:** 2026-11-07
- **Source:** `/Users/nguyenthoai/opencode/test/IGGY-BRIEF-2026-11-07.md`
- **Audit Target:** HEAD commit `ca925e0e84fbc26a02d97e6ac12c2137465bcf4a`
- **Lead Architect:** Brain A (Antigravity)
- **Reviewer:** Brain B (Muse AI / Iggy)

### 5.1 Verification Matrix: Reality vs. Iggy's Verdict

| Item | Iggy's Assessment | Codebase Audit (at `ca925e0`) | Verdict & Seam Analysis |
| :--- | :--- | :--- | :--- |
| **B1** | `dragOffset` state dead (always 0); DOM drag lacks `rotateY(180deg)` on flipped card; `Card3DContainer` React transform never runs. | `LearnMode.jsx:185`: `setDragOffset` declared but 0 call sites. Native `touchmove` sets inline `translateX + rotate` without checking `isFlipped`. `Card3DContainer.jsx:55`: `dragOffset !== 0` dead condition. | **100% VERIFIED**. Flipped cards snap to front face during drag. Unify on ref-based direct DOM manipulation preserving `rotateY(180deg)`. |
| **B2** | Autoplay silent when last card repeats because `cardPresentationIdRef.current` is not in effect deps; `handleSpeak` is stable (`deps []`). | `LearnMode.jsx:403-424`: deps array is `[currentCard?.id, isFlipped, autoPlay, isDefinitionFirst, parsedFront?.cleanWord, currentCard?.term, handleSpeak]`. When last card repeats and rated from front face, 0 deps change. | **100% VERIFIED**. Monotonically increasing presentation counter must be reactive state to force effect execution. |
| **B3** | Mock metric `⏱ 12.4s • Đã ghép hoàn tất 6/6` still present under sample deck on landing. | `frontend/public/landing-quizfast-public.html:1598`: `<div style="...">⏱ 12.4s • Đã ghép hoàn tất 6/6</div>`. | **100% VERIFIED**. Fabricated metric remnant from old mockup. Needs replacement with authentic copy. |
| **B4** | Crash Guard 4 seams: (1) `__APP_VERSION__` undefined; (2) `recordCrashAndCheckSafeMode` drops `setId`; (3) `boundaryKey=1` freezes key; (4) `sanitizeSetsData` non-array returns `hasModifications: false`. | (1) `vite.config.js` only defines `__BUILD_ID__`, not `__APP_VERSION__`.<br>(2) `ErrorBoundary.jsx:90` passes 3 args, `crashRecovery.js:17` only accepts 2.<br>(3) `StudyModeErrorBoundary.jsx:11` `key={boundaryKey \|\| ...}` evaluates to `1` forever once set.<br>(4) `storage.js:293` returns `{ sanitized: [], hasModifications: false }`. | **100% VERIFIED** on all 4 seams. |
| **B5** | Dead code: `QuizFastHeroStage.jsx` + `hasSeenHeroIntro`/`markHeroIntroSeen` unimported. `HelpModal` bento tiles pass `onSelectMode={onClose}`. | `QuizFastHeroStage.jsx` has 0 imports in `src/`. `HelpModal.jsx:33` passes `onSelectMode={onClose}` because `App.jsx:2360` does not pass `onSelectMode` to `HelpModal`. | **100% VERIFIED**. Clicking showcase tiles closes modal without switching study mode. |
| **B6** | HelpModal "💡 Mẹo nhanh" rendered below the fold on initial open despite commit 3288204. | `HelpModal.jsx:95-103`: "Mẹo nhanh" is the 5th section out of 5 stacked vertically (~770px total dialog height). On standard mobile (375-430px) and laptop viewports, it is strictly below the scroll fold. | **100% VERIFIED**. High-value shortcuts hidden behind scroll. |
| **B7** | Two-Flag pill "Đã thuộc 1/2" appears on 2nd return instead of 1st return. Suspected 1-turn state lag. | `useStudySession.js:237-314`: Upon 1st failure, card has `masteryFlags = 0/2`. On 1st return, user hasn't pressed "Thuộc" yet, so showing "Đã thuộc 1/2" would be **factually false**. After 1st "Thuộc", flags become 1, and on 2nd return it correctly shows 1/2. | **DEBATE / COUNTER-ANALYSIS**: Logic is mathematically sound. UX flaw is that 0/2 state has NO pill, creating the illusion of a missed turn. |
| **B8** | Prefetch Phase 3 queues all remaining cards (hours long); frozen items resumption has 0 asserting tests. | `audioEngine.js:936-965`: Phase 3 queues all remaining cards with 10000ms delay. `audioEngine.test.js` tests Phase 2/3 ordering but has 0 assertions on `_frozenPrefetchItems` restoration. | **100% VERIFIED**. Queue bloat and unverified frozen item restoration. |
| **B9** | ETag 304 branch returns early, bypassing merge/upload of `localOnlySets`. | `App.jsx:575`: `if (cloudData?.unchanged) return;` runs after `processOfflineSyncQueue()`. If a set was created outside queue or queue was flushed, local sets are not merged into cloud. | **100% VERIFIED**. Mitigated by startup queue processing, but architectural seam remains. |
| **B10** | Auth modal missing from shortcut blocker; backend `DEMO_FOLDER_NAME` is still "Thư mục Demo". | Fact 1: `backend/routes/sync_routes.py:53` is ALREADY `DEMO_FOLDER_NAME = "Thư mục Mẫu"` (updated Nov 5).<br>Fact 2: `AuthModal` in SPA was intentionally removed from `App.jsx` (auth redirects to `/?auth=login`), verified by `test_home_auth_guard.test.js`. | **DEBATE / REBUTTAL**: Backend constant is already synchronized. SPA AuthModal is obsolete/dead code, protected by DOM dialog checks. |
| **B11** | Batch Fill 28 terms live test unverified. | `backend/data/quizfast.db` contains deck `BT18` with exactly 28 cards (`c-1789037365856-1..29`). `batchExampleRunner.js` configured with `MAX_ITEMS_PER_REQUEST = 50`. | **VERIFIED READY FOR TEST**. 28 terms <= 50 fits in exactly 1 request. |
| **B12** | Test deck "Iggy PR9 verify" has incomplete examples: `apple`, `cat` (empty) and `book` ("old book"). | Missing examples cause app to flag "Thiếu 2 ví dụ". | **VERIFIED**. Needs full, natural English sentences. |

---

### 5.2 Key Counter-Analyses & Dual-Brain Debate Points with Muse (Iggy)

#### 1. Debate on B7 (Two-Flag Relearning Pill Timing):
- **Iggy's Hypothesis:** `masteryFlags` or `forgottenIds` update is delayed by 1 presentation cycle.
- **Antigravity's Counter-Analysis & Code Proof:**
  - Let Card X be failed at $T_0$. Card X is pushed to queue with `masteryFlags = 0`.
  - At $T_1$ (1st return), Card X appears. It has achieved **0 successes out of 2**. Showing a badge saying *"Đã thuộc 1/2"* would be incorrect and dishonest to the learner.
  - At $T_1$, learner presses "Thuộc". `masteryFlags` increments from 0 to 1. Card X is re-inserted into the queue.
  - At $T_2$ (2nd return), Card X appears. It now has `masteryFlags = 1`. The pill *"Đã thuộc 1/2 — thuộc thêm 1 lần nữa để hoàn thành"* displays.
  - **The Real UX Problem:** At $T_1$ (0/2), the card looks like an ordinary first-time card because no badge appears. The user expects the system to acknowledge: *"This card is currently in relearning mode"*.
  - **Proposed Solution:** Render a Stage 0 badge on 1st return:
    - When `masteryFlags === 0 && forgottenIds.has(id)`: Show badge `🔄 Cần ôn lại (0/2) — cần thuộc 2 lần liên tiếp`.
    - When `masteryFlags === 1 && forgottenIds.has(id)`: Show badge `✨ Đã thuộc 1/2 — thuộc thêm 1 lần nữa để hoàn thành`.
    This resolves the mental model gap permanently.

#### 2. Debate on B10 (Auth Modal Shortcuts & `DEMO_FOLDER_NAME`):
- **Iggy's Note:** Auth modal is not in shortcut state array; backend constant is still "Thư mục Demo".
- **Antigravity's Audit:**
  - `backend/routes/sync_routes.py:53`: `DEMO_FOLDER_NAME = "Thư mục Mẫu"` has been live since commit `e844884` (Nov 5). Backend and frontend are already in 100% string parity.
  - `App.jsx`: `AuthModal` was removed from the SPA root tree in `test_home_auth_guard.test.js` because authentication is delegated to `/` landing page (`/?auth=login`).
  - Therefore, `isAuthModalOpen` state does not exist in `App.jsx`. The global shortcut guard relies on `document.querySelector('.modal-backdrop, .modal-dialog, [role="dialog"], .raised-dialog')` which correctly prevents shortcut interception when any modal/dialog is mounted.

---

### 5.3 Master Implementation Plan (Prioritized Roadmap)

```mermaid
flowchart TD
    subgraph Tier 1: Core Touch & Audio Fixes
        B1["B1: Ref-based Drag with rotateY(180deg) preservation & Dead Props Cleanup"]
        B2["B2: Reactive cardPresentationId for Autoplay Repeat Loop"]
    end

    subgraph Tier 2: Crash Guard & Navigation Integrity
        B4["B4: Fix 4 Crash Guard Seams (__APP_VERSION__, setId, boundaryKey, sanitizeSetsData)"]
        B5["B5: Connect HelpModal Bento to onSelectMode & Archive Dead Hero Code"]
        B6["B6: Reorder HelpModal - Move Quick Tips above the fold"]
    end

    subgraph Tier 3: UX & Sync Hardening
        B7["B7: Two-Flag Badges: Add 0/2 Relearning Badge to complement 1/2"]
        B9["B9: ETag 304 Guard: Check localOnlySets before early return"]
        B3["B3: Remove Mock Metrics from Landing Page"]
    end

    subgraph Tier 4: Engine Boundaries & Content
        B8["B8: AudioEngine Phase 3 Test & Queue Cap"]
        B11["B11: Batch Fill 28 Live Test Execution"]
        B12["B12: Complete Example Sentences for apple, cat, book"]
    end

    Tier 1 --> Tier 2
    Tier 2 --> Tier 3
    Tier 3 --> Tier 4
```

#### Detailed Execution Steps:
1. **Tier 1 — Core Study Interaction (B1 + B2):**
   - **B1 (`LearnMode.jsx`, `Card3DContainer.jsx`):**
     - Track `isFlippedRef.current = isFlipped`.
     - In native `touchmove`, apply `transform = `${isFlippedRef.current ? 'rotateY(180deg) ' : ''}translateX(${diffX}px) rotate(${diffX * 0.08}deg)``.
     - Remove unused `dragOffset` state in `LearnMode.jsx` and dead props/inline styles in `Card3DContainer.jsx`.
   - **B2 (`LearnMode.jsx`):**
     - Add `const [cardPresentationId, setCardPresentationId] = useState(0)`.
     - Increment `setCardPresentationId(c => c + 1)` in `attemptRate`, undo handler, and on card changes.
     - Add `cardPresentationId` to autoplay `useEffect` dependencies.

2. **Tier 2 — Crash Guard & HelpModal Integrity (B4, B5, B6):**
   - **B4:**
     - `frontend/vite.config.js`: Define `__APP_VERSION__: JSON.stringify(process.env.npm_package_version || '3.0.0')`.
     - `frontend/src/services/crashRecovery.js`: Update `recordCrashAndCheckSafeMode(error, scope = 'root', setId = null)` to include `setId` in fingerprint.
     - `frontend/src/components/StudyModeErrorBoundary.jsx`: Set `key={`${boundaryKey || 0}-${activeSetId || 'none'}-${activeMode || 'learn'}`}`.
     - `frontend/src/services/storage.js`: In `sanitizeSetsData`, if `!Array.isArray(sets)`, set `hasModifications: sets != null`.
   - **B5 & B6:**
     - `frontend/src/App.jsx`: Pass `onSelectMode={(mode) => { handleSelectMode(mode); handleCloseHelp(); }}` to `<HelpModal />`.
     - `frontend/src/components/HelpModal.jsx`: Move `"💡 Mẹo nhanh"` section directly below `"Các chế độ học"` showcase so it renders above the fold.

3. **Tier 3 — Relearning UX, Sync & Public Landing (B7, B9, B3):**
   - **B7:** Add `isRelearnStageZero` badge when `masteryFlags === 0 && forgottenIds.has(currentCard.id)`.
   - **B9:** In `App.jsx:575`, only return on `cloudData?.unchanged` if `localOnlySets.length === 0`.
   - **B3:** In `frontend/public/landing-quizfast-public.html:1598`, replace `⏱ 12.4s • Đã ghép hoàn tất 6/6` with `Ghép nhanh từ vựng và định nghĩa để tôi luyện phản xạ tức thì`.

4. **Tier 4 — Engine Verification & Content (B8, B11, B12):**
   - **B8:** Add test in `frontend/tests/audioEngine.test.js` validating `_frozenPrefetchItems` resumption when Phase 3 runs, and cap Phase 3 queue depth.
   - **B11:** Validate runner on 28-card deck `BT18`.
   - **B12:** Update test set entries with full sentences:
     - `apple`: *"She ate a crisp red apple for breakfast."*
     - `cat`: *"The cat slept peacefully in the warm sunlight."*
     - `book`: *"She spent the rainy afternoon reading an old book."*
