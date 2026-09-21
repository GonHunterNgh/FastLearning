import pytest
from unittest.mock import patch, MagicMock
from fastapi.testclient import TestClient
from datetime import datetime

from services.email_service import send_new_user_notification_sync
from main import app

client = TestClient(app)

def test_send_new_user_notification_sync_mocked():
    with patch("smtplib.SMTP") as mock_smtp:
        mock_instance = MagicMock()
        mock_smtp.return_value.__enter__.return_value = mock_instance

        with patch.dict("os.environ", {
            "MAIL_HOST": "smtp-relay.brevo.com",
            "MAIL_PORT": "587",
            "MAIL_USERNAME": "test_user@smtp-brevo.com",
            "MAIL_PASSWORD": "test_password",
            "MAIL_FROM": "test@quizfast.com",
            "ADMIN_NOTIFICATION_EMAIL": "admin@quizfast.com",
        }):
            res = send_new_user_notification_sync("johndoe", "John Doe", datetime.now())
            assert res is True
            mock_smtp.assert_called_with("smtp-relay.brevo.com", 587, timeout=10)
            mock_instance.starttls.assert_called_once()
            mock_instance.login.assert_called_once_with("test_user@smtp-brevo.com", "test_password")
            assert mock_instance.sendmail.called
            args, _ = mock_instance.sendmail.call_args
            assert args[0] == "test@quizfast.com"
            assert args[1] == ["admin@quizfast.com"]

def test_send_new_user_notification_missing_credentials():
    with patch.dict("os.environ", {
        "MAIL_USERNAME": "",
        "MAIL_PASSWORD": "",
        "RESEND_API_KEY": "",
        "BREVO_API_KEY": "",
    }):
        res = send_new_user_notification_sync("johndoe", "John Doe")
        assert res is False

import uuid

def test_registration_triggers_email_background_task():
    unique_user = f"email_test_{uuid.uuid4().hex[:6]}"
    with patch("routes.auth_routes.send_new_user_notification_sync") as mock_email_send:
        # Register a unique user
        res = client.post("/api/auth/register", json={
            "username": unique_user,
            "password": "password123",
            "full_name": "Email Test Fullname",
        })
        assert res.status_code == 200
        data = res.json()
        assert data["success"] is True
        # If user is not admin (user count > 0), background task should be triggered
        if not data["is_approved"]:
            assert mock_email_send.called
            args, _ = mock_email_send.call_args
            assert args[0] == unique_user
            assert args[1] == "Email Test Fullname"
