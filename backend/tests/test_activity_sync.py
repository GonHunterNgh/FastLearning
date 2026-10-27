from datetime import datetime, timedelta, timezone
import pytest
from fastapi.testclient import TestClient
from main import app
from database import SessionLocal, Base, engine
from models import User, UserActivityLog
from auth import hash_password, create_access_token

Base.metadata.create_all(bind=engine)

def test_sync_activity_endpoint():
    client = TestClient(app)
    db = SessionLocal()
    user = db.query(User).filter(User.username == "sync_act_user").first()
    if not user:
        user = User(
            username="sync_act_user",
            hashed_password=hash_password("pw123"),
            full_name="Sync Test Learner",
            role="user",
            is_approved=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)

    vn_tz = timezone(timedelta(hours=7))
    today_str = datetime.now(vn_tz).date().strftime("%Y-%m-%d")

    token = create_access_token({"sub": str(user.id), "username": user.username, "role": "user"})

    payload = {
        "date": today_str,
        "cards_studied": 12,
        "reviews_count": 15,
        "correct_count": 13,
        "incorrect_count": 2,
        "tts_count": 4,
        "ai_count": 1,
        "study_seconds": 180,
    }
    resp = client.post("/api/sync/activity", json=payload, headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    res_data = resp.json()
    assert res_data["success"] is True

    # Verify log in DB
    log = db.query(UserActivityLog).filter(
        UserActivityLog.user_id == user.id,
        UserActivityLog.activity_date == today_str,
    ).first()
    assert log is not None
    assert log.cards_studied >= 12
    assert log.tts_count >= 4
    assert log.study_seconds >= 180

    # Unauthenticated should fail with 401
    resp_unauth = client.post("/api/sync/activity", json=payload)
    assert resp_unauth.status_code == 401
    db.close()


def test_sync_activity_validation_bounds():
    client = TestClient(app)
    db = SessionLocal()
    user = db.query(User).filter(User.username == "sync_act_user").first()
    token = create_access_token({"sub": str(user.id), "username": user.username, "role": "user"})
    headers = {"Authorization": f"Bearer {token}"}

    # 1. cards_studied negative -> 422
    res_neg = client.post("/api/sync/activity", json={"cards_studied": -5}, headers=headers)
    assert res_neg.status_code == 422

    # 2. cards_studied exceeds max (2000) -> 422
    res_huge = client.post("/api/sync/activity", json={"cards_studied": 999999}, headers=headers)
    assert res_huge.status_code == 422

    # 3. reviews_count exceeds max (5000) -> 422
    res_rev = client.post("/api/sync/activity", json={"reviews_count": 5001}, headers=headers)
    assert res_rev.status_code == 422

    # 4. study_seconds exceeds 86400 (24h) -> 422
    res_sec = client.post("/api/sync/activity", json={"study_seconds": 86401}, headers=headers)
    assert res_sec.status_code == 422

    # 5. ai_count exceeds 500 -> 422
    res_ai = client.post("/api/sync/activity", json={"ai_count": 501}, headers=headers)
    assert res_ai.status_code == 422

    # 6. Date > 30 days ago falls back to today_vn and does not create an old date row
    old_date = "2020-05-15"
    db.query(UserActivityLog).filter(UserActivityLog.activity_date == old_date).delete()
    db.commit()

    vn_tz = timezone(timedelta(hours=7))
    today_str = datetime.now(vn_tz).date().strftime("%Y-%m-%d")

    res_old_date = client.post("/api/sync/activity", json={"date": old_date, "cards_studied": 10}, headers=headers)
    assert res_old_date.status_code == 200

    # Must NOT create record with old_date
    old_log = db.query(UserActivityLog).filter(
        UserActivityLog.user_id == user.id,
        UserActivityLog.activity_date == old_date
    ).first()
    assert old_log is None

    # Must be recorded in today_str
    today_log = db.query(UserActivityLog).filter(
        UserActivityLog.user_id == user.id,
        UserActivityLog.activity_date == today_str
    ).first()
    assert today_log is not None
    db.close()
