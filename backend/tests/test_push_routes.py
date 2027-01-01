from auth import create_access_token
from database import Base, engine
from fastapi.testclient import TestClient
from main import app

Base.metadata.create_all(bind=engine)

client = TestClient(app)

def test_get_push_public_key():
    response = client.get("/api/push/public-key")
    assert response.status_code == 200
    data = response.json()
    assert "publicKey" in data
    assert len(data["publicKey"]) > 20

def test_subscribe_validation():
    # Unauthenticated -> 401
    response_unauth = client.post("/api/push/subscribe", json={"endpoint": "", "keys": {}})
    assert response_unauth.status_code == 401

    # Authenticated with missing keys or endpoint -> 400
    token = create_access_token({"sub": "1", "username": "testuser", "role": "user"})
    response = client.post(
        "/api/push/subscribe",
        json={"endpoint": "", "keys": {}},
        headers={"Authorization": f"Bearer {token}"},
    )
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

def test_subscribe_ssrf_and_validation():
    payload = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/test_device_token_123",
        "keys": {"p256dh": "test_p256dh", "auth": "test_auth"}
    }
    token = create_access_token({"sub": "1", "username": "testuser", "role": "user"})
    headers = {"Authorization": f"Bearer {token}"}

    # 2. HTTP not allowed -> 400
    res_http = client.post("/api/push/subscribe", json={**payload, "endpoint": "http://fcm.googleapis.com/send"}, headers=headers)
    assert res_http.status_code == 400
    assert "HTTPS" in res_http.json()["detail"]

    # 3. Metadata IP SSRF blocked -> 400
    res_metadata = client.post("/api/push/subscribe", json={**payload, "endpoint": "https://169.254.169.254/latest"}, headers=headers)
    assert res_metadata.status_code == 400
    assert "nội bộ" in res_metadata.json()["detail"]

    # 4. Localhost IP SSRF blocked -> 400
    res_local = client.post("/api/push/subscribe", json={**payload, "endpoint": "https://127.0.0.1:8000/evil"}, headers=headers)
    assert res_local.status_code == 400
    assert "nội bộ" in res_local.json()["detail"]

    # 5. Non-allowed domain -> 400
    res_unsupported = client.post("/api/push/subscribe", json={**payload, "endpoint": "https://evil-domain.com/push"}, headers=headers)
    assert res_unsupported.status_code == 400
    assert "hỗ trợ" in res_unsupported.json()["detail"]

def test_send_student_reminder():
    from auth import hash_password
    from database import SessionLocal
    from models import User

    db = SessionLocal()
    admin = db.query(User).filter(User.username == "test_push_admin").first()
    if not admin:
        admin = User(
            username="test_push_admin",
            hashed_password=hash_password("adminpass"),
            full_name="Push Admin",
            role="admin",
            is_approved=True,
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)

    student = db.query(User).filter(User.username == "test_push_student").first()
    if not student:
        student = User(
            username="test_push_student",
            hashed_password=hash_password("stupass"),
            full_name="Push Student",
            role="user",
            is_approved=True,
        )
        db.add(student)
        db.commit()
        db.refresh(student)

    admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin"})
    student_token = create_access_token({"sub": str(student.id), "username": student.username, "role": "user"})
    db.close()

    # 1. Non-admin forbidden
    resp_forbid = client.post(
        "/api/push/send-student-reminder",
        json={"user_id": student.id},
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert resp_forbid.status_code == 403

    # 2. Admin success
    resp = client.post(
        "/api/push/send-student-reminder",
        json={"user_id": student.id, "title": "Nhắc học", "body": "Vào học bài nha!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["user_id"] == student.id

def test_send_broadcast_reminder():
    from database import SessionLocal
    from models import User

    db = SessionLocal()
    admin = db.query(User).filter(User.username == "test_push_admin").first()
    admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin"})
    db.close()

    resp = client.post(
        "/api/push/send-broadcast-reminder",
        json={"title": "Nhắc nhở toàn bộ", "body": "Các bạn ơi vào ôn bài nhé!"},
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert "queued_devices" in data

def test_send_and_prune_failure_gc(monkeypatch):
    """H8: chỉ xóa subscription khi 'expired'; 'failed' (vd thiếu VAPID) giữ nguyên."""
    import uuid

    from database import SessionLocal
    from models import PushSubscription
    from routes.push_routes import _send_and_prune

    def _mk_sub(endpoint):
        db = SessionLocal()
        db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).delete(synchronize_session=False)
        db.commit()
        sub = PushSubscription(user_id=None, endpoint=endpoint, p256dh="p", auth="a", user_agent="pytest")
        db.add(sub)
        db.commit()
        db.refresh(sub)
        sid = sub.id
        db.close()
        return sid

    def _cleanup(*ids):
        db = SessionLocal()
        for i in ids:
            db.query(PushSubscription).filter(PushSubscription.id == i).delete(synchronize_session=False)
        db.commit()
        db.close()

    tag = uuid.uuid4().hex[:8]
    fail_id = _mk_sub(f"https://push.test/fail_gc_{tag}")
    exp_id = _mk_sub(f"https://push.test/expired_gc_{tag}")
    try:
        # 1. status "failed" → KHÔNG xóa (trước đây xóa sạch khi thiếu VAPID config)
        monkeypatch.setattr("routes.push_routes.send_web_push", lambda info, payload: "failed")
        status = _send_and_prune(fail_id, {}, {})
        assert status == "failed"
        db = SessionLocal()
        assert db.query(PushSubscription).filter(PushSubscription.id == fail_id).first() is not None, \
            "H8: 'failed' không được xóa subscription"
        db.close()

        # 2. status "expired" → xóa (sub đã chết)
        monkeypatch.setattr("routes.push_routes.send_web_push", lambda info, payload: "expired")
        status = _send_and_prune(exp_id, {}, {})
        assert status == "expired"
        db = SessionLocal()
        assert db.query(PushSubscription).filter(PushSubscription.id == exp_id).first() is None, \
            "H8: 'expired' phải xóa subscription"
        db.close()
    finally:
        _cleanup(fail_id, exp_id)


def test_send_web_push_rejects_malicious_endpoint_and_prunes():
    """MED-1 SSRF: send_web_push phải kiểm tra endpoint trước khi phát;
    nếu là IP nội bộ/metadata hoặc domain không hỗ trợ -> trả expired để prune khỏi DB."""
    import uuid

    from database import SessionLocal
    from models import PushSubscription
    from routes.push_routes import _send_and_prune, send_web_push

    malicious_endpoints = [
        "https://169.254.169.254/latest/meta-data",
        "https://127.0.0.1:8000/internal-admin",
        "http://fcm.googleapis.com/not-https",
        "https://attacker-controlled-c2.com/push",
    ]

    for bad_url in malicious_endpoints:
        sub_info = {
            "endpoint": bad_url,
            "keys": {"p256dh": "dummy", "auth": "dummy"}
        }
        res = send_web_push(sub_info, {"title": "Test"})
        assert res == "expired", f"Endpoint {bad_url} phải bị từ chối với kết quả 'expired'"

    # Kiểm tra prune khỏi database
    db = SessionLocal()
    tag = uuid.uuid4().hex[:8]
    sub = PushSubscription(
        user_id=None,
        endpoint=f"https://127.0.0.1:9999/evil_{tag}",
        p256dh="dummy",
        auth="dummy",
        user_agent="pytest"
    )
    db.add(sub)
    db.commit()
    db.refresh(sub)
    sub_id = sub.id
    db.close()

    try:
        # Gọi _send_and_prune với endpoint độc hại
        status = _send_and_prune(sub_id, {"endpoint": f"https://127.0.0.1:9999/evil_{tag}"}, {"title": "test"})
        assert status == "expired"

        # Subscription độc hại phải bị xóa hoàn toàn khỏi DB
        db = SessionLocal()
        found = db.query(PushSubscription).filter(PushSubscription.id == sub_id).first()
        assert found is None, "Subscription độc hại phải tự động bị xóa khỏi DB"
        db.close()
    finally:
        db = SessionLocal()
        db.query(PushSubscription).filter(PushSubscription.id == sub_id).delete(synchronize_session=False)
        db.commit()
        db.close()


def test_push_account_ownership_conflict_409_and_authenticated_detach():
    """Ticket 04: User B cannot hijack or detach User A's endpoint; owner detach only removes current device endpoint."""
    import uuid

    from auth import hash_password
    from database import SessionLocal
    from models import PushSubscription, User

    tag = uuid.uuid4().hex[:8]
    endpoint_a1 = f"https://fcm.googleapis.com/fcm/send/device_a1_{tag}"
    endpoint_a2 = f"https://fcm.googleapis.com/fcm/send/device_a2_{tag}"
    endpoint_b1 = f"https://fcm.googleapis.com/fcm/send/device_b1_{tag}"

    db = SessionLocal()
    try:
        user_a = User(username=f"push_owner_a_{tag}", hashed_password=hash_password("pw"), role="user", is_approved=True, token_version=0)
        user_b = User(username=f"push_owner_b_{tag}", hashed_password=hash_password("pw"), role="user", is_approved=True, token_version=0)
        db.add_all([user_a, user_b])
        db.commit()
        db.refresh(user_a)
        db.refresh(user_b)

        token_a = create_access_token({"sub": str(user_a.id), "username": user_a.username, "role": "user", "tv": 0})
        token_b = create_access_token({"sub": str(user_b.id), "username": user_b.username, "role": "user", "tv": 0})

        headers_a = {"Authorization": f"Bearer {token_a}"}
        headers_b = {"Authorization": f"Bearer {token_b}"}

        # 1. User A registers 2 devices (A1 and A2)
        for ep in (endpoint_a1, endpoint_a2):
            res_sub_a = client.post(
                "/api/push/subscribe",
                json={"endpoint": ep, "keys": {"p256dh": "key_a", "auth": "auth_a"}},
                headers=headers_a,
            )
            assert res_sub_a.status_code == 200

        # 2. User B attempts to subscribe using User A's endpoint_a1 -> 409 Conflict (never silent 200 ok or hijack)
        res_conflict = client.post(
            "/api/push/subscribe",
            json={"endpoint": endpoint_a1, "keys": {"p256dh": "key_b", "auth": "auth_b"}},
            headers=headers_b,
        )
        assert res_conflict.status_code == 409

        # Guest without token gets 401 Unauthorized (auth required for push subscribe)
        res_guest_conflict = client.post(
            "/api/push/subscribe",
            json={"endpoint": endpoint_a1, "keys": {"p256dh": "key_g", "auth": "auth_g"}},
        )
        assert res_guest_conflict.status_code == 401

        # Verify ownership and keys of A1 in DB remain strictly User A's
        sub_a1 = db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint_a1).first()
        assert sub_a1 is not None and sub_a1.user_id == user_a.id and sub_a1.p256dh == "key_a"

        # 3. User B attempts to detach User A's endpoint_a1 -> 403 Forbidden
        res_b_detach_a = client.post(
            "/api/push/unsubscribe",
            json={"endpoint": endpoint_a1},
            headers=headers_b,
        )
        assert res_b_detach_a.status_code == 403

        # 4. User A detaches device A1 on logout -> A1 is removed, A2 (other device of A) remains intact!
        res_a_detach = client.post(
            "/api/push/unsubscribe",
            json={"endpoint": endpoint_a1},
            headers=headers_a,
        )
        assert res_a_detach.status_code == 200
        assert res_a_detach.json()["detached"] is True

        db.expire_all()
        assert db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint_a1).first() is None
        assert db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint_a2).first() is not None

        # 5. Now User B can bind either a rotated endpoint_b1 OR the detached endpoint_a1
        res_b_sub = client.post(
            "/api/push/subscribe",
            json={"endpoint": endpoint_b1, "keys": {"p256dh": "key_b", "auth": "auth_b"}},
            headers=headers_b,
        )
        assert res_b_sub.status_code == 200
        sub_b1 = db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint_b1).first()
        assert sub_b1 is not None and sub_b1.user_id == user_b.id
    finally:
        for ep in (endpoint_a1, endpoint_a2, endpoint_b1):
            db.query(PushSubscription).filter(PushSubscription.endpoint == ep).delete(synchronize_session=False)
        db.commit()
        db.close()


def test_push_anonymous_detach_requires_matching_auth_secret():
    """#17: Approved user cannot detach an anonymous (user_id=None) subscription without matching auth secret."""
    import uuid

    from auth import hash_password
    from database import SessionLocal
    from models import PushSubscription, User

    tag = uuid.uuid4().hex[:8]
    anon_ep = f"https://fcm.googleapis.com/fcm/send/anon_{tag}"

    db = SessionLocal()
    try:
        attacker = User(username=f"anon_attacker_{tag}", hashed_password=hash_password("pw"), role="user", is_approved=True, token_version=0)
        db.add(attacker)
        db.commit()
        db.refresh(attacker)
        token_attacker = create_access_token({"sub": str(attacker.id), "username": attacker.username, "role": "user", "tv": 0})
        headers = {"Authorization": f"Bearer {token_attacker}"}

        # Legacy anonymous row (user_id=None) seeded directly in DB (new anonymous subscribes are blocked with 401)
        db.add(PushSubscription(user_id=None, endpoint=anon_ep, p256dh="anon_p256", auth="anon_secret_xyz"))
        db.commit()

        # Detach without auth secret -> 403
        res_no_auth = client.post("/api/push/detach", json={"endpoint": anon_ep}, headers=headers)
        assert res_no_auth.status_code == 403

        # Detach with wrong auth secret -> 403
        res_bad_auth = client.post("/api/push/detach", json={"endpoint": anon_ep, "auth": "wrong"}, headers=headers)
        assert res_bad_auth.status_code == 403

        # Detach with non-ASCII auth secret -> 403 (not 500 TypeError from hmac.compare_digest on str)
        res_non_ascii = client.post("/api/push/detach", json={"endpoint": anon_ep, "auth": "é_non_ascii_🔐"}, headers=headers)
        assert res_non_ascii.status_code == 403

        # Detach with matching browser auth secret -> 200 and deletes subscription
        res_ok = client.post("/api/push/detach", json={"endpoint": anon_ep, "auth": "anon_secret_xyz"}, headers=headers)
        assert res_ok.status_code == 200
        assert res_ok.json()["detached"] is True
        assert db.query(PushSubscription).filter(PushSubscription.endpoint == anon_ep).first() is None
    finally:
        db.query(PushSubscription).filter(PushSubscription.endpoint == anon_ep).delete(synchronize_session=False)
        db.commit()
        db.close()

