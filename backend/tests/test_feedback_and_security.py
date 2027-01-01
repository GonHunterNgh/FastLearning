import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from main import app
from middleware.rate_limiter import limiter
from models import Feedback, User

client = TestClient(app)


def _issue_user_token(user: User) -> str:
    return create_access_token({
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "tv": user.token_version or 0,
    })


def _get_admin_info() -> tuple[int, str]:
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.username == "admin").first()
        assert admin is not None
        return admin.id, _issue_user_token(admin)
    finally:
        db.close()


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=engine)
    limiter.reset()
    yield
    limiter.reset()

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
    _admin_id, admin_token = _get_admin_info()

    # Create or reset normal approved student user
    db = SessionLocal()
    try:
        u = db.query(User).filter(User.username == "student_test_fb").first()
        if not u:
            u = User(
                username="student_test_fb",
                hashed_password=hash_password("unused_oauth_only_pw"),
                full_name="Học Viên Test",
                role="user",
                is_approved=True,
                token_version=0,
            )
            db.add(u)
        else:
            u.is_approved = True
            u.role = "user"
        db.commit()
        db.refresh(u)
        user_token = _issue_user_token(u)
    finally:
        db.close()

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

def test_render_status_endpoint_removed():
    """/api/render/status legacy endpoint has been removed and returns 404."""
    assert client.get("/api/render/status").status_code == 404
    _admin_id, admin_token = _get_admin_info()
    assert client.get("/api/render/status", headers={"Authorization": f"Bearer {admin_token}"}).status_code == 404

def test_admin_disk_endpoint_and_cache():
    """/api/admin/disk must return disk stats and use 60s cache."""
    _admin_id, admin_token = _get_admin_info()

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
    admin_id, admin_token = _get_admin_info()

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
    _admin_id, admin_token = _get_admin_info()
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


