"""Focused regression & feature tests for backend hardening, VPS optimizations,
lapse_count tracking, and GET /api/sync/stats/overview."""

import inspect as py_inspect
import json
import uuid
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import config
import models
import pytest
from auth import (
    _revoked_jti_exp,
    _revoked_tokens,
    create_access_token,
    hash_password,
    revoke_token,
)
from database import (
    Base,
    SessionLocal,
    apply_schema_migrations,
    engine,
    get_db,
    initialize_database,
)
from fastapi.testclient import TestClient
from main import app
from middleware.rate_limiter import limiter
from services.audio_serve import admit_and_write_audio, is_audio_cache_full
from services.ipu_srs import calculate_next_review_ipu, vn_today_str
from services.sync_revision import etag_matches
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from tools.vocab_pipeline.seed_library import seed_library_if_needed

client = TestClient(app)


def _create_user(db, username: str, *, role: str = "user", auth_provider: str = "local", password: str = "pass1234"):
    u = models.User(
        username=username,
        full_name=username,
        hashed_password=hash_password(password),
        role=role,
        is_approved=True,
        auth_provider=auth_provider,
        token_version=0,
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _make_token(user: models.User) -> str:
    return create_access_token({"sub": str(user.id), "username": user.username, "role": user.role, "tv": user.token_version or 0})


# ---------------------------------------------------------------------------
# 1. P0 Security & Data Integrity
# ---------------------------------------------------------------------------

def test_p0_tts_request_is_admin_checks_db_revocation():
    """_request_is_admin must pass db=db to is_token_revoked so cross-worker DB revocations apply."""
    from routes.tts_routes import _request_is_admin
    from starlette.requests import Request

    db = SessionLocal()
    try:
        admin = _create_user(db, f"adm_rev_{uuid.uuid4().hex[:8]}", role="admin")
        tok = _make_token(admin)
        revoke_token(tok, db=db)

        # Simulate a fresh worker process with empty in-memory revocation cache
        _revoked_tokens.clear()
        _revoked_jti_exp.clear()

        req = Request({
            "type": "http",
            "method": "POST",
            "path": "/api/tts",
            "headers": [(b"authorization", f"Bearer {tok}".encode())],
            "client": ("127.0.0.1", 12345),
        })
        assert _request_is_admin(req, db) is False
    finally:
        db.close()


def test_p0_sqlite_pragmas_configured():
    with engine.connect() as conn:
        assert conn.execute(text("PRAGMA foreign_keys")).scalar() == 1
        assert conn.execute(text("PRAGMA busy_timeout")).scalar() == 15000
        assert conn.execute(text("PRAGMA cache_size")).scalar() == -32000
        assert conn.execute(text("PRAGMA temp_store")).scalar() == 2  # MEMORY
        assert conn.execute(text("PRAGMA mmap_size")).scalar() == 268435456


def test_p0_delete_account_cleans_all_7_omitted_tables():
    db = SessionLocal()
    try:
        suffix = uuid.uuid4().hex[:8]
        u = _create_user(db, f"del_full_{suffix}")
        lid = f"delword_{suffix}#n"
        sid = f"lib-del-{suffix}"
        db.add(models.WordBankLemma(lemma_id=lid, word=f"delword_{suffix}", pos="n", status="published"))
        db.add(models.LibrarySet(id=sid, slug=f"slug-{suffix}", title="Del Set", track="essential_1000", is_published=True))
        db.flush()
        db.add_all([
            models.UserLibraryEnrollment(user_id=u.id, set_id=sid, last_position=1),
            models.UserLemmaProgress(user_id=u.id, lemma_id=lid, stage=2, state="learning", lapse_count=1),
            models.UserLemmaStar(user_id=u.id, lemma_id=lid),
            models.LibraryRevertOp(user_id=u.id, client_op_id=f"rev-{suffix}", lemma_id=lid),
            models.LibraryProgressOp(user_id=u.id, client_op_id=f"prog-{suffix}", lemma_id=lid, studied_date="2026-12-01", is_known=True),
            models.StudyPreference(user_id=u.id, daily_new_limit=15),
            models.ExtensionImport(user_id=u.id, card_id=f"c-{suffix}", set_id="s1"),
        ])
        db.commit()
        uid = u.id
        tok = _make_token(u)
    finally:
        db.close()

    resp = client.delete("/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
    assert resp.status_code == 200, resp.text

    db = SessionLocal()
    try:
        assert db.get(models.User, uid) is None
        for model_cls in (
            models.UserLibraryEnrollment,
            models.UserLemmaProgress,
            models.UserLemmaStar,
            models.LibraryRevertOp,
            models.LibraryProgressOp,
            models.StudyPreference,
            models.ExtensionImport,
        ):
            assert db.query(model_cls).filter(model_cls.user_id == uid).count() == 0
    finally:
        db.close()


def test_p0_link_legacy_truncates_long_username_and_migrates_all_tables():
    db = SessionLocal()
    try:
        suffix = uuid.uuid4().hex[:6]
        long_legacy_name = ("a" * 42) + "_" + suffix  # 49 chars -> appending _migrated_<id> would exceed 50!
        legacy = _create_user(db, long_legacy_name, auth_provider="local", password="legacy_pw_123")
        target = _create_user(db, f"google_tgt_{suffix}", auth_provider="google", password="random_pw")
        lid = f"linkw_{suffix}#n"
        sid = f"lib-link-{suffix}"
        db.add(models.WordBankLemma(lemma_id=lid, word=f"linkw_{suffix}", pos="n", status="published"))
        db.add(models.LibrarySet(id=sid, slug=f"link-slug-{suffix}", title="Link Set", track="essential_1000", is_published=True))
        db.flush()
        # Same-day activity on BOTH accounts to verify UNIQUE(user_id, activity_date) merge!
        db.add(models.UserActivityLog(user_id=legacy.id, activity_date="2026-12-10", cards_studied=5, reviews_count=5))
        db.add(models.UserActivityLog(user_id=target.id, activity_date="2026-12-10", cards_studied=7, reviews_count=7))
        db.add(models.UserLibraryEnrollment(user_id=legacy.id, set_id=sid, last_position=4))
        db.add(models.UserLemmaProgress(user_id=legacy.id, lemma_id=lid, stage=3, state="learning", lapse_count=2))
        db.add(models.UserLemmaStar(user_id=legacy.id, lemma_id=lid))
        db.add(models.ExtensionImport(user_id=legacy.id, card_id=f"extc-{suffix}", set_id="s-ext"))
        db.add(models.StudyPreference(user_id=legacy.id, daily_new_limit=35))
        db.commit()
        legacy_id, target_id = legacy.id, target.id
        target_tok = _make_token(target)
    finally:
        db.close()

    resp = client.post(
        "/api/auth/link-legacy-account",
        headers={"Authorization": f"Bearer {target_tok}"},
        json={"legacy_username": long_legacy_name, "legacy_password": "legacy_pw_123"},
    )
    assert resp.status_code == 200, resp.text

    db = SessionLocal()
    try:
        legacy_after = db.get(models.User, legacy_id)
        assert len(legacy_after.username) <= 50
        assert legacy_after.is_approved is False
        merged_act = db.query(models.UserActivityLog).filter_by(user_id=target_id, activity_date="2026-12-10").one()
        assert merged_act.cards_studied == 12
        assert db.get(models.UserLibraryEnrollment, (target_id, sid)) is not None
        migrated_lp = db.get(models.UserLemmaProgress, (target_id, lid))
        assert migrated_lp is not None and migrated_lp.stage == 3 and migrated_lp.lapse_count == 2
        assert db.get(models.UserLemmaStar, (target_id, lid)) is not None
        assert db.query(models.ExtensionImport).filter_by(user_id=target_id, card_id=f"extc-{suffix}").count() == 1
        pref = db.get(models.StudyPreference, target_id)
        assert pref is not None and pref.daily_new_limit == 35
    finally:
        db.close()


def test_p0_approve_by_token_post_is_sync_and_rate_limited():
    from routes.auth_routes import approve_user_by_token_post

    assert not py_inspect.iscoroutinefunction(approve_user_by_token_post)
    limiter.reset()
    headers = {"X-Real-IP": "198.51.100.201"}
    for _ in range(15):
        r = client.post("/api/admin/approve-by-token", json={"token": "invalid-tok"}, headers=headers)
        assert r.status_code == 400
    r16 = client.post("/api/admin/approve-by-token", json={"token": "invalid-tok"}, headers=headers)
    assert r16.status_code == 429


# ---------------------------------------------------------------------------
# 2. P1 Security, Races & Functional Bugs
# ---------------------------------------------------------------------------

def test_p1_cors_allows_patch_and_asgi_security_headers():
    preflight = client.options(
        "/api/library/admin/lemmas/test",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "PATCH",
        },
    )
    assert preflight.status_code == 200
    assert "PATCH" in preflight.headers.get("access-control-allow-methods", "")

    r = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
    assert r.status_code == 200
    assert r.headers.get("strict-transport-security") == "max-age=31536000; includeSubDomains"
    assert r.headers.get("cross-origin-opener-policy") == "same-origin-allow-popups"
    assert r.headers.get("cross-origin-embedder-policy") == "credentialless"
    assert r.headers.get("x-frame-options") == "SAMEORIGIN"
    assert r.headers.get("x-content-type-options") == "nosniff"
    assert r.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert "default-src" in r.headers.get("content-security-policy", "")


def test_p1_is_in_cmu_uses_preloaded_dict_no_sqlite(monkeypatch):
    import eng_to_ipa
    from services.context_lookup_service import _is_in_cmu
    from services.phonetics_service import _CMU_DICT, is_in_cmu

    assert _CMU_DICT is not None and len(_CMU_DICT) > 10000

    def _boom(*_args, **_kwargs):
        raise AssertionError("eng_to_ipa.isin_cmu must not be called when _CMU_DICT is preloaded")

    monkeypatch.setattr(eng_to_ipa, "isin_cmu", _boom)
    assert is_in_cmu("acquire") is True
    assert _is_in_cmu("acquire") is True
    assert _is_in_cmu("zzzznotawordxyz") is False


def test_p1_etag_weak_and_list_matching_on_sync_and_library(auth_user):
    assert etag_matches('W/"abc"', '"abc"') is True
    assert etag_matches('"other", W/"abc"', '"abc"') is True
    assert etag_matches('*', '"abc"') is True
    assert etag_matches('"wrong"', '"abc"') is False

    headers = {"Authorization": f"Bearer {auth_user['token']}"}
    r1 = client.get("/api/sync/data", headers=headers)
    assert r1.status_code == 200
    etag = r1.headers["etag"]
    r_weak = client.get("/api/sync/data", headers={**headers, "If-None-Match": f"W/{etag}"})
    assert r_weak.status_code == 304
    r_list = client.get("/api/sync/data", headers={**headers, "If-None-Match": f'"deadbeef", W/{etag}'})
    assert r_list.status_code == 304

    rm1 = client.get("/api/library/manifest")
    assert rm1.status_code == 200
    metag = rm1.headers["etag"]
    rm_weak = client.get("/api/library/manifest", headers={"If-None-Match": f"W/{metag}"})
    assert rm_weak.status_code == 304


def test_p1_suggest_cache_invalidated_on_admin_lemma_update(tmp_path):
    db_file = tmp_path / "suggest_inval.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override
    try:
        with TestingSession() as db:
            adm = _create_user(db, "adm_sug", role="admin")
            adm_tok = _make_token(adm)
            db.add(models.WordBankLemma(
                lemma_id="zephyr#n", word="zephyr", pos="n",
                meaning_vi="gió nhẹ", short_meaning_vi="gió nhẹ", status="published",
            ))
            db.commit()

        from routes.dictionary_routes import invalidate_suggest_cache
        invalidate_suggest_cache()
        r1 = client.get("/api/dict/suggest?q=zeph")
        assert r1.status_code == 200
        assert r1.json()["items"][0]["meaning"] == "gió nhẹ"

        # Admin edits short_meaning_vi -> suggest must immediately reflect new meaning!
        rp = client.patch(
            "/api/library/admin/lemmas/zephyr%23n",
            headers={"Authorization": f"Bearer {adm_tok}"},
            json={"short_meaning_vi": "làn gió tây dịu nhẹ"},
        )
        assert rp.status_code == 200
        r2 = client.get("/api/dict/suggest?q=zeph")
        assert r2.status_code == 200
        assert r2.json()["items"][0]["meaning"] == "làn gió tây dịu nhẹ"
    finally:
        app.dependency_overrides.pop(get_db, None)
        eng.dispose()


def test_p1_rate_limits_and_input_validation(monkeypatch):
    limiter.reset()
    # 1. /api/phonetics rejects >200 chars
    assert client.get("/api/phonetics", params={"word": "a" * 201}).status_code == 422

    # 2. /api/feedback rejects context_info > 4KB
    r_fb = client.post(
        "/api/feedback",
        json={"message": "Valid msg", "context_info": {"blob": "x" * 5000}},
        headers={"X-Real-IP": "198.51.100.210"},
    )
    assert r_fb.status_code == 400

    # 3. /api/admin/schedules rejects invalid YYYY-MM-DD
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}
    r_sched = client.post(
        "/api/admin/schedules",
        headers=admin_headers,
        json={"set_id": "s1", "set_title": "T1", "scheduled_date": "2026-02-30"},
    )
    assert r_sched.status_code == 400

    # 4. /api/extension/pair/poll is rate limited (60/min)
    poll_headers = {"X-Real-IP": "198.51.100.211"}
    for _ in range(60):
        rp = client.post("/api/extension/pair/poll", json={"code": "ABCD2345", "pair_secret": "s" * 20}, headers=poll_headers)
        assert rp.status_code == 200
    assert client.post("/api/extension/pair/poll", json={"code": "ABCD2345", "pair_secret": "s" * 20}, headers=poll_headers).status_code == 429

    # 5. /api/library/admin/* enforces LIBRARY_ENABLED=False -> 503
    monkeypatch.setattr(config, "LIBRARY_ENABLED", False)
    assert client.get("/api/library/admin/review-queue", headers=admin_headers).status_code == 503
    assert client.patch("/api/library/admin/lemmas/any", headers=admin_headers, json={"meaning_vi": "x"}).status_code == 503


@pytest.mark.asyncio
async def test_p1_tts_male_voice_gender_and_audio_cache_incremental_usage(tmp_path, monkeypatch):
    import services.audio_serve as audio_mod
    import services.tts_service as tts_mod

    cache_dir = tmp_path / "audio_inc"
    cache_dir.mkdir()
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(cache_dir))
    monkeypatch.setattr(config, "AUDIO_CACHE_MAX_BYTES", 10_000)

    # 1. Verify xml:gender='Male' for male voices and 'Female' for female voices
    captured = []

    class FakeResp:
        status_code = 200
        content = b"\xff\xf3" + b"0" * 40
        text = "OK"

    class FakeClient:
        is_closed = False

        async def post(self, url, headers=None, content=None):
            captured.append(content.decode("utf-8"))
            return FakeResp()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: FakeClient())
    svc = tts_mod.TTSService(speech_key="mock_k", speech_region="eastus", cache_dir=cache_dir)
    await svc.synthesize_speech("gentleman", voice="en-GB-RyanNeural")
    assert "xml:gender='Male'" in captured[-1]
    await svc.synthesize_speech("christopher", voice="en-US-ChristopherNeural")
    assert "xml:gender='Male'" in captured[-1]
    await svc.synthesize_speech("lady", voice="en-GB-SoniaNeural")
    assert "xml:gender='Female'" in captured[-1]

    # 2. Verify incremental usage tracking avoids O(N) os.scandir on subsequent writes & checks
    scan_calls = 0
    real_scan = audio_mod._scan_dir_usage

    def _counting_scan(*args, **kwargs):
        nonlocal scan_calls
        scan_calls += 1
        return real_scan(*args, **kwargs)

    monkeypatch.setattr(audio_mod, "_scan_dir_usage", _counting_scan)
    fresh_dir = tmp_path / "inc_only"
    fresh_dir.mkdir()
    ok1, _, _ = admit_and_write_audio(fresh_dir, "k1", b"1" * 100)
    ok2, _, _ = admit_and_write_audio(fresh_dir, "k2", b"2" * 100)
    ok3, _, stats3 = admit_and_write_audio(fresh_dir, "k3", b"3" * 100)
    full, stats_f = is_audio_cache_full(fresh_dir, 50)
    assert ok1 and ok2 and ok3 and not full
    assert stats3["audio_files"] == 3 and stats3["audio_bytes"] == 300
    assert stats_f["audio_bytes"] == 300
    # Only the very first write scanned the directory; writes 2, 3 and is_audio_cache_full were O(1)!
    assert scan_calls == 1


def test_p1_sheet_caps_tabs_and_scraper_does_not_log_key_prefix(monkeypatch, capsys, caplog):
    import services.quizlet_scraper as qs
    import services.sheet_service as ss

    # 25 tabs in htmlview -> sheet_service fetches at most 20 tabs
    tabs_html = "".join(
        f'items.push({{name: "Tab {i}", pageUrl: "https://docs.google.com/spreadsheets/d/abc/htmlview?gid={i}", gid: "{i}"}});'
        for i in range(25)
    )
    fetched_csv_urls = []

    def _fake_fetch(url: str) -> str:
        if "htmlview" in url:
            return f"<html><title>Big Sheet</title><script>{tabs_html}</script></html>"
        fetched_csv_urls.append(url)
        return '"Unit 1","https://quizlet.com/12345/test"\n'

    monkeypatch.setattr(ss, "_fetch_url_sync", _fake_fetch)
    import asyncio
    res = asyncio.run(ss.parse_google_sheet_url("https://docs.google.com/spreadsheets/d/abc123/edit"))
    assert res["tabsCount"] == 20
    assert len(fetched_csv_urls) == 20

    # ScraperAPI logs must NEVER include any prefix of SCRAPER_API_KEY
    secret_key = "SUPERSECRETKEY987654321"

    def _fail_urlopen(*_args, **_kwargs):
        raise RuntimeError("network fail")

    monkeypatch.setattr(qs.urllib.request, "urlopen", _fail_urlopen)
    with pytest.raises(RuntimeError):
        qs._fetch_via_scraperapi("https://quizlet.com/12345/set", api_keys=[secret_key])
    out = capsys.readouterr().out + caplog.text
    assert secret_key[:6] not in out
    assert secret_key not in out


def test_p1_migration_dedups_activity_logs_and_creates_indexes(tmp_path):
    db_file = tmp_path / "dedup_idx.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    try:
        # Simulate pre-migration DB without UNIQUE constraint on user_activity_logs
        with eng.begin() as conn:
            conn.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(50))"))
            conn.execute(text("INSERT INTO users (id, username) VALUES (1, 'u1')"))
            conn.execute(text(
                "CREATE TABLE user_activity_logs ("
                "id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, activity_date VARCHAR(10) NOT NULL, "
                "cards_studied INTEGER DEFAULT 0, reviews_count INTEGER DEFAULT 0, correct_count INTEGER DEFAULT 0, "
                "incorrect_count INTEGER DEFAULT 0, study_seconds INTEGER DEFAULT 0, tts_count INTEGER DEFAULT 0, ai_count INTEGER DEFAULT 0)"
            ))
            conn.execute(text(
                "INSERT INTO user_activity_logs (user_id, activity_date, cards_studied, reviews_count) VALUES (1, '2026-12-01', 4, 6)"
            ))
            conn.execute(text(
                "INSERT INTO user_activity_logs (user_id, activity_date, cards_studied, reviews_count) VALUES (1, '2026-12-01', 3, 2)"
            ))

        initialize_database(target_engine=eng)
        apply_schema_migrations(target_engine=eng)

        with eng.connect() as conn:
            rows = conn.execute(text("SELECT cards_studied, reviews_count FROM user_activity_logs WHERE user_id=1 AND activity_date='2026-12-01'")).fetchall()
            assert rows == [(7, 8)]
            idx_names = {r[0] for r in conn.execute(text("SELECT name FROM sqlite_master WHERE type='index'")).fetchall()}
            assert "uq_user_activity_user_date" in idx_names
            assert "ix_word_bank_lower_word" in idx_names
            assert "ix_word_bank_status_freq" in idx_names
            assert "ix_render_jobs_status_created" in idx_names
            assert "ix_deleted_sets_user_set" in idx_names
            assert "ix_deleted_folders_user_folder" in idx_names
            assert "ix_study_schedules_date_class" in idx_names
            assert "ix_feedbacks_status_created" in idx_names

        cols = {c["name"] for c in inspect(eng).get_columns("user_lemma_progress")}
        assert "lapse_count" in cols
    finally:
        eng.dispose()


# ---------------------------------------------------------------------------
# 3. Seed Fast-Path, Deep Health & Deploy/CI Hardening
# ---------------------------------------------------------------------------

def test_seed_library_fast_path_skips_unchanged_and_reruns_on_change(tmp_path):
    db_file = tmp_path / "seed_fast.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    initialize_database(target_engine=eng)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=eng)

    seed_dir = tmp_path / "seed"
    seed_dir.mkdir()
    bank = seed_dir / "word_bank.jsonl"
    sets = seed_dir / "library_sets.json"

    bank.write_text(
        json.dumps({"lemma_id": "alpha#n", "word": "alpha", "pos": "n", "meaning_vi": "an-pha", "status": "published"}) + "\n",
        encoding="utf-8",
    )
    sets.write_text(
        json.dumps([{"id": "lib-s1", "slug": "s1", "title": "Set 1", "track": "essential_1000", "lemma_ids": ["alpha#n"]}]),
        encoding="utf-8",
    )

    try:
        with Session() as db:
            r1 = seed_library_if_needed(db, seed_dir=seed_dir)
            assert r1 is not None and r1["lemmas_inserted"] == 1 and r1["sets_inserted"] == 1

            # Second call with unchanged files -> fast-path skip!
            r2 = seed_library_if_needed(db, seed_dir=seed_dir)
            assert r2 is not None and r2.get("skipped_unchanged") == 1

            # Modify seed file -> fingerprint changes, re-seeds new lemma!
            bank.write_text(
                bank.read_text(encoding="utf-8")
                + json.dumps({"lemma_id": "beta#n", "word": "beta", "pos": "n", "meaning_vi": "bê-ta", "status": "published"}) + "\n",
                encoding="utf-8",
            )
            r3 = seed_library_if_needed(db, seed_dir=seed_dir)
            assert r3 is not None and r3.get("skipped_unchanged") is None and r3["lemmas_inserted"] == 1
    finally:
        eng.dispose()


def test_deep_health_endpoint_and_deploy_configs():
    r_basic = client.get("/api/health")
    assert r_basic.status_code == 200
    assert r_basic.json() == {"status": "healthy"}

    r_deep = client.get("/api/health?deep=1")
    assert r_deep.status_code == 200
    body = r_deep.json()
    assert body["status"] in ("healthy", "degraded")
    assert body["db"]["ok"] is True
    assert "library_seed" in body
    assert isinstance(body["library_seed"]["lemmas"], int)
    assert isinstance(body["library_seed"]["sets"], int)

    repo_root = Path(__file__).resolve().parents[2]
    assert 'HEALTH_RETRIES="${HEALTH_RETRIES:-45}"' in (repo_root / "deploy" / "vps-auto-deploy.sh").read_text(encoding="utf-8")
    for wf in ("deploy-vps.yml", "cron-vps-sync.yml"):
        wf_text = (repo_root / ".github" / "workflows" / wf).read_text(encoding="utf-8")
        assert "/api/health" in wf_text
        assert wf_text.index("/api/health") < wf_text.index("> .git/quizfast-deployed-sha")


# ---------------------------------------------------------------------------
# 4. High-ROI Enablers: lapse_count & GET /api/sync/stats/overview
# ---------------------------------------------------------------------------

def test_lapse_count_increments_on_unknown_and_exposes_camel_case(tmp_path):
    today = vn_today_str()
    # Unit check on ipu_srs
    s1 = calculate_next_review_ipu(None, is_known=False, today_str=today)
    assert s1["lapseCount"] == 1
    s2 = calculate_next_review_ipu(s1, is_known=False, today_str=today)
    assert s2["lapseCount"] == 2
    s3 = calculate_next_review_ipu(s2, is_known=True, today_str=today)
    assert s3["stage"] == 1
    assert s3["lapseCount"] == 2  # preserved on known

    # End-to-end check via /api/library/progress/delta & /api/library/sets/{id}
    db_file = tmp_path / "lapse_e2e.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override
    try:
        with TestingSession() as db:
            u = _create_user(db, "lapse_learner")
            tok = _make_token(u)
            db.add(models.WordBankLemma(lemma_id="stubborn#n", word="stubborn", pos="n", meaning_vi="bướng bỉnh", status="published"))
            db.add(models.LibrarySet(id="lib-lapse", slug="lib-lapse", title="Lapse Set", track="essential_1000", lemma_count=1, is_published=True))
            db.flush()
            db.add(models.LibrarySetItem(set_id="lib-lapse", lemma_id="stubborn#n", position=0))
            db.commit()

        headers = {"Authorization": f"Bearer {tok}"}
        r_unk1 = client.post(
            "/api/library/progress/delta",
            headers=headers,
            json={"ops": [{"client_op_id": "op-u1", "lemma_id": "stubborn#n", "is_known": False, "client_studied_date": today}]},
        )
        assert r_unk1.status_code == 200
        assert r_unk1.json()["progress"]["stubborn#n"]["lapseCount"] == 1

        r_unk2 = client.post(
            "/api/library/progress/delta",
            headers=headers,
            json={"ops": [{"client_op_id": "op-u2", "lemma_id": "stubborn#n", "is_known": False, "client_studied_date": today}]},
        )
        assert r_unk2.status_code == 200
        assert r_unk2.json()["progress"]["stubborn#n"]["lapseCount"] == 2

        r_set = client.get("/api/library/sets/lib-lapse", headers=headers)
        assert r_set.status_code == 200
        assert r_set.json()["cards"][0]["srs"]["lapseCount"] == 2
    finally:
        app.dependency_overrides.pop(get_db, None)
        eng.dispose()


def test_sync_stats_overview_aggregates_activity_library_and_sets():
    vn_tz = timezone(timedelta(hours=7))
    today_dt = datetime.now(vn_tz).date()
    d0 = today_dt.strftime("%Y-%m-%d")
    d1 = (today_dt - timedelta(days=1)).strftime("%Y-%m-%d")
    d5 = (today_dt - timedelta(days=5)).strftime("%Y-%m-%d")
    d6 = (today_dt - timedelta(days=6)).strftime("%Y-%m-%d")
    d7 = (today_dt - timedelta(days=7)).strftime("%Y-%m-%d")
    tomorrow = (today_dt + timedelta(days=1)).strftime("%Y-%m-%d")

    db = SessionLocal()
    try:
        suffix = uuid.uuid4().hex[:8]
        u = _create_user(db, f"stats_u_{suffix}")
        tok = _make_token(u)

        # Past 3-day streak (d7, d6, d5) -> longestStreak = 3
        db.add_all([
            models.UserActivityLog(user_id=u.id, activity_date=d7, cards_studied=4),
            models.UserActivityLog(user_id=u.id, activity_date=d6, cards_studied=6),
            models.UserActivityLog(user_id=u.id, activity_date=d5, cards_studied=5),
            # Current 2-day streak (d1, d0)
            models.UserActivityLog(user_id=u.id, activity_date=d1, cards_studied=10),
            models.UserActivityLog(user_id=u.id, activity_date=d0, cards_studied=8),
        ])

        # Library lemma progress: 2 studied (1 mastered due tomorrow, 1 learning due today)
        l1, l2 = f"ov1_{suffix}#n", f"ov2_{suffix}#n"
        db.add_all([
            models.WordBankLemma(lemma_id=l1, word=f"ov1_{suffix}", pos="n", status="published"),
            models.WordBankLemma(lemma_id=l2, word=f"ov2_{suffix}", pos="n", status="published"),
        ])
        db.flush()
        db.add_all([
            models.UserLemmaProgress(user_id=u.id, lemma_id=l1, stage=5, state="mastered", due_date=tomorrow, last_reviewed_date=d0),
            models.UserLemmaProgress(user_id=u.id, lemma_id=l2, stage=2, state="learning", due_date=d0, last_reviewed_date=d1),
        ])

        # Personal StudySet: 2 studied (1 mastered due today, 1 learning due tomorrow) + 1 unstudied
        db.add(models.StudySet(
            id=f"set-ov-{suffix}",
            user_id=u.id,
            title="Overview Deck",
            cards=json.dumps([
                {"id": "c1", "term": "one", "srs": {"stage": 6, "state": "mastered", "dueDate": d0, "lastReviewedDate": d0}},
                {"id": "c2", "term": "two", "srs": {"stage": 1, "state": "learning", "dueDate": tomorrow, "lastReviewedDate": d1}},
                {"id": "c3", "term": "three", "srs": {"stage": 0, "state": "new", "dueDate": d0}},
            ]),
        ))
        db.commit()
    finally:
        db.close()

    resp = client.get("/api/sync/stats/overview?days=14", headers={"Authorization": f"Bearer {tok}"})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert set(data.keys()) == {
        "days",
        "heatmap",
        "currentStreak",
        "longestStreak",
        "totalStudied",
        "totalMastered",
        "dueCount",
    }
    assert data["days"] == 14
    assert len(data["heatmap"]) == 14
    assert data["heatmap"][-1] == {"date": d0, "count": 8}
    assert data["heatmap"][-2] == {"date": d1, "count": 10}
    assert data["currentStreak"] == 2
    assert data["longestStreak"] == 3
    assert data["totalStudied"] == 4   # 2 library + 2 personal
    assert data["totalMastered"] == 2  # 1 library + 1 personal
    assert data["dueCount"] == 2       # 1 library (d0) + 1 personal (d0)


# ---------------------------------------------------------------------------
# 5. CodeRabbit PR #60 Review Fixes Regressions
# ---------------------------------------------------------------------------

def test_cr_pr60_phonetics_multiword_and_bounded_readers(monkeypatch):
    import asyncio
    import io

    import services.quizlet_scraper as qs
    import services.sheet_service as ss
    from services.phonetics_service import is_in_cmu

    # Multi-word per-token CMU lookup
    assert is_in_cmu("keep buzz") is True
    assert is_in_cmu("keep, buzz!") is True
    assert is_in_cmu("keep zzzznotawordxyz") is False

    # Quizlet bounded UTF-8 reader rejects >limit and invalid UTF-8
    with pytest.raises(RuntimeError):
        qs._read_bounded_utf8(io.BytesIO(b"a" * 11), max_bytes=10)
    with pytest.raises(UnicodeDecodeError):
        qs._read_bounded_utf8(io.BytesIO(b"\xff\xfe"), max_bytes=10)
    assert qs._read_bounded_utf8(io.BytesIO(b"hello"), max_bytes=10) == "hello"

    # Sheet service propagates SheetResponseTooLargeError from tab CSV loop (not swallowed)
    tabs_html = "".join(
        f'items.push({{name: "Tab {i}", pageUrl: "https://docs.google.com/spreadsheets/d/abc/htmlview?gid={i}", gid: "{i}"}});'
        for i in range(25)
    )

    def _fake_fetch_ok(url: str) -> str:
        if "htmlview" in url:
            return f"<html><title>Big Sheet</title><script>{tabs_html}</script></html>"
        return '"Unit 1","https://quizlet.com/12345/test"\n'

    monkeypatch.setattr(ss, "_fetch_url_sync", _fake_fetch_ok)
    res = asyncio.run(ss.parse_google_sheet_url("https://docs.google.com/spreadsheets/d/abc123/edit"))
    assert res["tabsCount"] == 20
    assert res["totalTabsCount"] == 25
    assert res["tabsTruncated"] is True
    assert res["skippedTabsCount"] == 5
    assert res["truncated"] is True

    def _fake_fetch_oversized_tab(url: str) -> str:
        if "htmlview" in url:
            return f"<html><title>Big Sheet</title><script>{tabs_html}</script></html>"
        raise ss.SheetResponseTooLargeError("too large")

    monkeypatch.setattr(ss, "_fetch_url_sync", _fake_fetch_oversized_tab)
    with pytest.raises(ss.SheetResponseTooLargeError):
        asyncio.run(ss.parse_google_sheet_url("https://docs.google.com/spreadsheets/d/abc123/edit"))


def test_cr_pr60_seed_manifest_fingerprint_and_catalog_rev(tmp_path):
    from routes.library_routes import (
        _get_static_manifest_catalog,
        invalidate_manifest_cache,
    )
    from tools.vocab_pipeline.seed_library import (
        compute_seed_fingerprint,
        seed_library_from_dir,
    )

    seed_dir = tmp_path / "seed_m"
    seed_dir.mkdir()
    (seed_dir / "word_bank.jsonl").write_text(
        json.dumps({"lemma_id": "delta#n", "word": "delta", "pos": "n", "meaning_vi": "đồng bằng", "status": "published"}) + "\n",
        encoding="utf-8",
    )
    (seed_dir / "library_sets.json").write_text(
        json.dumps([
            {"id": "lib-a", "slug": "a", "title": "Title Old A", "track": "essential_1000", "lemma_ids": ["delta#n"]},
            {"id": "lib-b", "slug": "b", "title": "Title B", "track": "essential_1000", "lemma_ids": ["delta#n"]},
        ]),
        encoding="utf-8",
    )

    fp_no_manifest = compute_seed_fingerprint(seed_dir)
    assert fp_no_manifest is not None
    (seed_dir / "dataset_manifest.json").write_text(json.dumps({"dataset_version": "2026.12.16-r1"}), encoding="utf-8")
    fp_r1 = compute_seed_fingerprint(seed_dir)
    (seed_dir / "dataset_manifest.json").write_text(json.dumps({"dataset_version": "2026.12.16-r2"}), encoding="utf-8")
    fp_r2 = compute_seed_fingerprint(seed_dir)
    assert fp_r1 != fp_no_manifest
    assert fp_r2 != fp_r1

    # Catalog cache must refresh after title-only seed even if another set has a newer updated_at
    db_file = tmp_path / "cat_rev.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    initialize_database(target_engine=eng)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    try:
        invalidate_manifest_cache()
        with Session() as db:
            seed_library_from_dir(db, seed_dir=seed_dir)
            # Push lib-b updated_at far into the future so MAX(updated_at) stays pinned to lib-b
            lib_b = db.get(models.LibrarySet, "lib-b")
            lib_b.updated_at = datetime.now(UTC).replace(tzinfo=None) + timedelta(hours=2)
            db.commit()
            cat1 = _get_static_manifest_catalog(db)
            assert any(s["title"] == "Title Old A" for s in cat1["base_sets"])

            # Seed title-only change on lib-a (version does not change, MAX(updated_at) stays on lib-b)
            (seed_dir / "library_sets.json").write_text(
                json.dumps([
                    {"id": "lib-a", "slug": "a", "title": "Title New A", "track": "essential_1000", "lemma_ids": ["delta#n"]},
                    {"id": "lib-b", "slug": "b", "title": "Title B", "track": "essential_1000", "lemma_ids": ["delta#n"]},
                ]),
                encoding="utf-8",
            )
            seed_library_from_dir(db, seed_dir=seed_dir)
            cat2 = _get_static_manifest_catalog(db)
            assert any(s["title"] == "Title New A" for s in cat2["base_sets"])
    finally:
        invalidate_manifest_cache()
        eng.dispose()


def test_cr_pr60_lapse_cap_multidevice_undo_and_equal_stage_link(tmp_path):
    from services.ipu_srs import MAX_LAPSE_COUNT

    today = vn_today_str()
    # Ceiling clamp prevents overflow on increment
    at_cap = calculate_next_review_ipu({"stage": 1, "dueDate": today, "lapseCount": MAX_LAPSE_COUNT}, is_known=False, today_str=today)
    assert at_cap["lapseCount"] == MAX_LAPSE_COUNT

    db_file = tmp_path / "undo_lapse.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override
    try:
        with TestingSession() as db:
            u = _create_user(db, "undo_u")
            tok = _make_token(u)
            db.add(models.WordBankLemma(lemma_id="grit#n", word="grit", pos="n", meaning_vi="bền bỉ", status="published"))
            db.flush()
            db.add(models.UserLemmaProgress(
                user_id=u.id, lemma_id="grit#n", stage=1, state="learning",
                due_date=today, first_studied_date=today, last_reviewed_date=today, lapse_count=2,
            ))
            db.commit()

        headers = {"Authorization": f"Bearer {tok}"}
        # Payload exceeding MAX_LAPSE_COUNT is rejected with 422
        r_overflow = client.put(
            "/api/library/progress/grit%23n",
            headers=headers,
            json={"client_op_id": "rev-ov", "previous_srs": {"stage": 1, "lastReviewedDate": today, "lapseCount": MAX_LAPSE_COUNT + 1}},
        )
        assert r_overflow.status_code == 422

        # Device A records unknown -> lapseCount becomes 3
        r_a = client.post(
            "/api/library/progress/delta",
            headers=headers,
            json={"ops": [{"client_op_id": "op-dev-a", "lemma_id": "grit#n", "is_known": False, "client_studied_date": today}]},
        )
        assert r_a.status_code == 200 and r_a.json()["progress"]["grit#n"]["lapseCount"] == 3

        # Stale Device B sends Undo with snapshot lapseCount=2 (no reverted_op_id) -> must NOT clobber Device A's 3!
        r_b = client.put(
            "/api/library/progress/grit%23n",
            headers=headers,
            json={"client_op_id": "rev-dev-b", "previous_srs": {"stage": 1, "state": "learning", "dueDate": today, "lastReviewedDate": today, "lapseCount": 2}},
        )
        assert r_b.status_code == 200 and r_b.json()["srs"]["lapseCount"] == 3

        # Linked Undo referencing op-dev-a (is_known=False) cleanly decrements 3 -> 2
        r_linked = client.put(
            "/api/library/progress/grit%23n",
            headers=headers,
            json={
                "client_op_id": "rev-dev-a",
                "reverted_op_id": "op-dev-a",
                "previous_srs": {"stage": 1, "state": "learning", "dueDate": today, "lastReviewedDate": today, "lapseCount": 2},
            },
        )
        assert r_linked.status_code == 200 and r_linked.json()["srs"]["lapseCount"] == 2

        # Equal-stage legacy link keeps newer last_advanced_date & due_date
        with TestingSession() as db:
            legacy = _create_user(db, "eq_legacy", auth_provider="local", password="legacy_pw_123")
            target = _create_user(db, "eq_target", auth_provider="google", password="random_pw")
            db.add(models.UserLemmaProgress(
                user_id=target.id, lemma_id="grit#n", stage=2, state="learning",
                last_advanced_date="2026-12-11", due_date="2026-12-13",
            ))
            db.add(models.UserLemmaProgress(
                user_id=legacy.id, lemma_id="grit#n", stage=2, state="learning",
                last_advanced_date="2026-12-13", due_date="2026-12-15",
            ))
            db.commit()
            tgt_id = target.id
            tgt_tok = _make_token(target)

        r_link = client.post(
            "/api/auth/link-legacy-account",
            headers={"Authorization": f"Bearer {tgt_tok}"},
            json={"legacy_username": "eq_legacy", "legacy_password": "legacy_pw_123"},
        )
        assert r_link.status_code == 200
        with TestingSession() as db:
            merged = db.get(models.UserLemmaProgress, (tgt_id, "grit#n"))
            assert merged.last_advanced_date == "2026-12-13"
            assert merged.due_date == "2026-12-15"
    finally:
        app.dependency_overrides.pop(get_db, None)
        eng.dispose()


def test_cr_pr60_overview_invalid_stage_date_normalization_and_delta_history(tmp_path):
    vn_tz = timezone(timedelta(hours=7))
    today_dt = datetime.now(vn_tz).date()
    d0 = today_dt.isoformat()
    d1 = (today_dt - timedelta(days=1)).isoformat()
    non_padded_d1 = f"{(today_dt - timedelta(days=1)).year}-{(today_dt - timedelta(days=1)).month}-{(today_dt - timedelta(days=1)).day}"

    db_file = tmp_path / "ov_edge.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def _override():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override
    try:
        with TestingSession() as db:
            u = _create_user(db, "ov_edge_u")
            tok = _make_token(u)
            db.add(models.WordBankLemma(lemma_id="steady#n", word="steady", pos="n", meaning_vi="vững vàng", status="published"))
            # Malformed stage string + non-zero-padded dueDate in personal set must NOT crash overview
            db.add(models.StudySet(
                id="set-malformed",
                user_id=u.id,
                title="Malformed",
                cards=json.dumps([
                    {"id": "bad1", "term": "bad", "srs": {"stage": "not-a-number", "dueDate": d0}},
                    {"id": "ok1", "term": "ok", "srs": {"stage": "2", "state": "learning", "dueDate": non_padded_d1, "lastReviewedDate": non_padded_d1}},
                ]),
            ))
            db.commit()

        headers = {"Authorization": f"Bearer {tok}"}
        # Review same lemma via /progress/delta yesterday and today (no separate sync/activity calls)
        r_y = client.post(
            "/api/library/progress/delta",
            headers=headers,
            json={"ops": [{"client_op_id": "op-yest", "lemma_id": "steady#n", "is_known": True, "client_studied_date": d1}]},
        )
        assert r_y.status_code == 200
        r_t = client.post(
            "/api/library/progress/delta",
            headers=headers,
            json={"ops": [{"client_op_id": "op-today", "lemma_id": "steady#n", "is_known": True, "client_studied_date": d0}]},
        )
        assert r_t.status_code == 200

        resp = client.get("/api/sync/stats/overview?days=7", headers=headers)
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["currentStreak"] == 2
        assert data["heatmap"][-1] == {"date": d0, "count": 1}
        assert data["heatmap"][-2]["date"] == d1 and data["heatmap"][-2]["count"] >= 1
        assert data["totalStudied"] == 2  # steady#n + ok1 (bad1 skipped cleanly)
        assert data["dueCount"] >= 1      # ok1 with non-padded d1 dueDate counted!
    finally:
        app.dependency_overrides.pop(get_db, None)
        eng.dispose()


def test_cr_pr60_sync_user_sets_merges_duplicate_activity_dates(tmp_path):
    import sys

    repo_root = Path(__file__).resolve().parents[2]
    if str(repo_root / "scripts") not in sys.path:
        sys.path.insert(0, str(repo_root / "scripts"))
    import sync_user_sets as sync_script

    db_file = tmp_path / "sync_script.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    initialize_database(target_engine=eng)
    Session = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    try:
        with Session() as db:
            src = _create_user(db, "script_src")
            tgt = _create_user(db, "script_tgt")
            db.add(models.UserActivityLog(user_id=src.id, activity_date="2026-12-10", cards_studied=5, reviews_count=6))
            db.add(models.UserActivityLog(user_id=tgt.id, activity_date="2026-12-10", cards_studied=7, reviews_count=8))
            db.add(models.UserActivityLog(user_id=src.id, activity_date="2026-12-11", cards_studied=3, reviews_count=3))
            db.commit()

            sync_script.migrate_data(db, src, tgt, dry_run=False)

            merged = db.query(models.UserActivityLog).filter_by(user_id=tgt.id, activity_date="2026-12-10").one()
            moved = db.query(models.UserActivityLog).filter_by(user_id=tgt.id, activity_date="2026-12-11").one()
            assert merged.cards_studied == 12 and merged.reviews_count == 14
            assert moved.cards_studied == 3
            assert db.query(models.UserActivityLog).filter_by(user_id=src.id).count() == 0
    finally:
        eng.dispose()
