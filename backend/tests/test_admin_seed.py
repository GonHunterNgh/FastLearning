import pytest
from pathlib import Path
import sys
import bcrypt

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
