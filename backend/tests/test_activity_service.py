import json
from datetime import datetime, timedelta, timezone

import pytest
from database import Base
from models import StudySet, User
from services.activity_service import (
    calculate_user_streak,
    get_user_activity_summary,
    record_activity,
)
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker


@pytest.fixture
def db_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()
    u = User(username="learner1", hashed_password="pw", full_name="Học Viên 1", role="user", is_approved=True)
    session.add(u)
    session.commit()
    session.refresh(u)
    yield session
    session.close()

def test_record_and_aggregate_activity(db_session):
    u = db_session.query(User).filter(User.username == "learner1").first()
    vn_tz = timezone(timedelta(hours=7))
    today_str = datetime.now(vn_tz).date().strftime("%Y-%m-%d")
    
    # Record day 1
    log1 = record_activity(
        db=db_session,
        user_id=u.id,
        date_str=today_str,
        cards_studied=15,
        reviews_count=20,
        correct_count=18,
        incorrect_count=2,
        tts_count=5,
        ai_count=2,
        study_seconds=300
    )
    assert log1.cards_studied == 15
    assert log1.tts_count == 5

    # Record more activity on same day -> should accumulate
    log1_updated = record_activity(
        db=db_session,
        user_id=u.id,
        date_str=today_str,
        cards_studied=10,
        reviews_count=10,
        correct_count=9,
        incorrect_count=1,
        tts_count=3,
        ai_count=1,
        study_seconds=150
    )
    assert log1_updated.cards_studied == 25
    assert log1_updated.reviews_count == 30
    assert log1_updated.tts_count == 8
    assert log1_updated.ai_count == 3
    assert log1_updated.study_seconds == 450

    # Summary
    summary = get_user_activity_summary(db_session, u.id, start_date=today_str, end_date=today_str)
    assert summary["cards_studied"] == 25
    assert summary["reviews_count"] == 30
    assert summary["tts_count"] == 8
    assert summary["active_days"] == 1

def test_calculate_user_streak(db_session):
    u = db_session.query(User).filter(User.username == "learner1").first()
    vn_tz = timezone(timedelta(hours=7))
    today = datetime.now(vn_tz).date()
    today_str = today.strftime("%Y-%m-%d")
    yesterday_str = (today - timedelta(days=1)).strftime("%Y-%m-%d")

    # User with no activity
    assert calculate_user_streak(db_session, u.id, reference_date=today_str) == 0

    # Activity on yesterday
    record_activity(db_session, u.id, yesterday_str, cards_studied=10)

    # Reference date is today (not studied today yet, but studied yesterday -> streak 1)
    assert calculate_user_streak(db_session, u.id, reference_date=today_str) == 1

    # Studied on today as well -> streak 2
    record_activity(db_session, u.id, today_str, cards_studied=8)
    assert calculate_user_streak(db_session, u.id, reference_date=today_str) == 2

    # Reference date is 2 days in the future (streak is broken)
    future_str = (today + timedelta(days=2)).strftime("%Y-%m-%d")
    assert calculate_user_streak(db_session, u.id, reference_date=future_str) == 0

def test_record_activity_date_window_clamping(db_session):
    u = db_session.query(User).filter(User.username == "learner1").first()
    vn_tz = timezone(timedelta(hours=7))
    today = datetime.now(vn_tz).date()
    today_str = today.strftime("%Y-%m-%d")
    yesterday_str = (today - timedelta(days=1)).strftime("%Y-%m-%d")
    tomorrow_str = (today + timedelta(days=1)).strftime("%Y-%m-%d")

    # 1. Past date (>1 day ago) should be clamped to today
    log_past = record_activity(db_session, u.id, "2020-01-01", cards_studied=3)
    assert log_past.activity_date == today_str

    # 2. Far future date (>1 day ahead) should be clamped to today
    log_future = record_activity(db_session, u.id, "2099-12-31", cards_studied=4)
    assert log_future.activity_date == today_str

    # 3. Yesterday is within window -> kept as yesterday
    log_yesterday = record_activity(db_session, u.id, yesterday_str, cards_studied=5)
    assert log_yesterday.activity_date == yesterday_str

    # 4. Tomorrow is within window -> kept as tomorrow
    log_tomorrow = record_activity(db_session, u.id, tomorrow_str, cards_studied=6)
    assert log_tomorrow.activity_date == tomorrow_str

def test_calculate_streak_from_studyset_cards(db_session):
    u = db_session.query(User).filter(User.username == "learner1").first()
    
    # User has study set with cards reviewed on 2026-10-09 and 2026-10-10
    cards_data = [
        {"term": "apple", "srs": {"lastReviewedDate": "2026-10-10"}},
        {"term": "banana", "srs": {"lastReviewedDate": "2026-10-09"}}
    ]
    s = StudySet(id="set_1", user_id=u.id, title="Test Set", cards=json.dumps(cards_data))
    db_session.add(s)
    db_session.commit()

    assert calculate_user_streak(db_session, u.id, reference_date="2026-10-10") == 2
