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
