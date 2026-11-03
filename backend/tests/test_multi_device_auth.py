import pytest
from fastapi.testclient import TestClient
from main import app
from database import SessionLocal
import models
from auth import decode_access_token, is_token_revoked, _revoked_tokens, hash_password

client = TestClient(app)

def get_or_create_user(username, password="password123", role="user"):
    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.username == username).first()
        if not u:
            u = models.User(
                username=username,
                hashed_password=hash_password(password),
                role=role,
                is_approved=True,
                token_version=0,
            )
            db.add(u)
            db.commit()
            db.refresh(u)
        return u
    finally:
        db.close()

def test_multi_device_login_and_independent_logout():
    """
    Test Multi-device:
    1. Thiết bị 1 và Thiết bị 2 cùng đăng nhập user 'multi_device_user'.
    2. Mỗi thiết bị có access token riêng với jti khác nhau.
    3. Thiết bị 1 logout:
       - Token của Thiết bị 1 bị từ chối 401.
       - Token của Thiết bị 2 VẪN HOẠT ĐỘNG BÌNH THƯỜNG (200).
    4. Xóa in-memory revocation set (giả lập server restart/redeploy):
       - Token của Thiết bị 1 vẫn bị từ chối 401 do đã lưu vào bảng RevokedToken trong DB!
       - Token của Thiết bị 2 vẫn hoạt động bình thường!
    """
    get_or_create_user("multi_device_user", "password123")

    # 1. Login Thiết bị 1
    res1 = client.post("/api/auth/login", json={"username": "multi_device_user", "password": "password123"})
    assert res1.status_code == 200
    token1 = res1.json()["access_token"]

    # 2. Login Thiết bị 2
    res2 = client.post("/api/auth/login", json={"username": "multi_device_user", "password": "password123"})
    assert res2.status_code == 200
    token2 = res2.json()["access_token"]

    assert token1 != token2, "Hai thiết bị phải nhận token với jti độc lập"

    p1 = decode_access_token(token1)
    p2 = decode_access_token(token2)
    assert p1["jti"] != p2["jti"], "jti của hai token phải khác nhau"

    # Cả 2 thiết bị đều truy cập được protected API
    resp1 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token1}"})
    assert resp1.status_code == 200

    resp2 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token2}"})
    assert resp2.status_code == 200

    # 3. Thiết bị 1 bấm Đăng xuất
    logout_res = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token1}"})
    assert logout_res.status_code == 200

    # Thiết bị 1 bị từ chối 401
    check1 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token1}"})
    assert check1.status_code == 401

    # THIẾT BỊ 2 VẪN HOẠT ĐỘNG HOÀN TOÀN BÌNH THƯỜNG! (Không bị văng chéo)
    check2 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token2}"})
    assert check2.status_code == 200

    # 4. Giả lập Server Restart: Dọn sạch in-memory set _revoked_tokens
    _revoked_tokens.clear()

    # Sau khi xóa RAM, token 1 VẪN BỊ TỪ CHỐI vì đã persist trong DB bảng RevokedToken!
    check1_after_restart = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token1}"})
    assert check1_after_restart.status_code == 401

    # Thiết bị 2 vẫn hoạt động bình thường!
    check2_after_restart = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token2}"})
    assert check2_after_restart.status_code == 200


def test_password_change_invalidates_all_devices():
    """
    Khi đổi mật khẩu (bảo mật OWASP):
    Toàn bộ token của mọi thiết bị cũ phải bị vô hiệu hóa vì token_version đã tăng.
    """
    get_or_create_user("multi_device_pwd_user", "password123")

    res1 = client.post("/api/auth/login", json={"username": "multi_device_pwd_user", "password": "password123"})
    token1 = res1.json()["access_token"]

    res2 = client.post("/api/auth/login", json={"username": "multi_device_pwd_user", "password": "password123"})
    token2 = res2.json()["access_token"]

    # Đổi mật khẩu
    chg_res = client.post(
        "/api/auth/change-password",
        json={"current_password": "password123", "new_password": "NewPass!2026Secure"},
        headers={"Authorization": f"Bearer {token1}"},
    )
    assert chg_res.status_code == 200
    new_token = chg_res.json()["access_token"]

    # Token mới hoạt động
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {new_token}"}).status_code == 200

    # Cả 2 token cũ của các thiết bị cũ đều bị từ chối 401
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token1}"}).status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token2}"}).status_code == 401
