import pytest
import json
from datetime import datetime, timedelta
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from database import Base
from models import User, StudySet, UserActivityLog
from services.activity_service import record_activity, get_user_activity_summary, calculate_user_streak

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
    
    # Record day 1
    log1 = record_activity(
        db=db_session,
        user_id=u.id,
        date_str="2026-10-10",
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
        date_str="2026-10-10",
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
    summary = get_user_activity_summary(db_session, u.id, start_date="2026-10-01", end_date="2026-10-10")
    assert summary["cards_studied"] == 25
    assert summary["reviews_count"] == 30
    assert summary["tts_count"] == 8
    assert summary["active_days"] == 1

def test_calculate_user_streak(db_session):
    u = db_session.query(User).filter(User.username == "learner1").first()

    # User with no activity
    assert calculate_user_streak(db_session, u.id, reference_date="2026-10-10") == 0

    # Activity on 2026-10-08 and 2026-10-09
    record_activity(db_session, u.id, "2026-10-08", cards_studied=5)
    record_activity(db_session, u.id, "2026-10-09", cards_studied=10)

    # Reference date is 2026-10-10 (today, not studied today yet, but studied yesterday)
    assert calculate_user_streak(db_session, u.id, reference_date="2026-10-10") == 2

    # Studied on 2026-10-10 as well
    record_activity(db_session, u.id, "2026-10-10", cards_studied=8)
    assert calculate_user_streak(db_session, u.id, reference_date="2026-10-10") == 3

    # Reference date is 2026-10-12 (skipped 2026-10-11, so streak is broken)
    assert calculate_user_streak(db_session, u.id, reference_date="2026-10-12") == 0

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
