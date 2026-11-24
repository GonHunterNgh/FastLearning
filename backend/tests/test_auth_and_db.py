import pytest
import os
import tempfile
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

# Set test environment with temporary sqlite DB
temp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{temp_db.name}"

from database import Base, engine, get_db
import models
from main import app, seed_admin_user

# Ensure tables are created and admin seeded
Base.metadata.create_all(bind=engine)
seed_admin_user()

client = TestClient(app)

def test_auth_full_flow():
    # Clean up student_an if exists from prior tests to ensure test isolation
    from database import SessionLocal
    cleanup_db = SessionLocal()
    try:
        existing_user = cleanup_db.query(models.User).filter(models.User.username == "student_an").first()
        if existing_user:
            cleanup_db.delete(existing_user)
            cleanup_db.commit()
    finally:
        cleanup_db.close()

    # 1. Login with Pre-seeded Admin
    res = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789",
    })
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["user"]["role"] == "admin"
    assert data["user"]["is_approved"] is True
    admin_token = data["access_token"]
    assert admin_token is not None

    # 2. Register Student User -> Should be User & Auto-Approved
    res2 = client.post("/api/auth/register", json={
        "username": "student_an",
        "password": "password123",
        "full_name": "Nguyen Van An",
    })
    assert res2.status_code == 200, res2.text
    data2 = res2.json()
    assert data2["success"] is True
    assert data2["is_approved"] is True
    assert data2["user"]["role"] == "user"
    student_id = data2["user"]["id"]

    # Giả lập tài khoản bị unapproved để kiểm thử luồng admin phê duyệt và quản lý tài khoản
    db = SessionLocal()
    try:
        st_user = db.query(models.User).filter(models.User.id == student_id).first()
        st_user.is_approved = False
        db.commit()
    finally:
        db.close()

    # 3. Student tries to login before approval -> Should get 403 Forbidden
    login_res = client.post("/api/auth/login", json={
        "username": "student_an",
        "password": "password123",
    })
    assert login_res.status_code == 403
    assert "chờ Quản trị viên phê duyệt" in login_res.json()["detail"]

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

    # 6. Student logs in after approval -> Should succeed
    login_success_res = client.post("/api/auth/login", json={
        "username": "student_an",
        "password": "password123",
    })
    assert login_success_res.status_code == 200
    student_token = login_success_res.json()["access_token"]
    assert student_token is not None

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
    from database import SessionLocal
    from auth import create_access_token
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
    from database import SessionLocal
    from auth import create_access_token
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
    from database import SessionLocal
    from auth import create_access_token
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


def test_link_legacy_account_migrates_data():
    """Kiểm tra tính năng chuyển dữ liệu từ nick cũ sang tài khoản Google mới."""
    from database import SessionLocal
    from auth import hash_password, create_access_token
    import models

    db = SessionLocal()
    try:
        # 1. Tạo nick cũ
        old_user = models.User(
            username="old_friend_123",
            hashed_password=hash_password("secret123"),
            full_name="Old Friend",
            role="user",
            is_approved=True,
        )
        db.add(old_user)
        db.commit()
        db.refresh(old_user)

        # Tạo học phần cho nick cũ
        study_set = models.StudySet(
            id="set_legacy_001",
            user_id=old_user.id,
            title="Bộ từ cũ của bạn",
            cards="[]",
        )
        db.add(study_set)

        # Tạo thư mục cho nick cũ
        folder = models.Folder(
            id="folder_legacy_001",
            user_id=old_user.id,
            name="Thư mục cũ",
            set_ids='["set_legacy_001"]',
        )
        db.add(folder)
        db.commit()

        # 2. Tạo nick mới (đăng nhập Google)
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

        # 3a. Gọi API không gửi mật khẩu -> Phải bị từ chối (422 Unprocessable Entity)
        res_no_pass = client.post(
            "/api/auth/link-legacy-account",
            headers={"Authorization": f"Bearer {new_token}"},
            json={"legacy_username": "old_friend_123"},
        )
        assert res_no_pass.status_code == 422

        # 3b. Gọi API với mật khẩu sai -> Phải bị từ chối 400
        res_wrong_pass = client.post(
            "/api/auth/link-legacy-account",
            headers={"Authorization": f"Bearer {new_token}"},
            json={"legacy_username": "old_friend_123", "legacy_password": "wrong_password"},
        )
        assert res_wrong_pass.status_code == 400
        assert "Mật khẩu của tài khoản cũ không chính xác" in res_wrong_pass.json()["detail"]

        # 3b-admin. Ticket 02: Liên kết tài khoản nguồn role admin phải bị chặn 403 (trước verify_password) và bảo toàn dữ liệu
        admin_source = models.User(
            username="legacy_admin_root",
            hashed_password=hash_password("admin_secret_123"),
            auth_provider="local",
            role="admin",
            is_approved=True,
            token_version=7,
        )
        db.add(admin_source)
        db.commit()
        db.refresh(admin_source)
        admin_set = models.StudySet(
            id="set_admin_001",
            user_id=admin_source.id,
            title="Bộ thẻ của Admin",
            cards='[{"id":"card_a","term":"admin"}]',
        )
        db.add(admin_set)
        db.commit()

        for candidate_pwd in ("wrong_password", "admin_secret_123"):
            res_admin_link = client.post(
                "/api/auth/link-legacy-account",
                headers={"Authorization": f"Bearer {new_token}"},
                json={"legacy_username": "legacy_admin_root", "legacy_password": candidate_pwd},
            )
            assert res_admin_link.status_code == 403, res_admin_link.text

        db.refresh(admin_source)
        db.refresh(new_user)
        db.refresh(admin_set)
        assert admin_source.username == "legacy_admin_root"
        assert admin_source.role == "admin"
        assert admin_source.is_approved is True
        assert admin_source.token_version == 7
        assert new_user.role == "user"
        assert admin_set.user_id == admin_source.id

        # 3c. Thêm một bộ thẻ trùng ID trên nick mới để kiểm tra KHÔNG bị xóa (Mục 31)
        collision_set = models.StudySet(
            id="set_legacy_001",
            user_id=new_user.id,
            title="Bộ thẻ sẵn có của New User",
            cards='[{"id":"card_1","term":"new"}]',
        )
        db.add(collision_set)
        db.commit()

        # 3d. Gọi API với đúng mật khẩu -> Thành công 200
        res = client.post(
            "/api/auth/link-legacy-account",
            headers={"Authorization": f"Bearer {new_token}"},
            json={"legacy_username": "old_friend_123", "legacy_password": "secret123"},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["success"] is True
        # Do set_legacy_001 đã có trên new_user nên giữ nguyên (migrated 0), folder migrated 1
        assert data["sets_count"] == 0
        assert data["folders_count"] == 1

        # 4. Xác nhận học phần của new_user KHÔNG bị xóa và được hợp nhất thẻ an toàn
        preserved_set = db.query(models.StudySet).filter(
            models.StudySet.id == "set_legacy_001",
            models.StudySet.user_id == new_user.id,
        ).first()
        assert preserved_set is not None
        assert preserved_set.user_id == new_user.id
        assert preserved_set.title == "Bộ thẻ sẵn có của New User"

        transferred_folder = db.query(models.Folder).filter(models.Folder.id == "folder_legacy_001").first()
        assert transferred_folder is not None
        assert transferred_folder.user_id == new_user.id

        # 5. Kiểm tra tự xóa tài khoản theo Nghị định 13
        res_del = client.delete(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {new_token}"},
        )
        assert res_del.status_code == 200
        assert res_del.json()["success"] is True

        deleted_user = db.query(models.User).filter(models.User.id == new_user.id).first()
        assert deleted_user is None
    finally:
        db.close()





