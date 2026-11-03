import pytest
from pathlib import Path
import sys
import bcrypt
import os

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from main import app, seed_admin_user
from database import SessionLocal
from models import User

client = TestClient(app)

def test_admin_seed_and_encryption():
    # 1. Ensure seed runs
    seed_admin_user()

    # 2. Check in database
    db = SessionLocal()
    try:
        admin = db.query(User).filter(User.username == "admin").first()
        assert admin is not None, "Admin user must exist in database"
        assert admin.username == "admin"
        assert admin.role == "admin"
        assert admin.is_approved is True

        # Check that password is NOT plaintext
        assert admin.hashed_password != "123456789"
        assert admin.hashed_password.startswith("$2b$") or admin.hashed_password.startswith("$2a$")

        # Verify bcrypt hash
        is_valid = bcrypt.checkpw("123456789".encode("utf-8"), admin.hashed_password.encode("utf-8"))
        assert is_valid is True, "Password hash must match '123456789'"
    finally:
        db.close()

def test_admin_login_success():
    response = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "123456789"
    })
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    user = data.get("user")
    assert user["username"] == "admin"
    assert user["role"] == "admin"
    assert user["is_approved"] is True

def test_admin_login_wrong_password():
    response = client.post("/api/auth/login", json={
        "username": "admin",
        "password": "wrongpassword"
    })
    assert response.status_code == 401


from auth import hash_password


def _delete_admin():
    db = SessionLocal()
    try:
        db.query(User).filter(User.username == "admin").delete()
        db.commit()
    finally:
        db.close()


def _reset_admin_to_test_default():
    """Trả lại admin với mật khẩu mặc định của môi trường test (ADMIN_INITIAL_PASSWORD=123456789).

    BẮT BUỘC tự đặt lại env TRƯỚC khi seed: helper này chạy trong `finally`
    nghĩa là monkeypatch của test vẫn còn hiệu lực (env vẫn là
    "EnvBootstrapPw!2026" hoặc đã bị delenv) — nếu seed ngay lúc đó, admin
    sẽ bị reseed bằng sai mật khẩu và làm hỏng các test login
    admin/123456789 chạy sau. Đặt trực tiếp qua os.environ là an toàn vì
    monkeypatch teardown sẽ khôi phục lại giá trị gốc đã ghi nhận.
    """
    os.environ["ADMIN_INITIAL_PASSWORD"] = "123456789"
    _delete_admin()
    db = SessionLocal()
    try:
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
    except Exception:
        db.rollback()
        seed_admin_user()
    finally:
        db.close()


def test_admin_seed_uses_admin_initial_password_env(monkeypatch):
    """ADMIN_INITIAL_PASSWORD đặt gì thì hash bcrypt phải đúng giá trị đó."""
    monkeypatch.setenv("ADMIN_INITIAL_PASSWORD", "EnvBootstrapPw!2026")
    _delete_admin()
    try:
        seed_admin_user()
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "admin").first()
            assert admin is not None
            assert bcrypt.checkpw(
                "EnvBootstrapPw!2026".encode("utf-8"),
                admin.hashed_password.encode("utf-8"),
            ) is True
        finally:
            db.close()
    finally:
        _reset_admin_to_test_default()


def test_admin_seed_random_password_when_env_missing(monkeypatch):
    """Không đặt ADMIN_INITIAL_PASSWORD -> mật khẩu phải là ngẫu nhiên, KHÔNG còn 123456789."""
    monkeypatch.delenv("ADMIN_INITIAL_PASSWORD", raising=False)
    _delete_admin()
    try:
        seed_admin_user()
        db = SessionLocal()
        try:
            admin = db.query(User).filter(User.username == "admin").first()
            assert admin is not None
            assert admin.hashed_password != "123456789"
            assert bcrypt.checkpw(
                "123456789".encode("utf-8"),
                admin.hashed_password.encode("utf-8"),
            ) is False
        finally:
            db.close()
    finally:
        _reset_admin_to_test_default()
