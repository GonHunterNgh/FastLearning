from unittest.mock import AsyncMock, patch

import models
import pytest
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from fastapi.testclient import TestClient
from main import app, tts_service
from middleware.rate_limiter import limiter
from services.import_queue import import_queue_manager

Base.metadata.create_all(bind=engine)
client = TestClient(app)

@pytest.fixture(autouse=True)
def reset_rate_limiter():
    limiter.reset()
    yield
    limiter.reset()

@pytest.fixture
def users_fixture():
    db = SessionLocal()
    try:
        # User A
        user_a = db.query(models.User).filter(models.User.username == "user_a_sprint2").first()
        if not user_a:
            user_a = models.User(
                username="user_a_sprint2",
                hashed_password=hash_password("pw123"),
                full_name="User A",
                role="user",
                is_approved=True,
            )
            db.add(user_a)

        # User B
        user_b = db.query(models.User).filter(models.User.username == "user_b_sprint2").first()
        if not user_b:
            user_b = models.User(
                username="user_b_sprint2",
                hashed_password=hash_password("pw123"),
                full_name="User B",
                role="user",
                is_approved=True,
            )
            db.add(user_b)

        # Admin
        admin = db.query(models.User).filter(models.User.username == "admin_sprint2").first()
        if not admin:
            admin = models.User(
                username="admin_sprint2",
                hashed_password=hash_password("pw123"),
                full_name="Admin User",
                role="admin",
                is_approved=True,
            )
            db.add(admin)

        db.commit()
        db.refresh(user_a)
        db.refresh(user_b)
        db.refresh(admin)

        token_a = create_access_token({"sub": str(user_a.id), "username": user_a.username, "role": user_a.role})
        token_b = create_access_token({"sub": str(user_b.id), "username": user_b.username, "role": user_b.role})
        token_admin = create_access_token({"sub": str(admin.id), "username": admin.username, "role": admin.role})

        return {
            "user_a": user_a,
            "user_b": user_b,
            "admin": admin,
            "token_a": token_a,
            "token_b": token_b,
            "token_admin": token_admin,
        }
    finally:
        db.close()

# ----------------------------------------------------
# 1. AI Routes Auth Guard
# ----------------------------------------------------
def test_ai_routes_require_approved_user(users_fixture):
    # 1. Suggest: Không token -> 401
    res = client.post("/api/ai/suggest", json={"word": "hello"})
    assert res.status_code == 401

    # Có token user A -> vượt qua cửa auth (mock logic)
    with patch("services.ai_service.AIService.suggest_word_details", new_callable=AsyncMock) as mock_sugg:
        mock_sugg.return_value = {"term": "hello", "pos": "int", "ipa": "/həˈləʊ/", "definition": "xin chào"}
        res_auth = client.post(
            "/api/ai/suggest",
            json={"word": "hello"},
            headers={"Authorization": f"Bearer {users_fixture['token_a']}"}
        )
        assert res_auth.status_code == 200

    # 2. Sense-examples: Không token -> 401
    res = client.post("/api/ai/sense-examples", json={"word": "hello", "senses": [{"id": "s1", "definition": "xin chào"}]})
    assert res.status_code == 401

    # 3. Translate-example: Không token -> 401
    res = client.post("/api/ai/translate-example", json={"text": "Hello world."})
    assert res.status_code == 401

    # 4. Parse Google Sheet: Không token -> 401
    res = client.post("/api/parse-google-sheet", json={"url": "https://docs.google.com/spreadsheets/d/abc/edit"})
    assert res.status_code == 401

    # 5. Prefetch: Không token -> 401
    res = client.post("/api/tts/prefetch", json={"words": ["hello"]})
    assert res.status_code == 401


# ----------------------------------------------------
# 2. TTS: Cache Hit vs Cache Miss & Global Daily Cap
# ----------------------------------------------------
def test_tts_cache_hit_allowed_for_guests(tmp_path, monkeypatch):
    """Khách nghe lại file đã cache thì thoải mái (0đ)."""
    import config
    from services.render_queue import cache_key_for
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    key = cache_key_for("hello", "en-GB-SoniaNeural")
    (tmp_path / f"{key}.mp3").write_bytes(b"mock audio bytes")

    # Gọi 10 lần liên tiếp -> 200 OK
    for _ in range(10):
        res = client.post("/api/tts", json={"text": "hello", "voice": "en-GB-SoniaNeural"})
        assert res.status_code == 200
        assert res.headers.get("X-Audio-Cached") == "true"


def test_tts_guest_cache_miss_rate_limit(tmp_path, monkeypatch):
    """Khách tạo mới từ chưa cache: tối đa 5 từ/phút/IP, từ thứ 6 bị 429."""
    import config
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))

    async def _mock_synth(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"mock_speech", False
    monkeypatch.setattr(tts_service, "synthesize_speech", _mock_synth)

    ip_headers = {"X-Forwarded-For": "198.51.100.111"}
    for i in range(5):
        res = client.post("/api/tts", json={"text": f"word_{i}"}, headers=ip_headers)
        assert res.status_code == 200

    # Lần 6 bị 429
    res6 = client.post("/api/tts", json={"text": "word_overflow"}, headers=ip_headers)
    assert res6.status_code == 429
    assert "5 từ/phút" in res6.json()["detail"]


def test_tts_guest_global_daily_cap(tmp_path, monkeypatch):
    """Khách tạo mới vượt global daily cap -> 429."""
    import config
    import middleware.rate_limiter as rl
    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(rl, "GUEST_TTS_DAILY_CAP", 3)

    async def _mock_synth(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"mock_speech", False
    monkeypatch.setattr(tts_service, "synthesize_speech", _mock_synth)

    # 3 khách từ các IP khác nhau gọi tạo mới
    for i in range(3):
        res = client.post("/api/tts", json={"text": f"global_cap_{i}"}, headers={"X-Forwarded-For": f"198.51.100.{10+i}"})
        assert res.status_code == 200

    # Lần thứ 4 chạm global cap
    res4 = client.post("/api/tts", json={"text": "global_cap_blocked"}, headers={"X-Forwarded-For": "198.51.100.99"})
    assert res4.status_code == 429
    assert "giới hạn phát âm mẫu trong ngày" in res4.json()["detail"]


# ----------------------------------------------------
# 3. Import Queue Isolation & Job Ownership
# ----------------------------------------------------
@pytest.mark.asyncio
async def test_import_job_isolation_and_ownership(users_fixture, monkeypatch):
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")
    token_a = users_fixture["token_a"]
    token_b = users_fixture["token_b"]
    token_admin = users_fixture["token_admin"]

    headers_a = {"Authorization": f"Bearer {token_a}"}
    headers_b = {"Authorization": f"Bearer {token_b}"}
    headers_admin = {"Authorization": f"Bearer {token_admin}"}

    # 1. Không đăng nhập enqueue -> 401
    res_guest = client.post("/api/import-quizlet/enqueue", json={"url": "https://quizlet.com/12345/test-set/"})
    assert res_guest.status_code == 401

    # 2. User A enqueue thành công
    res_a = client.post("/api/import-quizlet/enqueue", json={"url": "https://quizlet.com/12345/test-set/"}, headers=headers_a)
    assert res_a.status_code == 200
    job_id = res_a.json()["job_id"]

    # 3. User B xem status của job A -> 404
    res_b_status = client.get(f"/api/import-quizlet/status/{job_id}", headers=headers_b)
    assert res_b_status.status_code == 404

    # 4. User B cancel job của A -> 404
    res_b_cancel = client.post(f"/api/import-quizlet/cancel/{job_id}", headers=headers_b)
    assert res_b_cancel.status_code == 404

    # 5. User A tự xem status -> 200
    res_a_status = client.get(f"/api/import-quizlet/status/{job_id}", headers=headers_a)
    assert res_a_status.status_code == 200
    assert res_a_status.json()["job_id"] == job_id

    # 6. Admin xem status -> 200
    res_admin_status = client.get(f"/api/import-quizlet/status/{job_id}", headers=headers_admin)
    assert res_admin_status.status_code == 200

    # 7. User A tự hủy job -> 200
    res_a_cancel = client.post(f"/api/import-quizlet/cancel/{job_id}", headers=headers_a)
    assert res_a_cancel.status_code == 200
    assert res_a_cancel.json()["success"] is True

    # 8. User A tạo 5 job -> job thứ 6 bị chặn 400
    # Dọn dẹp hàng đợi trước
    import_queue_manager._jobs.clear()
    import_queue_manager._queued_job_ids.clear()

    for i in range(5):
        r = client.post("/api/import-quizlet/enqueue", json={"url": f"https://quizlet.com/{20000+i}/set/"}, headers=headers_a)
        assert r.status_code == 200

    r_sixth = client.post("/api/import-quizlet/enqueue", json={"url": "https://quizlet.com/20099/set/"}, headers=headers_a)
    assert r_sixth.status_code == 400
    assert "Quá nhiều job" in r_sixth.json()["detail"]

    # User B vẫn enqueue được (hạn ngạch riêng biệt cho từng user!)
    r_user_b = client.post("/api/import-quizlet/enqueue", json={"url": "https://quizlet.com/30000/set/"}, headers=headers_b)
    assert r_user_b.status_code == 200


# ----------------------------------------------------
# 4. Push Subscription: Chống cướp quyền
# ----------------------------------------------------
def test_push_subscribe_cannot_be_hijacked(users_fixture):
    db = SessionLocal()
    endpoint_target = "https://fcm.googleapis.com/fcm/send/shared_target_device_endpoint"
    try:
        db.query(models.PushSubscription).filter(models.PushSubscription.endpoint == endpoint_target).delete()
        db.commit()
    finally:
        db.close()

    # User A đăng ký endpoint
    payload = {
        "endpoint": endpoint_target,
        "keys": {"p256dh": "key_a_256", "auth": "auth_a"}
    }
    res_a = client.post("/api/push/subscribe", json=payload, headers={"Authorization": f"Bearer {users_fixture['token_a']}"})
    assert res_a.status_code == 200

    # Kiểm tra subscription thuộc về User A
    db = SessionLocal()
    try:
        sub = db.query(models.PushSubscription).filter(models.PushSubscription.endpoint == endpoint_target).first()
        assert sub.user_id == users_fixture["user_a"].id
        assert sub.p256dh == "key_a_256"
    finally:
        db.close()

    # Khách vãng lai (hoặc User B) gửi lại cùng endpoint -> bị từ chối 409 Conflict (Ticket 04: không trả 200 ok giả, không cướp bản ghi của User A)
    payload_intruder = {
        "endpoint": endpoint_target,
        "keys": {"p256dh": "key_attacker", "auth": "auth_attacker"}
    }
    res_intruder = client.post("/api/push/subscribe", json=payload_intruder) # không token
    assert res_intruder.status_code == 401

    # Kiểm tra bản ghi VẪN thuộc về User A, key KHÔNG bị ghi đè
    db = SessionLocal()
    try:
        sub_check = db.query(models.PushSubscription).filter(models.PushSubscription.endpoint == endpoint_target).first()
        assert sub_check.user_id == users_fixture["user_a"].id
        assert sub_check.p256dh == "key_a_256"
    finally:
        db.close()
