from datetime import UTC, datetime

from database import apply_schema_migrations, engine
from models import User
from services.email_service import send_new_user_notification_sync
from sqlalchemy import text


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
    utc_time = datetime(2026, 10, 28, 14, 0, 0, tzinfo=UTC)
    send_new_user_notification_sync("vntimeuser", "Hoc Vien VN", utc_time, 101)
    
    assert len(sent_payloads) == 1
    # Check that VN time is reflected: 21:00:00
    assert "21:00:00" in sent_payloads[0]["html"]
    assert "Giờ VN" in sent_payloads[0]["html"]
