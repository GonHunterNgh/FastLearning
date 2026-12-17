import json
import os

import config
from auth import create_access_token, get_optional_user, hash_password
from database import SessionLocal
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient
from main import app, seed_admin_user
from middleware.rate_limiter import is_authenticated
from models import StudySet, User

client = TestClient(app)


def test_optional_user_rejects_unapproved_user():
    """Sprint 3.1: get_optional_user phải trả về None nếu user chưa được admin duyệt."""
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.username == "unapproved_opt_user").first()
        if not user:
            user = User(
                username="unapproved_opt_user",
                hashed_password=hash_password("pw123"),
                role="user",
                is_approved=False,
                token_version=0,
            )
            db.add(user)
        else:
            user.is_approved = False
        db.commit()
        db.refresh(user)

        token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role, "tv": 0})

        # Request giả lập có header Authorization
        class DummyRequest:
            def __init__(self, token_str):
                self.headers = {"authorization": f"Bearer {token_str}"}
                self.state = type("State", (), {})()

        req = DummyRequest(token)
        # is_authenticated phải trả về False
        assert is_authenticated(req) is False

        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
        assert get_optional_user(auth=credentials, db=db) is None
    finally:
        db.close()


def test_user_change_password_and_revokes_old_sessions():
    """Sprint 3.2: Đổi mật khẩu tăng token_version, vô hiệu hóa session cũ ngay lập tức."""
    db = SessionLocal()
    try:
        db.query(User).filter(User.username == "pwd_change_user").delete()
        db.commit()

        user = User(
            username="pwd_change_user",
            hashed_password=hash_password("OldPassword123!"),
            role="user",
            is_approved=True,
            token_version=1,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

        old_token = create_access_token({"sub": str(user.id), "username": user.username, "role": user.role, "tv": user.token_version})

        # 1. Sai mật khẩu hiện tại -> 400
        res_bad = client.post(
            "/api/auth/change-password",
            json={"current_password": "WrongPassword!", "new_password": "NewPassword123!"},
            headers={"Authorization": f"Bearer {old_token}"},
        )
        assert res_bad.status_code == 400

        # 2. Đổi mật khẩu thành công
        res_ok = client.post(
            "/api/auth/change-password",
            json={"current_password": "OldPassword123!", "new_password": "NewPassword123!"},
            headers={"Authorization": f"Bearer {old_token}"},
        )
        assert res_ok.status_code == 200
        data = res_ok.json()
        assert data["success"] is True
        assert "access_token" in data
        new_token = data["access_token"]
        assert new_token != old_token

        # 3. Token cũ phải bị từ chối 401 vì token_version đã tăng
        res_old = client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_token}"})
        assert res_old.status_code == 401
        assert "revoked" in res_old.json()["detail"].lower() or "phiên" in res_old.json()["detail"].lower()

        # 4. Token mới hoạt động bình thường
        res_new = client.get("/api/auth/me", headers={"Authorization": f"Bearer {new_token}"})
        assert res_new.status_code == 200
        assert res_new.json()["username"] == "pwd_change_user"
    finally:
        db.close()


def test_admin_change_password_revokes_old_admin_sessions():
    """Sprint 3.3: Admin đổi mật khẩu cũng tăng token_version và thu hồi session cũ."""
    login_res = client.post("/api/auth/login", json={"username": "admin", "password": "123456789"})
    if login_res.status_code != 200:
        login_res = client.post("/api/auth/login", json={"username": "admin", "password": "myNewPassword2026!"})
    assert login_res.status_code == 200
    admin_token = login_res.json()["access_token"]
    current_pw = "123456789" if "123456789" in str(login_res.request.content) else "myNewPassword2026!"

    try:
        # Đổi mật khẩu
        chg_res = client.post(
            "/api/admin/change-password",
            json={"current_password": current_pw, "new_password": "FreshAdminPass2026#"},
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert chg_res.status_code == 200
        new_admin_token = chg_res.json().get("access_token")
        assert new_admin_token is not None

        # Token cũ lập tức bị 401
        res_old = client.get("/api/auth/me", headers={"Authorization": f"Bearer {admin_token}"})
        assert res_old.status_code == 401

        # Token mới truy cập được me
        res_new = client.get("/api/auth/me", headers={"Authorization": f"Bearer {new_admin_token}"})
        assert res_new.status_code == 200
    finally:
        # Luôn phục hồi mật khẩu admin về test default 123456789 trong DB
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "admin").first()
            if admin:
                admin.hashed_password = hash_password("123456789")
                admin.token_version = 0
                db.commit()
        finally:
            db.close()


def test_removed_shared_route_cannot_resolve_either_composite_owner():
    """Neither public nor private composite-key rows restore the deleted route."""
    db = SessionLocal()
    try:
        u1 = db.query(User).filter(User.username == "set_owner_1").first()
        if not u1:
            u1 = User(username="set_owner_1", hashed_password="pw", role="user", is_approved=True)
            db.add(u1)
        u2 = db.query(User).filter(User.username == "set_owner_2").first()
        if not u2:
            u2 = User(username="set_owner_2", hashed_password="pw", role="user", is_approved=True)
            db.add(u2)
        db.commit()
        db.refresh(u1)
        db.refresh(u2)

        set_id = "test-composite-set-42"
        # Xóa các set cũ nếu có
        db.query(StudySet).filter(StudySet.id == set_id).delete()
        db.commit()

        # u1: private set
        s1 = StudySet(
            id=set_id,
            user_id=u1.id,
            title="U1 Private Set",
            description="Private to U1",
            cards=json.dumps([{"term": "private_u1", "definition": "def1"}]),
            is_shared=False,
        )
        # u2: public shared set
        s2 = StudySet(
            id=set_id,
            user_id=u2.id,
            title="U2 Public Shared Set",
            description="Shared by U2",
            cards=json.dumps([{"term": "shared_u2", "definition": "def2"}]),
            is_shared=True,
        )
        db.add_all([s1, s2])
        db.commit()

        # Both owners and guests must receive 404, regardless of sharing flags.
        t1 = create_access_token({"sub": str(u1.id), "username": u1.username, "role": u1.role, "tv": 0})
        res_u1 = client.get(f"/api/sync/shared-set/{set_id}", headers={"Authorization": f"Bearer {t1}"})
        assert res_u1.status_code == 404
        t2 = create_access_token({"sub": str(u2.id), "tv": u2.token_version or 0})
        assert client.get(f"/api/sync/shared-set/{set_id}", headers={"Authorization": f"Bearer {t2}"}).status_code == 404

        # Guest cannot read the public row.
        res_guest = client.get(f"/api/sync/shared-set/{set_id}")
        assert res_guest.status_code == 404

        # 3. Chuyển U2 thành private -> không còn bản ghi nào shared
        s2.is_shared = False
        db.commit()

        # Private rows are also inaccessible.
        res_guest_blocked = client.get(f"/api/sync/shared-set/{set_id}")
        assert res_guest_blocked.status_code == 404

        # Dọn dẹp
        db.query(StudySet).filter(StudySet.id == set_id).delete()
        db.commit()
    finally:
        db.close()


def test_seed_admin_production_does_not_log_password(monkeypatch, caplog):
    """Sprint 3.5: Trên production, seed_admin_user tuyệt đối không in/log plain password."""
    monkeypatch.setattr(config, "is_production", True)
    monkeypatch.delenv("ADMIN_INITIAL_PASSWORD", raising=False)

    db = SessionLocal()
    other_admin_ids = [uid for (uid,) in db.query(User.id).filter(User.role == 'admin', User.username != 'admin').all()]
    from routes.auth_routes import _cleanup_user_relations
    try:
        db.query(User).filter(User.id.in_(other_admin_ids)).update({User.role: 'user'}, synchronize_session=False)
        existing_admin = db.query(User).filter(User.username == "admin").first()
        if existing_admin:
            _cleanup_user_relations(db, existing_admin.id)
            db.delete(existing_admin)
        db.commit()

        # Chạy seed trên production khi không có env ADMIN_INITIAL_PASSWORD
        seed_admin_user()

        admin = db.query(User).filter(User.username == "admin").first()
        assert admin is not None
        assert admin.hashed_password.startswith("$2b$") or admin.hashed_password.startswith("$2a$")

        # caplog không được chứa mật khẩu plain hay prompt mời đổi mật khẩu
        for record in caplog.records:
            assert "Mật khẩu khởi tạo" not in record.message
    finally:
        db.query(User).filter(User.id.in_(other_admin_ids)).update({User.role: 'admin'}, synchronize_session=False)
        # Khôi phục admin mặc định cho các test khác
        os.environ["ADMIN_INITIAL_PASSWORD"] = "123456789"
        monkeypatch.setattr(config, "is_production", False)
        seeded_admin = db.query(User).filter(User.username == "admin").first()
        if seeded_admin:
            _cleanup_user_relations(db, seeded_admin.id)
            db.delete(seeded_admin)
        db.commit()
        admin = User(
            id=1,
            username="admin",
            full_name="Quản trị viên",
            hashed_password=hash_password("123456789"),
            role="admin",
            is_approved=True,
            token_version=0,
        )
        db.merge(admin)
        db.commit()
        db.close()
