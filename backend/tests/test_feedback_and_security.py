import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from database import Base, SessionLocal, engine
from main import app
from middleware.rate_limiter import limiter
from models import Feedback, User
from routes.auth_routes import reset_lockout_state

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
        assert resp.json()["detail"] == "Sai tên đăng nhập hoặc mật khẩu."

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

def test_feedback_html_escaping():
    """Feedback message and title must be sanitized with html.escape."""
    resp = client.post("/api/feedback", json={
        "feedback_type": "general",
        "card_term": '<b onmouseover="alert(1)">term</b>',
        "set_title": '<script>alert("title")</script>',
        "message": 'Hello <script>alert("xss")</script> & <b>bold</b>',
    })
    assert resp.status_code == 200
    fb_id = resp.json()["id"]

    db = SessionLocal()
    try:
        fb = db.query(Feedback).filter(Feedback.id == fb_id).first()
        assert fb is not None
        assert '<script>' not in fb.message
        assert '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;' in fb.message
        assert '&lt;b' in fb.card_term
        assert '<script>' not in fb.set_title
    finally:
        db.close()

def test_render_status_guard_requires_admin():
    """/api/render/status must be guarded with get_admin_user."""
    # 1. No auth -> 401
    resp_anon = client.get("/api/render/status")
    assert resp_anon.status_code in (401, 403)

    # 2. Student user -> 403
    db = SessionLocal()
    try:
        student = db.query(User).filter(User.username == "student_render").first()
        if not student:
            student = User(username="student_render", hashed_password="pw", role="user", is_approved=True)
            db.add(student)
            db.commit()
            db.refresh(student)
        student_id = student.id
    finally:
        db.close()

    from auth import create_access_token
    student_token = create_access_token({"sub": str(student_id), "username": "student_render", "role": "user"})
    resp_student = client.get("/api/render/status", headers={"Authorization": f"Bearer {student_token}"})
    assert resp_student.status_code == 403

    # 3. Admin user -> 200
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    admin_token = admin_login.json()["access_token"]
    resp_admin = client.get("/api/render/status", headers={"Authorization": f"Bearer {admin_token}"})
    assert resp_admin.status_code == 200
    data = resp_admin.json()
    assert "mac_online" in data
    assert "pending_jobs" in data

def test_admin_disk_endpoint_and_cache():
    """/api/admin/disk must return disk stats and use 60s cache."""
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    admin_token = admin_login.json()["access_token"]

    resp1 = client.get("/api/admin/disk", headers={"Authorization": f"Bearer {admin_token}"})
    assert resp1.status_code == 200
    data1 = resp1.json()
    assert data1["success"] is True
    assert "audio_files" in data1
    assert "audio_bytes" in data1
    assert "disk_total" in data1

    # Second call uses cache
    resp2 = client.get("/api/admin/disk", headers={"Authorization": f"Bearer {admin_token}"})
    assert resp2.status_code == 200
    assert resp2.json() == data1

def test_last_admin_protection():
    """Cannot delete, revoke, or toggle self or the last admin."""
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    admin_token = admin_login.json()["access_token"]

    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.username == "admin").first()
        admin_id = admin.id
    finally:
        db.close()

    # Self-protection guards preventing the logged-in admin from removing their own admin rights
    res_del_self = client.delete(f"/api/admin/users/{admin_id}", headers={"Authorization": f"Bearer {admin_token}"})
    assert res_del_self.status_code == 400
    assert "Không thể tự xóa" in res_del_self.json()["detail"]

    res_revoke_self = client.post(f"/api/admin/users/{admin_id}/revoke", headers={"Authorization": f"Bearer {admin_token}"})
    assert res_revoke_self.status_code == 400
    assert "Không thể tự thu hồi" in res_revoke_self.json()["detail"]

    res_toggle_self = client.post(f"/api/admin/users/{admin_id}/toggle-role", headers={"Authorization": f"Bearer {admin_token}"})
    assert res_toggle_self.status_code == 400
    assert "Không thể tự thay đổi" in res_toggle_self.json()["detail"]


def test_community_feedbacks_public_filters_and_privacy():
    """Community feedback board only exposes opt-in public items, supports HTML-escaped search, and omits private context."""
    # 0. Private feedback (default is_public=False) must NOT appear on community board
    resp_priv = client.post("/api/feedback", json={
        "feedback_type": "general",
        "message": "Nội dung riêng tư gửi admin không được công khai."
    })
    assert resp_priv.status_code == 200
    priv_id = resp_priv.json()["id"]

    # Submit 2 public feedbacks (1 system_error with special chars, 1 pronunciation)
    resp1 = client.post("/api/feedback", json={
        "feedback_type": "system_error",
        "card_term": "don't",
        "set_title": "UI & Mobile",
        "message": "Nút bấm bị lệch trên iOS <17> & Safari.",
        "context_info": {"url": "https://secret.internal/page", "platform": "iPhone"},
        "is_public": True,
    })
    assert resp1.status_code == 200
    fb1_id = resp1.json()["id"]

    resp2 = client.post("/api/feedback", json={
        "feedback_type": "pronunciation",
        "card_term": "ephemeral",
        "set_title": "IELTS Band 8",
        "message": "Âm cuối đọc hơi nhỏ.",
        "is_public": True,
    })
    assert resp2.status_code == 200
    fb2_id = resp2.json()["id"]

    # Mark fb2 as resolved as admin
    admin_login = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    assert admin_login.status_code == 200
    admin_token = admin_login.json()["access_token"]
    patch = client.post(
        f"/api/admin/feedbacks/{fb2_id}/status",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={"status": "resolved"}
    )
    assert patch.status_code == 200

    # 1. Guest can fetch community feedbacks without auth; private item excluded
    res = client.get("/api/feedbacks/community?limit=50")
    assert res.status_code == 200
    body = res.json()
    assert "feedbacks" in body
    assert "counts" in body
    assert body["counts"]["all"] == body["counts"]["open"] + body["counts"]["resolved"]
    returned_ids = {f["id"] for f in body["feedbacks"]}
    assert priv_id not in returned_ids
    assert fb1_id in returned_ids

    fb1_item = next((f for f in body["feedbacks"] if f["id"] == fb1_id), None)
    assert fb1_item is not None
    assert fb1_item["author_name"] == "Thành viên ẩn danh"
    assert fb1_item["card_term"] == "don't"
    assert fb1_item["message"] == "Nút bấm bị lệch trên iOS <17> & Safari."
    assert fb1_item["created_at"].endswith("Z")
    # Privacy check: context_info / user_agent / user_id / class_name must NEVER be exposed
    assert "context_info" not in fb1_item
    assert "user_agent" not in fb1_item
    assert "user_id" not in fb1_item
    assert "class_name" not in fb1_item

    # 2. Filter by status_filter=resolved
    res_resolved = client.get("/api/feedbacks/community?status_filter=resolved&limit=50")
    assert res_resolved.status_code == 200
    resolved_ids = {f["id"] for f in res_resolved.json()["feedbacks"]}
    assert fb2_id in resolved_ids
    assert fb1_id not in resolved_ids

    # 3. Search HTML-escaped card_term ("don't") & set_title ("UI & Mobile")
    res_term = client.get("/api/feedbacks/community?q=don't")
    assert res_term.status_code == 200
    assert fb1_id in {f["id"] for f in res_term.json()["feedbacks"]}

    res_title = client.get("/api/feedbacks/community?feedback_type=system_error&q=UI%20%26%20Mobile")
    assert res_title.status_code == 200
    search_ids = {f["id"] for f in res_title.json()["feedbacks"]}
    assert fb1_id in search_ids
    assert fb2_id not in search_ids


