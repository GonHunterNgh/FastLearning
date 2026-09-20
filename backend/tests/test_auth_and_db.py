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
from main import app

# Ensure tables are created
Base.metadata.create_all(bind=engine)

client = TestClient(app)

def test_auth_full_flow():
    # 1. Register First User -> Should be Admin & Approved
    res = client.post("/api/auth/register", json={
        "username": "admin_thoai",
        "password": "password123",
        "full_name": "Nguyen Thoai Admin",
    })
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["success"] is True
    assert data["is_approved"] is True
    assert data["user"]["role"] == "admin"
    admin_token = data["access_token"]
    assert admin_token is not None

    # 2. Register Second User -> Should be User & NOT Approved
    res2 = client.post("/api/auth/register", json={
        "username": "student_an",
        "password": "password123",
        "full_name": "Nguyen Van An",
    })
    assert res2.status_code == 200, res2.text
    data2 = res2.json()
    assert data2["success"] is True
    assert data2["is_approved"] is False
    assert data2["user"]["role"] == "user"
    student_id = data2["user"]["id"]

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
    assert len(users_list) == 2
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
