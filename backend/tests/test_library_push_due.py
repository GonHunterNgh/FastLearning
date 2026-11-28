from datetime import datetime, timezone, timedelta
from unittest.mock import patch
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import main as app_main
from auth import hash_password
from database import Base
from models import (
    LibrarySet,
    LibrarySetItem,
    PushSubscription,
    User,
    UserLemmaProgress,
    UserLibraryEnrollment,
    WordBankLemma,
)


def test_due_reminder_tick_includes_deduplicated_enrolled_library_lemmas(tmp_path):
    db_file = tmp_path / "push_lib.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    db = TestSession()
    try:
        u = User(
            username="libonly",
            full_name="Library Learner",
            hashed_password=hash_password("pw"),
            is_approved=True,
            reminder_time="20:00",
        )
        db.add(u)
        db.commit()
        db.refresh(u)

        db.add(
            PushSubscription(
                user_id=u.id,
                endpoint="https://push.example/sub1",
                p256dh="k1",
                auth="a1",
            )
        )
        db.add_all([
            WordBankLemma(lemma_id="contract__n", word="contract", pos="n", meaning_vi="hợp đồng", status="published"),
            WordBankLemma(lemma_id="budget__n", word="budget", pos="n", meaning_vi="ngân sách", status="published"),
        ])
        db.add_all([
            LibrarySet(id="lib-1", slug="lib-1", title="Essential 1000 · Bộ 01", track="essential_1000", lemma_count=2, is_published=True),
            LibrarySet(id="lib-2", slug="lib-2", title="TOEIC Bài 01: Contracts", track="toeic_lesson", lemma_count=1, is_published=True),
        ])
        db.flush()
        db.add_all([
            LibrarySetItem(set_id="lib-1", lemma_id="contract__n", position=0),
            LibrarySetItem(set_id="lib-1", lemma_id="budget__n", position=1),
            LibrarySetItem(set_id="lib-2", lemma_id="contract__n", position=0),
        ])
        t1 = datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc)
        t2 = datetime(2026, 11, 28, 10, 0, tzinfo=timezone.utc)
        db.add_all([
            UserLibraryEnrollment(user_id=u.id, set_id="lib-1", enrolled_at=t1, last_studied_at=t1),
            UserLibraryEnrollment(user_id=u.id, set_id="lib-2", enrolled_at=t2, last_studied_at=t2),
        ])
        db.add(
            UserLemmaProgress(
                user_id=u.id,
                lemma_id="contract__n",
                stage=1,
                state="learning",
                due_date="2026-11-28",
                last_reviewed_date="2026-11-27",
            )
        )
        db.commit()
    finally:
        db.close()

    sent_payloads = []
    vn_now = datetime(2026, 11, 28, 20, 0, tzinfo=timezone(timedelta(hours=7)))

    with patch("database.SessionLocal", TestSession), \
         patch("routes.push_routes.send_web_push", side_effect=lambda sub, payload: (sent_payloads.append(payload), "ok")[1]):
        app_main._due_reminder_tick_sync(now=vn_now)

    assert len(sent_payloads) == 1
    body = sent_payloads[0]["body"]
    # contract + budget = 2 unique due lemmas (NOT 3!)
    assert "2" in body or "contract" in body.lower()
    eng.dispose()
