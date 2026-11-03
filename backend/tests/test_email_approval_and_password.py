import os
import tempfile
import pytest
from fastapi.testclient import TestClient

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

from database import Base, engine, SessionLocal
import models
from main import app, seed_admin_user
from auth import create_approval_token

Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

def test_admin_change_password_and_no_seed_overwrite():
    # 1. Login with initial admin password
    login_res = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789",
    })
    assert login_res.status_code == 200
    admin_token = login_res.json()["access_token"]

    # 2. Try changing with wrong current password -> 400
    bad_res = client.post(
        "/api/admin/change-password",
        json={"current_password": "wrongpassword", "new_password": "myNewPassword2026!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert bad_res.status_code == 400
    assert "không chính xác" in bad_res.json()["detail"]

    # 3. Try changing with same password -> 400
    same_res = client.post(
        "/api/admin/change-password",
        json={"current_password": "123456789", "new_password": "123456789"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert same_res.status_code == 400

    # 4. Change password successfully
    change_res = client.post(
        "/api/admin/change-password",
        json={"current_password": "123456789", "new_password": "myNewPassword2026!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert change_res.status_code == 200
    assert change_res.json()["success"] is True

    # 5. Old password no longer works
    old_login = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789",
    })
    assert old_login.status_code == 401

    # 6. New password works
    new_login = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "myNewPassword2026!",
    })
    assert new_login.status_code == 200

    # 7. CRITICAL: Re-running seed_admin_user() must NOT overwrite the new password!
    seed_admin_user()

    still_works = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "myNewPassword2026!",
    })
    assert still_works.status_code == 200
    new_token = still_works.json()["access_token"]

    # 8. Restore admin password back to 123456789 so other test suites aren't affected
    restore_res = client.post(
        "/api/admin/change-password",
        json={"current_password": "myNewPassword2026!", "new_password": "123456789"},
        headers={"Authorization": f"Bearer {new_token}"}
    )
    assert restore_res.status_code == 200
    db = SessionLocal()
    try:
        admin = db.query(models.User).filter(models.User.username == "admin").first()
        if admin:
            admin.token_version = 0
            db.commit()
    finally:
        db.close()

def test_token_approval_flow():
    # Clean up token_student if exists
    from database import SessionLocal
    cleanup_db = SessionLocal()
    try:
        cleanup_db.query(models.User).filter(models.User.username == "token_student").delete(synchronize_session=False)
        cleanup_db.commit()
    finally:
        cleanup_db.close()

    # 1. Register a student
    reg_res = client.post("/api/auth/register", json={
        "username": "token_student",
        "password": "mypassword123",
        "full_name": "Token Student",
    })
    assert reg_res.status_code == 200
    student_id = reg_res.json()["user"]["id"]
    assert reg_res.json()["is_approved"] is True

    # Giả lập tài khoản chưa duyệt để kiểm thử cơ chế phê duyệt bằng token bảo mật 1-click
    db_unapprove = SessionLocal()
    try:
        user_to_unapprove = db_unapprove.query(models.User).filter(models.User.id == student_id).first()
        user_to_unapprove.is_approved = False
        db_unapprove.commit()
    finally:
        db_unapprove.close()

    # 2. Student cannot login yet
    login_fail = client.post("/api/auth/login", json={
        "username": "token_student",
        "password": "mypassword123",
    })
    assert login_fail.status_code == 403

    # 3. Invalid token returns 400
    bad_token_res = client.get("/api/admin/approve-by-token?token=invalid_token_123")
    assert bad_token_res.status_code == 400
    assert "Liên kết không hợp lệ" in bad_token_res.text

    # 4. Generate valid token and open GET link (no side effect)
    valid_token = create_approval_token(student_id, "token_student")
    approve_res = client.get(f"/api/admin/approve-by-token?token={valid_token}")
    assert approve_res.status_code == 200
    assert "Xác nhận phê duyệt" in approve_res.text
    assert "@token_student" in approve_res.text

    # User is NOT yet approved by GET (Sprint 1)
    db_check = SessionLocal()
    try:
        st = db_check.query(models.User).filter(models.User.id == student_id).first()
        assert st.is_approved is False
    finally:
        db_check.close()

    # POST confirms approval
    post_res = client.post("/api/admin/approve-by-token", json={"token": valid_token})
    assert post_res.status_code == 200
    assert post_res.json()["success"] is True

    # 5. Student can now log in
    login_success = client.post("/api/auth/login", json={
        "username": "token_student",
        "password": "mypassword123",
    })
    assert login_success.status_code == 200

def test_forgot_and_reset_password_flow():
    # Clean up forgot_student if exists
    from database import SessionLocal
    cleanup_db = SessionLocal()
    try:
        cleanup_db.query(models.User).filter(models.User.username == "forgot_student").delete(synchronize_session=False)
        cleanup_db.commit()
    finally:
        cleanup_db.close()

    # 1. Register and approve a student
    reg_res = client.post("/api/auth/register", json={
        "username": "forgot_student",
        "password": "initialpassword",
        "full_name": "Forgot Student",
    })
    assert reg_res.status_code == 200
    student_id = reg_res.json()["user"]["id"]
    
    # Approve student via token (POST)
    token = create_approval_token(student_id, "forgot_student")
    client.post("/api/admin/approve-by-token", json={"token": token})

    # 2. Student requests forgot password
    forgot_res = client.post("/api/auth/forgot-password", json={
        "username": "forgot_student"
    })
    assert forgot_res.status_code == 200
    assert "đã được gửi tới Quản trị viên" in forgot_res.json()["message"]

    # 3. Admin logs in with restored password
    admin_login = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789",
    })
    admin_token = admin_login.json()["access_token"]

    # 4. Admin resets student password -> never echoes password (Task 2 & Task 53)
    reset_res = client.post(
        f"/api/admin/users/{student_id}/reset-password",
        json={},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert reset_res.status_code == 200
    res_json = reset_res.json()
    assert res_json["success"] is True
    assert "temp_password" in res_json
    assert "123456" not in res_json.get("message", "")

    # Verify user record updated in DB
    db = SessionLocal()
    try:
        updated_student = db.query(models.User).filter(models.User.id == student_id).first()
        assert updated_student.must_change_password is True
        assert (updated_student.token_version or 0) > 0
    finally:
        db.close()

