import base64
import json
import os
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import config
import models
from auth import create_access_token
from database import Base, SessionLocal, engine
from main import app
from services.audio_serve import (
    _dir_hash,
    admit_and_write_audio,
    get_audio_cache_stats,
    is_audio_cache_full,
    maybe_trigger_audio_cache_alert,
)
from services.tts_service import TTSService

Base.metadata.create_all(bind=engine)
client = TestClient(app)


def _admin_headers():
    db = SessionLocal()
    try:
        admin = db.query(models.User).filter(models.User.role == "admin").first()
        if not admin:
            admin = models.User(
                username="audio_ceiling_admin",
                password_hash="x",
                role="admin",
                is_approved=True,
                token_version=0,
            )
            db.add(admin)
            db.commit()
            db.refresh(admin)
        tok = create_access_token({"sub": str(admin.id), "role": "admin", "tv": admin.token_version or 0})
        return {"Authorization": f"Bearer {tok}"}
    finally:
        db.close()


def test_admit_ceiling_warning_full_overwrite_and_stale_tmp(tmp_path, monkeypatch):
    cache_dir = tmp_path / "audio_cache"
    cache_dir.mkdir()
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(cache_dir))
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 100)
    monkeypatch.setattr(config, "AUDIO_CACHE_WARN_RATIO", 0.85)
    monkeypatch.setattr(config, "AUDIO_CACHE_ALERT_COOLDOWN_SECONDS", 3600)

    alerts = []

    def fake_send(used_bytes, max_bytes, audio_files, level="warning"):
        alerts.append((used_bytes, max_bytes, audio_files, level))
        return True

    monkeypatch.setattr("services.email_service.send_audio_cache_alert_sync", fake_send)

    # 50 bytes -> ok, no alert
    ok, status, _ = admit_and_write_audio(cache_dir, "k1", b"a" * 50)
    assert ok is True
    assert status == "ok"
    time.sleep(0.05)
    assert alerts == []

    # +40 bytes = 90 bytes >= 85 -> warning, alert fired
    ok, status, _ = admit_and_write_audio(cache_dir, "k2", b"b" * 40)
    assert ok is True
    assert status == "warning"
    for _ in range(20):
        if len(alerts) == 1:
            break
        time.sleep(0.02)
    assert len(alerts) == 1
    assert alerts[0][3] == "warning"

    # Overwrite k2 shrinking to 30 bytes succeeds and drops total to 80
    ok, status, stats = admit_and_write_audio(cache_dir, "k2", b"c" * 30)
    assert ok is True
    assert stats["audio_bytes"] == 80
    assert status == "ok"

    # Stale >1h .tmp should be swept cleanly before admission check
    stale_tmp = cache_dir / ".orphan.pid.tmp"
    stale_tmp.write_bytes(b"z" * 90)
    old_t = time.time() - 4000
    os.utime(stale_tmp, (old_t, old_t))

    # Add k3 = 20 bytes -> reaches exact 100 bytes (full), stale tmp swept!
    ok, status, stats = admit_and_write_audio(cache_dir, "k3", b"d" * 20)
    assert ok is True
    assert not stale_tmp.exists()
    assert status == "full"
    assert stats["audio_bytes"] == 100
    for _ in range(20):
        if len(alerts) == 2:
            break
        time.sleep(0.02)
    assert alerts[-1][3] == "full"

    # Attempt growing overwrite of k1 (50 -> 60 would be 110 > 100) -> refused without clobbering k1
    ok, status, _ = admit_and_write_audio(cache_dir, "k1", b"x" * 60)
    assert ok is False
    assert status == "full"
    assert (cache_dir / "k1.mp3").read_bytes() == b"a" * 50

    # Existing files never auto-deleted
    assert sorted(p.name for p in cache_dir.glob("*.mp3")) == ["k1.mp3", "k2.mp3", "k3.mp3"]


def test_alert_dedupe_and_failure_backoff(tmp_path, monkeypatch):
    cache_dir = tmp_path / "alert_cache"
    cache_dir.mkdir()
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 100)
    monkeypatch.setattr(config, "AUDIO_CACHE_ALERT_COOLDOWN_SECONDS", 3600)
    monkeypatch.setattr(config, "AUDIO_CACHE_ALERT_FAILURE_BACKOFF_SECONDS", 300)

    calls = []

    def fail_send(*args, **kwargs):
        calls.append("fail")
        return False

    monkeypatch.setattr("services.email_service.send_audio_cache_alert_sync", fail_send)
    stats = {"audio_files": 1, "audio_bytes": 90, "audio_limit_bytes": 100, "audio_usage_percent": 90.0}

    assert maybe_trigger_audio_cache_alert(cache_dir, "warning", stats, background=False) is True
    # Second trigger immediately suppressed by failure backoff
    assert maybe_trigger_audio_cache_alert(cache_dir, "warning", stats, background=False) is False
    assert calls == ["fail"]

    # Directory isolation check: another directory has separate state/lock
    other_dir = tmp_path / "other_cache"
    other_dir.mkdir()
    assert _dir_hash(cache_dir.resolve()) != _dir_hash(other_dir.resolve())
    assert maybe_trigger_audio_cache_alert(other_dir, "warning", stats, background=False) is True
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_tts_service_returns_bytes_when_full_and_skips_prefetch(tmp_path, monkeypatch):
    cache_dir = tmp_path / "tts_full_cache"
    cache_dir.mkdir()
    (cache_dir / "existing.mp3").write_bytes(b"\xff\xf3" + b"0" * 98)

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(cache_dir))
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 100)
    monkeypatch.setattr("services.email_service.send_audio_cache_alert_sync", lambda *a, **k: False)

    svc = TTSService(speech_key="test-key", speech_region="southeastasia", cache_dir=cache_dir)

    class FakeResp:
        status_code = 200
        content = b"\xff\xf3" + b"9" * 40

    class FakeClient:
        async def post(self, *args, **kwargs):
            return FakeResp()

    monkeypatch.setattr("services.tts_service.get_shared_http_client", lambda: FakeClient())

    # Foreground playback still receives bytes even though disk cache is full
    audio_bytes, from_cache = await svc.synthesize_speech("newword")
    assert from_cache is False
    assert audio_bytes == FakeResp.content
    assert list(cache_dir.glob("*.mp3")) == [cache_dir / "existing.mp3"]

    # Prefetch refuses to dispatch Azure when cache is full
    called = False

    async def fail_if_called(*args, **kwargs):
        nonlocal called
        called = True
        return b"", False

    monkeypatch.setattr(svc, "synthesize_speech", fail_if_called)
    res = await svc.prefetch_words(["apple", "banana"])
    assert res["cache_full"] is True
    assert res["synthesized"] == 0
    assert called is False


def test_render_pending_upload_507_worker_and_admin_disk(tmp_path, monkeypatch):
    cache_dir = tmp_path / "render_cache"
    cache_dir.mkdir()
    (cache_dir / "fill.mp3").write_bytes(b"\xff\xf3" + b"0" * 98)

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(cache_dir))
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 100)
    monkeypatch.setattr(config, "AUDIO_CACHE_WARN_RATIO", 0.85)
    monkeypatch.setattr("services.email_service.send_audio_cache_alert_sync", lambda *a, **k: False)

    headers = _admin_headers()
    key = "a" * 32
    db = SessionLocal()
    try:
        db.query(models.RenderJob).filter(models.RenderJob.cache_key == key).delete()
        db.query(models.AudioCache).filter(models.AudioCache.cache_key == key).delete()
        db.add(
            models.RenderJob(
                cache_key=key,
                text="fulltest",
                voice="local-nu-anh-nhe",
                rate="0%",
                pitch="0%",
                status="pending",
                attempts=1,
            )
        )
        db.commit()
    finally:
        db.close()

    try:
        # /pending must return [] without claiming job to processing
        r_pending = client.get("/api/render/pending?limit=10", headers=headers)
        assert r_pending.status_code == 200
        assert r_pending.json() == []

        # Simulate already-claimed job hitting /upload while full -> 507 + Retry-After + attempts decremented + status pending
        mp3_b64 = base64.b64encode(b"ID3" + b"\x00" * 120).decode("ascii")
        r_up = client.post("/api/render/upload", json={"cache_key": key, "mp3_base64": mp3_b64}, headers=headers)
        assert r_up.status_code == 507
        assert r_up.headers.get("Retry-After") == "300"

        db = SessionLocal()
        try:
            job = db.get(models.RenderJob, key)
            assert job.status == "pending"
            assert job.attempts == 0
            assert db.get(models.AudioCache, key) is None
        finally:
            db.close()

        # Verify mac_worker distinguishes 507 cleanly without calling /fail
        import types
        monkeypatch.setitem(sys.modules, "soundfile", types.SimpleNamespace())
        root_dir = Path(__file__).resolve().parent.parent.parent
        monkeypatch.syspath_prepend(str(root_dir / "tools"))
        import importlib
        mac_worker = importlib.import_module("mac_worker")

        class FakeSession:
            def post(self, url, json, headers, timeout):
                class R:
                    status_code = 507
                    text = "full"
                    headers = {"Retry-After": "120"}
                return R()

        status, retry_after = mac_worker.upload_job_audio(FakeSession(), "http://localhost", "tok", key, b"ID3" + b"\x00" * 120)
        assert status == "full"
        assert retry_after == 120

        # Verify /api/admin/disk includes quota + SQL DB stats
        r_disk = client.get("/api/admin/disk", headers=headers)
        assert r_disk.status_code == 200
        d = r_disk.json()
        assert d["audio_files"] == 1
        assert d["audio_bytes"] == 100
        assert d["audio_limit_bytes"] == 100
        assert d["audio_cache_status"] == "full"
        assert "db_audio_rows" in d
        assert "db_audio_bytes" in d
    finally:
        db = SessionLocal()
        try:
            db.query(models.RenderJob).filter(models.RenderJob.cache_key == key).delete()
            db.query(models.AudioCache).filter(models.AudioCache.cache_key == key).delete()
            db.commit()
        finally:
            db.close()


def test_config_env_parsers_and_escalation_failure_backoff(tmp_path, monkeypatch):
    monkeypatch.setenv("TEST_INT_EMPTY", "")
    monkeypatch.setenv("TEST_INT_BAD", "abc")
    monkeypatch.setenv("TEST_FLOAT_EMPTY", " ")
    monkeypatch.setenv("TEST_FLOAT_BAD", "nan_x")
    monkeypatch.setenv("TEST_FLOAT_NAN", "nan")
    assert config._env_int("TEST_INT_EMPTY", 1024) == 1024
    assert config._env_int("TEST_INT_BAD", 1024) == 1024
    assert config._env_float("TEST_FLOAT_EMPTY", 0.85) == 0.85
    assert config._env_float("TEST_FLOAT_BAD", 0.85) == 0.85
    assert config._env_float("TEST_FLOAT_NAN", 0.85) == 0.85

    cache_dir = tmp_path / "escalate_cache"
    cache_dir.mkdir()
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 100)
    monkeypatch.setattr(config, "AUDIO_CACHE_ALERT_COOLDOWN_SECONDS", 3600)
    monkeypatch.setattr(config, "AUDIO_CACHE_ALERT_FAILURE_BACKOFF_SECONDS", 300)

    outcomes = [True, False, False]
    seen_levels = []

    def fake_send(used_bytes, max_bytes, audio_files, level="warning"):
        seen_levels.append(level)
        return outcomes.pop(0) if outcomes else False

    monkeypatch.setattr("services.email_service.send_audio_cache_alert_sync", fake_send)
    warn_stats = {"audio_files": 1, "audio_bytes": 90, "audio_limit_bytes": 100, "audio_usage_percent": 90.0}
    full_stats = {"audio_files": 2, "audio_bytes": 100, "audio_limit_bytes": 100, "audio_usage_percent": 100.0}

    # 1. Warning succeeds -> sets prev_level="warning"
    assert maybe_trigger_audio_cache_alert(cache_dir, "warning", warn_stats, background=False) is True
    # 2. First escalation warning->full fires immediately, but fails
    assert maybe_trigger_audio_cache_alert(cache_dir, "full", full_stats, background=False) is True
    # 3. Subsequent full trigger within 5-min backoff MUST be suppressed (no stampede!)
    assert maybe_trigger_audio_cache_alert(cache_dir, "full", full_stats, background=False) is False
    assert seen_levels == ["warning", "full"]
