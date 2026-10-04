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

    # 7. Student's existing token now gets 403 Forbidden
    blocked_sync = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert blocked_sync.status_code == 403
    assert "chờ Quản trị viên phê duyệt" in blocked_sync.json()["detail"]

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
