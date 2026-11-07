import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from database import Base
import models
from models import (
    Feedback,
    Folder,
    PushSubscription,
    QuizletCache,
    StudySchedule,
    StudySet,
    User,
    UserActivityLog,
    utcnow,
)


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    session = Session()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _make_user(username="learner1", **kw):
    args = {
        "username": username,
        "hashed_password": "hashed",
        "full_name": "Learner One",
    }
    args.update(kw)
    return User(**args)


def test_utcnow_returns_aware_utc():
    now = utcnow()
    assert isinstance(now, datetime)
    assert now.tzinfo is not None
    assert now.utcoffset() == timezone.utc.utcoffset(None)


def test_tablenames():
    assert User.__tablename__ == "users"
    assert StudySet.__tablename__ == "study_sets"
    assert Folder.__tablename__ == "folders"
    assert QuizletCache.__tablename__ == "quizlet_cache"
    assert Feedback.__tablename__ == "feedbacks"
    assert StudySchedule.__tablename__ == "study_schedules"
    assert PushSubscription.__tablename__ == "push_subscriptions"
    assert UserActivityLog.__tablename__ == "user_activity_logs"


def test_user_defaults(db):
    db.add(_make_user())
    db.commit()
    u = db.query(User).filter_by(username="learner1").one()
    assert u.full_name == "Learner One"
    assert u.role == "user"
    assert u.is_approved is False
    assert u.class_name == "Lớp A"
    assert u.reminder_time == "20:00"
    assert u.created_at is not None


def test_user_username_unique(db):
    db.add(_make_user("dup"))
    db.commit()
    db.add(_make_user("dup"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_studyset_composite_pk_same_id_different_users(db):
    u1 = _make_user("u1")
    u2 = _make_user("u2")
    db.add_all([u1, u2])
    db.commit()
    db.add(StudySet(id="shared-set", user_id=u1.id, title="Bộ 1"))
    db.add(StudySet(id="shared-set", user_id=u2.id, title="Bộ 2"))
    db.commit()  # must NOT raise: PK is (id, user_id)
    rows = db.query(StudySet).filter_by(id="shared-set").all()
    assert len(rows) == 2


def test_studyset_defaults_and_updated_at(db):
    u = _make_user()
    db.add(u)
    db.commit()
    s = StudySet(id="s1", user_id=u.id, title="T")
    db.add(s)
    db.commit()
    assert s.description == ""
    assert s.cards == "[]"
    assert s.created_at is not None
    assert s.updated_at is not None
    assert s.owner.id == u.id


def test_folder_defaults_and_cascade_delete(db):
    u = _make_user()
    db.add(u)
    db.commit()
    db.add(StudySet(id="s1", user_id=u.id, title="T"))
    db.add(Folder(id="f1", user_id=u.id, name="IELTS"))
    db.commit()
    f = db.query(Folder).filter_by(id="f1").one()
    assert f.color == "#4255ff"
    assert f.set_ids == "[]"
    assert f.owner.id == u.id
    db.delete(u)
    db.commit()
    assert db.query(StudySet).count() == 0
    assert db.query(Folder).count() == 0


def test_quizlet_cache_crud(db):
    db.add(QuizletCache(quizlet_id="123", title="Bộ mẫu", terms="[]"))
    db.commit()
    row = db.query(QuizletCache).filter_by(quizlet_id="123").one()
    assert row.title == "Bộ mẫu"
    assert row.created_at is not None
    assert row.updated_at is not None


def test_feedback_defaults_and_nullable_user(db):
    db.add(Feedback(message="sai chính tả"))
    db.commit()
    fb = db.query(Feedback).filter_by(message="sai chính tả").one()
    assert fb.user_id is None
    assert fb.feedback_type == "card_error"
    assert fb.status == "open"
    assert fb.context_info == "{}"


def test_study_schedule_defaults_and_creator(db):
    admin = _make_user("admin1", role="admin", is_approved=True)
    db.add(admin)
    db.commit()
    db.add(StudySchedule(set_id="s1", set_title="T", scheduled_date="2026-10-05", created_by=admin.id))
    db.commit()
    sc = db.query(StudySchedule).filter_by(set_id="s1").one()
    assert sc.class_name == "all"
    assert sc.note == ""
    assert sc.creator.id == admin.id


def test_push_subscription_unique_endpoint(db):
    u = _make_user()
    db.add(u)
    db.commit()
    db.add(PushSubscription(user_id=u.id, endpoint="https://x/1", p256dh="k1", auth="a1"))
    db.commit()
    db.add(PushSubscription(user_id=u.id, endpoint="https://x/1", p256dh="k2", auth="a2"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_user_fullname_defaults_to_empty(db):
    db.add(User(username="nodefault", hashed_password="h"))
    db.commit()
    u = db.query(User).filter_by(username="nodefault").one()
    assert u.full_name == ""


def test_required_columns_enforced(db):
    u = _make_user()
    db.add(u)
    db.commit()
    # missing username -> IntegrityError
    db.add(User(hashed_password="h"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    # hashed_password is nullable (defaults to "") to support OAuth Google users
    u_oauth = User(username="oauth_user_1")
    db.add(u_oauth)
    db.commit()
    assert u_oauth.hashed_password == ""
    db.delete(u_oauth)
    db.commit()
    # StudySet without title, Folder without name, Feedback without message
    db.add(StudySet(id="no-title", user_id=u.id))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    db.add(Folder(id="no-name", user_id=u.id))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    db.add(Feedback())
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    # PushSubscription without p256dh/auth
    db.add(PushSubscription(user_id=u.id, endpoint="https://x/nokey", auth="a"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_duplicate_pk_fails(db):
    u = _make_user()
    db.add(u)
    db.commit()
    db.add(StudySet(id="dup", user_id=u.id, title="A"))
    db.commit()
    db.add(StudySet(id="dup", user_id=u.id, title="B"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    db.add(Folder(id="dupf", user_id=u.id, name="N1"))
    db.commit()
    db.add(Folder(id="dupf", user_id=u.id, name="N2"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    db.add(QuizletCache(quizlet_id="qc1", title="T", terms="[]"))
    db.commit()
    db.add(QuizletCache(quizlet_id="qc1", title="T2", terms="[]"))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_nullable_relationships_and_push_defaults(db):
    u = _make_user()
    db.add(u)
    db.commit()
    fb = Feedback(message="có user", user_id=u.id)
    db.add(fb)
    db.add(PushSubscription(user_id=None, endpoint="https://x/guest", p256dh="k", auth="a"))
    db.add(StudySchedule(set_id="g1", set_title="G", scheduled_date="2026-10-05", created_by=None))
    db.commit()
    assert fb.user.id == u.id
    assert u.feedbacks[0].id == fb.id
    sub = db.query(PushSubscription).filter_by(endpoint="https://x/guest").one()
    assert sub.user_id is None
    assert sub.user_agent == ""
    sc = db.query(StudySchedule).filter_by(set_id="g1").one()
    assert sc.creator is None


def test_updated_at_bumps_on_update(db):
    old = datetime(2000, 1, 1)
    u = _make_user()
    db.add(u)
    db.commit()
    s = StudySet(id="s-upd", user_id=u.id, title="T", updated_at=old)
    c = QuizletCache(quizlet_id="qc-upd", title="T", terms="[]", updated_at=old)
    db.add_all([s, c])
    db.commit()
    assert db.query(StudySet).filter_by(id="s-upd").one().updated_at == old
    s.title = "T2"
    c.title = "T2"
    db.commit()
    db.refresh(s)
    db.refresh(c)
    assert s.updated_at > old
    assert c.updated_at > old


def test_user_activity_log_defaults_and_relationship(db):
    u = _make_user(username="act_user")
    db.add(u)
    db.commit()

    log = UserActivityLog(
        user_id=u.id,
        activity_date="2026-10-10",
        cards_studied=20,
        reviews_count=25,
        tts_count=8,
    )
    db.add(log)
    db.commit()
    db.refresh(log)

    assert log.id is not None
    assert log.activity_date == "2026-10-10"
    assert log.cards_studied == 20
    assert log.reviews_count == 25
    assert log.correct_count == 0
    assert log.incorrect_count == 0
    assert log.study_seconds == 0
    assert log.tts_count == 8
    assert log.ai_count == 0
    assert log.user.id == u.id
    assert u.activity_logs[0].id == log.id

