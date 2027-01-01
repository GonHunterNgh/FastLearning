import os
import tempfile

from fastapi.testclient import TestClient

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

import models
from auth import create_access_token, revoke_token
from database import Base, engine
from main import app, seed_admin_user

Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

def _issue_token(user: models.User) -> str:
    return create_access_token({
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "tv": user.token_version or 0,
    })


def test_admin_kick_revoke_flow():
    from database import SessionLocal
    db = SessionLocal()
    try:
        existing_user = db.query(models.User).filter(models.User.username == "kick_target_user").first()
        if existing_user:
            db.delete(existing_user)
            db.commit()

        admin = db.query(models.User).filter(models.User.username == "admin").first()
        assert admin is not None
        admin_id = admin.id
        admin_token = _issue_token(admin)

        student = models.User(
            username="kick_target_user",
            hashed_password="unused_oauth_only_pw",
            full_name="Target User",
            role="user",
            is_approved=False,
            token_version=0,
        )
        db.add(student)
        db.commit()
        db.refresh(student)
        student_id = student.id
    finally:
        db.close()

    # Admin approves student
    approve_res = client.post(
        f"/api/admin/users/{student_id}/approve",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert approve_res.status_code == 200

    db = SessionLocal()
    try:
        student = db.get(models.User, student_id)
        student_token = _issue_token(student)
    finally:
        db.close()

    # Student can sync data while approved
    sync_res = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert sync_res.status_code == 200

    # Admin kicks / revokes student
    revoke_res = client.post(
        f"/api/admin/users/{student_id}/revoke",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert revoke_res.status_code == 200
    assert revoke_res.json()["success"] is True

    # Student's existing token now gets 401/403 (token revoked / unapproved)
    blocked_sync = client.post(
        "/api/sync/data",
        json={"sets": [], "folders": []},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert blocked_sync.status_code in (401, 403)

    # Admin cannot kick themselves
    self_kick_res = client.post(
        f"/api/admin/users/{admin_id}/revoke",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert self_kick_res.status_code == 400
    assert "Không thể tự thu hồi" in self_kick_res.json()["detail"]


# ── C2: POST /api/auth/logout revokes token ──

def test_logout_revokes_token():
    """C2: POST /api/auth/logout thu hồi token → get_current_user sau đó trả 401."""
    from auth import is_token_revoked
    from database import SessionLocal

    _db = SessionLocal()
    try:
        _admin = _db.query(models.User).filter(models.User.username == "admin").first()
        assert _admin is not None
        tv_before = _admin.token_version or 0
        token = _issue_token(_admin)
    finally:
        _db.close()

    assert is_token_revoked(token) is False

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
    """C3: the actual optional-user dependency rejects revoked tokens."""
    from auth import get_optional_user
    from database import SessionLocal
    from fastapi.security import HTTPAuthorizationCredentials

    db = SessionLocal()
    try:
        admin = db.query(models.User).filter(models.User.username == "admin").first()
        token = create_access_token({
            "sub": str(admin.id),
            "username": admin.username,
            "role": admin.role,
            "tv": admin.token_version or 0,
        })
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        assert get_optional_user(auth=credentials, db=db).id == admin.id

        # Revoke token
        revoke_token(token)

        assert get_optional_user(auth=credentials, db=db) is None
    finally:
        db.close()
