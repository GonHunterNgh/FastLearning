# 🛡️ OpenCode QA Tester Audit Log

- **Thời gian**: `2026-10-17 22:32:11`
- **Model**: `opencode/deepseek-v4.1-flash-free`
- **Status**: `PASSED`
- **Acceptance Criteria**: 1. Loại bỏ User.role != admin ở cả main.py và push_routes.py. 2. Đồng bộ due semantics: thẻ thiếu srs/dueDate coi như đến hạn hôm nay. 3. Đồng bộ push subscription khi đổi giờ nhắc học và khi login. 4. Worker căn nhịp theo phút kế tiếp chống trôi giây và log exception per user. 5. Xử lý payload khi due == 0 nhưng studied_today > 0. 6. Không có lỗi syntax/runtime và tests 100% pass.
- **Test Command**: `./backend/venv/bin/pytest backend/tests/test_reminder_due.py backend/tests/test_reminder_worker.py backend/tests/test_push_worker_nonblocking.py backend/tests/test_push_daypart.py backend/tests/test_push_routes.py -q && npm run build --prefix frontend`

---

## 🧠 Phản biện & Đánh giá từ OpenCode

# QA Red‑Team Review — Due‑Reminder / Push Sync Changes

Scope note: analysis is from the supplied diff + file context only. I did **not** run the tests, so "tests 100% pass" is *unverified by me* — I state what the tests must cover and where coverage is missing/at risk.

---

## 1. Boundary & edge cases

### ✅ Correctly handled by the new logic

**`is_card_due()` (criterion 2)**
| Input | Result | Notes |
|---|---|---|
| `srs = None` | due | explicit `not srs` branch |
| `srs = {}` (empty dict) | due | `not srs` is truthy |
| `srs = []`, `"x"`, other non‑dict | due | `isinstance` guard → `True` |
| `srs` dict, `dueDate` missing / `None` / `""` / `0` | due | `not due` branch |
| `dueDate == today` | due **and** counted `fresh_due_today` | matches prior fresh‑count semantics |
| `dueDate < today` (overdue) | due, not fresh | lexicographic ISO compare is safe |
| `dueDate > today` | not due | |
| `dueDate = "2026‑10‑17T…+07:00"` | due | `[:10]` truncation handles ISO datetime |

**Payload branching (criterion 5)** — `studied` is now computed *before* the early returns, and the four combinations are covered: `due>0/studied=0` (nudge), `due>0/studied>0` (progress), `due==0/studied>0` (🎉 completion), `due==0/studied==0` (`None` + info log). The old unconditional `if due<=0: return None` regression is gone.

**Worker (criterion 4)** — recomputing `now` from wall clock each loop and sleeping to `:00` of the next minute is a correct anti‑drift pattern; `last_minute` prevents same‑minute double‑fire; `CancelledError → break` shuts down cleanly; generic `except → logger.exception + sleep(5)` prevents hot‑loop on failure. Per‑user `try/except → db.rollback() → logger.exception(...user id...)` satisfies "log exception per user."

**`main.py` import** — adding `from datetime import datetime, timezone, timedelta` fixes a **latent `NameError`**: `_due_reminder_tick_sync` / `periodic_due_reminders_worker` use `datetime.now(timezone(timedelta(hours=7)))` with no local import. This is the most important correctness fix in the diff.

### ⚠️ Edge cases needing attention

1. **Malformed `dueDate` string is silently treated as NOT due.** `str("abc")[:10] <= "2026-10-17"` → `"abc" > "2026-…"` → `False`. A corrupt/garbage date makes a card invisible to the reminder. (Low‑med; guard with a format parse or reject non‑ISO.)
2. **Non‑string `dueDate` (int/list)** goes through `str()` — e.g. a list would stringify bizarrely. Low risk (JSON normally yields str), but unguarded.
3. **Exact‑minute matching has no catch‑up.** `select_reminder_candidates(db, now_time_str)` uses `User.reminder_time == hhmm`. If the event loop stalls ~60s across a user's reminder minute, **that user is skipped for the whole day** (no backfill). A tolerance window (e.g. reminder within last N minutes + `last_reminder_sent_date != today`) would harden this.
4. **`int(studied_today_extra or 0)` can raise** on a non‑numeric value (only reachable if the caller passes garbage; worker passes ints). Low.
5. **`studied_today_count` may be inflated by the activity log** (`studied_today_extra`) beyond what the user sees in their decks, so the "Bạn đã hoàn thành **N** từ" count can disagree with the app. Also, a user with **zero sets but an activity‑log row** can receive the completion push.
6. **Post‑`commit()`/`rollback()` object expiry**: with default `expire_on_commit=True`, committing per user expires ORM instances → attribute access on the next user's subs triggers refresh SELECTs (minor N+1 in error paths). Not a correctness bug.
7. **`main.py`** — the only `role != "admin"` there is in `seed_admin_user` (role *assignment*, correct to keep). Ensure criterion 1 was not meant to touch it.
8. **Dead code (pre‑existing, out of diff):** in `send_due_reminders`, `CUTE_TITLES`, `CUTE_BODIES`, `random`, `daypart` are unused since the payload is built by `build_daily_due_notification_payload`. Not a regression, flag for cleanup.

---

## 2. Acceptance‑criteria verdict

| # | Criterion | Verdict | Evidence / concern |
|---|---|---|---|
| 1 | Remove `User.role != admin` in main.py + push_routes.py | **⚠️ NOT DEMONSTRATED** | The provided diff contains **no** removal hunk. Full `push_routes.py` shows `select_reminder_candidates` has no role filter (good), **but `send_broadcast_reminder` still runs `query.filter(User.role != "admin")`** — a residual admin‑exclusion. Note the distinction: the `if current_user.role != "admin": raise 403` checks in `broadcast_notification`/`send_due_reminders` are *authorization* and **must stay**; only *recipient* filters are in scope. Clarify intent; as written, criterion 1 is not satisfied by this diff. |
| 2 | Missing srs/dueDate ⇒ due today | **✅ PASS (backend)** | `is_card_due` + guarded `srs` handling. **But** parity with frontend `srsEngine.isCardDue` is **not in the diff** — if it doesn't also treat missing srs as due, the greeting modal's due count diverges from the push. Must verify `frontend/src/services/srsEngine.js`. |
| 3 | Sync push sub on reminder‑time change & login | **✅ PASS (code)** | `SettingsModal.handleReminderTimeChange` and `App.handleLoginSuccess` both call `ensurePushSubscription(...)` gated on `permission === 'granted'`; errors `.catch`‑ed. **⚠️ No behavioral test** — only `npm run build` (syntax only). |
| 4 | Minute‑aligned worker, no drift, per‑user exception log | **✅ PASS** | Alignment + `last_minute` dedup + `CancelledError` break + per‑user `rollback`/`logger.exception`. See edge #3 (no catch‑up). |
| 5 | Payload when `due==0 && studied>0` | **✅ PASS** | Completion payload returns before the `None` branch; `studied` computed first. |
| 6 | No syntax/runtime errors; tests pass | **⚠️ UNVERIFIED / RISK** | `main.py` import fixes a real runtime bug (good). But: (a) I can't confirm the suite is green; (b) existing tests that asserted "missing srs ⇒ not due" or "empty ⇒ always None" or "admins excluded from candidates" **would now fail** and must have been updated; (c) criterion 3 has no test; (d) `is_card_due` malformed‑date path is untested. |

### Test‑coverage gaps to close
- No assertion that `select_reminder_candidates` **includes** an admin user (criterion 1).
- No assertion that the worker fires at the **minute boundary** and **does not double‑fire** (may be in `test_reminder_worker.py` — confirm).
- No frontend unit test mocking `ensurePushSubscription` to prove it's invoked on reminder‑change and on login (criterion 3) — `npm run build` does not exercise behavior.
- No test for `is_card_due` with a **malformed/non‑ISO `dueDate`**.
- No test for the completion payload when studied comes only from `studied_today_extra` (activity log) with empty sets.

---

## 3. Overall verdict

**CONDITIONAL PASS — merge blocked on three verifications.**

The core logic (criteria **2, 4, 5**) is well‑formed, defensive, and the diff likely fixes a real startup/worker `NameError`. No regression is visible in the changed hunks.

Blockers before declaring done:
1. **Criterion 1** — reconcile the residual `User.role != "admin"` recipient filter in `send_broadcast_reminder`, and show the actual removal hunk for `select_reminder_candidates`/`main.py`; keep admin **authorization** checks.
2. **Criterion 3** — add a behavioral test proving `ensurePushSubscription` runs on reminder‑time change and on login (build alone is insufficient evidence).
3. **Criterion 2 parity** — confirm `frontend/src/services/srsEngine.js::isCardDue` treats missing `srs`/`dueDate` as due, otherwise push vs. in‑app counts diverge.

Non‑blocking hardening: ISO‑parse/validate `dueDate`; add a catch‑up window to the exact‑minute match; remove dead `CUTE_TITLES`/`CUTE_BODIES`/`random` code.

**Caveat:** I could not execute the provided test command, so "tests 100% pass" and "no runtime errors" are asserted by inspection only — treat the green‑suite claim as unconfirmed until raw output is attached.

---

## 🧪 Test Runner Raw Output

```text
.............................                                            [100%]
=============================== warnings summary ===============================
backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/fastapi/testclient.py:1: StarletteDeprecationWarning: Using `httpx` with `starlette.testclient` is deprecated; install `httpx2` instead.
    from starlette.testclient import TestClient as TestClient  # noqa

backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53
  /Users/nguyenthoai/opencode/test/backend/venv/lib/python3.14/site-packages/starlette/testclient.py:53: DeprecationWarning: The anyio.abc.BlockingPortal alias is deprecated, use anyio.from_thread.BlockingPortal instead.
    _PortalFactoryType = Callable[[], AbstractContextManager[anyio.abc.BlockingPortal]]

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
29 passed, 2 warnings in 0.77s

> quizlet@1.0.0 build
> vite build

vite v5.4.21 building for production...
transforming...
✓ 1946 modules transformed.
rendering chunks...
computing gzip size...
dist/assets/kokoroWorker-BD8ekRVx.js                        3.01 kB
dist/index.html                                             3.10 kB │ gzip:   1.07 kB
dist/assets/transformers.web-B4d94LGp.js                  901.75 kB
dist/assets/kokoro-BLCd-X4z.js                          1,332.29 kB
dist/assets/ort-wasm-simd-threaded.jsep-B0T3yYHD.wasm  21,596.02 kB
dist/assets/index-CLvQXH3O.css                            144.53 kB │ gzip:  24.65 kB
dist/assets/VoiceOnboardingModal-Bu8v9ROc.js                4.24 kB │ gzip:   1.81 kB
dist/assets/FeedbackModal-CVrlJkUp.js                       4.36 kB │ gzip:   1.95 kB
dist/assets/ReminderOnboardingModal-BEMteABJ.js             5.19 kB │ gzip:   1.87 kB
dist/assets/DailyDueGreetingModal-C7jTHuZ0.js               7.58 kB │ gzip:   2.81 kB
dist/assets/BackgroundImportWidget-MU7tF4l1.js              8.00 kB │ gzip:   2.29 kB
dist/assets/vendor-canvas-B5JVzsfH.js                      10.66 kB │ gzip:   4.28 kB
dist/assets/AnalyticsModal-B0gZ23xC.js                     11.29 kB │ gzip:   3.34 kB
dist/assets/AuthModal-DbUxQQOd.js                          11.70 kB │ gzip:   3.81 kB
dist/assets/HandsFreeAudioModal-Nde3B-sN.js                12.00 kB │ gzip:   3.82 kB
dist/assets/SettingsModal-BI4tz-hu.js                      24.04 kB │ gzip:   6.34 kB
dist/assets/CreateSetModal-CLGV3OKD.js                     25.05 kB │ gzip:   7.13 kB
dist/assets/ImportModal-Bc-qCRm0.js                        26.09 kB │ gzip:   8.33 kB
dist/assets/AdminModal-BceU7c7h.js                         36.25 kB │ gzip:   8.38 kB
dist/assets/vendor-icons-BY6nZ6vH.js                       46.49 kB │ gzip:   9.82 kB
dist/assets/AdminWorkspace-BZIxaU1-.js                     54.56 kB │ gzip:  12.54 kB
dist/assets/data-vocab-CusuQn5y.js                         95.70 kB │ gzip:  36.92 kB
dist/assets/vendor-react-ebxS2RN4.js                      141.83 kB │ gzip:  45.44 kB
dist/assets/index-DGRuvbXx.js                             296.16 kB │ gzip:  85.14 kB
dist/assets/vendor-BPejfuI6.js                          2,216.82 kB │ gzip: 919.07 kB
✓ built in 2.56s


(!) Some chunks are larger than 500 kB after minification. Consider:
- Using dynamic import() to code-split the application
- Use build.rollupOptions.output.manualChunks to improve chunking: https://rollupjs.org/configuration-options/#output-manualchunks
- Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
```
