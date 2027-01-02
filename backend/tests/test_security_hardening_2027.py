"""Regression tests for auth hardening, removed legacy endpoints, cache-only Quizlet import, and push/AI guards."""

from types import SimpleNamespace

from auth import create_access_token, hash_password
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app
from middleware.rate_limiter import limiter, resolve_client_ip
from models import QuizletCache, User
from routes.auth_routes import _sanitize_display_name

client = TestClient(app)


def _create_approved_user(username: str, role: str = "user") -> tuple[int, str]:
    db = SessionLocal()
    try:
        db.query(User).filter(User.username == username).delete()
        db.commit()
        u = User(
            username=username,
            hashed_password=hash_password("unused_oauth_only_pw"),
            full_name=username,
            role=role,
            is_approved=True,
            auth_provider="google",
        )
        db.add(u)
        db.commit()
        db.refresh(u)
        token = create_access_token({"sub": str(u.id), "username": u.username, "role": u.role, "tv": u.token_version or 0})
        return u.id, token
    finally:
        db.close()


def test_removed_legacy_endpoints_return_404():
    assert client.post("/api/auth/register", json={"username": "a1", "password": "Password1!"}).status_code == 404
    assert client.post("/api/auth/login", json={"username": "a1", "password": "Password1!"}).status_code == 404
    assert client.post("/api/auth/forgot-password", json={"username": "a1"}).status_code == 404
    assert client.post("/api/auth/link-legacy-account", json={"legacy_username": "a1", "legacy_password": "x"}).status_code == 404
    assert client.post("/api/auth/change-password", json={"current_password": "a", "new_password": "bbbbbb"}).status_code == 404
    assert client.get("/api/config").status_code == 404
    assert client.post("/api/ai/enrich", json={"words": ["apple"]}).status_code == 404
    assert client.post("/api/scrape-quizlet", json={"url": "https://quizlet.com/123456/test/"}).status_code == 404
    assert client.get("/api/render/status").status_code == 404
    assert client.post("/api/render/enqueue", json={"words": ["apple"]}).status_code == 404


def test_resolve_client_ip_ignores_spoofed_xff():
    req = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"x-forwarded-for": "12.34.56.78"},
    )
    assert resolve_client_ip(req) == "127.0.0.1"

    req_real = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"x-real-ip": "203.0.113.5", "x-forwarded-for": "12.34.56.78"},
    )
    assert resolve_client_ip(req_real) == "203.0.113.5"

    req_cf = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"cf-connecting-ip": "198.51.100.9", "x-forwarded-for": "12.34.56.78"},
    )
    assert resolve_client_ip(req_cf) == "198.51.100.9"


def test_delete_me_requires_explicit_confirmation_header():
    limiter.reset()
    _uid, token = _create_approved_user("sec_del_me_user")
    headers = {"Authorization": f"Bearer {token}"}

    # Missing header -> blocked (400), user preserved
    r_block = client.delete("/api/auth/me", headers=headers)
    assert r_block.status_code == 400
    assert client.get("/api/auth/me", headers=headers).status_code == 200

    # Wrong header -> blocked (400)
    r_wrong = client.delete("/api/auth/me", headers={**headers, "X-Confirm-Delete": "yes"})
    assert r_wrong.status_code == 400

    # Correct header -> 200, user deleted & token revoked
    r_ok = client.delete("/api/auth/me", headers={**headers, "X-Confirm-Delete": "DELETE_MY_ACCOUNT"})
    assert r_ok.status_code == 200
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_push_subscribe_requires_auth():
    limiter.reset()
    payload = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/test-unauth-sub",
        "keys": {"p256dh": "abc123", "auth": "xyz789"},
    }
    res = client.post("/api/push/subscribe", json=payload)
    assert res.status_code == 401


def test_display_name_strips_html_tags():
    assert _sanitize_display_name("<img src=x onerror=alert(1)>Alice<b>!</b>") == "Alice!"
    assert _sanitize_display_name("<<b>Alice</b>") == "Alice"
    assert _sanitize_display_name("<<>>") == ""


def test_extension_import_populates_quizlet_cache_without_overwriting_existing():
    _uid_a, token_a = _create_approved_user("sec_ext_cache_user")
    _uid_b, token_b = _create_approved_user("sec_ext_cache_user_b")
    qid = "987654321"
    db = SessionLocal()
    try:
        db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).delete()
        db.commit()
    finally:
        db.close()

    res = client.post(
        "/api/extension/import-set",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "title": "Cached From Extension",
            "source_url": f"https://quizlet.com/{qid}/cached-from-extension-flash-cards/",
            "cards": [{"term": "apple", "definition": "quả táo"}],
        },
    )
    assert res.status_code == 200

    # User B must NOT be able to poison/overwrite an existing QuizletCache entry
    res_b = client.post(
        "/api/extension/import-set",
        headers={"Authorization": f"Bearer {token_b}"},
        json={
            "title": "Poisoned Title",
            "source_url": f"https://quizlet.com/{qid}/cached-from-extension-flash-cards/",
            "cards": [
                {"term": "spam1", "definition": "ads1"},
                {"term": "spam2", "definition": "ads2"},
            ],
        },
    )
    assert res_b.status_code == 200
    db = SessionLocal()
    try:
        import json as _json
        cached = db.query(QuizletCache).filter(QuizletCache.quizlet_id == qid).first()
        assert cached is not None
        assert cached.title == "Cached From Extension"
        terms = _json.loads(cached.terms)
        assert len(terms) == 1
        assert terms[0]["term"] == "apple"
        assert terms[0]["definition"] == "quả táo"
    finally:
        db.close()


def test_extension_import_logs_warning_when_cache_write_fails(caplog):
    import logging
    from unittest.mock import patch

    _uid, token = _create_approved_user("sec_ext_cache_err")
    with (
        caplog.at_level(logging.WARNING, logger="routes.extension_routes"),
        patch("services.quizlet_scraper.save_cached_quizlet_set", side_effect=RuntimeError("db down")),
    ):
        res = client.post(
            "/api/extension/import-set",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "title": "Still Succeeds",
                "source_url": "https://quizlet.com/555666777/test-flash-cards/",
                "cards": [{"term": "pear", "definition": "quả lê"}],
            },
        )
    assert res.status_code == 200
    assert any("Failed to populate QuizletCache" in rec.message for rec in caplog.records)


def test_import_enqueue_rejects_bypass_cache():
    _uid, token = _create_approved_user("sec_bypass_cache_user")
    res = client.post(
        "/api/import-quizlet/enqueue",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "url": "https://quizlet.com/987654321/cached-from-extension-flash-cards/",
            "bypass_cache": True,
        },
    )
    assert res.status_code == 400
    assert "Extension" in res.json().get("detail", "")
