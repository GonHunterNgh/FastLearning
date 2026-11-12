"""Test thuần cho helper của extension routes (không cần DB/FastAPI app).

Chạy: cd backend && python -m pytest tests/test_extension_routes.py -q
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from routes.extension_routes import ExtensionCardRequest, build_card, find_duplicate


def _payload(**kw):
    base = dict(term="acquire", definition="có được", pos="v")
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


from fastapi.testclient import TestClient
from main import app
from database import SessionLocal
import models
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
