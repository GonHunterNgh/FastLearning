import json
import subprocess
from pathlib import Path

import models  # noqa: F401 - register tables on Base.metadata
from database import initialize_database
from services.ipu_srs import calculate_next_review_ipu, to_camel_srs, vn_today_str
from sqlalchemy import create_engine, inspect


def test_initialize_database_idempotent_for_library_tables(tmp_path):
    db_file = tmp_path / "lib_foundation.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    try:
        initialize_database(target_engine=eng)
        initialize_database(target_engine=eng)
        tables = set(inspect(eng).get_table_names())
        expected = {
            "word_bank",
            "library_sets",
            "library_set_items",
            "user_library_enrollment",
            "user_lemma_progress",
            "user_lemma_stars",
            "library_progress_ops",
        }
        assert expected.issubset(tables)
    finally:
        eng.dispose()


PARITY_CASES = [
    # 1. Brand new card, known -> stage 1, +1d
    (None, True, "2026-11-28"),
    # 2. Brand new card, unknown -> stage 0, learning, same dueDate
    (None, False, "2026-11-28"),
    # 3. Stage 0 with dueDate today, known -> stage 1
    ({"stage": 0, "dueDate": "2026-11-28", "state": "new"}, True, "2026-11-28"),
    # 4. Rate-guard: already advanced today -> stays stage 1
    ({"stage": 1, "dueDate": "2026-11-29", "lastAdvancedDate": "2026-11-28", "lastReviewedDate": "2026-11-28", "firstStudiedDate": "2026-11-28", "state": "learning"}, True, "2026-11-28"),
    # 5. Stage 1 due tomorrow, reviewed today -> rate-guard
    ({"stage": 1, "dueDate": "2026-11-29", "lastAdvancedDate": "2026-11-27", "lastReviewedDate": "2026-11-27", "firstStudiedDate": "2026-11-27", "state": "learning"}, True, "2026-11-28"),
    # 6. Stage 1 due today -> stage 2 (+2d)
    ({"stage": 1, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-27", "lastReviewedDate": "2026-11-27", "firstStudiedDate": "2026-11-27", "state": "learning"}, True, "2026-11-28"),
    # 7. Stage 2 due today -> stage 3 (+4d)
    ({"stage": 2, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-26", "lastReviewedDate": "2026-11-26", "firstStudiedDate": "2026-11-25", "state": "learning"}, True, "2026-11-28"),
    # 8. Stage 3 due today -> stage 4 (+7d)
    ({"stage": 3, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-24", "lastReviewedDate": "2026-11-24", "firstStudiedDate": "2026-11-20", "state": "learning"}, True, "2026-11-28"),
    # 9. Stage 4 due today -> stage 5 (+14d, mastered)
    ({"stage": 4, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-21", "lastReviewedDate": "2026-11-21", "firstStudiedDate": "2026-11-10", "state": "learning"}, True, "2026-11-28"),
    # 10. Stage 5 due today -> stage 6 (+28d, mastered)
    ({"stage": 5, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-14", "lastReviewedDate": "2026-11-14", "firstStudiedDate": "2026-10-30", "state": "mastered"}, True, "2026-11-28"),
    # 11. Stage 6 due today -> stays stage 6 (+28d, mastered)
    ({"stage": 6, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-10-31", "lastReviewedDate": "2026-10-31", "firstStudiedDate": "2026-10-01", "state": "mastered"}, True, "2026-11-28"),
    # 12. Stage 3 unknown -> no penalty, stays stage 3, dueDate unchanged
    ({"stage": 3, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-24", "lastReviewedDate": "2026-11-24", "firstStudiedDate": "2026-11-20", "state": "learning"}, False, "2026-11-28"),
    # 13. Stage 5 unknown -> stays stage 5, state remains mastered
    ({"stage": 5, "dueDate": "2026-11-28", "lastAdvancedDate": "2026-11-14", "lastReviewedDate": "2026-11-14", "firstStudiedDate": "2026-10-30", "state": "mastered"}, False, "2026-11-28"),
    # 14. Overdue by 10 days, known -> advances 1 stage from today
    ({"stage": 2, "dueDate": "2026-11-18", "lastAdvancedDate": "2026-11-16", "lastReviewedDate": "2026-11-16", "firstStudiedDate": "2026-11-10", "state": "learning"}, True, "2026-11-28"),
    # 15. Overdue by 10 days, unknown -> stays stage 2, keeps overdue dueDate
    ({"stage": 2, "dueDate": "2026-11-18", "lastAdvancedDate": "2026-11-16", "lastReviewedDate": "2026-11-16", "firstStudiedDate": "2026-11-10", "state": "learning"}, False, "2026-11-28"),
    # 16. Month boundary leap-year Feb 28 -> +1d = Feb 29 (2028)
    ({"stage": 0, "dueDate": "2028-02-28", "state": "new"}, True, "2028-02-28"),
    # 17. Year boundary Dec 31 -> +1d = Jan 1 next year
    ({"stage": 0, "dueDate": "2026-12-31", "state": "new"}, True, "2026-12-31"),
    # 18. Year boundary stage 4 Dec 28 -> +14d = Jan 11 next year
    ({"stage": 4, "dueDate": "2026-12-28", "lastAdvancedDate": "2026-12-20", "lastReviewedDate": "2026-12-20", "firstStudiedDate": "2026-12-01", "state": "learning"}, True, "2026-12-28"),
    # 19. Same-day second unknown after first unknown -> preserves firstStudiedDate
    ({"stage": 0, "dueDate": "2026-11-28", "firstStudiedDate": "2026-11-28", "lastReviewedDate": "2026-11-28", "state": "learning"}, False, "2026-11-28"),
    # 20. Same-day known after unknown on new card -> advances to stage 1 (+1d)
    ({"stage": 0, "dueDate": "2026-11-28", "firstStudiedDate": "2026-11-28", "lastReviewedDate": "2026-11-28", "state": "learning"}, True, "2026-11-28"),
]


def test_ipu_srs_20_case_parity_with_frontend_js():
    repo_root = Path(__file__).resolve().parents[2]
    srs_js_path = repo_root / "frontend" / "src" / "services" / "srsEngine.js"
    js_script = f"""
import {{ calculateNextReviewIPU }} from {json.dumps(srs_js_path.as_uri())};
const cases = {json.dumps(PARITY_CASES)};
const results = cases.map(([srs, isKnown, today]) => calculateNextReviewIPU(srs, isKnown, today));
console.log(JSON.stringify(results));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js_script],
        capture_output=True,
        text=True,
        check=True,
    )
    js_results = json.loads(proc.stdout)
    assert len(js_results) == 20

    for idx, ((srs, is_known, today), js_res) in enumerate(zip(PARITY_CASES, js_results)):
        py_res = calculate_next_review_ipu(srs, is_known, today)
        for key in ("stage", "dueDate", "lastAdvancedDate", "lastReviewedDate", "alreadyAdvancedToday"):
            assert py_res.get(key) == js_res.get(key), (
                f"Case {idx+1} mismatch on '{key}': py={py_res} vs js={js_res}"
            )
        # JS omits firstStudiedDate key when undefined; normalize None/missing
        assert (py_res.get("firstStudiedDate") or None) == (js_res.get("firstStudiedDate") or None), (
            f"Case {idx+1} firstStudiedDate mismatch: py={py_res} vs js={js_res}"
        )


def test_to_camel_srs_defaults():
    today = vn_today_str()
    res = to_camel_srs(None, fallback_today=today)
    assert res == {
        "stage": 0,
        "state": "new",
        "dueDate": today,
        "firstStudiedDate": None,
        "lastAdvancedDate": None,
        "lastReviewedDate": None,
        "lapseCount": 0,
    }
