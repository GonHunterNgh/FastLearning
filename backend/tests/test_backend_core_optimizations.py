import asyncio
import inspect
import json
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import auth
import main as backend_main
from database import SessionLocal, get_db
from models import (
    ExtensionPairCode,
    Feedback,
    Folder,
    PushSubscription,
    QuizletCache,
    RevokedToken,
    StudySchedule,
    StudySet,
    User,
)
from routes import auth_routes, extension_routes, push_routes, report_routes, sync_routes
from services import ai_service as ai_module
from services import quizlet_scraper, sync_revision


client = TestClient(backend_main.app)
client_lenient = TestClient(backend_main.app, raise_server_exceptions=False)


# ---------------------------------------------------------------------------
# 1. [P0] Sync `def` auth dependencies & offloaded extension rate limit
# ---------------------------------------------------------------------------

def test_auth_dependencies_are_sync_functions():
    assert not inspect.iscoroutinefunction(auth.get_current_user)
    assert not inspect.iscoroutinefunction(auth.get_current_approved_user)
    assert not inspect.iscoroutinefunction(auth.get_admin_user)
    assert not inspect.iscoroutinefunction(auth.get_optional_user)
    assert not inspect.iscoroutinefunction(extension_routes.get_extension_user)


@pytest.mark.asyncio
async def test_lookup_word_context_offloads_rate_limit_to_thread(monkeypatch):
    loop_thread_id = threading.get_ident()
    observed_threads = []

    def fake_rate_limit(req):
        observed_threads.append(threading.get_ident())

    async def fake_lookup(term, context=""):
        return {"ok": True, "term": term}

    monkeypatch.setattr(extension_routes, "_check_lookup_context_rate_limit", fake_rate_limit)
    monkeypatch.setattr(extension_routes, "lookup_word_with_context", fake_lookup)

    fake_req = MagicMock()
    payload = extension_routes.ExtensionLookupContextRequest(term="resilient", context="She is resilient.")
    res = await extension_routes.lookup_word_context(payload, fake_req)

    assert res["ok"] is True
    assert observed_threads, "_check_lookup_context_rate_limit must be called"
    assert observed_threads[0] != loop_thread_id


# ---------------------------------------------------------------------------
# 2. [P1] clean_expired_revoked_tokens preserves raw JTIs & rolls back DB
# ---------------------------------------------------------------------------

def test_clean_expired_revoked_tokens_preserves_raw_jti_and_rolls_back_db():
    auth._revoked_tokens.clear()
    db = SessionLocal()
    active_jti = None
    try:
        admin = db.query(User).filter(User.username == "admin").first()
        active_token = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0}
        )
        active_jti = auth.decode_access_token(active_token)["jti"]
        expired_token = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0},
            expires_delta=timedelta(seconds=-10),
        )

        auth.revoke_token(active_token, db=db)
        auth._revoked_tokens.add(expired_token)

        assert active_jti in auth._revoked_tokens
        auth.clean_expired_revoked_tokens(db=db)

        assert active_jti in auth._revoked_tokens, "Raw JTI must NOT be evicted by clean_expired_revoked_tokens"
        assert expired_token not in auth._revoked_tokens
        assert auth.is_token_revoked(active_token, db=None) is True
    finally:
        auth._revoked_tokens.clear()
        if active_jti:
            db.query(RevokedToken).filter(RevokedToken.jti == active_jti).delete(synchronize_session=False)
            db.commit()
        db.close()

    mock_db = MagicMock()
    mock_db.query.return_value.filter.return_value.delete.return_value = 0
    mock_db.commit.side_effect = RuntimeError("db cleanup failure")
    auth.clean_expired_revoked_tokens(db=mock_db)
    mock_db.rollback.assert_called_once()


# ---------------------------------------------------------------------------
# 3. [P1] Sync skips shared QuizletCache & server scraper handles IntegrityError race
# ---------------------------------------------------------------------------

def test_sync_data_and_delta_persist_user_sets_without_writing_quizlet_cache(auth_user):
    headers = {"Authorization": f"Bearer {auth_user['token']}"}
    qid = "987654321"
    with SessionLocal() as cleanup_db:
        cleanup_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
        cleanup_db.commit()

    try:
        res_data = client.post(
            "/api/sync/data",
            headers=headers,
            json={
                "sets": [
                    {
                        "id": "set-q-integrity-data",
                        "title": "Quizlet Integrity Data",
                        "description": f"[quizlet:{qid}]",
                        "cards": [{"term": "apple", "definition": "táo"}],
                    }
                ],
                "folders": [],
            },
        )
        assert res_data.status_code == 200, res_data.text
        assert "set-q-integrity-data" in res_data.json()["setRevisions"]

        res_delta = client.post(
            "/api/sync/delta",
            headers=headers,
            json={
                "sets": [
                    {
                        "id": "set-q-integrity-delta",
                        "title": "Delta Saved Without Cache",
                        "description": f"[quizlet:{qid}]",
                        "cards": [{"term": "banana", "definition": "chuối"}],
                    }
                ],
                "folders": [
                    {"id": "folder-q-delta", "name": "My Folder", "color": "#4255ff", "setIds": ["set-q-integrity-delta"]}
                ],
                "deleted_set_ids": [],
                "deleted_folder_ids": [],
            },
        )
        assert res_delta.status_code == 200, res_delta.text
        assert "set-q-integrity-delta" in res_delta.json()["setRevisions"]

        with SessionLocal() as verify_db:
            assert verify_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first() is None
            saved_set = verify_db.get(StudySet, ("set-q-integrity-delta", auth_user["user_id"]))
            saved_folder = verify_db.get(Folder, ("folder-q-delta", auth_user["user_id"]))
            assert saved_set is not None and saved_set.title == "Delta Saved Without Cache"
            assert saved_folder is not None and saved_folder.name == "My Folder"
    finally:
        with SessionLocal() as cleanup_db:
            cleanup_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
            cleanup_db.commit()


def test_save_cached_quizlet_set_recovers_from_concurrent_integrity_error(monkeypatch):
    import database as db_mod
    qid = "123456789"
    with SessionLocal() as cleanup_db:
        cleanup_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
        cleanup_db.commit()

    real_session_local = db_mod.SessionLocal
    race_injected = {"done": False}

    def racing_session_local():
        db = real_session_local()
        orig_query = db.query

        def wrapped_query(*entities, **kwargs):
            q = orig_query(*entities, **kwargs)
            if entities and entities[0] is QuizletCache and not race_injected["done"]:
                orig_filter = q.filter

                def wrapped_filter(*fargs, **fkwargs):
                    fq = orig_filter(*fargs, **fkwargs)
                    orig_first = fq.first

                    def race_first():
                        if not race_injected["done"]:
                            race_injected["done"] = True
                            with real_session_local() as other_db:
                                if not other_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first():
                                    other_db.add(QuizletCache(quizlet_id=qid, title="Concurrent", terms="[]"))
                                    other_db.commit()
                            return None
                        return orig_first()

                    fq.first = race_first
                    return fq

                q.filter = wrapped_filter
            return q

        monkeypatch.setattr(db, "query", wrapped_query)
        return db

    monkeypatch.setattr(db_mod, "SessionLocal", racing_session_local)
    try:
        res = quizlet_scraper.QuizletScrapeResult(
            title="Verified After Race",
            terms=[{"term": "banana", "definition": "chuối"}],
            total_declared=1,
        )
        ok = quizlet_scraper.save_cached_quizlet_set(qid, res)
        assert ok is True
        cached = quizlet_scraper.get_cached_quizlet_set(qid)
        assert cached is not None
        assert cached.title == "Verified After Race"
        assert cached.terms == [{"term": "banana", "definition": "chuối"}]
    finally:
        monkeypatch.undo()
        with SessionLocal() as cleanup_db:
            cleanup_db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
            cleanup_db.commit()


def test_library_revisions_uses_preloaded_objects_without_extra_queries(auth_user, monkeypatch):
    s = StudySet(id="s-pre", user_id=auth_user["user_id"], title="Title", description="", cards='[{"term":"a"}]', is_shared=False)
    f = Folder(id="f-pre", user_id=auth_user["user_id"], name="Folder", color="#4255ff", set_ids='["s-pre"]')
    mock_db = MagicMock()

    revs = sync_revision.library_revisions(mock_db, auth_user["user_id"], preloaded_sets=[s], preloaded_folders=[f])
    mock_db.query.assert_not_called()
    assert revs["setRevisions"]["s-pre"] == sync_revision.revision(s)
    assert revs["folderRevisions"]["f-pre"] == sync_revision.revision(f)

    # Also verify GET /api/sync/data passes preloaded_sets & preloaded_folders
    headers = {"Authorization": f"Bearer {auth_user['token']}"}
    client.post(
        "/api/sync/data",
        headers=headers,
        json={
            "sets": [{"id": "s-get-pre", "title": "Get Preload", "cards": [{"term": "x", "definition": "y"}]}],
            "folders": [{"id": "f-get-pre", "name": "Folder Preload", "color": "#4255ff", "setIds": ["s-get-pre"]}],
        },
    )
    calls = []
    orig_lib_rev = sync_routes.library_revisions

    def spy_lib_rev(*args, **kwargs):
        calls.append(kwargs)
        return orig_lib_rev(*args, **kwargs)

    monkeypatch.setattr(sync_routes, "library_revisions", spy_lib_rev)
    res_get = client.get("/api/sync/data", headers=headers)
    assert res_get.status_code == 200
    assert calls and calls[0].get("preloaded_sets") is not None and calls[0].get("preloaded_folders") is not None


# ---------------------------------------------------------------------------
# 4. [P1/P2] User deletion FKs, google_auth, register/login concurrency, Feedback FK, ISO dates, Push
# ---------------------------------------------------------------------------

def test_delete_user_and_me_after_creating_schedule_revoked_token_and_pair_code():
    tag = uuid.uuid4().hex[:8]
    with SessionLocal() as db:
        admin = db.query(User).filter(User.username == "admin").first()
        admin_token = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0}
        )

        user1 = User(username=f"sched_u1_{tag}", hashed_password=auth.hash_password("pw"), role="user", is_approved=True)
        user2 = User(username=f"sched_u2_{tag}", hashed_password=auth.hash_password("pw"), role="user", is_approved=True)
        db.add_all([user1, user2])
        db.commit()
        db.refresh(user1)
        db.refresh(user2)
        user2_token = auth.create_access_token({"sub": str(user2.id), "username": user2.username, "role": "user", "tv": 0})

        sched1 = StudySchedule(
            set_id=f"set-s1-{tag}", set_title="Sched 1", class_name="all", scheduled_date="2026-11-24", created_by=user1.id
        )
        sched2 = StudySchedule(
            set_id=f"set-s2-{tag}", set_title="Sched 2", class_name="all", scheduled_date="2026-11-24", created_by=user2.id
        )
        rev1 = RevokedToken(jti=f"jti1_{tag}", user_id=user1.id, expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        rev2 = RevokedToken(jti=f"jti2_{tag}", user_id=user2.id, expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        pair1 = ExtensionPairCode(
            code_hash=f"c1_{tag}", secret_hash=f"s1_{tag}", user_id=user1.id, created_at=int(time.time()), expires_at=int(time.time()) + 60
        )
        pair2 = ExtensionPairCode(
            code_hash=f"c2_{tag}", secret_hash=f"s2_{tag}", user_id=user2.id, created_at=int(time.time()), expires_at=int(time.time()) + 60
        )
        db.add_all([sched1, sched2, rev1, rev2, pair1, pair2])
        db.commit()
        u1_id, u2_id = user1.id, user2.id
        s1_id, s2_id = sched1.id, sched2.id

    res1 = client.delete(f"/api/admin/users/{u1_id}", headers={"Authorization": f"Bearer {admin_token}"})
    assert res1.status_code == 200, res1.text

    res2 = client.delete("/api/auth/me", headers={"Authorization": f"Bearer {user2_token}"})
    assert res2.status_code == 200, res2.text

    with SessionLocal() as verify_db:
        for uid, sid in ((u1_id, s1_id), (u2_id, s2_id)):
            assert verify_db.query(User).filter(User.id == uid).first() is None
            sched = verify_db.query(StudySchedule).filter(StudySchedule.id == sid).first()
            assert sched is not None and sched.created_by is None
            assert verify_db.query(RevokedToken).filter(RevokedToken.user_id == uid).first() is None
            assert verify_db.query(ExtensionPairCode).filter(ExtensionPairCode.user_id == uid).first() is None
            verify_db.delete(sched)
        verify_db.commit()


def test_google_auth_signature_and_upsert_integrity_error_recovery(monkeypatch):
    assert "db" not in inspect.signature(auth_routes.google_auth).parameters

    tag = uuid.uuid4().hex[:8]
    sub = f"sub_race_{tag}"
    email = f"race_{tag}@example.com"

    with SessionLocal() as db:
        db.query(User).filter(User.google_sub == sub).delete()
        db.commit()

    real_session_local = auth_routes.SessionLocal
    injected = {"done": False}

    def racing_session_local():
        db = real_session_local()
        orig_commit = db.commit

        def race_commit():
            if not injected["done"]:
                injected["done"] = True
                with real_session_local() as other_db:
                    other_db.add(
                        User(
                            username=f"race_{tag}",
                            email=email,
                            google_sub=sub,
                            full_name="Winner",
                            auth_provider="google",
                            hashed_password="pw",
                            role="user",
                            is_approved=True,
                        )
                    )
                    other_db.commit()
                raise IntegrityError("INSERT INTO users", {}, Exception("UNIQUE constraint failed"))
            return orig_commit()

        monkeypatch.setattr(db, "commit", race_commit)
        return db

    monkeypatch.setattr(auth_routes, "SessionLocal", racing_session_local)
    try:
        res = auth_routes._sync_upsert_google_user(
            google_sub=sub,
            email=email,
            full_name="Loser",
            avatar_url="",
        )
        assert res["email"] == email
        assert res["username"] == f"race_{tag}"
    finally:
        with real_session_local() as db:
            db.query(User).filter(User.google_sub == sub).delete()
            db.commit()


def test_register_user_concurrent_integrity_error_returns_400_and_lockout_uses_lock(monkeypatch):
    assert hasattr(auth_routes, "_lockout_lock")
    assert isinstance(auth_routes._lockout_lock, type(threading.Lock()))

    tag = uuid.uuid4().hex[:8]
    uname = f"reg_race_{tag}"
    db = SessionLocal()
    try:
        db.query(User).filter(User.username == uname).delete()
        db.commit()

        orig_commit = db.commit
        injected = {"done": False}

        def race_commit():
            if not injected["done"]:
                injected["done"] = True
                with SessionLocal() as other_db:
                    other_db.add(User(username=uname, hashed_password="pw", role="user", is_approved=True))
                    other_db.commit()
                raise IntegrityError("INSERT INTO users", {}, Exception("UNIQUE constraint failed"))
            return orig_commit()

        monkeypatch.setattr(db, "commit", race_commit)
        backend_main.app.dependency_overrides[get_db] = lambda: db
        res = client_lenient.post(
            "/api/auth/register",
            json={"username": uname, "password": "password123", "full_name": "Race"},
        )
        assert res.status_code == 400, f"Expected 400 on concurrent duplicate registration, got {res.status_code}: {res.text}"
        assert "đã được sử dụng" in res.json()["detail"]
    finally:
        backend_main.app.dependency_overrides.pop(get_db, None)
        db.rollback()
        db.query(User).filter(User.username == uname).delete()
        db.commit()
        db.close()


def test_feedback_with_deleted_user_token_falls_back_to_anonymous():
    tag = uuid.uuid4().hex[:8]
    with SessionLocal() as db:
        temp_user = User(username=f"ghost_fb_{tag}", hashed_password="pw", role="user", is_approved=True)
        db.add(temp_user)
        db.commit()
        db.refresh(temp_user)
        ghost_token = auth.create_access_token({"sub": str(temp_user.id), "username": temp_user.username, "role": "user", "tv": 0})
        db.delete(temp_user)
        db.commit()

    res = client.post(
        "/api/feedback",
        headers={"Authorization": f"Bearer {ghost_token}"},
        json={"feedback_type": "general", "message": "Feedback from deleted token"},
    )
    assert res.status_code == 200, res.text
    fb_id = res.json()["id"]

    with SessionLocal() as db:
        fb = db.query(Feedback).filter(Feedback.id == fb_id).first()
        assert fb is not None and fb.user_id is None
        db.delete(fb)
        db.commit()


def test_iso_timestamp_due_date_and_last_reviewed_in_reports_and_class_progress():
    tag = uuid.uuid4().hex[:8]
    with SessionLocal() as db:
        admin = db.query(User).filter(User.username == "admin").first()
        admin_token = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0}
        )

        student = User(username=f"iso_stu_{tag}", hashed_password="pw", role="user", is_approved=True, class_name="Lớp ISO")
        db.add(student)
        db.commit()
        db.refresh(student)

        cards = [
            {
                "term": "iso_word",
                "definition": "từ iso",
                "srs": {
                    "stage": 2,
                    "dueDate": "2026-10-10T23:59:59.000Z",
                    "lastReviewedDate": "2026-10-10T18:30:00.000Z",
                    "totalReviews": 2,
                },
            }
        ]
        db.add(StudySet(id=f"set-iso-{tag}", user_id=student.id, title="ISO Set", cards=json.dumps(cards)))
        db.commit()
        student_id = student.id

    try:
        with SessionLocal() as db:
            rep = report_routes.aggregate_student_reports(db, period="today", date_param="2026-10-10", class_name="Lớp ISO")
            stu_rep = next(s for s in rep["students"] if s["id"] == student_id)
            assert stu_rep["due_cards"] == 1
            assert stu_rep["cards_studied"] >= 1

        cp_res = client.get(
            "/api/admin/class-progress?class_name=L%E1%BB%9Bp%20ISO&date=2026-10-10",
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert cp_res.status_code == 200, cp_res.text
        stu_cp = next(s for s in cp_res.json()["students"] if s["id"] == student_id)
        assert stu_cp["due_today_count"] == 1
    finally:
        with SessionLocal() as db:
            db.query(StudySet).filter(StudySet.user_id == student_id).delete()
            db.query(User).filter(User.id == student_id).delete()
            db.commit()


def test_push_select_reminder_candidates_excludes_unapproved_and_subscribe_handles_integrity_error(monkeypatch):
    tag = uuid.uuid4().hex[:8]
    ep = f"https://fcm.googleapis.com/fcm/send/race_{tag}"
    with SessionLocal() as db:
        unapproved = User(username=f"unapp_push_{tag}", hashed_password="pw", role="user", is_approved=False, reminder_time="08:00")
        approved = User(username=f"app_push_{tag}", hashed_password="pw", role="user", is_approved=True)
        db.add_all([unapproved, approved])
        db.commit()
        db.refresh(unapproved)
        db.refresh(approved)
        db.add(
            PushSubscription(
                user_id=unapproved.id,
                endpoint=f"https://fcm.googleapis.com/fcm/send/unapp_{tag}",
                p256dh="p",
                auth="a",
            )
        )
        db.commit()
        unapp_id = unapproved.id
        app_id = approved.id
        app_token = auth.create_access_token({"sub": str(approved.id), "username": approved.username, "role": "user", "tv": 0})

    try:
        with SessionLocal() as db:
            all_cands = push_routes.select_reminder_candidates(db)
            fixed_cands = push_routes.select_reminder_candidates(db, "07:59")
            custom_cands = push_routes.select_reminder_candidates(db, "08:00")
            assert all(u.id != unapp_id for u in all_cands)
            assert all(u.id != unapp_id for u in fixed_cands)
            assert all(u.id != unapp_id for u in custom_cands)

        # Test subscribe concurrent IntegrityError recovery (same user -> 200)
        db = SessionLocal()
        try:
            orig_commit = db.commit
            injected = {"done": False}

            def race_commit():
                if not injected["done"]:
                    injected["done"] = True
                    with SessionLocal() as other_db:
                        other_db.add(PushSubscription(user_id=app_id, endpoint=ep, p256dh="old_p", auth="old_a"))
                        other_db.commit()
                    raise IntegrityError("INSERT INTO push_subscriptions", {}, Exception("UNIQUE constraint failed"))
                return orig_commit()

            monkeypatch.setattr(db, "commit", race_commit)
            backend_main.app.dependency_overrides[get_db] = lambda: db
            res = client_lenient.post(
                "/api/push/subscribe",
                headers={"Authorization": f"Bearer {app_token}"},
                json={"endpoint": ep, "keys": {"p256dh": "new_p", "auth": "new_a"}},
            )
            assert res.status_code == 200, res.text
        finally:
            backend_main.app.dependency_overrides.pop(get_db, None)
            db.rollback()
            db.close()

        with SessionLocal() as check_db:
            row = check_db.query(PushSubscription).filter(PushSubscription.endpoint == ep).first()
            assert row is not None and row.p256dh == "new_p"
    finally:
        with SessionLocal() as db:
            db.query(PushSubscription).filter(PushSubscription.endpoint.in_([ep, f"https://fcm.googleapis.com/fcm/send/unapp_{tag}"])).delete(synchronize_session=False)
            db.query(User).filter(User.id.in_([unapp_id, app_id])).delete(synchronize_session=False)
            db.commit()


# ---------------------------------------------------------------------------
# 5. [P1/P2] Non-blocking scraper parse, background startup normalization, & ai_service guards
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_scrape_quizlet_url_offloads_parse_quizlet_html(monkeypatch):
    loop_thread_id = threading.get_ident()
    parse_threads = []

    def fake_fetch_sync(url):
        return "<html></html>"

    def fake_parse(html_str):
        parse_threads.append(threading.get_ident())
        return quizlet_scraper.QuizletScrapeResult(title="Test", terms=[{"term": "hi", "definition": "chào"}])

    monkeypatch.setattr(quizlet_scraper, "_fetch_html_sync", fake_fetch_sync)
    monkeypatch.setattr(quizlet_scraper, "parse_quizlet_html", fake_parse)
    monkeypatch.setattr(quizlet_scraper, "get_cached_quizlet_set", lambda qid: None)
    monkeypatch.setattr(quizlet_scraper, "save_cached_quizlet_set", lambda qid, res: None)

    res = await quizlet_scraper.scrape_quizlet_url("https://quizlet.com/123456/test-flash-cards/")
    assert len(res.terms) == 1
    assert parse_threads and parse_threads[0] != loop_thread_id


def test_lifespan_runs_normalization_in_background_and_due_tick_rolls_back(monkeypatch):
    started = threading.Event()
    release = threading.Event()

    def slow_normalize():
        started.set()
        release.wait(timeout=2.0)

    monkeypatch.setattr(quizlet_scraper, "normalize_all_cached_and_saved_sets", slow_normalize)
    import tools.vocab_pipeline.seed_library as seed_library_mod
    monkeypatch.setattr(seed_library_mod, "seed_library_if_needed", lambda _db: None)

    t0 = time.perf_counter()
    try:
        with TestClient(backend_main.app) as c:
            boot_elapsed = time.perf_counter() - t0
            assert boot_elapsed < 0.4, f"Server boot blocked by normalization ({boot_elapsed:.2f}s)"
            assert c.get("/api/health").status_code == 200
            assert started.wait(timeout=1.0), "Background normalization task must start"
    finally:
        release.set()

    # Verify _due_reminder_tick_sync calls db.rollback() on expired subscription cleanup failure
    mock_db = MagicMock()
    user = MagicMock(id=99, last_reminder_sent_slots="", last_reminder_sent_date=None)
    sub = MagicMock(id=555, user_id=99, endpoint="https://fcm.googleapis.com/fcm/send/x", p256dh="p", auth="a")

    def fake_query(*args, **kwargs):
        q = MagicMock()
        if args and args[0] is PushSubscription:
            q.filter.return_value.all.return_value = [sub]
            q.filter.return_value.delete.return_value = 1
        elif args and len(args) == 3 and args[0] is StudySet.user_id:
            q.filter.return_value.all.return_value = [(99, "Title", "[]")]
        else:
            q.filter.return_value.all.return_value = []
        return q

    mock_db.query.side_effect = fake_query
    mock_db.commit.side_effect = RuntimeError("cleanup commit failed")

    monkeypatch.setattr("database.SessionLocal", lambda: mock_db)
    monkeypatch.setattr(push_routes, "select_reminder_candidates", lambda db, hhmm: [user])
    monkeypatch.setattr(push_routes, "build_daily_due_notification_payload", lambda *a, **kw: {"title": "t"})
    monkeypatch.setattr(push_routes, "send_web_push", lambda *a, **kw: "expired")

    backend_main._due_reminder_tick_sync(now=datetime(2026, 11, 24, 8, 0, tzinfo=timezone(timedelta(hours=7))))
    mock_db.rollback.assert_called()


@pytest.mark.asyncio
async def test_ai_service_enrich_does_not_cache_empty_and_shields_gsk_from_zen(monkeypatch):
    ai_module.ai_response_cache.clear()
    seen_calls = []

    class _FakeResp:
        def __init__(self, status_code, content):
            self.status_code = status_code
            self._content = content
            self.text = content

        def json(self):
            return {"choices": [{"message": {"content": self._content}}]}

    class _FakeClient:
        async def post(self, url, headers=None, json=None, timeout=None):
            seen_calls.append((url, dict(headers or {})))
            if len(seen_calls) == 1:
                return _FakeResp(200, "not-valid-json")
            return _FakeResp(200, json_mod.dumps([{"term": "cat", "definition": "mèo"}]))

    import json as json_mod
    monkeypatch.setattr(ai_module, "get_shared_http_client", lambda: _FakeClient())

    svc = ai_module.AIService(api_key="zen_server_key")
    first = await svc.enrich_words(["cat"], groq_api_key="gsk_only")
    assert first == []
    assert len(ai_module.ai_response_cache) == 0, "Empty enrich result must NOT be cached"

    second = await svc.enrich_words(["cat"], groq_api_key="gsk_only")
    assert len(second) == 1
    assert len(seen_calls) == 2

    # Verify gsk_ passed as api_key is NOT sent to OpenCode Zen
    seen_calls.clear()

    class _FailGroqThenZenClient:
        async def post(self, url, headers=None, json=None, timeout=None):
            seen_calls.append((url, dict(headers or {})))
            if "groq.com" in url:
                return _FakeResp(500, "groq down")
            return _FakeResp(200, json_mod.dumps([{"term": "dog", "definition": "chó"}]))

    monkeypatch.setattr(ai_module, "get_shared_http_client", lambda: _FailGroqThenZenClient())
    try:
        res = await svc.enrich_words(["dog"], api_key="gsk_user_secret")
        assert len(res) == 1
        zen_calls = [(u, h) for (u, h) in seen_calls if "groq.com" not in u]
        assert len(zen_calls) == 1
        assert zen_calls[0][1].get("Authorization") == "Bearer zen_server_key"
    finally:
        ai_module.ai_response_cache.clear()


@pytest.mark.asyncio
async def test_batch_fill_examples_clears_call_error_when_retry_succeeds(monkeypatch):
    ai_module.ai_response_cache.clear()
    monkeypatch.setattr("services.dictionary_service.get_sense_examples_many", AsyncMock(return_value={}))
    monkeypatch.setattr(ai_module.asyncio, "sleep", AsyncMock())

    ok_resp = MagicMock()
    ok_resp.status_code = 200
    ok_resp.json.return_value = {
        "choices": [{
            "message": {
                "content": json.dumps([{
                    "key": "k_0",
                    "example": "The cat sleeps on the warm sofa.",
                    "example_vi": "Con mèo ngủ trên chiếc ghế sô pha ấm áp.",
                }])
            }
        }]
    }
    limited = MagicMock()
    limited.status_code = 429
    limited.headers = {"Retry-After": "1"}

    mock_http = MagicMock()
    mock_http.post = AsyncMock(side_effect=[limited, limited, ok_resp])
    monkeypatch.setattr(ai_module, "get_shared_http_client", lambda: mock_http)

    svc = ai_module.AIService()
    try:
        res = await svc.batch_fill_examples(
            [{"id": "c1", "term": "cat", "definition": "con mèo"}],
            groq_api_key="gsk_test",
            api_key="sk_zen_test",
        )
        assert len(res["results"]) == 1
        assert res["upstream_error"] is None, "Successful retry must clear upstream_error"
    finally:
        ai_module.ai_response_cache.clear()


def test_clean_expired_revoked_tokens_evicts_expired_raw_jti_and_keeps_active():
    """#15: Expired raw JTI recorded via revoke_token or is_token_revoked is evicted from RAM while active JTI stays."""
    auth._revoked_tokens.clear()
    auth._revoked_jti_exp.clear()
    auth._revoked_raw_fallback_exp.clear()
    db = SessionLocal()
    active_jti = None
    expired_jti = None
    try:
        admin = db.query(User).filter(User.username == "admin").first()
        active_tok = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0}
        )
        active_jti = auth.decode_access_token(active_tok)["jti"]
        # Create an almost-expired token, revoke it while still valid, then simulate expiry in DB/tracker
        exp_tok = auth.create_access_token(
            {"sub": str(admin.id), "username": admin.username, "role": "admin", "tv": admin.token_version or 0}
        )
        expired_jti = auth.decode_access_token(exp_tok)["jti"]

        auth.revoke_token(active_tok, db=db)
        auth.revoke_token(exp_tok, db=db)
        # Age only expired_jti in memory & DB
        past = datetime.now(timezone.utc) - timedelta(seconds=30)
        auth._revoked_jti_exp[expired_jti] = past
        db.query(RevokedToken).filter(RevokedToken.jti == expired_jti).update({"expires_at": past})
        db.commit()

        auth.clean_expired_revoked_tokens(db=db)
        assert expired_jti not in auth._revoked_tokens
        assert expired_jti not in auth._revoked_jti_exp
        assert active_jti in auth._revoked_tokens
    finally:
        auth._revoked_tokens.clear()
        auth._revoked_jti_exp.clear()
        auth._revoked_raw_fallback_exp.clear()
        for j in (active_jti, expired_jti):
            if j:
                db.query(RevokedToken).filter(RevokedToken.jti == j).delete(synchronize_session=False)
        db.commit()
        db.close()

