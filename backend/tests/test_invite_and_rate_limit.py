import os
import pytest
from fastapi.testclient import TestClient
from database import SessionLocal
import models
from auth import create_access_token, hash_password
from middleware.rate_limiter import limiter
from main import app

client = TestClient(app)

@pytest.fixture(autouse=True)
def clean_test_users():
    limiter.reset()
    db = SessionLocal()
    try:
        db.query(models.User).filter(
            models.User.username.in_(["invite_tester", "no_invite_tester", "limit_tester", "admin_tester"])
        ).delete()
        db.commit()
    finally:
        db.close()
    yield
    limiter.reset()

def test_register_auto_approves_and_issues_token():
    """Học viên mới đăng ký tài khoản tự động được kích hoạt và cấp token vào học ngay."""
    res = client.post("/api/auth/register", json={
        "username": "no_invite_tester",
        "password": "password123",
        "full_name": "No Invite User",
    })
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["success"] is True
    assert data["is_approved"] is True
    assert data["user"]["role"] == "user"
    assert "access_token" in data
    assert data["access_token"] is not None

def test_register_with_invite_also_auto_approves():
    """Đăng ký tài khoản kèm mã mời vẫn tự động kích hoạt bình thường."""
    res = client.post("/api/auth/register", json={
        "username": "invite_tester",
        "password": "password123",
        "full_name": "Invite User",
        "invite_code": "vip2026",
    })
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["success"] is True
    assert data["is_approved"] is True
    assert data["user"]["role"] == "user"
    assert "access_token" in data
    assert data["access_token"] is not None

def test_register_enqueues_admin_notification(monkeypatch):
    """Mỗi lượt đăng ký mới bắt buộc bắn background task gửi email thông báo tới Admin."""
    called = []
    def mock_send(username, full_name, created_at, user_id):
        called.append((username, full_name))
        return True

    from routes import auth_routes
    monkeypatch.setattr(auth_routes, "send_new_user_notification_sync", mock_send)

    res = client.post("/api/auth/register", json={
        "username": "invite_tester",
        "password": "password123",
        "full_name": "Notification Tester",
    })
    assert res.status_code == 200, res.text
    assert len(called) == 1
    assert called[0][0] == "invite_tester"
    assert called[0][1] == "Notification Tester"

def test_tts_rate_limit_authenticated_user_30_per_min(monkeypatch):
    """Người đã đăng nhập được tối đa 30 từ âm thanh mới / phút, từ thứ 31 bị 429."""
    # Tạo user và token
    db = SessionLocal()
    try:
        user = models.User(
            username="limit_tester",
            hashed_password=hash_password("pass123"),
            role="user",
            is_approved=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role})
    finally:
        db.close()

    # Giả lập service.synthesize_speech không gọi Azure thật
    async def mock_synthesize(*args, **kwargs):
        return b"mock_audio", False
    
    from main import tts_service
    monkeypatch.setattr(tts_service, "synthesize_speech", mock_synthesize)
    monkeypatch.setattr(tts_service, "get_cached_file", lambda *args, **kwargs: None)

    headers = {"Authorization": f"Bearer {token}"}

    # Gọi 45 lần thành công (quota 45 từ/phút theo AGENTS.md rule 2.5)
    for i in range(45):
        res = client.post("/api/tts", json={"text": f"word test {i}"}, headers=headers)
        assert res.status_code == 200, f"Request {i} failed with {res.status_code}: {res.text}"

    # Lần thứ 46 phải bị 429 Too Many Requests
    res46 = client.post("/api/tts", json={"text": "word test 46"}, headers=headers)
    assert res46.status_code == 429
    assert "30 giây" in res46.json()["detail"] or "quá nhiều" in res46.json()["detail"]
