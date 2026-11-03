import pytest
import os
import tempfile
from fastapi.testclient import TestClient

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

from database import Base, engine
import models
from main import app, seed_admin_user
from auth import create_access_token, revoke_token

Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

def test_admin_kick_revoke_flow():
    # Clean up target user if exists from prior tests to ensure test isolation
    from database import SessionLocal
    cleanup_db = SessionLocal()
    try:
        existing_user = cleanup_db.query(models.User).filter(models.User.username == "kick_target_user").first()
        if existing_user:
            cleanup_db.delete(existing_user)
            cleanup_db.commit()
    finally:
        cleanup_db.close()

    # 1. Login with Admin
    admin_login = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789",
    })
    assert admin_login.status_code == 200
    admin_token = admin_login.json()["access_token"]
    admin_id = admin_login.json()["user"]["id"]

    # 2. Register new student
    reg_res = client.post("/api/auth/register", json={
        "username": "kick_target_user",
        "password": "targetpassword",
        "full_name": "Target User",
    })
    assert reg_res.status_code == 200
    student_id = reg_res.json()["user"]["id"]

    # 3. Admin approves student
    approve_res = client.post(
        f"/api/admin/users/{student_id}/approve",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert approve_res.status_code == 200

    # 4. Student can log in successfully
    student_login = client.post("/api/auth/login", json={
        "username": "kick_target_user",
        "password": "targetpassword",
    })
    assert student_login.status_code == 200
    student_token = student_login.json()["access_token"]

    # 5. Student can sync data while approved
    sync_res = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert sync_res.status_code == 200

    # 6. Admin kicks / revokes student
    revoke_res = client.post(
        f"/api/admin/users/{student_id}/revoke",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert revoke_res.status_code == 200
    assert revoke_res.json()["success"] is True

    # 7. Student's existing token now gets 401/403 (token revoked / unapproved)
    blocked_sync = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert blocked_sync.status_code in (401, 403)

    # 8. Student trying to log in again gets 403 Forbidden
    blocked_login = client.post("/api/auth/login", json={
        "username": "kick_target_user",
        "password": "targetpassword",
    })
    assert blocked_login.status_code == 403

    # 9. Admin cannot kick themselves
    self_kick_res = client.post(
        f"/api/admin/users/{admin_id}/revoke",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert self_kick_res.status_code == 400
    assert "Không thể tự thu hồi" in self_kick_res.json()["detail"]


# ── C1: Admin reset-password returns temp_password (no email dependency) ──

def test_admin_reset_password_returns_temp_and_does_not_lockout():
    """C1: Reset password trả temp_password trong response, không dựa user.email, không nuốt lỗi."""
    from database import SessionLocal

    # Login admin
    admin_res = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    assert admin_res.status_code == 200
    admin_token = admin_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {admin_token}"}

    # Dọn user cũ (DB persistent dùng chung qua các lần chạy) để tránh 400 "tên đăng nhập đã sử dụng"
    db = SessionLocal()
    try:
        db.query(models.User).filter(models.User.username == "c1_reset_target").delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()

    # Register student
    reg = client.post("/api/auth/register", json={
        "username": "c1_reset_target",
        "password": "oldpass123",
        "full_name": "C1 Target",
    })
    assert reg.status_code == 200
    student_id = reg.json()["user"]["id"]

    # Admin phê duyệt trước (luồng thật: chỉ user đã duyệt mới login được)
    approve = client.post(f"/api/admin/users/{student_id}/approve", headers=headers)
    assert approve.status_code == 200

    # Admin reset password với mật khẩu do admin nhập
    resp = client.post(
        f"/api/admin/users/{student_id}/reset-password",
        json={"new_password": "resetpass123"},
        headers=headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["success"] is True
    assert data["new_password"] == "resetpass123"
    assert data["temp_password"] == "resetpass123"

    # Mật khẩu do admin đặt phải hoạt động để đăng nhập (password thực sự được đổi)
    login_res = client.post("/api/auth/login", json={
        "username": "c1_reset_target",
        "password": "resetpass123",
    })
    assert login_res.status_code == 200, "Mật khẩu do admin đặt phải đăng nhập được"

    # Reset lại KHÔNG gửi body → fallback random (không phải default '123456')
    resp2 = client.post(f"/api/admin/users/{student_id}/reset-password", headers=headers)
    assert resp2.status_code == 200
    data2 = resp2.json()
    assert data2["temp_password"] != "123456"
    assert len(data2["temp_password"]) >= 8  # secrets.token_urlsafe(8)

    # Dọn dẹp
    db = SessionLocal()
    try:
        db.query(models.User).filter(models.User.username == "c1_reset_target").delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


# ── C2: POST /api/auth/logout revokes token ──

def test_logout_revokes_token():
    """C2: POST /api/auth/logout thu hồi token → get_current_user sau đó trả 401."""
    from auth import is_token_revoked

    # Login
    res = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    assert res.status_code == 200
    token = res.json()["access_token"]
    assert is_token_revoked(token) is False

    # C2b: token_version trước logout
    from database import SessionLocal
    _db = SessionLocal()
    try:
        _admin = _db.query(models.User).filter(models.User.username == "admin").first()
        tv_before = _admin.token_version or 0
    finally:
        _db.close()

    # Logout
    logout_resp = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert logout_resp.status_code == 200
    assert logout_resp.json()["success"] is True
    assert is_token_revoked(token) is True

    # C2b: DB-backed RevokedToken persist qua restart, KHÔNG bump token_version để giữ các thiết bị khác
    _db = SessionLocal()
    try:
        from auth import decode_access_token
        p = decode_access_token(token)
        revoked_row = _db.query(models.RevokedToken).filter(models.RevokedToken.jti == p["jti"]).first()
        assert revoked_row is not None, "RevokedToken phải được lưu vào database"
        _admin = _db.query(models.User).filter(models.User.username == "admin").first()
        assert (_admin.token_version or 0) == tv_before, "Logout thiết bị hiện tại không được bump token_version của các thiết bị khác"
    finally:
        _db.close()

    # Token bị revoked → get_current_user protected endpoint trả 401
    sync_resp = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert sync_resp.status_code in (401, 403)

    # Logout với token rỗng/null → vẫn trả 200 (graceful)
    empty_resp = client.post("/api/auth/logout")
    assert empty_resp.status_code == 200


# ── C3: get_optional_user rejects revoked token ──

def test_optional_user_rejects_revoked_token():
    """C3: get_optional_user (dùng bởi shared-set) phải trả về None cho token đã revoked."""
    from database import SessionLocal

    db = SessionLocal()
    try:
        admin = db.query(models.User).filter(models.User.username == "admin").first()
        token = create_access_token({
            "sub": str(admin.id),
            "username": admin.username,
            "role": admin.role,
            "tv": admin.token_version or 0,
        })
        headers = {"Authorization": f"Bearer {token}"}

        # Tạo set không chia sẻ thuộc về admin
        set_id = "c3_private_set"
        db.query(models.StudySet).filter(models.StudySet.id == set_id).delete()
        db.commit()
        s = models.StudySet(id=set_id, user_id=admin.id, title="C3 Private", cards="[]", is_shared=False)
        db.add(s)
        db.commit()

        # Trước revoke: admin truy cập được set cá nhân (current_user = admin)
        resp = client.get(f"/api/sync/shared-set/{set_id}", headers=headers)
        assert resp.status_code == 200

        # Revoke token
        revoke_token(token)

        # Sau revoke: get_optional_user trả về None → truy cập như anonymous → 403
        resp2 = client.get(f"/api/sync/shared-set/{set_id}", headers=headers)
        assert resp2.status_code == 403, "Revoked token must be rejected by get_optional_user"
    finally:
        db.query(models.StudySet).filter(models.StudySet.id == "c3_private_set").delete()
        db.commit()
        db.close()
