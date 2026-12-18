"""IPU 6-Stage Spaced Repetition Engine (Backend Parity with frontend/src/services/srsEngine.js).

Rules:
- Stage 1 -> +1 day
- Stage 2 -> +2 days
- Stage 3 -> +4 days
- Stage 4 -> +7 days
- Stage 5 -> +14 days (state = 'mastered')
- Stage 6 -> +28 days (state = 'mastered', max stage)
- No stage penalty when is_known=False (stage and dueDate unchanged).
- Rate-Guarding Lock: can advance at most once per Vietnam calendar day (UTC+7),
  only when today_str >= current_due_date and last_advanced_date != today_str.
"""

from datetime import UTC, datetime, timedelta, timezone
from typing import Any

VN_TZ = timezone(timedelta(hours=7))

# Signed 32-bit PostgreSQL INTEGER ceiling; prevents overflow on increment or undo payload.
MAX_LAPSE_COUNT = 2_147_483_647

IPU_INTERVALS = {
    1: 1,
    2: 2,
    3: 4,
    4: 7,
    5: 14,
    6: 28,
}


def vn_today_str(now: datetime | None = None) -> str:
    dt = now if now is not None else datetime.now(UTC)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(VN_TZ).strftime("%Y-%m-%d")


def add_days(date_str: str, days: int) -> str:
    d = datetime.strptime(date_str[:10], "%Y-%m-%d").date()
    return (d + timedelta(days=days)).strftime("%Y-%m-%d")


def _extract_field(obj: Any, snake: str, camel: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, dict):
        if camel in obj and obj[camel] is not None:
            return obj[camel]
        if snake in obj and obj[snake] is not None:
            return obj[snake]
        return default
    val = getattr(obj, snake, None)
    if val is not None:
        return val
    return getattr(obj, camel, default)


def to_camel_srs(row_or_dict: Any, fallback_today: str | None = None) -> dict[str, Any]:
    """Serialize UserLemmaProgress ORM row or dict to exact JS srsEngine camelCase shape."""
    today = fallback_today or vn_today_str()
    if row_or_dict is None:
        return {
            "stage": 0,
            "state": "new",
            "dueDate": today,
            "firstStudiedDate": None,
            "lastAdvancedDate": None,
            "lastReviewedDate": None,
            "lapseCount": 0,
        }
    stage = int(_extract_field(row_or_dict, "stage", "stage", 0) or 0)
    state = _extract_field(row_or_dict, "state", "state", None)
    if not state:
        state = "new" if stage == 0 else ("mastered" if stage >= 5 else "learning")
    due_date = _extract_field(row_or_dict, "due_date", "dueDate", today) or today
    lapse_count = min(MAX_LAPSE_COUNT, max(0, int(_extract_field(row_or_dict, "lapse_count", "lapseCount", 0) or 0)))
    return {
        "stage": stage,
        "state": state,
        "dueDate": str(due_date)[:10],
        "firstStudiedDate": _extract_field(row_or_dict, "first_studied_date", "firstStudiedDate", None),
        "lastAdvancedDate": _extract_field(row_or_dict, "last_advanced_date", "lastAdvancedDate", None),
        "lastReviewedDate": _extract_field(row_or_dict, "last_reviewed_date", "lastReviewedDate", None),
        "lapseCount": lapse_count,
    }


def calculate_next_review_ipu(
    current_srs: dict[str, Any] | None,
    is_known: bool,
    today_str: str | None = None,
) -> dict[str, Any]:
    """1-to-1 Python port of calculateNextReviewIPU in frontend/src/services/srsEngine.js."""
    today = (today_str or vn_today_str())[:10]
    base = to_camel_srs(current_srs, fallback_today=today) if current_srs else {}

    current_stage = int(base.get("stage", 0) or 0)
    current_due_date = base.get("dueDate") or today
    last_advanced_date = base.get("lastAdvancedDate") or None
    last_reviewed_date = base.get("lastReviewedDate") or None
    current_lapse_count = min(MAX_LAPSE_COUNT, max(0, int(base.get("lapseCount", 0) or 0)))

    first_studied_date = base.get("firstStudiedDate") or (
        today if (not last_reviewed_date and current_stage == 0) else None
    )

    if not is_known:
        return {
            "stage": current_stage,
            "dueDate": current_due_date,
            "firstStudiedDate": first_studied_date,
            "lastAdvancedDate": last_advanced_date,
            "lastReviewedDate": today,
            "state": "mastered" if current_stage >= 5 else "learning",
            "lapseCount": min(current_lapse_count + 1, MAX_LAPSE_COUNT),
            "alreadyAdvancedToday": False,
        }

    can_advance = (not last_advanced_date or last_advanced_date != today) and (today >= current_due_date)
    if can_advance:
        next_stage = min(current_stage + 1, 6)
        next_interval = IPU_INTERVALS[next_stage]
        next_due_date = add_days(today, next_interval)
        return {
            "stage": next_stage,
            "interval": next_interval,
            "dueDate": next_due_date,
            "firstStudiedDate": first_studied_date,
            "lastAdvancedDate": today,
            "lastReviewedDate": today,
            "state": "mastered" if next_stage >= 5 else "learning",
            "lapseCount": current_lapse_count,
            "alreadyAdvancedToday": False,
        }

    return {
        "stage": current_stage,
        "dueDate": current_due_date,
        "firstStudiedDate": first_studied_date,
        "lastAdvancedDate": last_advanced_date,
        "lastReviewedDate": today,
        "state": base.get("state") or ("mastered" if current_stage >= 5 else ("new" if current_stage == 0 else "learning")),
        "lapseCount": current_lapse_count,
        "alreadyAdvancedToday": True,
    }
