import os
import tempfile

import pytest
from fastapi.testclient import TestClient

# Dùng DB tạm thời, giống hệt convention của test_ddos_and_rate_limit.py
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

import models
from auth import create_access_token
from database import Base, engine
from main import app, tts_service
from middleware.rate_limiter import limiter

Base.metadata.create_all(bind=engine)

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def fake_azure(monkeypatch, tmp_path):
    """Không bao giờ chạm Azure thật trong test, dùng isolated cache dir."""
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    async def _fake_prefetch(words, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        from services.tts_service import (
            _tts_dispatch_observer,
            clean_text_for_tts,
            normalize_for_cache,
        )
        obs = _tts_dispatch_observer.get()
        if obs is not None:
            for w in words:
                cleaned = clean_text_for_tts(w)
                if cleaned:
                    obs(normalize_for_cache(f"{cleaned}_{rate}_{pitch}", voice, tts_service._key_hash))
        return {"total": len(words), "cached": 0, "synthesized": len(words), "errors": 0}

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"fake_mp3_audio", False

    monkeypatch.setattr(tts_service, "prefetch_words", _fake_prefetch)
    monkeypatch.setattr(tts_service, "synthesize_speech", _fake_synthesize)


def test_prefetch_requires_login():
    """Sprint 2.2: Prefetch bắt buộc phải đăng nhập user đã duyệt."""
    # 1. Khách -> 401
    res_guest = client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"], "voice": "en-GB-SoniaNeural"},
        headers={"X-Forwarded-For": "198.51.100.21"},
    )
    assert res_guest.status_code == 401

    # 2. User đã duyệt -> 200
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res_auth = client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"], "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.21"},
    )
    assert res_auth.status_code == 200
    assert res_auth.json()["word_count"] == 1


def test_prefetch_từ_quá_300_ký_tự_bị_từ_chối():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["a" * 301], "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.22"},
    )
    assert res.status_code == 400
    assert "300" in res.json()["detail"]


def test_prefetch_quá_30_phần_tử_bị_từ_chối():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["w"] * 31, "voice": "en-GB-SoniaNeural"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.23"},
    )
    assert res.status_code == 422


def test_prefetch_rate_limit_áp_dụng_cho_tất_cả():
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "198.51.100.44",
    }
    for i in range(20):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"w{i}"], "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res.status_code == 200, f"Request {i + 1} không được chặn: {res.status_code}"

    blocked = client.post(
        "/api/tts/prefetch",
        json={"words": ["overflow"], "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert blocked.status_code == 429


def test_prefetch_user_đăng_nhập_bị_rate_limit():
    """L9 (updated): user đã đăng nhập cũng bị rate-limit khi prefetch (45 từ/phút)."""
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {
        "Authorization": f"Bearer {token}",
        "X-Forwarded-For": "198.51.100.55",
    }
    for i in range(20):
        res = client.post(
            "/api/tts/prefetch",
            json={"words": [f"authword{i}"], "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res.status_code == 200, f"Request {i + 1} unexpected: {res.status_code}"
    res = client.post(
        "/api/tts/prefetch",
        json={"words": ["overflow"], "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert res.status_code == 429


def test_tts_429_copy_regression(tmp_path, monkeypatch):
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    # Guest spam 5 từ chưa có trong cache -> lần 6 phải 429 và có chữ "5 từ/phút" và "45 từ/phút"
    for i in range(5):
        client.post("/api/tts", json={"text": f"uncached_word_{i}"}, headers={"X-Forwarded-For": "203.0.113.99"})
    r = client.post("/api/tts", json={"text": "uncached_word_overflow"}, headers={"X-Forwarded-For": "203.0.113.99"})
    assert r.status_code == 429
    assert "5 từ/phút" in r.json()["detail"]
    assert "45 từ/phút" in r.json()["detail"]
    assert r.headers.get("Retry-After") == "60"

    # User spam 45 từ chưa có trong cache -> lần 46 phải 429 và có chữ "30 giây"
    from database import SessionLocal
    from models import User
    db = SessionLocal()
    u = db.query(User).filter(User.username == "user_copy_test").first()
    if not u:
        u = User(username="user_copy_test", hashed_password="pw", is_approved=True, token_version=0)
        db.add(u)
        db.commit()
        db.refresh(u)
    token = create_access_token({"sub": str(u.id), "username": "user_copy_test", "role": "user", "tv": 0})
    db.close()
    auth_headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "203.0.113.100"}
    for i in range(45):
        client.post("/api/tts", json={"text": f"user_uncached_{i}"}, headers=auth_headers)
    r2 = client.post("/api/tts", json={"text": "user_uncached_overflow"}, headers=auth_headers)
    assert r2.status_code == 429
    assert "30 giây" in r2.json()["detail"]
    assert r2.headers.get("Retry-After") == "30"


def test_cached_audio_hit_not_blocked_by_guest_synthesis_rate_limit(tmp_path, monkeypatch):
    import config
    from services.render_queue import cache_key_for
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    # Tạo sẵn file mp3 trên đĩa
    key = cache_key_for("hello", "en-GB-SoniaNeural")
    (tmp_path / f"{key}.mp3").write_bytes(b"hello audio")

    # Giả lập khách nghe 15 lần liên tục (vượt quá 10 req/phút của quota Azure)
    for i in range(15):
        resp = client.post(
            "/api/tts",
            json={"text": "hello", "voice": "en-GB-SoniaNeural"},
            headers={"X-Forwarded-For": "203.0.113.205"},
        )
        assert resp.status_code == 200, f"Request {i+1} bị chặn {resp.status_code}: {resp.text}"
        assert resp.headers.get("X-Audio-Cached") == "true"


def _make_approved_user_token(username: str) -> str:
    from database import SessionLocal
    from models import User
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == username).first()
        if not u:
            u = User(username=username, hashed_password="pw", is_approved=True, token_version=0)
            db.add(u)
            db.commit()
            db.refresh(u)
        return create_access_token({"sub": str(u.id), "username": username, "role": "user", "tv": 0})
    finally:
        db.close()


def test_shared_tts_budget_between_play_and_prefetch_and_atomic_batch_rejection(tmp_path, monkeypatch):
    """Ticket 05: /api/tts and /api/tts/prefetch share 45 misses/min; batch exceeding remaining quota is rejected atomically."""
    import config
    from services.tts_service import normalize_for_cache
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    token = _make_approved_user_token("ticket05_shared_user")
    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.77"}

    # 1. Prefetch 30 unique uncached words (+ duplicate 'p_word_0' which must not double-charge)
    words_30 = [f"p_word_{i}" for i in range(30)]
    res_p30 = client.post(
        "/api/tts/prefetch",
        json={"words": words_30},
        headers=headers,
    )
    assert res_p30.status_code == 200

    # 2. Batch of 20 uncached words exceeds remaining 15 slots -> rejected atomically (429 + Retry-After: 30)
    # and MUST NOT consume any of the remaining 15 slots
    res_overflow_batch = client.post(
        "/api/tts/prefetch",
        json={"words": [f"overflow_batch_{i}" for i in range(20)]},
        headers=headers,
    )
    assert res_overflow_batch.status_code == 429
    assert res_overflow_batch.headers.get("Retry-After") == "30"

    # 3. Cached word in prefetch or play costs 0 new synthesis slots
    cached_key = normalize_for_cache("already_cached_word_0%_0%", "en-GB-SoniaNeural")
    (tmp_path / f"{cached_key}.mp3").write_bytes(b"cached_mp3")
    res_cached_prefetch = client.post(
        "/api/tts/prefetch",
        json={"words": ["already_cached_word", "ALREADY_CACHED_WORD"], "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert res_cached_prefetch.status_code == 200

    # 4. Play 15 new uncached words via /api/tts -> uses remaining 15 slots (total 45)
    for i in range(15):
        res_play = client.post(
            "/api/tts",
            json={"text": f"play_miss_{i}", "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert res_play.status_code == 200, f"Play {i+1} should succeed within 45 budget: {res_play.text}"

    # 5. 46th uncached miss (either play or prefetch) is rejected with 429 + Retry-After: 30
    res_play_46 = client.post(
        "/api/tts",
        json={"text": "play_miss_46", "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert res_play_46.status_code == 429
    assert res_play_46.headers.get("Retry-After") == "30"

    res_prefetch_46 = client.post(
        "/api/tts/prefetch",
        json={"words": ["prefetch_miss_46"]},
        headers=headers,
    )
    assert res_prefetch_46.status_code == 429
    assert res_prefetch_46.headers.get("Retry-After") == "30"

    # 6. Cached playback still works even when synthesis quota (45/min) is exhausted
    res_cached_play = client.post(
        "/api/tts",
        json={"text": "already_cached_word", "voice": "en-GB-SoniaNeural"},
        headers=headers,
    )
    assert res_cached_play.status_code == 200
    assert res_cached_play.headers.get("X-Audio-Cached") == "true"


def test_tts_refund_before_dispatch_vs_keep_after_azure_dispatch(tmp_path, monkeypatch):
    """Ticket 05: Pre-dispatch failure refunds slot once; post-dispatch Azure timeout/error does NOT refund slot."""
    import config
    from services.tts_service import _tts_dispatch_observer, normalize_for_cache
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    token = _make_approved_user_token("ticket05_dispatch_user")
    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.88"}

    # Fill 44 slots first
    res_44 = client.post(
        "/api/tts/prefetch",
        json={"words": [f"fill_A_{i}" for i in range(25)]},
        headers=headers,
    )
    assert res_44.status_code == 200
    res_19 = client.post(
        "/api/tts/prefetch",
        json={"words": [f"fill_B_{i}" for i in range(19)]},
        headers=headers,
    )
    assert res_19.status_code == 200

    # Case A: Pre-dispatch error (observer NOT called) -> 1 remaining slot is refunded
    async def _fail_before_dispatch(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        raise RuntimeError("Pre-dispatch failure before Azure HTTP call")

    monkeypatch.setattr(tts_service, "synthesize_speech", _fail_before_dispatch)
    res_pre = client.post("/api/tts", json={"text": "pre_dispatch_word"}, headers=headers)
    assert res_pre.status_code == 500

    # Because slot was refunded, 1 slot is STILL available -> post-dispatch failure consumes it permanently
    async def _fail_after_dispatch(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        obs = _tts_dispatch_observer.get()
        if obs is not None:
            obs(normalize_for_cache(f"{text}_{rate}_{pitch}", voice))
        raise RuntimeError("Azure upstream timeout after HTTP dispatch")

    monkeypatch.setattr(tts_service, "synthesize_speech", _fail_after_dispatch)
    res_post = client.post("/api/tts", json={"text": "post_dispatch_word"}, headers=headers)
    assert res_post.status_code == 500

    # Now all 45 slots are spent (post-dispatch timeout kept the reservation) -> next miss is 429
    res_after_post = client.post("/api/tts", json={"text": "next_word_after_timeout"}, headers=headers)
    assert res_after_post.status_code == 429


def test_prefetch_skips_db_cached_words_and_hydrates_disk(tmp_path, monkeypatch):
    """P0: prefetch_audio must NOT send DB-cached words to prefetch_words and must hydrate MP3 to disk."""
    import config
    from database import SessionLocal
    from services.audio_serve import disk_path
    from services.render_queue import cache_key_for, save_audio

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    db_word = "db_hit_prefetch_word"
    miss_word = "uncached_prefetch_word"
    db_key = cache_key_for(db_word, "en-GB-SoniaNeural", "0%", "0%")
    db = SessionLocal()
    try:
        save_audio(db, db_key, db_word, "en-GB-SoniaNeural", "0%", "0%", b"\xff\xf3db_hydrated_mp3", origin="azure")
    finally:
        db.close()

    assert not disk_path(tmp_path, db_key).exists()

    dispatched_batches = []

    async def _capture_prefetch(words, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        dispatched_batches.append(list(words))
        return {"total": len(words), "cached": 0, "synthesized": len(words), "errors": 0}

    monkeypatch.setattr(tts_service, "prefetch_words", _capture_prefetch)

    token = _make_approved_user_token("db_hydrate_prefetch_user")
    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.120"}

    # 1. Mixed DB-hit + miss -> only miss_word goes to prefetch_words; db_word hydrated to disk
    res = client.post("/api/tts/prefetch", json={"words": [db_word, miss_word], "voice": "en-GB-SoniaNeural"}, headers=headers)
    assert res.status_code == 200
    assert dispatched_batches == [[miss_word]]
    assert disk_path(tmp_path, db_key).exists()
    assert disk_path(tmp_path, db_key).read_bytes() == b"\xff\xf3db_hydrated_mp3"

    # 2. All cached (disk/DB) -> background prefetch_words NOT scheduled at all
    dispatched_batches.clear()
    res_all_cached = client.post("/api/tts/prefetch", json={"words": [db_word], "voice": "en-GB-SoniaNeural"}, headers=headers)
    assert res_all_cached.status_code == 200
    assert dispatched_batches == []


def test_prefetch_rate_limit_keyed_by_user_not_shared_ip(tmp_path, monkeypatch):
    """P1: Two different users sharing one NAT/classroom IP each get their own 20/min prefetch limit."""
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    token_a = _make_approved_user_token("nat_user_a")
    token_b = _make_approved_user_token("nat_user_b")
    shared_ip = "203.0.113.250"

    for i in range(20):
        ra = client.post(
            "/api/tts/prefetch",
            json={"words": [f"nata_{i}"]},
            headers={"Authorization": f"Bearer {token_a}", "X-Forwarded-For": shared_ip},
        )
        assert ra.status_code == 200, f"User A req {i+1} failed: {ra.text}"

    assert client.post(
        "/api/tts/prefetch",
        json={"words": ["nata_overflow"]},
        headers={"Authorization": f"Bearer {token_a}", "X-Forwarded-For": shared_ip},
    ).status_code == 429

    for i in range(20):
        rb = client.post(
            "/api/tts/prefetch",
            json={"words": [f"natb_{i}"]},
            headers={"Authorization": f"Bearer {token_b}", "X-Forwarded-For": shared_ip},
        )
        assert rb.status_code == 200, f"User B req {i+1} failed on shared IP: {rb.text}"

    assert client.post(
        "/api/tts/prefetch",
        json={"words": ["natb_overflow"]},
        headers={"Authorization": f"Bearer {token_b}", "X-Forwarded-For": shared_ip},
    ).status_code == 429


def test_non_admin_prefetch_local_voice_does_not_enqueue_render_job(tmp_path, monkeypatch):
    """P0: Non-admin calling /api/tts/prefetch with local-* voice must fallback to Azure and NOT enqueue RenderJob."""
    import config
    from database import SessionLocal
    from services.render_queue import cache_key_for

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    word = "nonadmin_local_prefetch_guard_word"
    local_key = cache_key_for(word, "local-nu-anh-nhe", "0%", "0%")
    db = SessionLocal()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == local_key).delete()
        db.commit()
    finally:
        db.close()

    token = _make_approved_user_token("nonadmin_local_prefetch_user")
    res = client.post(
        "/api/tts/prefetch",
        json={"words": [word], "voice": "local-nu-anh-nhe"},
        headers={"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.121"},
    )
    assert res.status_code == 200

    db = SessionLocal()
    try:
        assert db.get(models.RenderJob, local_key) is None
    finally:
        db.close()


@pytest.mark.asyncio
async def test_prefetch_queued_and_play_same_word_no_double_charge(tmp_path, monkeypatch):
    """P1: Clicking /api/tts Play on a word queued behind Semaphore(2) in prefetch must claim its slot (no 429) and not double-refund."""
    import asyncio

    import config
    import httpx
    import services.tts_service as tts_mod
    from services.tts_service import _SHARED_ACTIVE_TASKS, TTSService

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)
    monkeypatch.setattr(tts_service, "speech_key", "mock_key")
    monkeypatch.setattr(tts_service, "prefetch_words", TTSService.prefetch_words.__get__(tts_service, TTSService))
    monkeypatch.setattr(tts_service, "synthesize_speech", TTSService.synthesize_speech.__get__(tts_service, TTSService))

    _SHARED_ACTIVE_TASKS.clear()
    release_prefetch = asyncio.Event()
    two_started = asyncio.Event()
    in_flight_prefetch_holders = 0

    class MockResp:
        status_code = 200
        content = b"\xff\xf3mock_azure_mp3"
        text = "OK"

    class MockAsyncClient:
        is_closed = False

        async def post(self, url, headers=None, content=None):
            nonlocal in_flight_prefetch_holders
            body = content.decode("utf-8") if isinstance(content, (bytes, bytearray)) else str(content)
            # Only block the first 2 prefetch words (qword_0, qword_1) to hold Semaphore(2);
            # interactive Play on qword_10 must return immediately without waiting for release_prefetch!
            if ">qword_0<" in body or ">qword_1<" in body:
                in_flight_prefetch_holders += 1
                if in_flight_prefetch_holders >= 2:
                    two_started.set()
                await release_prefetch.wait()
            return MockResp()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockAsyncClient())

    token = _make_approved_user_token("handoff_45_user")
    from database import SessionLocal
    _db_h = SessionLocal()
    try:
        handoff_uid = _db_h.query(models.User).filter(models.User.username == "handoff_45_user").first().id
    finally:
        _db_h.close()
    headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": "198.51.100.122"}

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        # Reserve all 45 slots across two prefetch batches (30 + 15)
        t1 = asyncio.create_task(
            ac.post("/api/tts/prefetch", json={"words": [f"qword_{i}" for i in range(30)], "voice": "en-GB-SoniaNeural"}, headers=headers)
        )
        t2 = asyncio.create_task(
            ac.post("/api/tts/prefetch", json={"words": [f"qword_{i}" for i in range(30, 45)], "voice": "en-GB-SoniaNeural"}, headers=headers)
        )
        await asyncio.wait_for(two_started.wait(), timeout=5.0)
        # Wait deterministically until t2 has also reserved its 15 slots (total 45/45)
        for _ in range(200):
            if len(limiter._requests.get(f"user:{handoff_uid}:tts", [])) >= 45:
                break
            await asyncio.sleep(0)

        # User clicks Play on qword_10 (still queued behind Semaphore(2)!) -> MUST succeed 200, NOT 429!
        play_res = await ac.post(
            "/api/tts",
            json={"text": "qword_10", "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert play_res.status_code == 200, f"Queued word Play must NOT 429: {play_res.text}"
        assert play_res.content == b"\xff\xf3mock_azure_mp3"

        # Let prefetch finish; qword_10 is now cached on disk, prefetch MUST NOT refund the slot Play already spent
        release_prefetch.set()
        r1, r2 = await asyncio.gather(t1, t2)
        assert r1.status_code == 200
        assert r2.status_code == 200

        # All 45 slots are still spent -> 46th uncached miss must be 429
        r46 = await ac.post(
            "/api/tts",
            json={"text": "qword_46_overflow", "voice": "en-GB-SoniaNeural"},
            headers=headers,
        )
        assert r46.status_code == 429


@pytest.mark.asyncio
async def test_prefetch_cancelled_error_refunds_only_unspent_unclaimed_slots(tmp_path, monkeypatch):
    """P1: If _run_prefetch_with_budget is cancelled (BaseException/CancelledError), only unspent unclaimed slots are refunded."""
    import asyncio

    import config
    from database import SessionLocal
    from fastapi import BackgroundTasks
    from routes import tts_routes
    from starlette.requests import Request

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_service, "cache_dir", tmp_path)

    token = _make_approved_user_token("cancel_refund_user")
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "cancel_refund_user").first()
    finally:
        db.close()

    started = asyncio.Event()
    cancelled_seen = False

    async def _cancellable_prefetch(words, voice="en-GB-SoniaNeural", rate="0%", pitch="0%"):
        nonlocal cancelled_seen
        from services.tts_service import _tts_dispatch_observer, normalize_for_cache
        obs = _tts_dispatch_observer.get()
        # Simulate word 0 dispatched before cancellation
        if obs is not None:
            obs(normalize_for_cache(f"{words[0]}_0%_0%", voice))
        started.set()
        try:
            await asyncio.sleep(10)
        except asyncio.CancelledError:
            cancelled_seen = True
            raise

    monkeypatch.setattr(tts_service, "prefetch_words", _cancellable_prefetch)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/tts/prefetch",
        "headers": [
            (b"authorization", f"Bearer {token}".encode("latin-1")),
            (b"x-forwarded-for", b"198.51.100.140"),
        ],
        "client": ("127.0.0.1", 12345),
    }
    req_obj = Request(scope)
    bg = BackgroundTasks()
    body = tts_routes.PrefetchRequest(words=[f"cancel_w_{i}" for i in range(10)], voice="en-GB-SoniaNeural")

    res = await tts_routes.prefetch_audio(body, req_obj, bg, current_user=user)
    assert res["status"] == "prefetching_started"
    assert len(bg.tasks) == 1

    bg_task = asyncio.create_task(bg.tasks[0]())
    await asyncio.wait_for(started.wait(), timeout=2.0)
    bg_task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await bg_task
    assert cancelled_seen is True

    # Only 1 slot (cancel_w_0 dispatched) should remain consumed out of 45; 9 unspent slots refunded -> 44 remaining!
    user_bucket = limiter._requests.get(f"user:{user.id}:tts", [])
    assert len(user_bucket) == 1, f"Expected 1 spent slot after 9 refunded on cancel, got {len(user_bucket)}"


@pytest.mark.asyncio
async def test_synthesize_speech_disk_first_and_fallback_when_active_task_fails(tmp_path, monkeypatch):
    """#8: synthesize_speech checks disk cache before _active_tasks and falls back to disk if _active_tasks fails after file exists."""
    import asyncio

    from services.tts_service import (
        _SHARED_ACTIVE_TASKS,
        TTSService,
        normalize_for_cache,
    )

    svc = TTSService(cache_dir=str(tmp_path), speech_key="k")
    _SHARED_ACTIVE_TASKS.clear()
    ck = normalize_for_cache("disk_race_word_0%_0%", "en-GB-SoniaNeural", svc._key_hash)
    cache_file = tmp_path / f"{ck}.mp3"

    # 1. File already on disk AND an active failing task exists -> disk wins immediately
    cache_file.write_bytes(b"READY_ON_DISK")
    failing_task = asyncio.create_task(asyncio.sleep(0))
    await failing_task
    async def _boom():
        raise RuntimeError("azure 500")
    t_fail = asyncio.create_task(_boom())
    _SHARED_ACTIVE_TASKS[ck] = t_fail
    try:
        data, is_cached = await svc.synthesize_speech("disk_race_word", voice="en-GB-SoniaNeural")
        assert data == b"READY_ON_DISK"
        assert is_cached is True
    finally:
        _SHARED_ACTIVE_TASKS.pop(ck, None)
        try:
            await t_fail
        except RuntimeError:
            pass

    # 2. File appears on disk WHILE awaiting an active task that subsequently fails -> fallback reads disk
    cache_file.unlink()
    gate = asyncio.Event()

    async def _fail_after_file_appears():
        await gate.wait()
        cache_file.write_bytes(b"HYDRATED_LATE")
        raise RuntimeError("azure timeout")

    t_late = asyncio.create_task(_fail_after_file_appears())
    _SHARED_ACTIVE_TASKS[ck] = t_late
    try:
        gate.set()
        data2, is_cached2 = await svc.synthesize_speech("disk_race_word", voice="en-GB-SoniaNeural")
        assert data2 == b"HYDRATED_LATE"
        assert is_cached2 is True
    finally:
        _SHARED_ACTIVE_TASKS.pop(ck, None)


@pytest.mark.asyncio
async def test_real_prefetch_words_refunds_cached_word_via_tracker(tmp_path, monkeypatch):
    """#11: Real TTSService.prefetch_words refunds cached words cleanly via PrefetchBudgetTracker without dead tuple path."""
    import services.tts_service as tts_mod
    from routes.tts_routes import PrefetchBudgetTracker
    from services.tts_service import (
        TTSService,
        _tts_prefetch_refund_ctx,
        normalize_for_cache,
    )

    svc = TTSService(cache_dir=str(tmp_path), speech_key="mock_key")
    cached_ck = normalize_for_cache("cached_in_batch_0%_0%", "en-GB-SoniaNeural", svc._key_hash)
    uncached_ck = normalize_for_cache("uncached_in_batch_0%_0%", "en-GB-SoniaNeural", svc._key_hash)
    (tmp_path / f"{cached_ck}.mp3").write_bytes(b"cached_bytes")

    http_calls = []

    class MockResp:
        status_code = 200
        content = b"\xff\xf3synth_bytes"
        text = "OK"

    class MockClient:
        is_closed = False

        async def post(self, url, headers=None, content=None):
            http_calls.append(content)
            return MockResp()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockClient())
    refunded_total = 0

    def _refund(n: int) -> int:
        nonlocal refunded_total
        refunded_total += n
        return n

    tracker = PrefetchBudgetTracker("test:actor", {cached_ck, uncached_ck}, _refund)
    tok = _tts_prefetch_refund_ctx.set(tracker)
    try:
        res = await svc.prefetch_words(["cached_in_batch", "uncached_in_batch"], voice="en-GB-SoniaNeural")
    finally:
        _tts_prefetch_refund_ctx.reset(tok)

    assert res["cached"] == 1
    assert res["synthesized"] == 1
    assert len(http_calls) == 1
    assert refunded_total == 1





