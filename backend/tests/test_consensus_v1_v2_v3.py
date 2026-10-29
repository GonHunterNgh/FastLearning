import os
import pytest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import text
from main import app
from database import get_db, Base, engine, apply_schema_migrations
from models import User
from services.email_service import send_new_user_notification_sync
from middleware.rate_limiter import limiter
import config

client = TestClient(app)

@pytest.fixture(autouse=True)
def clear_rate_limiter():
    limiter._requests.clear()
    yield
    limiter._requests.clear()

def test_v1_registration_mode_closed(monkeypatch):
    monkeypatch.setenv("REGISTRATION_MODE", "closed")
    u = f"closed_{int(datetime.now().timestamp())}"
    res = client.post("/api/auth/register", json={
        "username": u,
        "password": "Password123!",
        "full_name": "Test Closed"
    })
    assert res.status_code == 403
    assert "tạm đóng" in res.json()["detail"]

def test_v1_registration_mode_invite_only(monkeypatch):
    monkeypatch.setenv("REGISTRATION_MODE", "invite_only")
    monkeypatch.setenv("MAX_HOURLY_REGISTRATIONS", "500")
    monkeypatch.setattr(config, "INVITE_CODE", "SECRET123")
    
    ts = int(datetime.now().timestamp())
    u1 = f"inv_no_{ts}"
    u2 = f"inv_yes_{ts}"
    
    # Without valid invite -> 403
    res = client.post("/api/auth/register", json={
        "username": u1,
        "password": "Password123!",
        "full_name": "Test Invite Only"
    })
    assert res.status_code == 403
    assert "yêu cầu mã mời" in res.json()["detail"]

    # With valid invite -> 200
    res_ok = client.post("/api/auth/register", json={
        "username": u2,
        "password": "Password123!",
        "full_name": "Test Invite Only",
        "invite_code": "SECRET123"
    })
    assert res_ok.status_code == 200
    assert res_ok.json()["success"] is True

def test_v1_hourly_registration_circuit_breaker(monkeypatch):
    monkeypatch.setenv("REGISTRATION_MODE", "open")
    
    # Check invalid non-integer env string falls back gracefully to default without 500
    monkeypatch.setenv("MAX_HOURLY_REGISTRATIONS", "invalid_num")
    res_fallback = client.post("/api/auth/register", json={
        "username": f"fallback_reg_{int(datetime.now().timestamp())}",
        "password": "Password123!",
        "full_name": "Fallback User"
    })
    assert res_fallback.status_code == 200

    # Check current count in last hour
    with engine.begin() as conn:
        one_hour_ago = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=1)
        res = conn.execute(text("SELECT COUNT(id) FROM users WHERE created_at >= :t"), {"t": one_hour_ago}).fetchone()
        current_count = res[0] if res else 0

    # Set limit to current_count + 2
    monkeypatch.setenv("MAX_HOURLY_REGISTRATIONS", str(current_count + 2))
    
    # Register 2 users successfully
    u1 = f"breaker1_{int(datetime.now().timestamp())}"
    u2 = f"breaker2_{int(datetime.now().timestamp())}"
    u3 = f"breaker3_{int(datetime.now().timestamp())}"
    
    res1 = client.post("/api/auth/register", json={"username": u1, "password": "Password123!"})
    assert res1.status_code == 200
    
    res2 = client.post("/api/auth/register", json={"username": u2, "password": "Password123!"})
    assert res2.status_code == 200
    
    # 3rd user exceeds MAX_HOURLY_REGISTRATIONS -> 429
    res3 = client.post("/api/auth/register", json={"username": u3, "password": "Password123!"})
    assert res3.status_code == 429
    assert "tiếp nhận lượng đăng ký lớn" in res3.json()["detail"]

def test_v2_one_time_migration_preserves_banned_users():
    # Ensure tables exist and migration has run once
    apply_schema_migrations(engine)
    
    # Insert or update a user to is_approved = False (banned by admin) via ORM to respect all model defaults
    from sqlalchemy.orm import Session
    with Session(engine) as session:
        u = session.query(User).filter(User.username == "banned_student").first()
        if not u:
            u = User(username="banned_student", full_name="Banned Student", hashed_password="hash", is_approved=False, role="user")
            session.add(u)
        else:
            u.is_approved = False
        session.commit()
        
    # Re-run apply_schema_migrations simulating server reboot
    apply_schema_migrations(engine)
    
    # Verify the user is STILL banned (is_approved = 0/False) and not flipped back
    with engine.begin() as conn:
        row = conn.execute(text("SELECT is_approved FROM users WHERE username = 'banned_student'")).fetchone()
        assert bool(row[0]) is False

def test_v3_email_service_vn_timezone(monkeypatch):
    sent_payloads = []
    def fake_send_resend(api_key, to, subject, html):
        sent_payloads.append({"to": to, "subject": subject, "html": html})
        return True
        
    monkeypatch.setattr("services.email_service.send_via_resend_api", fake_send_resend)
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("ADMIN_NOTIFICATION_EMAIL", "admin@quizfast.test")
    monkeypatch.setenv("MAIL_FROM", "notify@quizfast.test")
    
    # UTC timestamp: 14:00:00 (which is 21:00:00 VN time, GMT+7)
    utc_time = datetime(2026, 10, 28, 14, 0, 0, tzinfo=timezone.utc)
    send_new_user_notification_sync("vntimeuser", "Hoc Vien VN", utc_time, 101)
    
    assert len(sent_payloads) == 1
    # Check that VN time is reflected: 21:00:00
    assert "21:00:00" in sent_payloads[0]["html"]
    assert "Giờ VN" in sent_payloads[0]["html"]
