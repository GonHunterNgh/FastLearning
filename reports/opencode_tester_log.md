# 🛡️ OpenCode QA Tester Audit Log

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
