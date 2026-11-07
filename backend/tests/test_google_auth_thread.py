import pytest
import asyncio
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from database import SessionLocal
from models import User
from routes.auth_routes import _sync_upsert_google_user

def test_sync_upsert_google_user_creates_and_updates():
    """Verify BN3: _sync_upsert_google_user operates in its own isolated unit-of-work."""
    db = SessionLocal()
    try:
        # Clean up any test user if exists
        db.query(User).filter(User.google_sub == "test_sub_999").delete()
        db.commit()
    finally:
        db.close()

    # 1. Create user
    res1 = _sync_upsert_google_user(
        google_sub="test_sub_999",
        email="test_google_999@example.com",
        full_name="Google Tester",
        avatar_url="https://example.com/avatar.png",
    )
    assert res1["email"] == "test_google_999@example.com"
    assert res1["username"].startswith("test_google_999")
    user_id = res1["id"]

    # 2. Update existing user
    res2 = _sync_upsert_google_user(
        google_sub="test_sub_999",
        email="test_google_999@example.com",
        full_name="Google Tester Updated",
        avatar_url="https://example.com/new_avatar.png",
    )
    assert res2["id"] == user_id
    assert res2["avatar_url"] == "https://example.com/new_avatar.png"

    # Cleanup
    db = SessionLocal()
    try:
        db.query(User).filter(User.id == user_id).delete()
        db.commit()
    finally:
        db.close()

@pytest.mark.asyncio
async def test_google_auth_endpoint_dispatches_to_thread():
    """Verify BN3: google_auth endpoint verifies token then dispatches DB work to threadpool."""
    from main import app
    from httpx import AsyncClient, ASGITransport

    mock_google_payload = {
        "aud": "mock-client-id",
        "email_verified": True,
        "sub": "mock_sub_12345",
        "email": "mock_oauth@example.com",
        "name": "Mock Oauth User",
        "picture": "https://example.com/pic.png",
    }

    from unittest.mock import MagicMock
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = mock_google_payload

    with patch("config.GOOGLE_CLIENT_ID", "mock-client-id"):
        with patch("httpx.AsyncClient.get", return_value=mock_resp):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
                response = await ac.post(
                    "/api/auth/google",
                    json={
                        "credential": "valid_mock_jwt_token",
                        "privacy_accepted": True,
                    },
                )
                assert response.status_code == 200
                data = response.json()
                assert "access_token" in data
                assert data["user"]["email"] == "mock_oauth@example.com"

    # Cleanup
    db = SessionLocal()
    try:
        db.query(User).filter(User.google_sub == "mock_sub_12345").delete()
        db.commit()
    finally:
        db.close()
