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
