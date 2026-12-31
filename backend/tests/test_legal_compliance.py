"""Regression tests for Vietnam legal compliance (Law 91/2025, Decree 356/2025, Law 134/2025, Extension-only Quizlet)."""

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from auth import create_access_token  # noqa: E402
from database import SessionLocal  # noqa: E402
from main import app  # noqa: E402
from models import User  # noqa: E402

client = TestClient(app)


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


def test_register_rejects_explicit_false_consent_and_records_v2_when_true():
    res_false = client.post(
        "/api/auth/register",
        json={
            "username": "consent_reject_u1",
            "password": "password123",
            "full_name": "Reject Test",
            "privacy_accepted": False,
        },
    )
    assert res_false.status_code == 400

    res_ok = client.post(
        "/api/auth/register",
        json={
            "username": "consent_ok_u2",
            "password": "password123",
            "full_name": "Accept Test",
            "privacy_accepted": True,
            "privacy_version": "v2.0",
        },
    )
    assert res_ok.status_code == 200
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == "consent_ok_u2").first()
        assert u is not None
        assert u.privacy_accepted_at is not None
        assert u.privacy_version == "v2.0"
        db.delete(u)
        db.commit()
    finally:
        db.close()


def test_server_quizlet_scrape_endpoints_disabled_by_default(monkeypatch):
    monkeypatch.delenv("ENABLE_SERVER_QUIZLET_SCRAPER", raising=False)
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}

    r1 = client.post(
        "/api/scrape-quizlet",
        json={"url": "https://quizlet.com/12345/sample-flash-cards/"},
        headers=headers,
    )
    assert r1.status_code == 410

    r2 = client.post(
        "/api/import-quizlet/enqueue",
        json={"url": "https://quizlet.com/12345/sample-flash-cards/"},
        headers=headers,
    )
    assert r2.status_code == 410


def test_library_attribution_includes_wikimedia_cc_by_sa():
    res = client.get("/api/library/attribution")
    assert res.status_code == 200
    sources = res.json().get("sources", [])
    names = [s.get("name", "") for s in sources]
    assert any("Wikimedia" in n or "Wiktionary" in n for n in names)
