import os
import tempfile

import pytest
from fastapi.testclient import TestClient

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

import models
from database import Base, engine
from main import app, seed_admin_user

# Ensure tables are created and admin seeded
Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

def test_auth_full_flow():
    # Clean up student_an if exists from prior tests to ensure test isolation
    from auth import create_access_token
    from database import SessionLocal
    db = SessionLocal()
    try:
        existing_user = db.query(models.User).filter(models.User.username == "student_an").first()
        if existing_user:
            db.delete(existing_user)
            db.commit()

        admin = db.query(models.User).filter(models.User.username == "admin").first()
        assert admin is not None
        admin_token = create_access_token({
            "sub": str(admin.id),
            "username": admin.username,
            "role": admin.role,
            "tv": admin.token_version or 0,
        })

        # Create unapproved student to test admin approval workflow
        st_user = models.User(
            username="student_an",
            hashed_password="unused_oauth_only_pw",
            full_name="Nguyen Van An",
            role="user",
            is_approved=False,
            token_version=0,
        )
        db.add(st_user)
        db.commit()
        db.refresh(st_user)
        student_id = st_user.id
    finally:
        db.close()

    # 4. Admin views pending users list
    users_res = client.get("/api/admin/users", headers={"Authorization": f"Bearer {admin_token}"})
    assert users_res.status_code == 200
    users_list = users_res.json()["users"]
    assert len(users_list) >= 2
    student_record = next(u for u in users_list if u["id"] == student_id)
    assert student_record["is_approved"] is False

    # 5. Admin approves student
    approve_res = client.post(f"/api/admin/users/{student_id}/approve", headers={"Authorization": f"Bearer {admin_token}"})
    assert approve_res.status_code == 200
    assert approve_res.json()["success"] is True

    # 6. Issue token for approved student (Google-only auth; /api/auth/login removed)
    db = SessionLocal()
    try:
        st_user = db.get(models.User, student_id)
        assert st_user is not None and st_user.is_approved is True
        student_token = create_access_token({
            "sub": str(st_user.id),
            "username": st_user.username,
            "role": st_user.role,
            "tv": st_user.token_version or 0,
        })
    finally:
        db.close()

    # 7. Student syncs sets and folders
    sync_payload = {
        "sets": [
            {
                "id": "set-001",
                "title": "3000 Oxford Words",
                "description": "Essential vocabulary",
                "cards": [{"term": "serendipity", "definition": "may mắn bất ngờ"}],
            }
        ],
        "folders": [
            {
                "id": "folder-001",
                "name": "IELTS Reading",
                "color": "#4255ff",
                "setIds": ["set-001"],
            }
        ],
    }
    sync_save_res = client.post("/api/sync/data", json=sync_payload, headers={"Authorization": f"Bearer {student_token}"})
    assert sync_save_res.status_code == 200
    assert sync_save_res.json()["success"] is True

    # 8. Student retrieves synced data
    sync_get_res = client.get("/api/sync/data", headers={"Authorization": f"Bearer {student_token}"})
    assert sync_get_res.status_code == 200
    retrieved = sync_get_res.json()
    assert len(retrieved["sets"]) == 1
    assert retrieved["sets"][0]["id"] == "set-001"
    assert retrieved["sets"][0]["title"] == "3000 Oxford Words"
    assert len(retrieved["folders"]) == 1
    assert retrieved["folders"][0]["name"] == "IELTS Reading"

    # 9. Admin assigns student to a specific class (e.g. 'IELTS 6.5-K12')
    class_assign_res = client.post(
        f"/api/admin/users/{student_id}/class",
        json={"class_name": "IELTS 6.5-K12"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert class_assign_res.status_code == 200
    assert class_assign_res.json()["success"] is True

    # 10. Admin checks class progress report
    progress_res = client.get("/api/admin/class-progress?class_name=IELTS 6.5-K12", headers={"Authorization": f"Bearer {admin_token}"})
    assert progress_res.status_code == 200
    pdata = progress_res.json()
    assert "students" in pdata
    assert "summary" in pdata
    assert len(pdata["students"]) >= 1
    stu = pdata["students"][0]
    assert stu["class_name"] == "IELTS 6.5-K12"
    assert stu["username"] == "student_an"
    assert stu["total_cards"] == 1

    # 11. Test sliding token refresh
    ref_res = client.post("/api/auth/refresh", headers={"Authorization": f"Bearer {student_token}"})
    assert ref_res.status_code == 200
    new_token = ref_res.json()["access_token"]
    assert new_token != student_token
    # Kiểm tra hạn token mới ~14 ngày (tối thiểu 13 ngày)
    from auth import decode_access_token
    payload = decode_access_token(new_token)
    assert payload is not None
    import time
    rem_days = (payload["exp"] - time.time()) / 86400
    assert rem_days >= 13


def test_jwt_secret_minimum_length():
    """
    Step 1: Kiểm tra độ dài khóa JWT_SECRET tối thiểu 32 bytes (256 bits cho HS256),
    đáp ứng chuẩn RFC 7518 Section 3.2 và triệt tiêu InsecureKeyLengthWarning.
    """
    import auth
    assert len(auth.SECRET_KEY.encode("utf-8")) >= 32, (
        f"SECRET_KEY phải có độ dài tối thiểu 32 bytes cho HS256, hiện tại {len(auth.SECRET_KEY.encode('utf-8'))}"
    )


def test_jwt_secret_rejects_under_32_bytes(monkeypatch):
    """
    auth.py phải từ chối (ValueError) nếu JWT_SECRET ngắn hơn 32 bytes.
    """
    import importlib

    import auth

    saved_secret = auth.SECRET_KEY
    try:
        monkeypatch.setenv("JWT_SECRET", "short-insecure-key")
        with pytest.raises(ValueError, match="độ dài tối thiểu 32 bytes"):
            importlib.reload(auth)
    finally:
        # Khôi phục an toàn về chính xác key ban đầu
        monkeypatch.setenv("JWT_SECRET", saved_secret)
        importlib.reload(auth)
    assert len(auth.SECRET_KEY.encode("utf-8")) >= 32


def test_config_jwt_secret():
    """
    backend/config.py phải cấu hình JWT_SECRET chuẩn tối thiểu 32 bytes.
    """
    import config
    assert hasattr(config, "JWT_SECRET")
    assert len(config.JWT_SECRET.encode("utf-8")) >= 32


def test_delete_user_with_activity_logs_cascade():
    """Xóa user đã có UserActivityLog không được sập 500 mà phải cascade delete thành công."""
    from auth import create_access_token
    from database import SessionLocal
    db = SessionLocal()
    try:
        # Clean up if existed
        old_user = db.query(models.User).filter(models.User.username == "cascade_test_user").first()
        if old_user:
            db.delete(old_user)
            db.commit()

        user = models.User(
            username="cascade_test_user",
            hashed_password="pw",
            role="user",
            is_approved=True,
            full_name="Cascade Test",
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        log = models.UserActivityLog(
            user_id=user.id,
            activity_date="2026-10-16",
            cards_studied=5,
        )
        sub = models.PushSubscription(
            user_id=user.id,
            endpoint=f"https://push.example.com/{user.id}",
            p256dh="key",
            auth="auth",
        )
        fb = models.Feedback(
            user_id=user.id,
            message="Test feedback",
        )
        db.add_all([log, sub, fb])
        db.commit()

        # Get admin token
        admin = db.query(models.User).filter(models.User.role == "admin").first()
        token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": admin.role})

        # Delete user via admin API
        res = client.delete(f"/api/admin/users/{user.id}", headers={"Authorization": f"Bearer {token}"})
        assert res.status_code == 200, res.text

        # Verify cascade deleted
        assert db.query(models.User).filter(models.User.id == user.id).first() is None
        assert db.query(models.UserActivityLog).filter(models.UserActivityLog.user_id == user.id).first() is None
        assert db.query(models.PushSubscription).filter(models.PushSubscription.user_id == user.id).first() is None
        assert db.query(models.Feedback).filter(models.Feedback.user_id == user.id).first() is None
    finally:
        db.close()


def test_approve_by_token_escapes_xss():
    """Kiểm tra HTMLResponse của approve-by-token escape HTML trong full_name."""
    from database import SessionLocal
    from routes.auth_routes import create_approval_token
    db = SessionLocal()
    try:
        # Clean up if existed
        old_user = db.query(models.User).filter(models.User.username == "xss_user").first()
        if old_user:
            db.delete(old_user)
            db.commit()

        user = models.User(
            username="xss_user",
            hashed_password="pw",
            full_name='<img src=x onerror="alert(1)">',
            role="user",
            is_approved=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        token = create_approval_token(user.id, user.username)
        res = client.get(f"/api/admin/approve-by-token?token={token}")
        assert res.status_code == 200
        assert '<img src=x onerror="alert(1)">' not in res.text
        assert '&lt;img src=x' in res.text
    finally:
        db.close()


def test_purge_quizlet_cache_requires_admin():
    """Chỉ Admin mới có quyền xóa cache Quizlet."""
    from auth import create_access_token
    from database import SessionLocal
    db = SessionLocal()
    try:
        # 1. Không có token -> 401
        res = client.delete("/api/import-quizlet/cache/test_set_123")
        assert res.status_code in (401, 403), res.text

        # 2. Token user thường -> 403
        user = models.User(username="regular_import_user", hashed_password="pw", role="user", is_approved=True)
        # Clean up if existed
        old_u = db.query(models.User).filter(models.User.username == "regular_import_user").first()
        if old_u:
            db.delete(old_u)
            db.commit()
        db.add(user)
        db.commit()
        db.refresh(user)

        user_token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role})
        res_user = client.delete(
            "/api/import-quizlet/cache/test_set_123",
            headers={"Authorization": f"Bearer {user_token}"},
        )
        assert res_user.status_code == 403

        # 3. Token admin -> 200
        admin = db.query(models.User).filter(models.User.role == "admin").first()
        admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": admin.role})
        res_admin = client.delete(
            "/api/import-quizlet/cache/test_set_123",
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert res_admin.status_code == 200
        assert res_admin.json()["success"] is True
    finally:
        db.close()


def test_get_today_schedules_unapproved_user_returns_empty():
    """Học viên chưa được duyệt (is_approved=False) không xem được bài giao hôm nay."""
    from auth import create_access_token
    from database import SessionLocal
    db = SessionLocal()
    try:
        old_u = db.query(models.User).filter(models.User.username == "unapproved_sched_user").first()
        if old_u:
            db.delete(old_u)
            db.commit()

        user = models.User(username="unapproved_sched_user", hashed_password="pw", role="user", is_approved=False)
        db.add(user)
        db.commit()
        db.refresh(user)

        user_token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role})
        res = client.get("/api/schedules/today", headers={"Authorization": f"Bearer {user_token}"})
        assert res.status_code == 200
        assert res.json() == []
    finally:
        db.close()


def test_apply_schema_migrations_idempotent():
    """Hàm apply_schema_migrations tự động bổ sung cột và chạy lặp lại idempotent không gây lỗi."""
    from database import apply_schema_migrations, engine
    from sqlalchemy import inspect
    # Chạy lần 1
    apply_schema_migrations(engine)
    # Chạy lần 2 (idempotent)
    apply_schema_migrations(engine)

    inspector = inspect(engine)
    user_cols = {c["name"] for c in inspector.get_columns("users")}
    assert "token_version" in user_cols
    assert "must_change_password" in user_cols
    assert "class_name" in user_cols
    assert "reminder_time" in user_cols
    assert "google_sub" in user_cols
    assert "email" in user_cols

    set_cols = {c["name"] for c in inspector.get_columns("study_sets")}
    assert "is_shared" in set_cols


def test_link_legacy_account_removed_and_delete_me_gdpr():
    """Legacy /api/auth/link-legacy-account returns 404; DELETE /api/auth/me requires confirmation header."""
    from auth import create_access_token, hash_password
    from database import SessionLocal

    db = SessionLocal()
    try:
        old_new = db.query(models.User).filter(models.User.username == "google_user_999").first()
        if old_new:
            db.delete(old_new)
            db.commit()

        new_user = models.User(
            username="google_user_999",
            email="google_user_999@gmail.com",
            google_sub="g_sub_999",
            auth_provider="google",
            hashed_password=hash_password("random"),
            full_name="New Google User",
            role="user",
            is_approved=True,
        )
        db.add(new_user)
        db.commit()
        db.refresh(new_user)

        new_token = create_access_token({
            "sub": str(new_user.id),
            "username": new_user.username,
            "role": new_user.role,
            "tv": 0,
        })

        res_removed = client.post(
            "/api/auth/link-legacy-account",
            headers={"Authorization": f"Bearer {new_token}"},
            json={"legacy_username": "old_friend_123", "legacy_password": "secret123"},
        )
        assert res_removed.status_code == 404

        res_del = client.delete(
            "/api/auth/me",
            headers={
                "Authorization": f"Bearer {new_token}",
                "X-Confirm-Delete": "DELETE_MY_ACCOUNT",
            },
        )
        assert res_del.status_code == 200
        assert res_del.json()["success"] is True

        deleted_user = db.query(models.User).filter(models.User.id == new_user.id).first()
        assert deleted_user is None
    finally:
        db.close()





