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

    token = create_access_token({"sub": str(user.id), "username": user.username, "role": "user"})

    payload = {
        "date": "2026-10-10",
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
        UserActivityLog.activity_date == "2026-10-10",
    ).first()
    assert log is not None
    assert log.cards_studied >= 12
    assert log.tts_count >= 4
    assert log.study_seconds >= 180

    # Unauthenticated should fail with 401
    resp_unauth = client.post("/api/sync/activity", json=payload)
    assert resp_unauth.status_code == 401
    db.close()
