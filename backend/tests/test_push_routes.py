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
