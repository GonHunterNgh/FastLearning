import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from routes.push_routes import daypart_for_hour


def test_daypart_buckets_cover_whole_day():
    assert daypart_for_hour(0) == "morning"
    assert daypart_for_hour(8) == "morning"
    assert daypart_for_hour(10) == "morning"
    assert daypart_for_hour(11) == "noon"
    assert daypart_for_hour(13) == "noon"
    assert daypart_for_hour(14) == "afternoon"
    assert daypart_for_hour(17) == "afternoon"
    assert daypart_for_hour(18) == "evening"
    assert daypart_for_hour(23) == "evening"


def test_due_titles_exist_for_every_bucket():
    import random
    import routes.push_routes as pr
    import inspect

    src = inspect.getsource(pr.send_due_reminders)
    for bucket in ("morning", "noon", "afternoon", "evening"):
        assert f'"{bucket}"' in src, f"missing titles for {bucket}"


def test_daily_due_notification_varies_by_day_and_includes_context():
    import json
    from routes.push_routes import build_daily_due_notification_payload

    sets = [
        (
            "TOEIC Part 5 Trọng tâm",
            json.dumps([
                {"term": "abandon (v)", "definition": "từ bỏ", "srs": {"dueDate": "2026-10-14", "stage": 1}},
                {"term": "resilient (adj)", "definition": "kiên cường", "srs": {"dueDate": "2026-10-15", "stage": 2}},
                {"term": "negotiate (v)", "definition": "đàm phán", "srs": {"dueDate": "2026-10-15", "stage": 1}},
                {"term": "contract (n)", "definition": "hợp đồng", "srs": {"dueDate": "2026-10-10", "stage": 1}},
            ]),
        ),
        (
            "IELTS Speaking Band 7",
            json.dumps([
                {"term": "ubiquitous (adj)", "definition": "phổ biến", "srs": {"dueDate": "2026-10-15", "stage": 1}},
            ]),
        ),
    ]

    day1 = build_daily_due_notification_payload(sets, today_str="2026-10-15", vn_hour=20, user_id=1)
    day2 = build_daily_due_notification_payload(sets, today_str="2026-10-16", vn_hour=20, user_id=1)
    studied_day = build_daily_due_notification_payload(
        sets, today_str="2026-10-15", vn_hour=20, user_id=1, studied_today_extra=12
    )

    assert day1 is not None and day2 is not None and studied_day is not None
    assert "TOEIC Part 5 Trọng tâm" in day1["body"]
    # Phải có gợi ý từ vựng thực tế trong nội dung thông báo
    assert any(w in day1["body"] for w in ("abandon", "resilient", "negotiate", "contract", "ubiquitous"))
    # Hai ngày liên tiếp phải xoay vòng tiêu đề và nội dung khác nhau (không bị y chang mỗi ngày)
    assert day1["title"] != day2["title"] or day1["body"] != day2["body"]
    # Khi học viên đã học trong ngày (studied_today_extra=12), tiêu đề/nội dung phải ghi nhận thành quả
    assert "12 từ" in studied_day["title"] or "12 từ" in studied_day["body"]
