"""Regression tests for Vietnam legal compliance (Law 91/2025, Decree 356/2025, Law 134/2025, Extension-only Quizlet)."""

import sys
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth import create_access_token  # noqa: E402
from database import SessionLocal  # noqa: E402
from main import app  # noqa: E402
from models import CURRENT_PRIVACY_VERSION, User  # noqa: E402
from routes.auth_routes import _sync_upsert_google_user  # noqa: E402

client = TestClient(app)


def _delete_user_by_username(username: str) -> None:
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == username).first()
        if u is not None:
            db.delete(u)
            db.commit()
    finally:
        db.close()


def test_standalone_privacy_and_terms_pages_served_with_2025_2026_laws():
    for route in ("/privacy", "/chinh-sach-bao-mat"):
        res = client.get(route)
        assert res.status_code == 200, f"{route} failed with {res.status_code}"
        body = res.text
        assert "91/2025/QH15" in body
        assert "356/2025/NĐ-CP" in body
        assert "13/2023" not in body

    for route in ("/terms", "/dieu-khoan-su-dung"):
        res = client.get(route)
        assert res.status_code == 200, f"{route} failed with {res.status_code}"
        body = res.text
        assert "134/2025/QH15" in body
        assert "116/2025/QH15" in body
        assert "CC BY-SA" in body


def test_google_auth_rejects_missing_or_false_privacy_consent():
    # Omitting privacy_accepted must NOT default to True (Law 91/2025 Art. 9(4)(d))
    res_missing = client.post("/api/auth/google", json={"credential": "x" * 32})
    assert res_missing.status_code == 400

    res_false = client.post(
        "/api/auth/google",
        json={"credential": "x" * 32, "privacy_accepted": False},
    )
    assert res_false.status_code == 400


def test_register_rejects_explicit_false_consent_and_records_server_version():
    suffix = uuid.uuid4().hex[:8]
    reject_user = f"consent_rej_{suffix}"
    ok_user = f"consent_ok_{suffix}"
    spoof_user = f"consent_spoof_{suffix}"
    unconsented_user = f"consent_none_{suffix}"

    try:
        res_false = client.post(
            "/api/auth/register",
            json={
                "username": reject_user,
                "password": "password123",
                "full_name": "Reject Test",
                "privacy_accepted": False,
            },
        )
        assert res_false.status_code == 400

        res_ok = client.post(
            "/api/auth/register",
            json={
                "username": ok_user,
                "password": "password123",
                "full_name": "Accept Test",
                "privacy_accepted": True,
                "privacy_version": CURRENT_PRIVACY_VERSION,
            },
        )
        assert res_ok.status_code == 200

        # Client-supplied spoofed/empty/oversized privacy_version must NEVER be stored verbatim;
        # server must deterministically stamp CURRENT_PRIVACY_VERSION.
        res_spoof = client.post(
            "/api/auth/register",
            json={
                "username": spoof_user,
                "password": "password123",
                "full_name": "Spoof Test",
                "privacy_accepted": True,
                "privacy_version": "v999-fake-client-string-over-20-chars",
            },
        )
        assert res_spoof.status_code == 200

        # Non-production register omitting privacy_accepted leaves BOTH columns NULL (no contradictory default)
        res_none = client.post(
            "/api/auth/register",
            json={
                "username": unconsented_user,
                "password": "password123",
                "full_name": "No Consent Field",
            },
        )
        assert res_none.status_code == 200

        db = SessionLocal()
        try:
            u_ok = db.query(User).filter(User.username == ok_user).first()
            assert u_ok is not None
            assert u_ok.privacy_accepted_at is not None
            assert u_ok.privacy_version == CURRENT_PRIVACY_VERSION

            u_spoof = db.query(User).filter(User.username == spoof_user).first()
            assert u_spoof is not None
            assert u_spoof.privacy_accepted_at is not None
            assert u_spoof.privacy_version == CURRENT_PRIVACY_VERSION

            u_none = db.query(User).filter(User.username == unconsented_user).first()
            assert u_none is not None
            assert u_none.privacy_accepted_at is None
            assert u_none.privacy_version is None
        finally:
            db.close()
    finally:
        for uname in (reject_user, ok_user, spoof_user, unconsented_user):
            _delete_user_by_username(uname)


def test_google_upsert_stamps_server_version_and_preserves_timestamp():
    suffix = uuid.uuid4().hex[:8]
    sub = f"google-sub-{suffix}"
    email = f"legal_{suffix}@example.com"
    created_username = None
    try:
        first = _sync_upsert_google_user(
            google_sub=sub,
            email=email,
            full_name="Legal Test",
            avatar_url="",
        )
        created_username = first["username"]

        db = SessionLocal()
        try:
            u1 = db.query(User).filter(User.google_sub == sub).first()
            assert u1 is not None
            assert u1.privacy_version == CURRENT_PRIVACY_VERSION
            first_ts = u1.privacy_accepted_at
            assert first_ts is not None
        finally:
            db.close()

        # Subsequent login with same server version must NOT overwrite privacy_accepted_at
        _sync_upsert_google_user(
            google_sub=sub,
            email=email,
            full_name="Legal Test",
            avatar_url="",
        )
        db = SessionLocal()
        try:
            u2 = db.query(User).filter(User.google_sub == sub).first()
            assert u2 is not None
            assert u2.privacy_version == CURRENT_PRIVACY_VERSION
            assert u2.privacy_accepted_at == first_ts
        finally:
            db.close()
    finally:
        if created_username:
            _delete_user_by_username(created_username)


def test_server_quizlet_scrape_endpoints_disabled_by_default_and_strict_opt_in(monkeypatch):
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}

    # Unset and non-truthy values must all keep endpoints 410 Gone
    for raw_val in (None, "", "0", "false", "on", "   ", "enabled"):
        if raw_val is None:
            monkeypatch.delenv("ENABLE_SERVER_QUIZLET_SCRAPER", raising=False)
        else:
            monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", raw_val)

        r1 = client.post(
            "/api/scrape-quizlet",
            json={"url": "https://quizlet.com/12345/sample-flash-cards/"},
            headers=headers,
        )
        assert r1.status_code == 410, f"Expected 410 for env={raw_val!r}, got {r1.status_code}"

        r2 = client.post(
            "/api/import-quizlet/enqueue",
            json={"url": "https://quizlet.com/12345/sample-flash-cards/"},
            headers=headers,
        )
        assert r2.status_code == 410, f"Expected 410 for env={raw_val!r}, got {r2.status_code}"

    # Only 1/true/yes opt-in values bypass the 410 gate (still protected by SSRF URL validator -> 400/422)
    for truthy_val in ("1", "true", "yes"):
        monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", truthy_val)
        r_ssrf = client.post(
            "/api/scrape-quizlet",
            json={"url": "http://127.0.0.1:8000/internal"},
            headers=headers,
        )
        assert r_ssrf.status_code in (400, 422), f"Expected SSRF rejection for env={truthy_val!r}, got {r_ssrf.status_code}"


def test_library_attribution_includes_wikimedia_cc_by_sa():
    res = client.get("/api/library/attribution")
    assert res.status_code == 200
    sources = res.json().get("sources", [])
    names = [s.get("name", "") for s in sources]
    assert any("Wikimedia" in n or "Wiktionary" in n for n in names)
