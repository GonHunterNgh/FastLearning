import asyncio
import json
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import database
import models
from main import _due_reminder_tick_sync, periodic_due_reminders_worker, run_due_reminder_tick

FIXED_NOW = datetime(2026, 10, 17, 20, 0, tzinfo=timezone(timedelta(hours=7)))
TODAY_STR = "2026-10-17"


@pytest.fixture
def mock_db_with_users(monkeypatch):
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    engine = create_engine(f"sqlite:///{tmp.name}", connect_args={"check_same_thread": False})
    models.Base.metadata.create_all(bind=engine)
    IsolatedSession = sessionmaker(bind=engine, autoflush=False)

    db = IsolatedSession()
    u1 = models.User(
        username="user_one",
        full_name="User One",
        hashed_password="x",
        role="admin",  # Admin can receive reminders
        is_approved=True,
        reminder_time="20:00",
        last_reminder_sent_date=None,
    )
    u2 = models.User(
        username="user_two",
        full_name="User Two",
        hashed_password="x",
        role="user",
        is_approved=True,
        reminder_time="20:00",
        last_reminder_sent_date=None,
    )
    db.add_all([u1, u2])
    db.commit()
    db.refresh(u1)
    db.refresh(u2)

    # Sets and Subscriptions
    for u in [u1, u2]:
        db.add(
            models.StudySet(
                id=f"set-{u.id}",
                user_id=u.id,
                title="Học phần test",
                cards=json.dumps([{"term": "hello", "definition": "xin chào", "srs": None}]),
            )
        )
        db.add(
            models.PushSubscription(
                user_id=u.id,
                endpoint=f"https://push.example/sub-{u.id}",
                p256dh="key",
                auth="auth",
            )
        )
    db.commit()
    db.close()

    monkeypatch.setattr(database, "SessionLocal", IsolatedSession)
    yield IsolatedSession

    engine.dispose()
    Path(tmp.name).unlink(missing_ok=True)


def test_tick_claim_and_idempotence(mock_db_with_users, monkeypatch):
    """
    User gửi nhắc học thành công sẽ được gán last_reminder_sent_date = today_str.
    Nếu chạy lại tick cùng ngày, user sẽ bị bỏ qua (chống spam).
    """
    sent_endpoints = []

    def fake_send(sub_info, payload):
        sent_endpoints.append(sub_info["endpoint"])
        return "ok"

    monkeypatch.setattr("routes.push_routes.send_web_push", fake_send)

    # Lần 1: gửi cho cả u1 (admin) và u2
    _due_reminder_tick_sync(now=FIXED_NOW)
    assert len(sent_endpoints) == 2

    db = mock_db_with_users()
    users = db.query(models.User).all()
    for u in users:
        assert u.last_reminder_sent_date == TODAY_STR
    db.close()

    # Lần 2: chạy lại tick cùng ngày -> không gửi thêm lượt nào (idempotent)
    sent_endpoints.clear()
    _due_reminder_tick_sync(now=FIXED_NOW)
    assert len(sent_endpoints) == 0, "Không được gửi lặp lại trong cùng một ngày"


def test_tick_user_error_isolation(mock_db_with_users, monkeypatch, caplog):
    """
    Nếu 1 user gặp lỗi (vd: JSON hỏng hoặc webpush ném exception),
    lỗi được log lại và các user còn lại vẫn được xử lý bình thường.
    """
    call_count = 0

    def faulty_send(sub_info, payload):
        nonlocal call_count
        call_count += 1
        if "sub-1" in sub_info["endpoint"]:
            raise RuntimeError("Fake network failure for user 1")
        return "ok"

    monkeypatch.setattr("routes.push_routes.send_web_push", faulty_send)

    _due_reminder_tick_sync(now=FIXED_NOW)

    # Cả 2 user đều được gọi xử lý
    assert call_count == 2
    # User 1 thất bại nên last_reminder_sent_date vẫn là None
    db = mock_db_with_users()
    u1 = db.query(models.User).filter(models.User.username == "user_one").first()
    u2 = db.query(models.User).filter(models.User.username == "user_two").first()
    assert u1.last_reminder_sent_date is None
    assert u2.last_reminder_sent_date == TODAY_STR
    db.close()


@pytest.mark.asyncio
async def test_worker_align_and_last_minute_dedup(monkeypatch):
    """
    Kiểm tra cơ chế align-to-next-minute và bỏ qua nếu trùng last_minute.
    """
    ticks_called = []

    async def fake_tick(now):
        ticks_called.append(now)

    monkeypatch.setattr("main.run_due_reminder_tick", fake_tick)

    # Mô phỏng worker chạy 2 vòng rồi huỷ
    iterations = 0

    async def fake_sleep(secs):
        nonlocal iterations
        iterations += 1
        if iterations >= 2:
            raise asyncio.CancelledError()

    monkeypatch.setattr(asyncio, "sleep", fake_sleep)

    await periodic_due_reminders_worker()
    assert len(ticks_called) == 1, "Cùng một phút chỉ tick đúng 1 lần (last_minute dedup)"


def test_tick_multi_slots_up_to_3_per_day(mock_db_with_users, monkeypatch):
    """
    User cài đặt 3 khung giờ (08:00, 12:30, 20:00) sẽ nhận đủ 3 thông báo ở 3 khung giờ đó
    trong cùng một ngày, nhưng không bị gửi lặp lại trong cùng 1 khung giờ.
    """
    db = mock_db_with_users()
    u1 = db.query(models.User).filter(models.User.username == "user_one").first()
    u1.reminder_time = "08:00"
    u1.reminder_times = "08:00,12:30,20:00"
    db.commit()
    db.close()

    sent_log = []

    def fake_send(sub_info, payload):
        sent_log.append(sub_info["endpoint"])
        return "ok"

    monkeypatch.setattr("routes.push_routes.send_web_push", fake_send)

    tz_vn = timezone(timedelta(hours=7))
    t_morning = datetime(2026, 10, 17, 8, 0, tzinfo=tz_vn)
    t_noon = datetime(2026, 10, 17, 12, 30, tzinfo=tz_vn)
    t_evening = datetime(2026, 10, 17, 20, 0, tzinfo=tz_vn)

    # Khung giờ 1 (08:00): chỉ u1 có lịch 08:00
    _due_reminder_tick_sync(now=t_morning)
    assert sent_log == ["https://push.example/sub-1"]

    # Chạy lại ở 08:00 -> không gửi trùng
    _due_reminder_tick_sync(now=t_morning)
    assert len(sent_log) == 1

    # Khung giờ 2 (12:30): u1 nhận thông báo lần 2 trong ngày
    _due_reminder_tick_sync(now=t_noon)
    assert len(sent_log) == 2

    # Khung giờ 3 (20:00): cả u1 (lần 3) và u2 (lần 1) đều nhận thông báo
    _due_reminder_tick_sync(now=t_evening)
    assert len(sent_log) == 4

