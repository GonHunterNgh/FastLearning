#!/usr/bin/env python3
"""
Kiểm tra trạng thái cấu hình Notification (Web Push VAPID + Brevo Email)
Chạy script này trên VPS hoặc máy bất kỳ để biết ngay biến nào đang thiếu:
    python3 tools/check_notification_status.py
"""

import sys
import os
import base64
from pathlib import Path

# Đảm bảo nạp đúng backend
ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "backend"))

from dotenv import load_dotenv
load_dotenv(ROOT_DIR / "backend" / ".env")

import config

print("=" * 60)
print("🔍 QUIZFAST NOTIFICATION CONFIGURATION CHECK")
print("=" * 60)

# 1. Kiểm tra VAPID Keys (Web Push)
print("\n[1] Web Push Notification (VAPID):")
pub_key = getattr(config, "VAPID_PUBLIC_KEY", "")
priv_key_b64 = getattr(config, "VAPID_PRIVATE_KEY_B64", "")
claims_sub = getattr(config, "VAPID_CLAIMS_SUB", "")

print(f"  - VAPID_PUBLIC_KEY: {'✅ ĐÃ CẤU HÌNH' if pub_key else '❌ TRỐNG'} (Độ dài: {len(pub_key)})")
if pub_key:
    print(f"    * 10 ký tự đầu: {pub_key[:10]}...")

print(f"  - VAPID_PRIVATE_KEY_B64: {'✅ ĐÃ CẤU HÌNH' if priv_key_b64 else '❌ CHƯA CẤU HÌNH (THIẾU!)'} (Độ dài: {len(priv_key_b64)})")
print(f"  - VAPID_CLAIMS_SUB: {claims_sub if claims_sub else '❌ TRỐNG'}")

vapid_ok = False
if not priv_key_b64:
    print("  👉 KẾT LUẬN: Web Push bị VÔ HIỆU HÓA do thiếu VAPID_PRIVATE_KEY_B64 trong .env!")
else:
    try:
        from py_vapid import Vapid
        pem_bytes = base64.b64decode(priv_key_b64.strip())
        vapid_obj = Vapid.from_pem(pem_bytes)
        print("  ✅ Cặp VAPID Key hợp lệ 100%, sẵn sàng gửi push.")
        vapid_ok = True
    except Exception as e:
        print(f"  ❌ Lỗi giải mã VAPID Private Key: {e}")

# 2. Kiểm tra Email Brevo
print("\n[2] Email Notification (Brevo):")
brevo_key = os.getenv("BREVO_API_KEY", "").strip()
mail_from = os.getenv("MAIL_FROM", "").strip()
admin_email = os.getenv("ADMIN_NOTIFICATION_EMAIL", "").strip()

print(f"  - BREVO_API_KEY: {'✅ ĐÃ CẤU HÌNH' if brevo_key else '❌ TRỐNG (Chưa có)'} (Độ dài: {len(brevo_key)})")
print(f"  - MAIL_FROM: {mail_from if mail_from else '❌ TRỐNG'}")
print(f"  - ADMIN_NOTIFICATION_EMAIL: {admin_email if admin_email else '❌ TRỐNG'}")

if not brevo_key:
    print("  ℹ️ Thông báo email admin sẽ bị tắt (hoặc fallback SMTP) nếu thiếu BREVO_API_KEY.")
else:
    print("  ✅ Brevo API Key đã được khai báo.")

print("\n" + "=" * 60)
if vapid_ok:
    print("🎉 TỔNG KẾT: Web Push trên máy này ĐỦ ĐIỀU KIỆN GỬI THÀNH CÔNG!")
else:
    print("⚠️ TỔNG KẾT: CẦN BỔ SUNG CẤU HÌNH TRONG backend/.env ĐỂ GỬI ĐƯỢC THÔNG BÁO.")
print("=" * 60)
