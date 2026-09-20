import os
import smtplib
import asyncio
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime

MAIL_HOST = os.getenv("MAIL_HOST", "smtp-relay.brevo.com")
MAIL_PORT = int(os.getenv("MAIL_PORT", "587"))
MAIL_USERNAME = os.getenv("MAIL_USERNAME", "")
MAIL_PASSWORD = os.getenv("MAIL_PASSWORD", "")
MAIL_FROM = os.getenv("MAIL_FROM", "")
MAIL_FROM_NAME = os.getenv("MAIL_FROM_NAME", "QuizFast Admin Notification")
ADMIN_NOTIFICATION_EMAIL = os.getenv("ADMIN_NOTIFICATION_EMAIL", MAIL_FROM)

def send_new_user_notification_sync(username: str, full_name: str, created_at: datetime = None):
    """
    Gửi email thông báo tới Admin khi có thành viên mới đăng ký tài khoản.
    Sử dụng Brevo SMTP Relay.
    """
    host = os.getenv("MAIL_HOST", MAIL_HOST)
    port = int(os.getenv("MAIL_PORT", str(MAIL_PORT)))
    username_smtp = os.getenv("MAIL_USERNAME", MAIL_USERNAME)
    password_smtp = os.getenv("MAIL_PASSWORD", MAIL_PASSWORD)
    mail_from = os.getenv("MAIL_FROM", MAIL_FROM)
    mail_from_name = os.getenv("MAIL_FROM_NAME", MAIL_FROM_NAME)
    admin_email = os.getenv("ADMIN_NOTIFICATION_EMAIL", mail_from)

    if not (username_smtp and password_smtp and admin_email):
        print("⚠️ [Email] Chưa cấu hình đầy đủ thông tin Brevo SMTP. Bỏ qua gửi email.")
        return False

    created_time_str = (created_at or datetime.now()).strftime("%H:%M:%S ngày %d/%m/%Y")
    subject = f"🔔 [QuizFast] Có thành viên mới đăng ký: @{username}"

    html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0a092d; color: #ffffff; padding: 24px; margin: 0; }}
    .container {{ max-width: 560px; margin: 0 auto; background: #1a1d36; border: 1px solid #2e3856; border-radius: 12px; padding: 28px; box-shadow: 0 8px 24px rgba(0,0,0,0.3); }}
    .badge {{ display: inline-block; background: #4255ff; color: #ffffff; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 16px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px; }}
    h2 {{ margin: 0 0 16px 0; color: #ffffff; font-size: 20px; }}
    .info-card {{ background: #0a092d; border: 1px solid #2e3856; border-radius: 8px; padding: 16px; margin: 16px 0; }}
    .info-row {{ display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 14px; }}
    .info-label {{ color: #939bb4; font-weight: 600; }}
    .info-value {{ color: #ffffff; font-weight: 700; }}
    .status-badge {{ background: rgba(234, 179, 8, 0.2); color: #eab308; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; }}
    .footer {{ margin-top: 24px; font-size: 12px; color: #939bb4; text-align: center; border-top: 1px solid #2e3856; padding-top: 16px; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="badge">QuizFast Notification</div>
    <h2>Yêu cầu phê duyệt thành viên mới</h2>
    <p style="color: #c9d1d9; font-size: 14px; line-height: 1.5;">
      Xin chào Quản trị viên, một người dùng vừa đăng ký tài khoản trên hệ thống QuizFast và đang chờ bạn phê duyệt.
    </p>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Tên đăng nhập:</span>
        <span class="info-value">@{username}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Họ và tên:</span>
        <span class="info-value">{full_name or username}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Thời gian:</span>
        <span class="info-value">{created_time_str}</span>
      </div>
      <div class="info-row" style="margin-bottom: 0;">
        <span class="info-label">Trạng thái:</span>
        <span class="status-badge">⏳ Chờ phê duyệt</span>
      </div>
    </div>

    <p style="color: #c9d1d9; font-size: 13px;">
      👉 Bạn có thể đăng nhập vào tài khoản <strong>admin</strong> trên web và bấm vào nút <strong>"Quản trị"</strong> trên thanh menu để duyệt hoặc từ chối thành viên này.
    </p>

    <div class="footer">
      Email này được gửi tự động từ hệ thống QuizFast qua Brevo SMTP Relay.
    </div>
  </div>
</body>
</html>"""

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{mail_from_name} <{mail_from}>"
    msg["To"] = admin_email

    plain_text = f"""[QuizFast] Có thành viên mới đăng ký tài khoản!
Tên đăng nhập: @{username}
Họ và tên: {full_name or username}
Thời gian: {created_time_str}
Trạng thái: Đang chờ Quản trị viên phê duyệt.

Vui lòng đăng nhập tài khoản admin để phê duyệt."""

    msg.attach(MIMEText(plain_text, "plain", "utf-8"))
    msg.attach(MIMEText(html_content, "html", "utf-8"))

    try:
        with smtplib.SMTP(host, port, timeout=10) as server:
            server.starttls()
            server.login(username_smtp, password_smtp)
            server.sendmail(mail_from, [admin_email], msg.as_string())
        print(f"📧 [Email] Đã gửi email thông báo thành viên @{username} tới {admin_email} thành công.")
        return True
    except Exception as e:
        print(f"❌ [Email] Lỗi khi gửi email qua Brevo SMTP: {e}")
        return False

async def send_new_user_notification(username: str, full_name: str, created_at: datetime = None):
    """Bọc bất đồng bộ để chạy trong background task không làm nghẽn request đăng ký."""
    return await asyncio.to_thread(send_new_user_notification_sync, username, full_name, created_at)
