"""Test thuần cho helper của extension routes (không cần DB/FastAPI app).

Chạy: cd backend && python -m pytest tests/test_extension_routes.py -q
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from routes.extension_routes import ExtensionCardRequest, build_card, find_duplicate


def _payload(**kw):
    base = {"term": "acquire", "definition": "có được", "pos": "v"}
    base.update(kw)
    return ExtensionCardRequest(**base)


def test_build_card_shape_matches_frontend():
    card = build_card(_payload(ipa="/əˈkwaɪə(r)/", example="They acquire skills."), 123)
    assert card["id"].startswith("card-123-")
    assert len(card["id"]) == len("card-123-") + 8  # 4 bytes hex = 8 chars
    assert card["term"] == "acquire"
    assert card["pos"] == "v" and isinstance(card["pos"], str)  # pos phai la CHUOI (bai hoc muc 38)
    assert card["ipa"] == "/əˈkwaɪə(r)/"
    assert card["definition"] == "có được"
    assert card["example"] == "They acquire skills."
    assert card["example_vi"] == ""
    assert card["isLoadingAi"] is False
    assert card["aiOptions"] == {"definitions": [], "examples": []}
    assert card["senses"] == [] and card["matchedExamples"] == []


def test_build_card_unknown_pos_falls_back_other():
    assert build_card(_payload(pos="weird"), 1)["pos"] == "other"
    assert build_card(_payload(pos="n"), 1)["pos"] == "n"


def test_find_duplicate_case_insensitive():
    cards = [{"term": "Acquire"}, "not-a-dict", {"term": "  "}]
    assert find_duplicate(cards, "acquire") is True
    assert find_duplicate(cards, " ACQUIRE ") is True
    assert find_duplicate(cards, "obtain") is False
    assert find_duplicate(cards, "   ") is False


import models
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app
from routes import extension_routes


def test_pair_start_claim_poll_flow(auth_user):
    client = TestClient(app)
    # 1. Start pair
    res = client.post("/api/extension/pair/start", json={"device_label": "Chrome Test"})
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    code = data["code"]
    secret = data["pair_secret"]
    assert len(code) == 8
    assert len(secret) == 43

    # 2. Poll while pending
    res_poll = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_poll.status_code == 200
    assert res_poll.json()["status"] == "pending"

    # 3. Claim code with logged in user
    res_claim = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim.status_code == 200
    assert res_claim.json()["ok"] is True
    assert res_claim.json()["username"] == "sync_learner"

    # 4. Poll again -> should return access_token
    res_poll_ok = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_poll_ok.status_code == 200
    poll_data = res_poll_ok.json()
    assert poll_data["status"] == "ok"
    ext_token = poll_data["access_token"]
    assert ext_token is not None

    # 5. One-time use: Poll again -> should return expired
    res_poll_again = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_poll_again.status_code == 200
    assert res_poll_again.json()["status"] == "expired"

    # 6. Extension token works on extension endpoints
    res_sets = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"})
    assert res_sets.status_code == 200


def test_create_extension_set_duplicate_409(auth_user):
    client = TestClient(app)
    # Start pair to get extension token
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]
    secret = res.json()["pair_secret"]
    client.post("/api/extension/pair/claim", headers={"Authorization": f"Bearer {auth_user['token']}"}, json={"code": code})
    ext_token = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret}).json()["access_token"]

    # Tạo bộ đầu tiên
    title = "Test Duplicate Set"
    res1 = client.post("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"}, json={"title": title})
    assert res1.status_code == 200
    assert res1.json()["ok"] is True

    # Tạo bộ thứ hai trùng tên -> 409
    res2 = client.post("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"}, json={"title": title})
    assert res2.status_code == 409
    assert "đã tồn tại" in res2.json()["detail"]


def test_pair_rate_limit_per_ip():
    client = TestClient(app)
    headers = {"X-Real-IP": "10.0.0.99"}
    # Dọn dẹp DB trước
    db = SessionLocal()
    db.query(models.ExtensionPairCode).filter(models.ExtensionPairCode.ip == "10.0.0.99").delete()
    db.commit()
    db.close()

    codes = []
    for _ in range(5):
        res = client.post("/api/extension/pair/start", headers=headers)
        assert res.status_code == 200
        codes.append(res.json()["code"])

    # Lần thứ 6 phải 429
    res_blocked = client.post("/api/extension/pair/start", headers=headers)
    assert res_blocked.status_code == 429
    assert "quá nhiều mã" in res_blocked.json()["detail"]


def test_pair_poll_wrong_secret_403():
    client = TestClient(app)
    res = client.post("/api/extension/pair/start")
    assert res.status_code == 200
    code = res.json()["code"]
    secret = res.json()["pair_secret"]

    # Poll với secret sai -> 403 và KHÔNG tiêu thụ mã
    res_wrong = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": "wrong_secret_1234567890"})
    assert res_wrong.status_code == 403
    assert "pair_secret không khớp" in res_wrong.json()["detail"]

    # Poll lại với secret đúng -> mã vẫn còn nguyên (status: pending)
    res_correct = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_correct.status_code == 200
    assert res_correct.json()["status"] == "pending"


def test_pair_expired_code_handling(auth_user):
    client = TestClient(app)
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]
    secret = res.json()["pair_secret"]

    # Giả lập mã hết hạn (set expires_at về quá khứ)
    db = SessionLocal()
    row = db.query(models.ExtensionPairCode).filter_by(code_hash=extension_routes._sha(code)).first()
    assert row is not None
    row.expires_at = int(time.time()) - 100
    db.commit()
    db.close()

    # 1. Claim mã hết hạn -> 404
    res_claim = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim.status_code == 404
    assert "hết hạn" in res_claim.json()["detail"]

    # 2. Poll mã hết hạn -> trả status: expired
    res_poll = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_poll.status_code == 200
    assert res_poll.json()["status"] == "expired"


def test_pair_claim_cross_user_conflict(auth_user):
    client = TestClient(app)
    # Tạo mã mới
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]

    # User 1 claim mã -> 200 OK
    res_claim1 = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim1.status_code == 200

    # User 1 claim lại chính mã đó -> idempotent 200 OK
    res_claim1_again = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim1_again.status_code == 200

    # Tạo User 2
    db = SessionLocal()
    u2 = db.query(models.User).filter(models.User.username == "sync_learner_2").first()
    if not u2:
        u2 = models.User(
            username="sync_learner_2",
            full_name="Second User",
            hashed_password="fake",
            role="user",
            is_approved=True,
        )
        db.add(u2)
        db.commit()
        db.refresh(u2)
    from auth import create_access_token
    token_u2 = create_access_token({"sub": str(u2.id), "username": u2.username})
    db.close()

    # User 2 claim mã của User 1 -> 409 Conflict
    res_claim2 = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {token_u2}"},
        json={"code": code},
    )
    assert res_claim2.status_code == 409
    assert "đã được ghép" in res_claim2.json()["detail"]


def test_pair_claim_brute_force_rate_limit(auth_user):
    client = TestClient(app)
    uid = auth_user["user_id"]
    extension_routes._claim_fails[uid] = []

    # Thử claim sai 10 lần liên tiếp
    for _ in range(10):
        res = client.post(
            "/api/extension/pair/claim",
            headers={"Authorization": f"Bearer {auth_user['token']}"},
            json={"code": "INVALIDC"},
        )
        assert res.status_code == 404

    # Lần thứ 11 phải bị chặn 429
    res_lock = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": "INVALIDC"},
    )
    assert res_lock.status_code == 429
    assert "nhập sai quá nhiều lần" in res_lock.json()["detail"]
    extension_routes._claim_fails[uid] = []  # cleanup


def test_extension_token_rejected_by_web_endpoints(auth_user):
    client = TestClient(app)
    # Ghép đôi để lấy extension token
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]
    secret = res.json()["pair_secret"]
    client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    ext_token = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret}).json()["access_token"]

    # 1. Extension token dùng trên endpoint web (/api/sync/data) -> BỊ TỪ CHỐI 401 vì có purpose='extension'
    res_web = client.get("/api/sync/data", headers={"Authorization": f"Bearer {ext_token}"})
    assert res_web.status_code == 401

    # 2. Extension token dùng trên endpoint extension (/api/extension/sets) -> ĐƯỢC CHẤP NHẬN 200
    res_ext = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"})
    assert res_ext.status_code == 200


def test_extension_token_revocation_on_token_version_bump(auth_user):
    client = TestClient(app)
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]
    secret = res.json()["pair_secret"]
    client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    ext_token = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret}).json()["access_token"]

    # Ban đầu dùng được
    res1 = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"})
    assert res1.status_code == 200

    db = SessionLocal()
    user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
    orig_tv = user.token_version or 0
    try:
        # Tăng token_version của user trong DB (mô phỏng đổi mật khẩu / đăng xuất mọi nơi)
        user.token_version = orig_tv + 1
        db.commit()

        # Sau khi bump token_version -> token cũ phải bị 401
        res2 = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"})
        assert res2.status_code == 401
    finally:
        # Khôi phục token_version để không làm hỏng các test chạy sau
        user.token_version = orig_tv
        db.commit()
        db.close()


def test_extension_card_cross_user_isolation(auth_user):
    client = TestClient(app)
    res = client.post("/api/extension/pair/start")
    code = res.json()["code"]
    secret = res.json()["pair_secret"]
    client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    ext_token = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret}).json()["access_token"]

    # Thử tạo thẻ vào một setId không tồn tại hoặc của user khác
    res_fake = client.post(
        "/api/extension/cards",
        headers={"Authorization": f"Bearer {ext_token}"},
        json={"term": "test", "definition": "kiểm tra", "pos": "n", "set_id": "non-existent-or-other-user-set"},
    )
    assert res_fake.status_code == 404


def test_pair_quick_token_flow(auth_user):
    client = TestClient(app)
    # 1. Gọi quick-token bằng web access token hợp lệ
    res = client.post(
        "/api/extension/pair/quick-token",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    assert data["status"] == "ok"
    assert data["username"] == "sync_learner"
    ext_token = data["access_token"]
    assert ext_token is not None

    # 2. Token này là token extension hợp lệ, dùng được trên /api/extension/sets
    res_sets = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {ext_token}"})
    assert res_sets.status_code == 200
    sets_data = res_sets.json()
    assert sets_data["ok"] is True
    assert isinstance(sets_data["sets"], list)
    assert sets_data['sets'] == []
    seeded = client.post('/api/extension/bootstrap', headers={'Authorization': f'Bearer {ext_token}'})
    assert len(seeded.json()['sets']) == 3


def test_list_extension_sets_is_read_only_when_empty():
    client = TestClient(app)
    db = SessionLocal()
    # Tạo một user mới tinh chưa có bộ từ nào
    unique_name = f"user_new_{int(time.time() * 1000)}"
    user = models.User(
        username=unique_name,
        hashed_password="fakehash",
        is_approved=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    from auth import create_access_token
    token = create_access_token({"sub": str(user.id), "username": user.username, "role": "user", "tv": 0})
    db.close()

    # Gọi /api/extension/sets khi chưa có bộ nào
    res = client.get("/api/extension/sets", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 200
    data = res.json()
    assert data["ok"] is True
    assert data['sets'] == []
    assert data['defaultTarget']['setTitle'] == 'Từ lưu nhanh'
    assert data['defaultTarget']['folderName'] == 'Sổ tay Extension'
    assert data['defaultTarget']['setId'] is None


def test_concurrent_pair_poll_two_sessions_exactly_one_token(auth_user):
    import concurrent.futures
    client1 = TestClient(app)
    client2 = TestClient(app)

    res_start = client1.post("/api/extension/pair/start")
    code = res_start.json()["code"]
    secret = res_start.json()["pair_secret"]

    res_claim = client1.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim.status_code == 200

    results = []
    def do_poll(c):
        return c.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret}).json()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(do_poll, client1)
        f2 = executor.submit(do_poll, client2)
        results = [f1.result(), f2.result()]

    statuses = [r.get("status") for r in results]
    tokens = [r.get("access_token") for r in results if r.get("access_token")]

    assert "ok" in statuses
    assert "expired" in statuses
    assert len(tokens) == 1, f"B39: Chỉ duy nhất 1 token được cấp khi race condition xảy ra, actual: {len(tokens)}"


def test_pair_poll_unapproved_user_returns_expired():
    client = TestClient(app)
    db = SessionLocal()
    unapproved = models.User(
        username=f"unapproved_{int(time.time() * 1000)}",
        hashed_password="fakehash",
        is_approved=False,
    )
    db.add(unapproved)
    db.commit()
    db.refresh(unapproved)

    from auth import create_access_token
    create_access_token({"sub": str(unapproved.id), "username": unapproved.username, "role": "user", "tv": 0})
    db.close()

    res_start = client.post("/api/extension/pair/start")
    code = res_start.json()["code"]
    secret = res_start.json()["pair_secret"]

    # Unapproved user attempts claim (should fail or claim with unapproved status)
    # Direct DB assign to test pair_poll defense in depth
    db = SessionLocal()
    code_row = db.query(models.ExtensionPairCode).filter_by(code_hash=extension_routes._sha(code)).first()
    code_row.user_id = unapproved.id
    code_row.claimed_at = int(time.time())
    db.commit()
    db.close()

    res_poll = client.post("/api/extension/pair/poll", json={"code": code, "pair_secret": secret})
    assert res_poll.status_code == 200
    assert res_poll.json()["status"] == "expired", "B39: User chưa được duyệt tuyệt đối không nhận được extension token"
    assert "access_token" not in res_poll.json()


def test_claim_fails_purge_expired_and_clear_on_success(auth_user):
    client = TestClient(app)
    now = int(time.time())
    uid = auth_user["user_id"]

    # Giả lập user 9999 có failures đã quá 900s
    extension_routes._claim_fails[99999] = [now - 1000, now - 950]
    # Giả lập auth_user có 2 lần nhập sai gần đây
    extension_routes._claim_fails[uid] = [now - 50, now - 20]

    # Bắt đầu mã pairing hợp lệ
    res_start = client.post("/api/extension/pair/start")
    code = res_start.json()["code"]

    # Claim thành công
    res_claim = client.post(
        "/api/extension/pair/claim",
        headers={"Authorization": f"Bearer {auth_user['token']}"},
        json={"code": code},
    )
    assert res_claim.status_code == 200
    assert res_claim.json()["ok"] is True

    # B41: Key hết hạn 99999 phải bị purge, và uid phải được clear trên thành công
    assert 99999 not in extension_routes._claim_fails, "B41: Key hết hạn phải được purge tự động"
    assert uid not in extension_routes._claim_fails, "B41: Khi claim thành công phải xóa retry counters của user"


def test_extension_token_tts_gets_user_quota_and_bypasses_guest_caps(auth_user, tmp_path, monkeypatch):
    """Extension token (purpose='extension') trên POST /api/tts được hưởng quota user 45/phút
    (key user:{uid}:tts), không bị hạ cấp về guest 5/phút hay guest:global_tts_daily,
    trong khi vẫn bị từ chối ở mọi endpoint web và is_authenticated(req)."""
    import config
    import middleware.rate_limiter as rl
    from auth import create_extension_token
    from routes import tts_routes

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)
    monkeypatch.setattr(rl, "GUEST_TTS_DAILY_CAP", 1)

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"mock_ext_mp3", False

    monkeypatch.setattr(tts_routes.tts_service, "synthesize_speech", _fake_synthesize)

    client = TestClient(app)

    # 1. Tiêu hết guest daily cap (cap=1) bằng 1 request khách không token
    guest_res = client.post(
        "/api/tts",
        json={"text": "ext_guest_cap_seed"},
        headers={"X-Forwarded-For": "198.51.100.10"},
    )
    assert guest_res.status_code == 200
    guest_blocked = client.post(
        "/api/tts",
        json={"text": "ext_guest_cap_blocked"},
        headers={"X-Forwarded-For": "198.51.100.11"},
    )
    assert guest_blocked.status_code == 429

    # 2. Extension user gửi >5 request chưa cache từ cùng 1 IP dù guest daily cap đã đầy
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
        ext_token = create_extension_token(user)
    finally:
        db.close()

    ext_headers = {
        "Authorization": f"Bearer {ext_token}",
        "X-Forwarded-For": "198.51.100.50",
    }
    for i in range(8):
        res = client.post(
            "/api/tts",
            json={"text": f"ext_user_uncached_{i}", "voice": "en-GB-SoniaNeural"},
            headers=ext_headers,
        )
        assert res.status_code == 200, f"Request {i+1} failed with {res.status_code}: {res.text}"

    uid = auth_user["user_id"]
    assert len(rl.limiter._requests.get(f"user:{uid}:tts", [])) == 8
    assert "guest:198.51.100.50:tts" not in rl.limiter._requests

    # 3. Đảm bảo isolation: web endpoints và is_authenticated(request) vẫn từ chối extension token
    assert client.get("/api/sync/data", headers={"Authorization": f"Bearer {ext_token}"}).status_code == 401
    assert client.post(
        "/api/tts/prefetch",
        json={"words": ["hello"]},
        headers={"Authorization": f"Bearer {ext_token}"},
    ).status_code == 401

    dummy_req = type(
        "DummyReq",
        (),
        {"headers": {"authorization": f"Bearer {ext_token}"}, "state": type("State", (), {})()},
    )()
    assert rl.is_authenticated(dummy_req) is False
    # Calling is_authenticated(False) beforehand must NOT poison allow_extension_token=True on the same request
    ext_payload = rl.get_authenticated_user_payload(dummy_req, allow_extension_token=True)
    assert isinstance(ext_payload, dict) and ext_payload.get("sub") == str(uid)
    assert rl.is_authenticated(dummy_req) is False


def test_extension_token_tts_invalid_states_fall_back_to_guest_quota(auth_user, tmp_path, monkeypatch):
    """Extension token bị revoke (kể cả chỉ còn trong DB), stale tv, hoặc user chưa duyệt
    phải hạ cấp an toàn về guest quota (5/phút) trên POST /api/tts."""
    import config
    import middleware.rate_limiter as rl
    from auth import (
        _revoked_tokens,
        create_extension_token,
        decode_extension_token,
        revoke_token,
    )
    from routes import tts_routes

    monkeypatch.setattr(config, "AUDIO_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(tts_routes.tts_service, "cache_dir", tmp_path)

    async def _fake_synthesize(text, voice="en-GB-SoniaNeural", rate="0%", pitch="0%", **_kwargs):
        return b"mock_ext_mp3", False

    monkeypatch.setattr(tts_routes.tts_service, "synthesize_speech", _fake_synthesize)

    client = TestClient(app)

    def _assert_guest_limited(token: str, ip: str, prefix: str):
        rl.limiter.reset()
        headers = {"Authorization": f"Bearer {token}", "X-Forwarded-For": ip}
        for i in range(5):
            r = client.post("/api/tts", json={"text": f"{prefix}_{i}"}, headers=headers)
            assert r.status_code == 200
        r6 = client.post("/api/tts", json={"text": f"{prefix}_overflow"}, headers=headers)
        assert r6.status_code == 429
        assert "5 từ/phút" in r6.json()["detail"]

    db = SessionLocal()
    user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
    orig_tv = user.token_version or 0
    orig_approved = user.is_approved
    db.close()

    # (a) Revoked extension token (test cả DB persistence khi _revoked_tokens rỗng)
    db = SessionLocal()
    user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
    revoked_ext = create_extension_token(user)
    db.close()
    revoked_jti = decode_extension_token(revoked_ext)["jti"]
    try:
        revoke_token(revoked_ext)
        _revoked_tokens.clear()
        _assert_guest_limited(revoked_ext, "198.51.100.61", "ext_revoked")
    finally:
        _revoked_tokens.clear()
        db = SessionLocal()
        try:
            db.query(models.RevokedToken).filter(models.RevokedToken.jti == revoked_jti).delete()
            db.commit()
        finally:
            db.close()

    # (b) Stale token_version extension token
    db = SessionLocal()
    user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
    stale_ext = create_extension_token(user)
    try:
        user.token_version = orig_tv + 1
        db.commit()
        _assert_guest_limited(stale_ext, "198.51.100.62", "ext_stale_tv")
    finally:
        user.token_version = orig_tv
        db.commit()
        db.close()

    # (c) Unapproved user extension token
    db = SessionLocal()
    user = db.query(models.User).filter(models.User.id == auth_user["user_id"]).first()
    unapproved_ext = create_extension_token(user)
    try:
        user.is_approved = False
        db.commit()
        _assert_guest_limited(unapproved_ext, "198.51.100.63", "ext_unapproved")
    finally:
        user.is_approved = orig_approved
        user.token_version = orig_tv
        db.commit()
        db.close()
