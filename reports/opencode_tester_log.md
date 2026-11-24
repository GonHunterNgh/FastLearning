# 🛡️ OpenCode QA Tester Audit Log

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
