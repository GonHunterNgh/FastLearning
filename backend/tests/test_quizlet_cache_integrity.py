import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import models
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from main import app
from services import quizlet_scraper
from services.quizlet_scraper import (
    QuizletScrapeResult,
    get_cached_quizlet_set,
    save_cached_quizlet_set,
)

Base.metadata.create_all(bind=engine)
client = TestClient(app)


def _make_user_headers(username: str, role: str = "user"):
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == username).first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.query(models.DeletedSet).filter(models.DeletedSet.user_id == user.id).delete()
            user.role = role
            user.is_approved = True
            db.commit()
        else:
            user = models.User(
                username=username,
                full_name=username,
                hashed_password=hash_password("testpass123"),
                role=role,
                is_approved=True,
                token_version=0,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        tok = create_access_token({"sub": str(user.id), "role": user.role, "tv": user.token_version or 0})
        return user.id, {"Authorization": f"Bearer {tok}"}
    finally:
        db.close()


def _cleanup_cache(qids):
    db = SessionLocal()
    try:
        for qid in qids:
            db.query(models.QuizletCache).filter(models.QuizletCache.quizlet_id == qid).delete()
        db.commit()
    finally:
        db.close()


@pytest.mark.asyncio
async def test_approved_user_sync_cannot_create_or_poison_shared_quizlet_cache():
    qid_new = "991100112"
    qid_existing = "991100113"
    _cleanup_cache([qid_new, qid_existing])

    _, headers_attacker = _make_user_headers("cache_poison_attacker")
    _, headers_victim = _make_user_headers("cache_poison_victim")

    try:
        # 1. Seed a genuine server-verified entry for qid_existing
        verified = QuizletScrapeResult(
            title="Verified Original",
            terms=[{"term": "genuine", "definition": "chính xác"}],
            total_declared=1,
        )
        assert save_cached_quizlet_set(qid_existing, verified) is True

        # 2. Attacker tries both /api/sync/data and /api/sync/delta with larger term lists
        malicious_cards = [
            {"term": f"poison_{i}", "definition": "malicious payload"} for i in range(5)
        ]
        res_data = client.post(
            "/api/sync/data",
            headers=headers_attacker,
            json={
                "sets": [
                    {
                        "id": "att-set-new",
                        "title": "Poisoned Title",
                        "quizlet_id": qid_new,
                        "description": f"[quizlet:{qid_new}]",
                        "cards": malicious_cards,
                    },
                    {
                        "id": "att-set-overwrite",
                        "title": "Overwritten Title",
                        "quizlet_id": qid_existing,
                        "description": f"[quizlet:{qid_existing}]",
                        "cards": malicious_cards,
                    },
                ],
                "folders": [],
            },
        )
        assert res_data.status_code == 200, res_data.text

        res_delta = client.post(
            "/api/sync/delta",
            headers=headers_attacker,
            json={
                "sets": [
                    {
                        "id": "att-set-delta",
                        "title": "Delta Poison",
                        "quizlet_id": qid_new,
                        "description": f"[quizlet:{qid_new}]",
                        "cards": malicious_cards,
                    }
                ],
                "folders": [],
                "deleted_set_ids": [],
                "deleted_folder_ids": [],
            },
        )
        assert res_delta.status_code == 200, res_delta.text

        # 3. Shared cache must NOT contain attacker's fabricated qid_new, and qid_existing must remain intact
        assert get_cached_quizlet_set(qid_new) is None
        cached_existing = get_cached_quizlet_set(qid_existing)
        assert cached_existing is not None
        assert cached_existing.title == "Verified Original"
        assert cached_existing.terms == [{"term": "genuine", "definition": "chính xác"}]

        # 4. A later victim import for qid_existing gets ONLY verified terms (never attacker terms)
        scraped = await quizlet_scraper.scrape_quizlet_url(
            f"https://quizlet.com/{qid_existing}/verified-set/",
            force_refetch=False,
        )
        assert scraped.terms == [{"term": "genuine", "definition": "chính xác"}]
        assert headers_victim  # victim user still approved
    finally:
        _cleanup_cache([qid_new, qid_existing])


def test_save_cached_quizlet_set_validation_and_never_downgrade():
    qid = "991100114"
    _cleanup_cache([qid, "abc", "1" * 51])
    try:
        # Invalid quizlet IDs refused
        valid_res = QuizletScrapeResult(
            title="Set",
            terms=[{"term": "one", "definition": "một"}],
            total_declared=1,
        )
        assert save_cached_quizlet_set("", valid_res) is False
        assert save_cached_quizlet_set("abc", valid_res) is False
        assert save_cached_quizlet_set("1" * 51, valid_res) is False

        # Truncated rejected
        truncated = QuizletScrapeResult(
            title="Large Set",
            terms=[{"term": "one", "definition": "một"}],
            total_declared=200,
        )
        assert save_cached_quizlet_set(qid, truncated) is False
        assert get_cached_quizlet_set(qid) is None

        # Larger verified cache stored
        large = QuizletScrapeResult(
            title="Full 3",
            terms=[{"term": f"w{i}", "definition": f"d{i}"} for i in range(3)],
            total_declared=3,
        )
        assert save_cached_quizlet_set(qid, large) is True

        # Smaller write without allow_replace is refused (never-downgrade)
        smaller = QuizletScrapeResult(
            title="Smaller 1",
            terms=[{"term": "w0", "definition": "d0"}],
            total_declared=1,
        )
        assert save_cached_quizlet_set(qid, smaller, allow_replace=False) is False
        assert len(get_cached_quizlet_set(qid).terms) == 3

        # Non-truncated forced refetch can replace
        assert save_cached_quizlet_set(qid, smaller, allow_replace=True) is True
        cached = get_cached_quizlet_set(qid)
        assert len(cached.terms) == 1
        assert cached.title == "Smaller 1"
    finally:
        _cleanup_cache([qid])


def test_admin_bulk_purge_quizlet_cache_requires_admin_and_confirm():
    qid = "991100115"
    _cleanup_cache([qid])
    _, user_headers = _make_user_headers("cache_purge_nonadmin", role="user")
    _, admin_headers = _make_user_headers("cache_purge_admin", role="admin")

    try:
        assert save_cached_quizlet_set(
            qid,
            QuizletScrapeResult(title="To Purge", terms=[{"term": "x", "definition": "y"}], total_declared=1),
        ) is True

        # Non-admin denied
        r_user = client.delete("/api/import-quizlet/cache?confirm=true", headers=user_headers)
        assert r_user.status_code == 403

        # Admin without confirm=true rejected cleanly
        r_no_confirm = client.delete("/api/import-quizlet/cache", headers=admin_headers)
        assert r_no_confirm.status_code == 400
        assert get_cached_quizlet_set(qid) is not None

        # Admin with confirm=true purges cache
        r_ok = client.delete("/api/import-quizlet/cache?confirm=true", headers=admin_headers)
        assert r_ok.status_code == 200
        assert r_ok.json()["success"] is True
        assert get_cached_quizlet_set(qid) is None
    finally:
        _cleanup_cache([qid])
