from datetime import UTC, datetime, timedelta

import jwt
import models
import pytest
from auth import (
    ALGORITHM,
    SECRET_KEY,
    create_access_token,
    create_approval_token,
    decode_access_token,
    hash_password,
)
from database import Base, SessionLocal, engine
from fastapi.testclient import TestClient
from main import app

Base.metadata.create_all(bind=engine)
client = TestClient(app)

@pytest.fixture(autouse=True)
def clean_security_test_users():
    db = SessionLocal()
    try:
        db.query(models.UsedApprovalToken).delete()
        db.query(models.User).filter(
            models.User.username.in_(["pending_user_sec", "approved_user_sec", "single_use_user"])
        ).delete()
        db.commit()
    finally:
        db.close()
    yield

def test_approval_token_cannot_be_used_as_access_token():
    """Sprint 0.1 (P1 Lớp 1): Approval token có purpose='approve_user' không bao giờ
    vượt qua được decode_access_token(), không thể dùng làm Bearer token vào API."""
    db = SessionLocal()
    try:
        user = models.User(
            username="pending_user_sec",
            hashed_password=hash_password("pw123"),
            full_name="Pending User Security",
            role="user",
            is_approved=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        user_id = user.id
    finally:
        db.close()

    # Tạo approval token
    approval_token = create_approval_token(user_id, "pending_user_sec")

    # 1. Trực tiếp kiểm tra decode_access_token từ chối approval token
    assert decode_access_token(approval_token) is None

    # 2. Thử dùng approval token gọi GET /api/auth/me -> 401
    res_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {approval_token}"})
    assert res_me.status_code == 401

    # 3. Thử dùng approval token gọi POST /api/auth/refresh -> 401
    res_refresh = client.post("/api/auth/refresh", headers={"Authorization": f"Bearer {approval_token}"})
    assert res_refresh.status_code == 401

    # 4. Thử dùng approval token gọi POST /api/sync/data -> 401
    res_sync = client.post("/api/sync/data", json={"sets": []}, headers={"Authorization": f"Bearer {approval_token}"})
    assert res_sync.status_code == 401

    # 5. Access token thật của user đã duyệt -> GET /api/auth/me -> 200 (không regression)
    db = SessionLocal()
    try:
        approved_user = models.User(
            username="approved_user_sec",
            hashed_password=hash_password("pw123"),
            full_name="Approved User Security",
            role="user",
            is_approved=True,
        )
        db.add(approved_user)
        db.commit()
        db.refresh(approved_user)
        approved_token = create_access_token(
            {"sub": str(approved_user.id), "username": approved_user.username, "role": approved_user.role}
        )
    finally:
        db.close()

    res_real_me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {approved_token}"})
    assert res_real_me.status_code == 200
    assert res_real_me.json()["username"] == "approved_user_sec"

    # 6. GET link trả về trang xác nhận, user vẫn chưa duyệt (GET không có side-effect)
    res_get = client.get(f"/api/admin/approve-by-token?token={approval_token}")
    assert res_get.status_code == 200
    assert "Xác nhận phê duyệt" in res_get.text

    # Kiểm tra user trong DB vẫn chưa được duyệt sau GET
    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.id == user_id).first()
        assert u.is_approved is False
    finally:
        db.close()

    # 7. POST mới thực hiện duyệt
    res_post = client.post("/api/admin/approve-by-token", json={"token": approval_token})
    assert res_post.status_code == 200
    assert res_post.json()["success"] is True

    # Kiểm tra user trong DB đã được duyệt sau POST
    db = SessionLocal()
    try:
        updated = db.query(models.User).filter(models.User.id == user_id).first()
        assert updated.is_approved is True
    finally:
        db.close()


def test_approval_token_single_use_and_edge_cases():
    """Sprint 1 (P1 triệt để):
    - GET không đổi dữ liệu
    - POST lần 1 thành công
    - POST lần 2 cùng token -> 409
    - GET lần 2 cùng token -> 409
    - Token không jti -> 400
    - Token sai chữ ký -> 400
    """
    db = SessionLocal()
    try:
        user = models.User(
            username="single_use_user",
            hashed_password=hash_password("pw123"),
            full_name="Single Use Learner",
            role="user",
            is_approved=False,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        user_id = user.id
    finally:
        db.close()

    token = create_approval_token(user_id, "single_use_user")

    # 1. GET link -> hiển thị form xác nhận, user VẪN CHƯA được duyệt
    get_res1 = client.get(f"/api/admin/approve-by-token?token={token}")
    assert get_res1.status_code == 200
    assert "Xác nhận phê duyệt" in get_res1.text

    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.id == user_id).first()
        assert u.is_approved is False
    finally:
        db.close()

    # 2. POST lần 1 -> 200 duyệt thành công
    post_res1 = client.post("/api/admin/approve-by-token", json={"token": token})
    assert post_res1.status_code == 200
    assert post_res1.json()["success"] is True

    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.id == user_id).first()
        assert u.is_approved is True
        # Bảng used_approval_tokens phải có 1 bản ghi
        used = db.query(models.UsedApprovalToken).filter(models.UsedApprovalToken.user_id == user_id).first()
        assert used is not None
        assert used.jti is not None
    finally:
        db.close()

    # 3. POST lần 2 cùng token -> 409
    post_res2 = client.post("/api/admin/approve-by-token", json={"token": token})
    assert post_res2.status_code == 409
    assert "đã được sử dụng" in post_res2.json()["detail"]

    # 4. GET lần 2 cùng token -> 409
    get_res2 = client.get(f"/api/admin/approve-by-token?token={token}")
    assert get_res2.status_code == 409
    assert "đã được sử dụng" in get_res2.text

    # 5. Token không jti (token tự tạo theo định dạng cũ) -> 400
    old_style_payload = {
        "sub": str(user_id),
        "username": "single_use_user",
        "purpose": "approve_user",
        "exp": datetime.now(UTC) + timedelta(hours=48),
        # Không có "jti"
    }
    old_token = jwt.encode(old_style_payload, SECRET_KEY, algorithm=ALGORITHM)

    post_old = client.post("/api/admin/approve-by-token", json={"token": old_token})
    assert post_old.status_code == 400
    assert "không hợp lệ" in post_old.json()["detail"]

    get_old = client.get(f"/api/admin/approve-by-token?token={old_token}")
    assert get_old.status_code == 400
    assert "không hợp lệ" in get_old.text

    # 6. Token sửa sub sang user khác / chữ ký sai -> 400
    tampered_token = token[:-5] + "aaaaa"
    post_tampered = client.post("/api/admin/approve-by-token", json={"token": tampered_token})
    assert post_tampered.status_code == 400
    assert "không hợp lệ" in post_tampered.json()["detail"]
