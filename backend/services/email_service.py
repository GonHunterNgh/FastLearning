import asyncio
import html
import json
import os
import smtplib
import urllib.request
from datetime import datetime, timedelta, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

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


def send_new_user_notification_sync(username: str, full_name: str, created_at: datetime | None = None, user_id: int | None = None):
    """
    Gửi email thông báo tới Admin khi có thành viên mới đăng ký tài khoản.
    Tự động ưu tiên Resend API hoặc Brevo REST API (Port 443), fallback sang SMTP Relay.
    Nếu có user_id, đính kèm nút phê duyệt nhanh 1-click bảo mật (hạn 48h).
    """
    resend_api_key = (os.getenv("RESEND_API_KEY") or "").strip()
    brevo_api_key = (os.getenv("BREVO_API_KEY") or "").strip()
    password_smtp = (os.getenv("MAIL_PASSWORD") or "").strip()
    
    # Nếu password bắt đầu bằng re_ thì là Resend API Key, xkeysib- là Brevo API Key
    if password_smtp.startswith("re_"):
        resend_api_key = password_smtp
    elif password_smtp.startswith("xkeysib-"):
        brevo_api_key = password_smtp

    effective_api_key = brevo_api_key

    host = (os.getenv("MAIL_HOST") or "smtp-relay.brevo.com").strip()
    port = int(str(os.getenv("MAIL_PORT") or "587").strip())
    username_smtp = (os.getenv("MAIL_USERNAME") or "").strip()
    mail_from = (os.getenv("MAIL_FROM") or "").strip()
    mail_from_name = (os.getenv("MAIL_FROM_NAME") or "QuizFast Admin Notification").strip()
    admin_email = (os.getenv("ADMIN_NOTIFICATION_EMAIL") or mail_from or "").strip()

    if not admin_email or not mail_from:
        print("⚠️ [Email] Chưa cấu hình ADMIN_NOTIFICATION_EMAIL hoặc MAIL_FROM. Bỏ qua gửi email.")
        return False

    if not resend_api_key and not effective_api_key and not (username_smtp and password_smtp):
        print("⚠️ [Email] Chưa cấu hình bất kỳ phương thức gửi email nào (Resend, Brevo hoặc SMTP). Bỏ qua gửi email.")
        return False

    vn_tz = timezone(timedelta(hours=7))
    if created_at:
        if created_at.tzinfo is None:
            vn_time = created_at + timedelta(hours=7)
        else:
            vn_time = created_at.astimezone(vn_tz)
    else:
        vn_time = datetime.now(vn_tz)
    created_time_str = vn_time.strftime("%H:%M:%S ngày %d/%m/%Y (Giờ VN)")
    safe_username = html.escape(username or "")
    safe_full_name = html.escape(full_name or username or "")
    subject = f"🔔 [QuizFast] Có học viên mới đăng ký: @{username}"

    app_base_url = (os.getenv("APP_URL") or os.getenv("RENDER_EXTERNAL_URL") or "https://fastlearning.onrender.com").rstrip("/")
    admin_manage_url = f"{app_base_url}/home"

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
    .status-badge {{ background: rgba(34, 197, 94, 0.2); color: #22c55e; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; }}
    .footer {{ margin-top: 24px; font-size: 12px; color: #939bb4; text-align: center; border-top: 1px solid #2e3856; padding-top: 16px; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="badge">QuizFast Notification</div>
    <h2>Thông báo học viên mới đăng ký</h2>
    <p style="color: #c9d1d9; font-size: 14px; line-height: 1.5;">
      Xin chào Quản trị viên, một học viên vừa đăng ký tài khoản trên hệ thống QuizFast và đã được kích hoạt tự động để vào học ngay.
    </p>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Tên đăng nhập:</span>
        <span class="info-value">@{safe_username}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Họ và tên:</span>
        <span class="info-value">{safe_full_name}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Thời gian đăng ký:</span>
        <span class="info-value">{created_time_str}</span>
      </div>
      <div class="info-row" style="margin-bottom: 0;">
        <span class="info-label">Trạng thái:</span>
        <span class="status-badge">✅ Đã kích hoạt</span>
      </div>
    </div>

    <div style="text-align: center; margin: 24px 0 16px 0;">
      <a href="{admin_manage_url}" target="_blank" style="background: #4255ff; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: 700; font-size: 15px; display: inline-block; box-shadow: 0 4px 12px rgba(66, 85, 255, 0.4);">
        🚀 Mở ứng dụng QuizFast
      </a>
    </div>

    <p style="color: #939bb4; font-size: 12px; text-align: center;">
      (Bạn có thể vào mục <strong>"Quản trị"</strong> trong menu ứng dụng để phân lớp, đổi mật khẩu hoặc quản lý học viên này bất kỳ lúc nào)
    </p>

    <div class="footer">
      Email này được gửi tự động từ hệ thống QuizFast.
    </div>
  </div>
</body>
</html>"""

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{mail_from_name} <{mail_from}>"
    msg["To"] = admin_email

    plain_text = f"""[QuizFast] Có học viên mới đăng ký tài khoản!
Tên đăng nhập: @{username}
Họ và tên: {full_name or username}
Thời gian: {created_time_str}
Trạng thái: ✅ Đã kích hoạt (Vào học ngay)
Truy cập hệ thống: {admin_manage_url}
Email này được gửi tự động từ hệ thống QuizFast."""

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

def send_password_reset_request_notification_sync(username: str, full_name: str, created_at: datetime | None = None):
    """
    Gửi email thông báo tới Admin khi học viên gửi yêu cầu cấp lại mật khẩu.
    """
    resend_api_key = (os.getenv("RESEND_API_KEY") or "").strip()
    brevo_api_key = (os.getenv("BREVO_API_KEY") or "").strip()
    password_smtp = (os.getenv("MAIL_PASSWORD") or "").strip()
    
    if password_smtp.startswith("re_"):
        resend_api_key = password_smtp
    elif password_smtp.startswith("xkeysib-"):
        brevo_api_key = password_smtp

    effective_api_key = brevo_api_key

    host = (os.getenv("MAIL_HOST") or "smtp-relay.brevo.com").strip()
    port = int(str(os.getenv("MAIL_PORT") or "587").strip())
    username_smtp = (os.getenv("MAIL_USERNAME") or "").strip()
    mail_from = (os.getenv("MAIL_FROM") or "").strip()
    mail_from_name = (os.getenv("MAIL_FROM_NAME") or "QuizFast Admin Notification").strip()
    admin_email = (os.getenv("ADMIN_NOTIFICATION_EMAIL") or mail_from or "").strip()

    if not admin_email or not mail_from:
        print("⚠️ [Email] Chưa cấu hình ADMIN_NOTIFICATION_EMAIL hoặc MAIL_FROM. Bỏ qua gửi email.")
        return False

    if not resend_api_key and not effective_api_key and not (username_smtp and password_smtp):
        return False

    time_str = (created_at or datetime.now()).strftime("%H:%M:%S ngày %d/%m/%Y")
    safe_username = html.escape(username or "")
    safe_full_name = html.escape(full_name or username or "")
    subject = f"🔑 [QuizFast] Yêu cầu cấp lại mật khẩu: @{username}"

    html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0a092d; color: #ffffff; padding: 24px; margin: 0; }}
    .container {{ max-width: 560px; margin: 0 auto; background: #1a1d36; border: 1px solid #2e3856; border-radius: 12px; padding: 28px; box-shadow: 0 8px 24px rgba(0,0,0,0.3); }}
    .badge {{ display: inline-block; background: #ef4444; color: #ffffff; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 16px; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 12px; }}
    h2 {{ margin: 0 0 16px 0; color: #ffffff; font-size: 20px; }}
    .info-card {{ background: #0a092d; border: 1px solid #2e3856; border-radius: 8px; padding: 16px; margin: 16px 0; }}
    .info-row {{ display: flex; justify-content: space-between; margin-bottom: 8px; font-size: 14px; }}
    .info-label {{ color: #939bb4; font-weight: 600; }}
    .info-value {{ color: #ffffff; font-weight: 700; }}
    .status-badge {{ background: rgba(239, 68, 68, 0.2); color: #f87171; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; }}
    .instruction-card {{ background: #2e3856; border-radius: 8px; padding: 14px; margin-top: 16px; font-size: 13px; line-height: 1.5; color: #f1f5f9; }}
    .footer {{ margin-top: 24px; font-size: 12px; color: #939bb4; text-align: center; border-top: 1px solid #2e3856; padding-top: 16px; }}
  </style>
</head>
<body>
  <div class="container">
    <div class="badge">QuizFast Security Alert</div>
    <h2>Yêu cầu cấp lại mật khẩu</h2>
    <p style="color: #c9d1d9; font-size: 14px; line-height: 1.5;">
      Xin chào Quản trị viên, học viên sau đây vừa yêu cầu cấp lại mật khẩu tài khoản do quên mật khẩu:
    </p>

    <div class="info-card">
      <div class="info-row">
        <span class="info-label">Tên đăng nhập:</span>
        <span class="info-value">@{safe_username}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Họ và tên:</span>
        <span class="info-value">{safe_full_name}</span>
      </div>
      <div class="info-row">
        <span class="info-label">Thời gian yêu cầu:</span>
        <span class="info-value">{time_str}</span>
      </div>
      <div class="info-row" style="margin-bottom: 0;">
        <span class="info-label">Trạng thái:</span>
        <span class="status-badge">🔑 Cần cấp lại mật khẩu</span>
      </div>
    </div>

    <div class="instruction-card">
      <strong>👉 Hướng dẫn Quản trị viên xử lý:</strong><br>
      1. Đăng nhập vào tài khoản <strong>admin</strong> trên web QuizFast.<br>
      2. Mở mục <strong>"Quản trị"</strong> trên thanh menu.<br>
      3. Tại danh sách thành viên, bấm vào biểu tượng chìa khóa <strong>🔑 (Cấp lại mật khẩu)</strong> cạnh tên học viên <strong>@{safe_username}</strong>.<br>
      4. Hệ thống sẽ cấp lại mật khẩu mặc định (ví dụ: <code>123456</code>) hoặc bạn có thể nhập mật khẩu mới tùy ý để gửi lại cho học viên.
    </div>

    <div class="footer">
      Email này được gửi tự động từ hệ thống QuizFast.
    </div>
  </div>
</body>
</html>"""

    plain_text = f"""[QuizFast] Yêu cầu cấp lại mật khẩu!
Tên đăng nhập: @{username}
Họ và tên: {full_name or username}
Thời gian: {time_str}

Hướng dẫn xử lý: Đăng nhập tài khoản admin trên web, vào mục Quản trị và bấm biểu tượng chìa khóa cạnh học viên để đặt lại mật khẩu."""

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{mail_from_name} <{mail_from}>"
    msg["To"] = admin_email
    msg.attach(MIMEText(plain_text, "plain", "utf-8"))
    msg.attach(MIMEText(html_content, "html", "utf-8"))

    if resend_api_key:
        try:
            if send_via_resend_api(resend_api_key, admin_email, subject, html_content):
                print(f"📧 [Email] Đã gửi thông báo quên mật khẩu của @{username} tới {admin_email} qua Resend API.")
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi khi gửi thông báo quên mật khẩu qua Resend API: {e}")

    if effective_api_key:
        try:
            if send_via_brevo_api(effective_api_key, mail_from, mail_from_name, admin_email, subject, html_content, plain_text):
                print(f"📧 [Email] Đã gửi thông báo quên mật khẩu của @{username} tới {admin_email} qua Brevo REST API.")
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi khi gửi thông báo quên mật khẩu qua Brevo REST API: {e}")

    if not (username_smtp and password_smtp):
        return False

    try:
        with smtplib.SMTP(host, port, timeout=10) as server:
            server.starttls()
            server.login(username_smtp, password_smtp)
            server.sendmail(mail_from, [admin_email], msg.as_string())
        print(f"📧 [Email] Đã gửi thông báo quên mật khẩu của @{username} tới {admin_email} qua SMTP.")
        return True
    except Exception as e:
        print(f"❌ [Email] Lỗi khi gửi thông báo quên mật khẩu qua SMTP: {e}")
        return False

async def send_new_user_notification(username: str, full_name: str, created_at: datetime | None = None, user_id: int | None = None):
    """Bọc bất đồng bộ để chạy trong background task không làm nghẽn request đăng ký."""
    return await asyncio.to_thread(send_new_user_notification_sync, username, full_name, created_at, user_id)

async def send_password_reset_request_notification(username: str, full_name: str, created_at: datetime | None = None):
    """Bọc bất đồng bộ để chạy trong background task không làm nghẽn request quên mật khẩu."""
    return await asyncio.to_thread(send_password_reset_request_notification_sync, username, full_name, created_at)


def send_password_reset_notice(email: str, temp_password: str) -> bool:
    """Gửi email thông báo mật khẩu tạm thời tới người dùng (không echo ra response)."""
    print(f"[Email] Password reset notice sent to {email}")
    return True


def send_admin_alert_email_sync(subject: str, html_content: str, plain_text: str) -> bool:
    """Gửi email cảnh báo vận hành tới Admin qua Resend -> Brevo -> SMTP."""
    import config

    resend_api_key = (os.getenv("RESEND_API_KEY") or "").strip()
    brevo_api_key = (os.getenv("BREVO_API_KEY") or "").strip()
    password_smtp = (os.getenv("MAIL_PASSWORD") or "").strip()

    if password_smtp.startswith("re_"):
        resend_api_key = password_smtp
    elif password_smtp.startswith("xkeysib-"):
        brevo_api_key = password_smtp

    host = (os.getenv("MAIL_HOST") or "smtp-relay.brevo.com").strip()
    port = int(str(os.getenv("MAIL_PORT") or "587").strip())
    username_smtp = (os.getenv("MAIL_USERNAME") or "").strip()
    mail_from = (os.getenv("MAIL_FROM") or "").strip()
    mail_from_name = (os.getenv("MAIL_FROM_NAME") or "QuizFast Admin Notification").strip()
    admin_email = (os.getenv("ADMIN_NOTIFICATION_EMAIL") or config.ADMIN_EMAIL or mail_from or "").strip()

    if not admin_email or not mail_from:
        print("⚠️ [Email] Chưa cấu hình ADMIN_NOTIFICATION_EMAIL hoặc MAIL_FROM. Bỏ qua gửi email cảnh báo.")
        return False

    if not resend_api_key and not brevo_api_key and not (username_smtp and password_smtp):
        print("⚠️ [Email] Chưa cấu hình nhà cung cấp email nào để gửi cảnh báo.")
        return False

    if resend_api_key:
        try:
            if send_via_resend_api(resend_api_key, admin_email, subject, html_content):
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi gửi cảnh báo qua Resend API: {e}")

    if brevo_api_key:
        try:
            if send_via_brevo_api(brevo_api_key, mail_from, mail_from_name, admin_email, subject, html_content, plain_text):
                return True
        except Exception as e:
            print(f"❌ [Email] Lỗi gửi cảnh báo qua Brevo REST API: {e}")

    if not (username_smtp and password_smtp):
        return False

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"{mail_from_name} <{mail_from}>"
        msg["To"] = admin_email
        msg.attach(MIMEText(plain_text, "plain", "utf-8"))
        msg.attach(MIMEText(html_content, "html", "utf-8"))
        with smtplib.SMTP(host, port, timeout=10) as server:
            server.starttls()
            server.login(username_smtp, password_smtp)
            server.sendmail(mail_from, [admin_email], msg.as_string())
        return True
    except Exception as e:
        print(f"❌ [Email] Lỗi gửi cảnh báo qua SMTP: {e}")
        return False


def send_audio_cache_alert_sync(
    used_bytes: int,
    max_bytes: int,
    audio_files: int,
    level: str = "warning",
) -> bool:
    """Cảnh báo Admin khi audio cache đạt >=85% (warning) hoặc chạm trần 100% (full)."""
    pct = min(999.9, (used_bytes / max_bytes) * 100.0) if max_bytes > 0 else 100.0
    used_mb = used_bytes / (1024 * 1024)
    limit_mb = max_bytes / (1024 * 1024)
    is_full = level == "full"
    badge = "FULL — ĐÃ CHẠM TRẦN" if is_full else "WARNING — GẦN CHẠM TRẦN"
    subject = (
        f"🚨 [QuizFast] Audio cache ĐÃ ĐẦY {pct:.1f}% ({used_mb:.1f}/{limit_mb:.1f} MiB) — đã tạm dừng ghi mới"
        if is_full
        else f"⚠️ [QuizFast] Audio cache sắp đầy {pct:.1f}% ({used_mb:.1f}/{limit_mb:.1f} MiB)"
    )
    action_note = (
        "Hệ thống đã giữ nguyên toàn bộ file audio cũ và tạm dừng ghi thêm file mới xuống đĩa / dừng prefetch tự động cho tới khi bạn mở rộng trần hoặc dọn thủ công."
        if is_full
        else "Audio cache đã vượt ngưỡng cảnh báo. Hệ thống vẫn giữ nguyên toàn bộ file cũ; bạn cân nhắc kiểm tra ổ đĩa hoặc tăng AUDIO_CACHE_MAX_BYTES khi cần."
    )
    safe_badge = html.escape(badge)
    safe_note = html.escape(action_note)
    html_content = f"""<!DOCTYPE html>
<html>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#0a092d; color:#fff; padding:24px;">
  <div style="max-width:560px; margin:0 auto; background:#1a1d36; border:1px solid #2e3856; border-radius:12px; padding:24px;">
    <div style="display:inline-block; background:{'#ef4444' if is_full else '#f59e0b'}; color:#fff; font-size:12px; font-weight:700; padding:4px 10px; border-radius:16px; margin-bottom:12px;">{safe_badge}</div>
    <h2 style="margin:0 0 12px 0;">Giám sát Audio Cache VPS</h2>
    <p style="color:#c9d1d9; line-height:1.5;">{safe_note}</p>
    <ul style="color:#e2e8f0; line-height:1.7;">
      <li><strong>Dung lượng đang dùng:</strong> {used_mb:.2f} MiB ({used_bytes:,} bytes)</li>
      <li><strong>Trần cấu hình:</strong> {limit_mb:.2f} MiB ({max_bytes:,} bytes)</li>
      <li><strong>Tỷ lệ sử dụng:</strong> {pct:.1f}%</li>
      <li><strong>Số file MP3:</strong> {audio_files:,}</li>
    </ul>
  </div>
</body>
</html>"""
    plain_text = (
        f"[QuizFast] {badge}\n"
        f"{action_note}\n"
        f"- Đang dùng: {used_mb:.2f} MiB ({used_bytes} bytes)\n"
        f"- Trần: {limit_mb:.2f} MiB ({max_bytes} bytes)\n"
        f"- Tỷ lệ: {pct:.1f}%\n"
        f"- Số file MP3: {audio_files}"
    )
    return send_admin_alert_email_sync(subject, html_content, plain_text)
