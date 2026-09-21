import os
import smtplib
import asyncio
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime

import json
import urllib.request

MAIL_HOST = os.getenv("MAIL_HOST", "smtp-relay.brevo.com")
MAIL_PORT = int(os.getenv("MAIL_PORT", "587"))
MAIL_USERNAME = os.getenv("MAIL_USERNAME", "")
MAIL_PASSWORD = os.getenv("MAIL_PASSWORD", "")
MAIL_FROM = os.getenv("MAIL_FROM", "")
MAIL_FROM_NAME = os.getenv("MAIL_FROM_NAME", "QuizFast Admin Notification")
ADMIN_NOTIFICATION_EMAIL = os.getenv("ADMIN_NOTIFICATION_EMAIL", MAIL_FROM)
BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")

def send_via_resend_api(api_key: str, admin_email: str, subject: str, html_content: str):
    """Gửi email qua Resend REST API (HTTPS Cổng 443) - Chuẩn developer, không cần verify sender domain."""
    url = "https://api.resend.com/emails"
    payload = {
        "from": "QuizFast Admin <onboarding@resend.dev>",
        "to": [admin_email],
        "subject": subject,
        "html": html_content,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (QuizFast-App/1.0)",
        },
        method="POST"
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status in (200, 201)

def send_via_brevo_api(api_key: str, mail_from: str, mail_from_name: str, admin_email: str, subject: str, html_content: str, text_content: str):
    """Gửi email qua Brevo REST API (HTTPS Cổng 443) - Không bao giờ bị Render Free Tier chặn."""
    url = "https://api.brevo.com/v3/smtp/email"
    payload = {
        "sender": {"name": mail_from_name, "email": mail_from},
        "to": [{"email": admin_email}],
        "subject": subject,
        "htmlContent": html_content,
        "textContent": text_content,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "accept": "application/json",
            "api-key": api_key,
            "content-type": "application/json",
        },
        method="POST"
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status in (200, 201)

def send_new_user_notification_sync(username: str, full_name: str, created_at: datetime = None):
    """
    Gửi email thông báo tới Admin khi có thành viên mới đăng ký tài khoản.
    Tự động ưu tiên Resend API hoặc Brevo REST API (Port 443), fallback sang SMTP Relay.
    """
    resend_api_key = (os.getenv("RESEND_API_KEY") or RESEND_API_KEY or "").strip()
    brevo_api_key = (os.getenv("BREVO_API_KEY") or BREVO_API_KEY or "").strip()
    password_smtp = (os.getenv("MAIL_PASSWORD") or MAIL_PASSWORD or "").strip()
    
    # Nếu password bắt đầu bằng re_ thì là Resend API Key, xkeysib- là Brevo API Key
    if password_smtp.startswith("re_"):
        resend_api_key = password_smtp
    elif password_smtp.startswith("xkeysib-"):
        brevo_api_key = password_smtp

    effective_api_key = brevo_api_key

    host = (os.getenv("MAIL_HOST") or MAIL_HOST or "").strip()
    port = int(str(os.getenv("MAIL_PORT") or MAIL_PORT).strip())
    username_smtp = (os.getenv("MAIL_USERNAME") or MAIL_USERNAME or "").strip()
    mail_from = (os.getenv("MAIL_FROM") or MAIL_FROM or "").strip()
    mail_from_name = (os.getenv("MAIL_FROM_NAME") or MAIL_FROM_NAME or "").strip()
    admin_email = (os.getenv("ADMIN_NOTIFICATION_EMAIL") or mail_from or "").strip()

    if not admin_email or not mail_from:
        print("⚠️ [Email] Chưa cấu hình ADMIN_NOTIFICATION_EMAIL hoặc MAIL_FROM. Bỏ qua gửi email.")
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

    # 0. Ưu tiên gửi qua Resend API nếu có RESEND_API_KEY (hoặc key bắt đầu bằng re_)
    if resend_api_key:
        try:
            success = send_via_resend_api(
                resend_api_key,
                admin_email,
                subject,
                html_content,
            )
            if success:
                print(f"📧 [Email] Đã gửi thông báo thành viên @{username} tới {admin_email} qua Resend API (Port 443) thành công.")
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi khi gửi qua Resend API: {e}")

    # 1. Gửi qua Brevo REST API (HTTPS Port 443) nếu có BREVO_API_KEY (hoặc key bắt đầu bằng xkeysib-)
    if effective_api_key:
        try:
            success = send_via_brevo_api(
                effective_api_key,
                mail_from,
                mail_from_name,
                admin_email,
                subject,
                html_content,
                plain_text,
            )
            if success:
                print(f"📧 [Email] Đã gửi thông báo thành viên @{username} tới {admin_email} qua Brevo REST API (Port 443) thành công.")
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi khi gửi qua Brevo REST API: {e}")

    # 2. Fallback sang Brevo SMTP Relay
    if not (username_smtp and password_smtp):
        print("⚠️ [Email] Chưa cấu hình đầy đủ Brevo API Key hoặc SMTP. Bỏ qua gửi email.")
        return False

    try:
        with smtplib.SMTP(host, port, timeout=10) as server:
            server.starttls()
            server.login(username_smtp, password_smtp)
            server.sendmail(mail_from, [admin_email], msg.as_string())
        print(f"📧 [Email] Đã gửi email thông báo thành viên @{username} tới {admin_email} qua SMTP thành công.")
        return True
    except Exception as e:
        print(f"❌ [Email] Lỗi khi gửi email qua Brevo SMTP: {e}. Lưu ý: Render Free Tier chặn cổng SMTP (587). Khuyên dùng BREVO_API_KEY (xkeysib-...) gửi qua HTTPS cổng 443.")
        return False

async def send_new_user_notification(username: str, full_name: str, created_at: datetime = None):
    """Bọc bất đồng bộ để chạy trong background task không làm nghẽn request đăng ký."""
    return await asyncio.to_thread(send_new_user_notification_sync, username, full_name, created_at)
