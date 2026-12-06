import asyncio
import json
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import database
import models
from main import run_due_reminder_tick

# 20:00 giờ VN cố định — khớp reminder_time của user fixture, không phụ thuộc giờ máy
FIXED_NOW = datetime(2026, 1, 1, 20, 0, tzinfo=timezone(timedelta(hours=7)))


@pytest.fixture
def isolated_db(monkeypatch):
    """DB SQLite riêng biệt, chỉ chứa 1 user tới hạn + 1 subscription — kết quả test tất định."""
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    engine = create_engine(f"sqlite:///{tmp.name}", connect_args={"check_same_thread": False})
    models.Base.metadata.create_all(bind=engine)
    IsolatedSession = sessionmaker(bind=engine, autoflush=False)

    db = IsolatedSession()
    user = models.User(
        username="push_tick_user",
        full_name="Tick User",
        hashed_password="x-not-used",
        role="user",
        is_approved=True,
        reminder_time="20:00",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(
        models.StudySet(
            id="set-tick-1",
            user_id=user.id,
            title="Bộ tới hạn",
            description="",
            cards=json.dumps([{"term": "cat", "definition": "mèo", "srs": {"dueDate": "2000-01-01"}}]),
        )
    )
    db.add(
        models.PushSubscription(
            user_id=user.id,
            endpoint="https://push.example/tick",
            p256dh="p256dh-test",
            auth="auth-test",
            user_agent="pytest",
        )
    )
    db.commit()
    db.close()

    monkeypatch.setattr(database, "SessionLocal", IsolatedSession)
    yield IsolatedSession

    engine.dispose()  # đóng kết nối trước khi xoá file
    Path(tmp.name).unlink(missing_ok=True)  # không để lại file .db rác trong /tmp


def test_tick_does_not_block_event_loop(isolated_db, monkeypatch):
    """Trong lúc tick gửi push (HTTP thật có timeout 10s), event loop vẫn phải chạy được."""
    sent = []

    def slow_send(sub_info, payload):
        time.sleep(0.5)  # mô phỏng HTTP push thật
        sent.append(payload)
        return True

    monkeypatch.setattr("routes.push_routes.send_web_push", slow_send)

    stop = asyncio.Event()
    probe_count = 0

    async def probe():
        nonlocal probe_count
        while not stop.is_set():
            probe_count += 1
            await asyncio.sleep(0.02)

    async def scenario():
        probe_task = asyncio.create_task(probe())
        await run_due_reminder_tick(now=FIXED_NOW)
        stop.set()
        await probe_task
        return probe_count

    count = asyncio.run(scenario())

    assert sent, "tick phải cố gửi push (user fixture có từ tới hạn)"
    assert count >= 10, f"event loop bị block: probe chỉ chạy được {count} lần (kỳ vọng >= 10)"
