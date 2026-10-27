import pytest
from fastapi.testclient import TestClient
from main import app
from database import SessionLocal, Base, engine
import models
from auth import hash_password, create_access_token, create_approval_token, decode_access_token

Base.metadata.create_all(bind=engine)
client = TestClient(app)

@pytest.fixture(autouse=True)
def clean_security_test_users():
    db = SessionLocal()
    try:
        db.query(models.User).filter(
            models.User.username.in_(["pending_user_sec", "approved_user_sec"])
        ).delete()
        db.commit()
    finally:
        db.close()
    yield

def test_approval_token_cannot_be_used_as_access_token():
    """Sprint 0.1 (P1 Lớp 1): Approval token có purpose='approve_user' không bao giờ
    vượt qua được decode_access_token(), không thể dùng làm Bearer token vào API."""
    db = SessionLocal()
    try:
        user = models.User(
            username="pending_user_sec",
            hashed_password=hash_password("pw123"),
            full_name="Pending User Security",
            role="user",
            is_approved=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        user_id = user.id
    finally:
        db.close()

    # Tạo approval token
    approval_token = create_approval_token(user_id, "pending_user_sec")

    # 1. Trực tiếp kiểm tra decode_access_token từ chối approval token
    assert decode_access_token(approval_token) is None

    # 2. Thử dùng approval token gọi GET /api/auth/me -> 401
    res_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {approval_token}"})
    assert res_me.status_code == 401

    # 3. Thử dùng approval token gọi POST /api/auth/refresh -> 401
    res_refresh = client.post("/api/auth/refresh", headers={"Authorization": f"Bearer {approval_token}"})
    assert res_refresh.status_code == 401

    # 4. Thử dùng approval token gọi POST /api/sync/data -> 401
    res_sync = client.post("/api/sync/data", json={"sets": []}, headers={"Authorization": f"Bearer {approval_token}"})
    assert res_sync.status_code == 401

    # 5. Access token thật của user đã duyệt -> GET /api/auth/me -> 200 (không regression)
    db = SessionLocal()
    try:
        approved_user = models.User(
            username="approved_user_sec",
            hashed_password=hash_password("pw123"),
            full_name="Approved User Security",
            role="user",
            is_approved=True,
        )
        db.add(approved_user)
        db.commit()
        db.refresh(approved_user)
        approved_token = create_access_token(
            {"sub": str(approved_user.id), "username": approved_user.username, "role": approved_user.role}
        )
    finally:
        db.close()

    res_real_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {approved_token}"})
    assert res_real_me.status_code == 200
    assert res_real_me.json()["username"] == "approved_user_sec"

    # 6. Approval token vẫn duyệt tài khoản được qua GET /api/admin/approve-by-token (không regression)
    res_approve = client.get(f"/api/admin/approve-by-token?token={approval_token}")
    assert res_approve.status_code == 200
    assert "Phê duyệt thành công" in res_approve.text

    # Kiểm tra user trong DB đã được duyệt
    db = SessionLocal()
    try:
        updated = db.query(models.User).filter(models.User.id == user_id).first()
        assert updated.is_approved is True
    finally:
        db.close()
