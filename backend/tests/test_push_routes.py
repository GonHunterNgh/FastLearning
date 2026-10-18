from fastapi.testclient import TestClient
from main import app
from database import Base, engine
from auth import create_access_token

Base.metadata.create_all(bind=engine)

client = TestClient(app)

def test_get_push_public_key():
    response = client.get("/api/push/public-key")
    assert response.status_code == 200
    data = response.json()
    assert "publicKey" in data
    assert len(data["publicKey"]) > 20

def test_subscribe_validation():
    # Missing keys or endpoint
    response = client.post("/api/push/subscribe", json={"endpoint": "", "keys": {}})
    assert response.status_code == 400

def test_subscribe_success():
    token = create_access_token({"sub": "1", "username": "testuser", "role": "user"})
    headers = {"Authorization": f"Bearer {token}"}
    payload = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/test_device_token_123",
        "keys": {
            "p256dh": "test_p256dh_key_base64",
            "auth": "test_auth_secret_base64"
        }
    }
    response = client.post("/api/push/subscribe", json=payload, headers=headers)
    assert response.status_code == 200
    assert response.json()["status"] == "ok"

def test_send_student_reminder():
    from database import SessionLocal
    from models import User
    from auth import hash_password

    db = SessionLocal()
    admin = db.query(User).filter(User.username == "test_push_admin").first()
    if not admin:
        admin = User(
            username="test_push_admin",
            hashed_password=hash_password("adminpass"),
            full_name="Push Admin",
            role="admin",
            is_approved=True,
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)

    student = db.query(User).filter(User.username == "test_push_student").first()
    if not student:
        student = User(
            username="test_push_student",
            hashed_password=hash_password("stupass"),
            full_name="Push Student",
            role="user",
            is_approved=True,
        )
        db.add(student)
        db.commit()
        db.refresh(student)

    admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin"})
    student_token = create_access_token({"sub": str(student.id), "username": student.username, "role": "user"})
    db.close()

    # 1. Non-admin forbidden
    resp_forbid = client.post(
        "/api/push/send-student-reminder",
        json={"user_id": student.id},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert resp_forbid.status_code == 403

    # 2. Admin success
    resp = client.post(
        "/api/push/send-student-reminder",
        json={"user_id": student.id, "title": "Nhắc học", "body": "Vào học bài nha!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["user_id"] == student.id

def test_send_broadcast_reminder():
    from database import SessionLocal
    from models import User
    from auth import hash_password

    db = SessionLocal()
    admin = db.query(User).filter(User.username == "test_push_admin").first()
    admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin"})
    db.close()

    resp = client.post(
        "/api/push/send-broadcast-reminder",
        json={"title": "Nhắc nhở toàn bộ", "body": "Các bạn ơi vào ôn bài nhé!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert "queued_devices" in data

def test_send_and_prune_failure_gc(monkeypatch):
    from database import SessionLocal
    from models import PushSubscription
    from routes.push_routes import _send_and_prune

    db = SessionLocal()
    sub = PushSubscription(
        user_id=None,
        endpoint="https://push.test/fail_gc",
        p256dh="test_p256dh",
        auth="test_auth",
        user_agent="pytest",
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    sub_id = sub.id
    db.close()

    # Mock send_web_push returning failed
    monkeypatch.setattr("routes.push_routes.send_web_push", lambda info, payload: "failed")

    status = _send_and_prune(sub_id, {}, {})
    assert status == "failed"

    # Verify subscription is deleted
    db = SessionLocal()
    found = db.query(PushSubscription).filter(PushSubscription.id == sub_id).first()
    db.close()
    assert found is None


