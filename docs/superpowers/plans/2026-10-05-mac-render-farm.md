# Mac Render Farm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mac Air render audio MLX free khi rảnh, server đỡ 1 từ đầu bằng Azure khi cache miss, mp3 lưu persistent trong Postgres.

**Architecture:** Hàng đợi `render_jobs` trong Postgres làm trung gian. Server: cache miss → Azure 1 từ trả ngay + enqueue cả bộ. Mac worker poll job → render MLX → upload mp3 → server lưu disk + DB. Serve path: RAM → disk → DB → synthesize.

**Tech Stack:** FastAPI + SQLAlchemy (Postgres bytea / SQLite fallback), OmniVoice MLX (Mac), httpx worker poll.

**Spec:** Quyet dinh user 2026-10-05: (1) Azure do 1 tu dau khi miss, (2) luu persistent Postgres truoc (R2/S3 sau), (3) mo hinh 10 giong: moi slot uu tien ban free, chua co free thi goc Azure; mac dinh Giong 1.

## Mo hinh 10 giong (canonical duy nhat: backend/services/voice_slots.py)

- Slot 1-4 = 4 giong goc Azure (id giu nguyen de tuong thich cache cu):
  1. `en-GB-SoniaNeural` (Nu Anh) [DEFAULT], 2. `en-GB-RyanNeural` (Nam Anh),
  3. `en-US-Nova:DragonHDLatestNeural` (Nu My), 4. `en-US-ChristopherNeural` (Nam My).
- Slot 5-10 = giong free MLX-only (khong co ban Azure):
  5. `local-nu-anh-nhe`, 6. `local-nu-my-tre`, 7. `local-nam-anh-tram`, 8. `local-nam-my-teen`,
  9. `local-nu-uc` (australian), 10. `local-nam-my-tram` (american, middle-aged).
- Quy tac phat (server): slot 1-4: co file cache (Azure cu hay free moi, CUNG key md5) -> phat ngay; file la ban Azure cu (biet nho RenderJob done / AudioCache.origin) -> enqueue render free de nang cap dan. Slot 5-10: hit -> phat; miss -> enqueue + tam phat Giong 1 ke`m header `X-Voice-Fallback: true`, frontend toast 1 lan "giong moi dang render".
- Quy tac phat (worker Mac): render theo `instruct` cua slot (slot 1-4 co `REF_DIR` wav+txt thi clone, khong thi instruct giong 5-8 tuong ung).
- Frontend `SettingsModal.jsx` dropdown 10 option (nhom: 4 goc + 6 free), `storage.js` default giu `en-GB-SoniaNeural`.

## Global Constraints

- Key cache md5 `get_audio_cache_key(f"{text}_{rate}_{pitch}", voice)` KHONG DOI (backend/services/tts_service.py:41).
- Atomic write moi file audio qua `atomic_write_bytes` (backend/services/tts_service.py:51).
- Khong TTL xoa cache (AGENTS.md 2.5).
- Khong commit/push len `develop`/`main` khi chua duoc phep (AGENTS.md 2.15); lam tren nhanh `test`.
- Worker Mac chay ngoai repo bang venv rieng `/tmp` (da co `mlx-smoke-venv`), khong cai torch/mlx vao `backend/venv`.

---

### Task 0: voice_slots canonical (1 noi duy nhat)

**Files:**
- Create: `backend/services/voice_slots.py`
- Modify: `backend/services/local_tts_service.py` (doi VOICE_INSTRUCT sang import tu voice_slots)
- Test: `backend/tests/test_voice_slots.py` (file moi)

**Interfaces:**
- Consumes: khong.
- Produces: `VOICE_SLOTS: list[dict(id, label, kind, instruct)]` (10 slot, slot 1 default), `DEFAULT_VOICE="en-GB-SoniaNeural"`, `is_free_only(voice)->bool`, `fallback_voice(voice)->str` (slot 5-10 -> DEFAULT_VOICE, slot 1-4 -> chinh no).

- [ ] **Step 1: Write the failing test** (`backend/tests/test_voice_slots.py`):

```python
from services.voice_slots import VOICE_SLOTS, DEFAULT_VOICE, is_free_only, fallback_voice

def test_ten_slots_default_first():
    assert len(VOICE_SLOTS) == 10
    assert VOICE_SLOTS[0]["id"] == DEFAULT_VOICE == "en-GB-SoniaNeural"
    assert all("instruct" in s for s in VOICE_SLOTS)

def test_fallback_rule():
    assert fallback_voice("local-nu-anh-nhe") == DEFAULT_VOICE
    assert fallback_voice("en-GB-RyanNeural") == "en-GB-RyanNeural"
    assert is_free_only("local-nam-my-teen") is True
    assert is_free_only("en-GB-SoniaNeural") is False
```

- [ ] **Step 2: Run test to verify it fails.** Run: `backend/venv/bin/pytest backend/tests/test_voice_slots.py -v`. Expected: FAIL (ImportError).
- [ ] **Step 3: Write minimal implementation.** `voice_slots.py` (~40 dong) + sua `local_tts_service.py` import (xoa VOICE_INSTRUCT tai dinh nghia).
- [ ] **Step 4: Run test to verify it passes.** Run: `backend/venv/bin/pytest backend/tests/test_voice_slots.py -v`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add backend/services/voice_slots.py backend/services/local_tts_service.py backend/tests/test_voice_slots.py && git commit -m "feat: canonical 10 voice slots"`

### Task 1: Models AudioCache + RenderJob

**Files:**
- Modify: `backend/models.py` (them 2 class)
- Test: `backend/tests/test_render_farm.py` (file moi)

**Interfaces:**
- Consumes: `Base`, `utcnow` (da co trong models.py).
- Produces: `AudioCache(cache_key PK, voice, text, rate, pitch, mp3 LargeBinary, created_at)`, `RenderJob(cache_key PK, text, voice, rate, pitch, status, attempts, created_at, updated_at)` voi status trong `pending|processing|done|failed`.

- [ ] **Step 1: Xac minh co che tao bang.** Grep `create_all|alembic|upgrade` trong `backend/`. Ghi nhan ket qua (vi du `Base.metadata.create_all` trong `main.py` lifespan) de biet co can migration tay khong.
- [ ] **Step 2: Write the failing test** (`backend/tests/test_render_farm.py`, mo dau file copy convention temp-DB cua `test_ddos_and_rate_limit.py:1-19`):

```python
import os, tempfile
os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.NamedTemporaryFile(suffix='.db', delete=False).name}"
from fastapi.testclient import TestClient
from database import Base, engine, SessionLocal
import models
from main import app
from auth import create_access_token

Base.metadata.create_all(bind=engine)
client = TestClient(app)

def _db():
    return SessionLocal()

def test_audio_cache_crud():
    db = _db()
    try:
        row = models.AudioCache(cache_key="abc", voice="en-GB-SoniaNeural", text="hi", rate="0%", pitch="0%", mp3=b"\xff\xf3fake", origin="azure")
        db.add(row); db.commit()
        assert db.get(models.AudioCache, "abc").mp3 == b"\xff\xf3fake"
    finally:
        db.close()

def test_render_job_defaults():
    db = _db()
    try:
        j = models.RenderJob(cache_key="k1", text="hello", voice="en-GB-SoniaNeural", rate="0%", pitch="0%")
        db.add(j); db.commit()
        assert db.get(models.RenderJob, "k1").status == "pending"
    finally:
        db.close()
```

- [ ] **Step 3: Run test to verify it fails.** Run: `backend/venv/bin/pytest backend/tests/test_render_farm.py -v`. Expected: FAIL (ImportError).
- [ ] **Step 4: Write minimal implementation.** Them 2 class vao `backend/models.py` theo Interfaces (dung `Column(String)` + `LargeBinary` + `utcnow`, copy style class `QuizletCache` ke ben).
- [ ] **Step 5: Run test to verify it passes.** Run: `backend/venv/bin/pytest backend/tests/test_render_farm.py backend/tests/test_models.py -v`. Expected: PASS (Class A+B: model + direct dependents).
- [ ] **Step 6: Commit.** `git add backend/models.py backend/tests/test_render_farm.py && git commit -m "feat: add AudioCache and RenderJob models"`

### Task 2: Serve path 3 tang (disk -> DB -> synthesize)

**Files:**
- Modify: `backend/main.py` (endpoint `POST /api/tts` ~line 284 va `POST /api/tts/prefetch` ~line 347)
- Test: mo rong `backend/tests/test_render_farm.py`

**Interfaces:**
- Consumes: `AudioCache` (Task 1), `TTSService.synthesize_speech` (cu).
- Produces: ham `_serve_audio(text, voice, rate, pitch) -> FileResponse` dung chung cho 2 endpoint.

- [ ] **Step 1: Write the failing test:**

```python
def test_serve_falls_back_to_db():
    from models import AudioCache
    from services.tts_service import get_audio_cache_key
    db = _db()
    try:
        db.query(AudioCache).filter(AudioCache.cache_key.like("fb%")).delete()
        key = get_audio_cache_key("fallbackword xyz_0%_0%", "en-GB-SoniaNeural")
        db.add(AudioCache(cache_key=key, voice="en-GB-SoniaNeural", text="fallbackword xyz", rate="0%", pitch="0%", mp3=b"\xff\xf3fake", origin="azure"))
        db.commit()
    finally:
        db.close()
    r = client.post("/api/tts", json={"text": "fallbackword xyz", "voice": "en-GB-SoniaNeural"})
    assert r.status_code == 200 and r.content == b"\xff\xf3fake"
```

- [ ] **Step 2: Run test to verify it fails.** Expected: FAIL (tra ve 404 hoac goi Azure).
- [ ] **Step 3: Write minimal implementation.** Trong `main.py`: truoc khi goi Azure, doc file disk (gi nguyen) -> neu miss, query `AudioCache` theo key, thay file thi `atomic_write_bytes` + tra FileResponse; van miss moi goi `synthesize_speech` + upsert DB (write-through).
- [ ] **Step 4: Run test to verify it passes.** Run: `backend/venv/bin/pytest backend/tests/test_render_farm.py backend/tests/test_tts.py -v`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: serve audio from DB on disk miss with write-through"`

### Task 3: Hang doi render (enqueue + worker API)

**Files:**
- Create: `backend/routes/render_routes.py`
- Modify: `backend/main.py` (mount router — xem cach mount `sync_routes` hien tai roi copy 1 dong)
- Test: mo rong `backend/tests/test_render_farm.py`

**Interfaces:**
- Consumes: `RenderJob`, `AudioCache`, `get_audio_cache_key`, `atomic_write_bytes`, auth hien tai (xem `sync_routes.py` lay token the nao roi tai dung).
- Produces: `POST /api/render/enqueue {words[], voice, rate, pitch} -> {queued}`, `GET /api/render/pending?limit=10 -> [jobs]` (worker, can admin token), `POST /api/render/upload {cache_key, mp3_base64} -> {ok}` (ghi disk + DB + job done), `POST /api/render/heartbeat` (cap nhat worker_last_seen trong memory).

- [ ] **Step 1: Write the failing test:**

```python
def _admin_token():
    from auth import create_access_token
    return create_access_token({"sub": "1", "username": "admin", "role": "admin"})

def test_enqueue_and_upload_roundtrip():
    from models import RenderJob
    db = _db()
    try:
        db.query(RenderJob).filter(RenderJob.text == "hellojob xyz").delete()
        db.commit()
    finally:
        db.close()
    h = {"Authorization": f"Bearer {_admin_token()}"}
    r = client.post("/api/render/enqueue", json={"words": ["hellojob xyz"], "voice": "en-GB-SoniaNeural"}, headers=h)
    assert r.status_code == 200 and r.json()["queued"] == 1
    p = client.get("/api/render/pending?limit=10", headers=h)
    assert p.status_code == 200 and p.json()[0]["text"] == "hellojob xyz"
```

(Worker endpoints dung `Depends(get_admin_user)`; test dung token admin that nhu `test_ddos_and_rate_limit.py:59`.)

- [ ] **Step 2: Run test to verify it fails.** Expected: FAIL (404 route).
- [ ] **Step 3: Write minimal implementation.** Router + mount 1 dong trong `main.py`. `upload` idempotent theo key (ghi de cung duoc nho atomic). Enqueue dung `INSERT OR IGNORE` semantic (PK trung thi bo qua — Postgres: `on_conflict_do_nothing`, SQLite: `or_ignore()`).
- [ ] **Step 4: Run test to verify it passes.** Run: `backend/venv/bin/pytest backend/tests/test_render_farm.py -v`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: render job queue API for Mac worker"`

### Task 4: Mac worker (ngoai repo, khong commit)

**Files:**
- Create (ngoai repo, khong commit): `/tmp/mac_render_worker.py` — poll `/api/render/pending` moi 10s, render bang `LocalTTSService` (MLX), upload base64, log so tu/gio.
- Test: chay that 3 jobs dau tien, doi chieu md5 server nhan duoc.

**Interfaces:**
- Consumes: API Task 3 + `LocalTTSService.synthesize_speech` (da co, chay trong `mlx-smoke-venv`).
- Produces: process chay nen, `WORKER_TOKEN` doc tu env (`export RENDER_WORKER_TOKEN=...`), khong hardcode token.

- [ ] **Step 1: Viet worker (~60 dong).** Vong lap: GET pending → voi moi job: `synthesize_speech` → POST upload → sleep. Lay `SERVER_URL`, `WORKER_TOKEN` tu env, thieu thi exit(2) bao ro.
- [ ] **Step 2: Chay that.** `SERVER_URL=http://localhost:8000 ./mlx-smoke-venv/bin/python /tmp/mac_render_worker.py --once` voi 3 jobs da enqueue thu cong. Expected: 3 upload ok, DB co mp3.
- [ ] **Step 3: Ghi 1 doan vao `docs/HUONG_DAN_MAC_WORKER.md`.** Noi dung: cai venv, export 2 env, chay worker, che do chay nen (`nohup`). Khong commit token.

### Task 5: Enqueue tu dong khi tao bo tu + fallback Azure 1 tu

**Files:**
- Modify: cho tao/set sync trong `backend/routes/sync_routes.py` (sau khi luu set: enqueue toan bo headword chua co audio, fire-and-forget khong block response)
- Modify: `backend/main.py` `POST /api/tts` (miss ca disk + DB → Azure 1 tu nhu cu + enqueue ca bo dang mo neu co `set_id`)
- Test: mo rong `backend/tests/test_render_farm.py`

- [ ] **Step 1: Write the failing test:**

```python
def test_new_set_enqueues_missing_words(auth_user):
    from models import RenderJob
    h = {"Authorization": f"Bearer {auth_user['token']}"}
    payload = {"sets": [{"id": "set-enq-xyz", "title": "T", "description": "", "cards": [
        {"term": "enqueueword xyz", "definition": "d"}]}], "folders": [], "deleted_set_ids": [], "deleted_folder_ids": []}
    r = client.post("/api/sync/data", json=payload, headers=h)
    assert r.status_code == 200
    db = _db()
    try:
        n = db.query(RenderJob).filter(RenderJob.text == "enqueueword xyz").count()
    finally:
        db.close()
    assert n >= 1
```

(Dung fixture `auth_user` co san trong `conftest.py`; body copy tu `test_sync_delta.py`. Card term chua clean — server tu clean bang `clean_text_for_tts` tai dung tu `tools/warm_audio_cache.py`.)

- [ ] **Step 2: Run test to verify it fails.** Expected: FAIL (count == 0).
- [ ] **Step 3: Write minimal implementation.** Enqueue sau commit (try/except, loi thi bo qua khong vo response). Endpoint `/api/tts` nhan them `set_id` optional de enqueue ca bo.
- [ ] **Step 4: Run test to verify it passes.** Run full Task scope: `backend/venv/bin/pytest backend/tests/test_render_farm.py backend/tests/test_tts.py backend/tests/test_sync_delta.py -v`. Expected: PASS.
- [ ] **Step 5: Commit + bao cao.** `git commit -m "feat: auto-enqueue missing audio on set save"` roi bao user duyet day len `test`.

## Self-Review

- Spec coverage: Azure 1 tu (Task 5) ✓, Postgres persistent (Task 1+2) ✓, Mac render luc ranh (Task 4: worker chay nen + che do vet backlog khi idle) ✓, Mac online thi lam viec (heartbeat Task 3 + poll) ✓.
- Rủi ro da biet: Supabase free 500MB → ~5000 tu mp3; vuot thi lam R2/S3 (plan khac). Upload base64 +33% size, chap nhan duoc o scale nay.
- Type consistency: `cache_key` la md5 hex str o moi noi; `mp3` la bytes; shape prefetch giu `{total, cached, synthesized, errors}`.
