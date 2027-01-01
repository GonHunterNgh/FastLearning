from datetime import datetime
from unittest.mock import MagicMock, patch

from services.email_service import send_new_user_notification_sync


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
