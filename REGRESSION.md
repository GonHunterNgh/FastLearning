# REGRESSION.md — Module Regression Ledger

> Ledger ghi mỗi thay đổi module + downstream consumers + lệnh acceptance để chạy sau mỗi sửa đổi.
> Format: mỗi mục = module đã sửa, ai phụ thuộc, lệnh verify.

---

## Wave 1 — 2026-10-20 (Critical fixes)

### backend/auth.py
- **Đã sửa:** `get_optional_user` thêm `is_token_revoked`; `create_access_token` thêm `jti` duy nhất.
- **Downstream:** `push_routes.py`, `schedule_routes.py`, `sync_routes.py`, `tts_routes.py` (import `is_token_revoked`/`decode_access_token`).
- **Acceptance:** `backend/venv/bin/pytest backend/tests/test_admin_kick.py backend/tests/test_auth_and_db.py -v`

### backend/routes/auth_routes.py
- **Đã sửa:** `POST /api/auth/logout` (revoke_token + clean_expired_revoked_tokens + rate_limit); `admin_reset_user_password` dùng `req.new_password` (default None), trả `new_password`/`temp_password` kèm `Cache-Control: no-store`, log audit không log password.
- **Downstream:** `frontend/src/services/auth.js` (logout, resetUserPassword), `frontend/src/App.jsx` (handleLogout), `AdminModal.jsx`, `AdminWorkspace.jsx`.
- **Acceptance:** `backend/venv/bin/pytest backend/tests/test_admin_kick.py backend/tests/test_auth_and_db.py -v` + `npm run build --prefix frontend`

### backend/routes/tts_routes.py
- **Đã sửa:** truyền `service._key_hash` vào `cache_key_for`/`enqueue_texts`; `_request_is_admin` thêm `is_token_revoked`.
- **Downstream:** `audioEngine.js` (frontend gửi speech_key), render farm.
- **Acceptance:** `backend/venv/bin/pytest backend/tests/test_tts.py backend/tests/test_render_farm.py backend/tests/test_audio_pipeline.py -v`

### backend/services/render_queue.py
- **Đã sửa:** `cache_key_for`, `has_voice_audio_exact`, `has_audio_available`, `enqueue_texts`, `enqueue_words` thêm param `key_hash=""`.
- **Downstream:** `tts_routes.py`, `sync_routes.py`, `render_routes.py`, `warm_audio_cache.py`, `enqueue_all_sets.py`.
- **Acceptance:** `backend/venv/bin/pytest backend/tests/test_render_farm.py backend/tests/test_audio_pipeline.py backend/tests/test_tts.py -v`

### Full gate (Class B)
```
backend/venv/bin/pytest backend/tests/test_admin_kick.py backend/tests/test_tts.py backend/tests/test_auth_and_db.py backend/tests/test_render_farm.py backend/tests/test_audio_pipeline.py backend/tests/test_security_and_audit.py -v
npm run build --prefix frontend
```
**Kết quả 2026-10-20:** 55 passed (backend) + build OK + frontend 311/312 (1 fail `sw.test.js` là lỗi tiền có, `sw.js` không nằm trong diff).

---

## Deferred (chưa sửa — Wave 2)
- `_request_is_admin` thiếu DB check (`token_version`, `is_approved`, role) → Wave 2 dùng `Depends(get_admin_user)`.
- `get_optional_user` `except: return None` che lỗi DB → Wave 2 log + phân biệt lỗi hạ tầng.
- `tts_routes.py:213` lộ `str(e)` (có thể chứa Azure error) → Wave 2 trả message chung.
- `render_queue.prune_audio_cache_if_needed` `except: pass` → Wave 2 log.
- Worker-side `enqueue_texts`/`has_voice_audio_exact` (render_routes/sync_routes) không truyền key_hash → cân nhắc khi BYOK enqueue vào render farm.
- `sw.test.js` fail (SW activate xoá cache hiện tại) — tiền có, cần owner quyết.
