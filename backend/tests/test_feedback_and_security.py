import pytest
from pathlib import Path
import sys
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from database import Base, engine, SessionLocal
from models import User, Feedback
from routes.auth_routes import reset_lockout_state
from middleware.rate_limiter import limiter

client = TestClient(app)

@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=engine)
    limiter.reset()
    reset_lockout_state()
    yield
    limiter.reset()
    reset_lockout_state()

def test_feedback_submission_guest_and_validation():
    # 1. Missing message should fail with 400 or 422
    resp = client.post("/api/feedback", json={
        "feedback_type": "pronunciation",
        "card_term": "resilience",
        "message": "   "
    })
    assert resp.status_code == 400

    # 2. Valid feedback submission
    resp = client.post("/api/feedback", json={
        "feedback_type": "pronunciation",
        "card_term": "resilience",
        "card_id": "c-1234",
        "set_title": "Oxford 3000",
        "message": "Từ này đọc âm đuôi chưa chuẩn lắm, cần chỉnh lại pitch.",
        "context_info": {"browser": "Chrome", "platform": "MacIntel"}
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["success"] is True
    assert "id" in data

    # Verify record in DB
    db = SessionLocal()
    try:
        fb = db.query(Feedback).filter(Feedback.id == data["id"]).first()
        assert fb is not None
        assert fb.card_term == "resilience"
        assert fb.status == "open"
    finally:
        db.close()

def test_admin_feedbacks_rbac():
    # Create or ensure admin exists
    admin_login = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789"
    })
    assert admin_login.status_code == 200
    admin_token = admin_login.json()["access_token"]

    # Register normal student user
    client.post("/api/auth/register", json={
        "username": "student_test_fb",
        "password": "password123",
        "full_name": "Học Viên Test"
    })
    
    # Admin approves user
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == "student_test_fb").first()
        u.is_approved = True
        db.commit()
    finally:
        db.close()

    user_login = client.post("/api/auth/login", json={
        "username": "student_test_fb",
        "password": "password123"
    })
    assert user_login.status_code == 200
    user_token = user_login.json()["access_token"]

    # 1. Non-admin accessing admin feedbacks should get 403 Forbidden
    resp = client.get("/api/admin/feedbacks", headers={"Authorization": f"Bearer {user_token}"})
    assert resp.status_code == 403

    # 2. Admin accessing admin feedbacks should get 200 OK
    resp = client.get("/api/admin/feedbacks", headers={"Authorization": f"Bearer {admin_token}"})
    assert resp.status_code == 200
    data = resp.json()
    assert "feedbacks" in data
    assert "unread_count" in data

    # 3. Submit a feedback and update status
    fb_resp = client.post("/api/feedback", json={
        "feedback_type": "definition",
        "card_term": "meticulous",
        "message": "Nghĩa tiếng Việt cần thêm nghĩa 'kỹ lưỡng'."
    })
    fb_id = fb_resp.json()["id"]

    # Admin marks as resolved
    patch_resp = client.post(
        f"/api/admin/feedbacks/{fb_id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "resolved"}
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["status"] == "resolved"

def test_account_lockout_after_5_failed_attempts():
    reset_lockout_state()
    limiter.reset()

    # Attempt 1 to 4: Wrong password -> 401 Unauthorized
    for i in range(1, 5):
        resp = client.post("/api/auth/login", json={
            "username": "admin",
            "password": "wrong_password"
        })
        assert resp.status_code == 401
        assert f"Còn {5 - i} lần thử" in resp.json()["detail"]

    # Attempt 5: Trigger Lockout -> 423 Locked
    resp5 = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "wrong_password"
    })
    assert resp5.status_code == 423
    assert "tạm khóa 15 phút" in resp5.json()["detail"]

    # Attempt 6: Still locked -> 423 Locked
    resp6 = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789" # Even with correct password, account is locked!
    })
    assert resp6.status_code == 423
    assert "đã bị tạm khóa do nhập sai mật khẩu quá 5 lần" in resp6.json()["detail"]

    # Admin resets lockout -> login succeeds
    reset_lockout_state()
    resp_success = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789"
    })
    assert resp_success.status_code == 200
    assert "access_token" in resp_success.json()
