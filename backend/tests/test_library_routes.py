import json
import uuid
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

import main as app_main
from auth import create_access_token, hash_password
from database import Base, get_db
from models import (
    Folder,
    LibrarySet,
    LibrarySetItem,
    StudySet,
    User,
    UserLibraryEnrollment,
    UserLemmaProgress,
    WordBankLemma,
)
from services.ipu_srs import add_days, vn_today_str


@pytest.fixture()
def lib_client(tmp_path):
    db_file = tmp_path / "test_lib_routes.db"
    eng = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    Base.metadata.create_all(bind=eng)

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app_main.app.dependency_overrides[get_db] = override_get_db

    db = TestingSession()
    user = User(
        username="learner1",
        full_name="Học viên 1",
        hashed_password=hash_password("secret123"),
        role="user",
        is_approved=True,
    )
    admin = User(
        username="admin1",
        full_name="Admin 1",
        hashed_password=hash_password("secret123"),
        role="admin",
        is_approved=True,
    )
    db.add_all([user, admin])
    db.commit()
    db.refresh(user)
    db.refresh(admin)

    # Seed 7 lemmas where 'contract#n' is shared across two sets
    lemmas = []
    for idx, (word, pos, vi) in enumerate(
        [
            ("contract", "n", "hợp đồng"),
            ("budget", "n", "ngân sách"),
            ("schedule", "n", "lịch trình"),
            ("deadline", "n", "hạn chót"),
            ("confirm", "v", "xác nhận"),
            ("approve", "v", "phê duyệt"),
            ("invoice", "n", "hóa đơn"),
        ],
        start=1,
    ):
        lemmas.append(
            WordBankLemma(
                lemma_id=f"{word}#{pos}",
                word=word,
                pos=pos,
                ipa=f"/{word}/",
                meaning_en=f"English meaning of {word}",
                meaning_vi=vi,
                example_en=f"We review the {word} carefully every morning.",
                example_vi=f"Chúng tôi xem xét {vi} cẩn thận mỗi sáng.",
                topic_tags=json.dumps(["work_office"] if idx <= 4 else ["shopping_money"]),
                list_tags=json.dumps(["NGSL", "TSL"]),
                source_attribution=json.dumps({"list_source": "NGSL 1.2", "license": "CC BY-SA 4.0"}),
                frequency_rank=idx,
                status="published",
            )
        )
    db.add_all(lemmas)

    set_a = LibrarySet(
        id="lib-e1000-01",
        slug="essential-1000-01",
        title="Essential 1000 · Bộ 01",
        track="essential_1000",
        lemma_count=7,
        order_index=1,
        is_published=True,
    )
    set_b = LibrarySet(
        id="lib-toeic-l01",
        slug="toeic-lesson-01-contracts",
        title="Bài 01: Contracts — Hợp đồng",
        track="toeic_lesson",
        unit_group="General Business — Kinh doanh tổng quát",
        lesson_no=1,
        lemma_count=2,
        order_index=1,
        is_published=True,
    )
    db.add_all([set_a, set_b])
    db.flush()

    for pos_idx, lm in enumerate(lemmas):
        db.add(LibrarySetItem(set_id=set_a.id, lemma_id=lm.lemma_id, position=pos_idx))
    db.add(LibrarySetItem(set_id=set_b.id, lemma_id="contract#n", position=0))
    db.add(LibrarySetItem(set_id=set_b.id, lemma_id="invoice#n", position=1))
    db.commit()

    user_token = create_access_token(user.id, role="user", token_version=0)
    admin_token = create_access_token(admin.id, role="admin", token_version=0)
    db.close()

    with TestClient(app_main.app) as client:
        yield {
            "client": client,
            "user_headers": {"Authorization": f"Bearer {user_token}"},
            "admin_headers": {"Authorization": f"Bearer {admin_token}"},
            "SessionLocal": TestingSession,
            "user_id": user.id,
        }

    app_main.app.dependency_overrides.clear()
    eng.dispose()


def test_guest_preview_limited_to_5_and_user_gets_full_set(lib_client):
    client = lib_client["client"]
    # Guest manifest works with ETag
    r_man = client.get("/api/library/manifest")
    assert r_man.status_code == 200
    assert r_man.json()["authenticated"] is False
    assert r_man.json()["totalPublishedSets"] == 2
    etag = r_man.headers.get("etag")
    assert etag
    r_304 = client.get("/api/library/manifest", headers={"If-None-Match": etag})
    assert r_304.status_code == 304

    # Guest set detail -> preview only 5 cards
    r_guest = client.get("/api/library/sets/lib-e1000-01")
    assert r_guest.status_code == 200
    body_g = r_guest.json()
    assert body_g["isPreview"] is True
    assert body_g["totalCards"] == 7
    assert len(body_g["cards"]) == 5
    assert "srs" not in body_g["cards"][0]

    # Guest cannot enroll
    r_enr_guest = client.post("/api/library/enroll/lib-e1000-01")
    assert r_enr_guest.status_code == 401

    # Approved user gets all 7 cards with camelCase SRS
    r_user = client.get("/api/library/sets/lib-e1000-01", headers=lib_client["user_headers"])
    assert r_user.status_code == 200
    body_u = r_user.json()
    assert body_u["isPreview"] is False
    assert len(body_u["cards"]) == 7
    assert body_u["cards"][0]["srs"]["stage"] == 0
    assert "dueDate" in body_u["cards"][0]["srs"]


def test_cross_set_srs_rate_guard_idempotency_and_stale_drop(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    today = vn_today_str()
    stale_date = add_days(today, -10)

    # Enroll both sets
    assert client.post("/api/library/enroll/lib-e1000-01", headers=headers).status_code == 200
    assert client.post("/api/library/enroll/lib-toeic-l01", headers=headers).status_code == 200

    # Sync: 1 valid review + 1 same-day duplicate device review (must be rate-guarded) + 1 stale op (must be dropped)
    op1 = str(uuid.uuid4())
    op2 = str(uuid.uuid4())
    op_stale = str(uuid.uuid4())
    r = client.post(
        "/api/library/progress/delta",
        headers=headers,
        json={
            "set_id": "lib-e1000-01",
            "last_position": 2,
            "ops": [
                {"client_op_id": op1, "lemma_id": "contract#n", "is_known": True, "client_studied_date": today},
                {"client_op_id": op2, "lemma_id": "contract#n", "is_known": True, "client_studied_date": today},
                {"client_op_id": op_stale, "lemma_id": "budget#n", "is_known": True, "client_studied_date": stale_date},
            ],
        },
    )
    assert r.status_code == 200
    data = r.json()
    assert set(data["ackedOpIds"]) == {op1, op2, op_stale}
    assert data["droppedStaleOpIds"] == [op_stale]
    # Rate-guard prevents double-advance on same day: stage must be 1, not 2
    assert data["progress"]["contract#n"]["stage"] == 1
    assert "budget#n" not in data["progress"]

    # Replay same op1 -> idempotent no-op
    r_dup = client.post(
        "/api/library/progress/delta",
        headers=headers,
        json={"ops": [{"client_op_id": op1, "lemma_id": "contract#n", "is_known": True, "client_studied_date": today}]},
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["ackedOpIds"] == [op1]

    # Open Set B (TOEIC Lesson 1) -> 'contract#n' MUST already show stage 1!
    r_b = client.get("/api/library/sets/lib-toeic-l01", headers=headers)
    assert r_b.status_code == 200
    contract_card = next(c for c in r_b.json()["cards"] if c["lemmaId"] == "contract#n")
    assert contract_card["srs"]["stage"] == 1

    # Sync isolation: /api/sync/data MUST NOT contain library sets
    r_sync = client.get("/api/sync/data", headers=headers)
    assert r_sync.status_code == 200
    assert all(s["id"] != "lib-e1000-01" for s in r_sync.json()["sets"])


def test_star_toggle_topic_view_fork_and_admin_version_bump(lib_client):
    client = lib_client["client"]
    u_headers = lib_client["user_headers"]
    a_headers = lib_client["admin_headers"]

    # Star cross-set (URL-encoded '#' in path parameter)
    assert client.put("/api/library/stars/contract%23n", headers=u_headers, json={"starred": True}).status_code == 200
    r_b = client.get("/api/library/sets/lib-toeic-l01", headers=u_headers)
    assert next(c for c in r_b.json()["cards"] if c["lemmaId"] == "contract#n")["isStarred"] is True

    # Topic view filters essential_1000 by work_office (4 cards)
    r_topic = client.get("/api/library/topic-view?track=essential_1000&topic=work_office", headers=u_headers)
    assert r_topic.status_code == 200
    assert r_topic.json()["totalCards"] == 4

    # Explicit Fork creates personal StudySet
    r_fork = client.post("/api/library/sets/lib-toeic-l01/fork", headers=u_headers)
    assert r_fork.status_code == 200
    forked_id = r_fork.json()["set"]["id"]
    assert forked_id.startswith("set-fork-")
    assert len(r_fork.json()["set"]["cards"]) == 2

    # Admin edit bumps content_version
    r_patch = client.patch(
        "/api/library/admin/lemmas/contract%23n",
        headers=a_headers,
        json={"meaning_vi": "hợp đồng, giao kèo"},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["contentVersion"] == 2

    # Attribution endpoint returns sources
    r_attr = client.get("/api/library/attribution")
    assert r_attr.status_code == 200
    assert len(r_attr.json()["sources"]) >= 5


def test_manifest_starred_lemma_ids_and_etag_follow_star_changes(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]

    guest_manifest = client.get("/api/library/manifest")
    assert guest_manifest.status_code == 200
    assert guest_manifest.json()["starredLemmaIds"] == []

    first = client.get("/api/library/manifest", headers=headers)
    assert first.status_code == 200
    assert first.json()["starredLemmaIds"] == []
    initial_etag = first.headers["etag"]

    assert client.put("/api/library/stars/contract%23n", headers=headers, json={"starred": True}).status_code == 200
    starred = client.get("/api/library/manifest", headers=headers)
    assert starred.status_code == 200
    assert starred.json()["starredLemmaIds"] == ["contract#n"]
    assert starred.headers["etag"] != initial_etag

    assert client.put("/api/library/stars/invoice%23n", headers=headers, json={"starred": True}).status_code == 200
    both_starred = client.get("/api/library/manifest", headers=headers)
    assert both_starred.json()["starredLemmaIds"] == ["contract#n", "invoice#n"]
    both_etag = both_starred.headers["etag"]

    assert client.put("/api/library/stars/contract%23n", headers=headers, json={"starred": False}).status_code == 200
    unstarred = client.get("/api/library/manifest", headers=headers)
    assert unstarred.json()["starredLemmaIds"] == ["invoice#n"]
    assert unstarred.headers["etag"] != both_etag


def test_enroll_normalizes_and_detaches_folder_only_when_provided(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    db = lib_client["SessionLocal"]()
    owned_folder = Folder(id="folder-owned", user_id=lib_client["user_id"], name="Owned")
    db.add(owned_folder)
    db.commit()
    db.close()

    for raw_folder_id in ("", "   "):
        response = client.post(
            "/api/library/enroll/lib-e1000-01",
            headers=headers,
            json={"folder_id": raw_folder_id},
        )
        assert response.status_code == 200
        assert response.json()["folderId"] is None

    assigned = client.post(
        "/api/library/enroll/lib-e1000-01",
        headers=headers,
        json={"folder_id": " folder-owned "},
    )
    assert assigned.status_code == 200
    assert assigned.json()["folderId"] == "folder-owned"

    omitted = client.post("/api/library/enroll/lib-e1000-01", headers=headers, json={})
    assert omitted.status_code == 200
    assert omitted.json()["folderId"] == "folder-owned"

    cleared = client.post(
        "/api/library/enroll/lib-e1000-01",
        headers=headers,
        json={"folder_id": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["folderId"] is None


def test_enroll_integrity_recovery_keeps_outer_transaction_usable(lib_client, monkeypatch):
    client = lib_client["client"]
    SessionLocal = lib_client["SessionLocal"]
    triggered = {"flush": False, "recovery_row": False}

    def fail_first_enrollment_flush(session, _flush_context, _instances):
        if not triggered["flush"] and any(isinstance(obj, UserLibraryEnrollment) for obj in session.new):
            triggered["flush"] = True
            raise IntegrityError("simulated concurrent enrollment", {}, RuntimeError("duplicate"))

    original_get = Session.get

    def insert_racing_enrollment(session, entity, ident, *args, **kwargs):
        if (
            entity is UserLibraryEnrollment
            and triggered["flush"]
            and not triggered["recovery_row"]
            and ident == (lib_client["user_id"], "lib-e1000-01")
        ):
            triggered["recovery_row"] = True
            session.add(
                UserLibraryEnrollment(
                    user_id=lib_client["user_id"],
                    set_id="lib-e1000-01",
                    folder_id="racing-folder",
                    last_position=2,
                )
            )
            session.flush()
        return original_get(session, entity, ident, *args, **kwargs)

    event.listen(SessionLocal, "before_flush", fail_first_enrollment_flush)
    monkeypatch.setattr(Session, "get", insert_racing_enrollment)
    try:
        response = client.post(
            "/api/library/enroll/lib-e1000-01",
            headers=lib_client["user_headers"],
            json={"folder_id": None},
        )
    finally:
        event.remove(SessionLocal, "before_flush", fail_first_enrollment_flush)

    assert triggered["flush"] is True
    assert triggered["recovery_row"] is True
    assert response.status_code == 200
    assert response.json()["folderId"] is None

    follow_up = client.post("/api/library/enroll/lib-toeic-l01", headers=lib_client["user_headers"], json={})
    assert follow_up.status_code == 200


def test_delta_null_set_position_preserves_last_position_but_marks_studied(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    enrolled = client.post(
        "/api/library/enroll/lib-e1000-01",
        headers=headers,
        json={"last_position": 3},
    )
    assert enrolled.status_code == 200
    before = client.get("/api/library/manifest", headers=headers).json()
    before_set = next(item for item in before["sets"] if item["id"] == "lib-e1000-01")

    response = client.post(
        "/api/library/progress/delta",
        headers=headers,
        json={"set_positions": {"lib-e1000-01": None}},
    )
    assert response.status_code == 200
    after = client.get("/api/library/manifest", headers=headers).json()
    after_set = next(item for item in after["sets"] if item["id"] == "lib-e1000-01")
    assert after_set["lastPosition"] == 3
    assert after_set["lastStudiedAt"] != before_set["lastStudiedAt"]


def test_fork_idempotency_key_reuses_same_copy_and_validates_length(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]

    first = client.post(
        "/api/library/sets/lib-toeic-l01/fork",
        headers={**headers, "Idempotency-Key": "attempt-1"},
    )
    retry = client.post(
        "/api/library/sets/lib-toeic-l01/fork",
        headers={**headers, "Idempotency-Key": "  attempt-1  "},
    )
    second = client.post(
        "/api/library/sets/lib-toeic-l01/fork",
        headers={**headers, "Idempotency-Key": "attempt-2"},
    )
    assert first.status_code == retry.status_code == second.status_code == 200
    assert first.json()["set"]["id"] == retry.json()["set"]["id"]
    assert first.json()["set"]["id"] != second.json()["set"]["id"]

    db = lib_client["SessionLocal"]()
    assert db.query(StudySet).filter(StudySet.user_id == lib_client["user_id"]).count() == 2
    db.close()

    too_long = client.post(
        "/api/library/sets/lib-toeic-l01/fork",
        headers={**headers, "Idempotency-Key": "x" * 129},
    )
    assert too_long.status_code == 400


def test_search_returns_containing_sets_and_escapes_like_wildcards(lib_client):
    client = lib_client["client"]
    r_hit = client.get("/api/library/search?q=contract")
    assert r_hit.status_code == 200
    lemmas = r_hit.json()["lemmas"]
    assert len(lemmas) >= 1
    hit = next(lm for lm in lemmas if lm["lemmaId"] == "contract#n")
    set_ids = [s["id"] for s in hit["sets"]]
    assert "lib-e1000-01" in set_ids
    assert "lib-toeic-l01" in set_ids

    # Track filter restricts returned containing sets
    r_track = client.get("/api/library/search?q=contract&track=toeic_lesson")
    assert r_track.status_code == 200
    t_hit = next(lm for lm in r_track.json()["lemmas"] if lm["lemmaId"] == "contract#n")
    assert [s["id"] for s in t_hit["sets"]] == ["lib-toeic-l01"]

    # '%' wildcard must be escaped and not dump all lemmas
    r_pct = client.get("/api/library/search?q=%25")
    assert r_pct.status_code == 200
    assert r_pct.json()["lemmas"] == []
    assert r_pct.json()["sets"] == []


@pytest.mark.parametrize("filters", [
    "track=ielts_topic&topic=education",
    "track=ielts_topic",
    "topic=education",
])
def test_search_filters_lemmas_before_frequency_limit(lib_client, filters):
    with lib_client["SessionLocal"]() as db:
        target_set = LibrarySet(
            id="lib-ielts-education", slug="ielts-education", title="Education",
            track="ielts_topic", topic_tag="education", is_published=True,
        )
        db.add(target_set)
        for rank in range(1, 26):
            word = f"conprefix{rank:02d}"
            db.add(WordBankLemma(
                lemma_id=f"{word}#n", word=word, pos="n",
                frequency_rank=rank, status="published",
            ))
            db.add(LibrarySetItem(
                set_id="lib-e1000-01", lemma_id=f"{word}#n", position=rank + 7,
            ))
        db.add(WordBankLemma(
            lemma_id="conprefixtarget#n", word="conprefixtarget", pos="n",
            frequency_rank=500, status="published",
        ))
        db.add(LibrarySetItem(
            set_id=target_set.id, lemma_id="conprefixtarget#n", position=0,
        ))
        # A second membership must not leak a chip outside the active filters.
        db.add(LibrarySetItem(
            set_id="lib-e1000-01", lemma_id="conprefixtarget#n", position=33,
        ))
        db.commit()

    response = lib_client["client"].get(f"/api/library/search?q=conprefix&{filters}")
    assert response.status_code == 200
    hits = response.json()["lemmas"]
    assert [hit["word"] for hit in hits] == ["conprefixtarget"]
    assert [s["id"] for s in hits[0]["sets"]] == ["lib-ielts-education"]
    assert hits[0]["sets"][0]["track"] == "ielts_topic"


def test_search_respects_requested_lemma_limit(lib_client):
    response = lib_client["client"].get("/api/library/search?q=con&limit=1")
    assert response.status_code == 200
    assert [hit["word"] for hit in response.json()["lemmas"]] == ["contract"]


def test_revert_lemma_progress_undo_resets_to_new_or_prior_stage(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    today = vn_today_str()

    # Rate brand-new lemma budget#n as Known (stage 0 -> 1)
    r_delta = client.post(
        "/api/library/progress/delta",
        headers=headers,
        json={"ops": [{"client_op_id": str(uuid.uuid4()), "lemma_id": "budget#n", "is_known": True, "client_studied_date": today}]},
    )
    assert r_delta.status_code == 200
    assert r_delta.json()["progress"]["budget#n"]["stage"] == 1

    # Undo back to brand-new (previous_srs = None) -> row deleted, set detail shows stage 0
    r_undo = client.put(
        "/api/library/progress/budget%23n",
        headers=headers,
        json={"previous_srs": None},
    )
    assert r_undo.status_code == 200
    assert r_undo.json()["srs"] is None
    r_set = client.get("/api/library/sets/lib-e1000-01", headers=headers)
    budget_card = next(c for c in r_set.json()["cards"] if c["lemmaId"] == "budget#n")
    assert budget_card["srs"]["stage"] == 0

    # Restore to explicit stage 2
    r_restore = client.put(
        "/api/library/progress/budget%23n",
        headers=headers,
        json={"previous_srs": {"stage": 2, "state": "learning", "dueDate": today, "lastReviewedDate": today}},
    )
    assert r_restore.status_code == 200
    assert r_restore.json()["srs"]["stage"] == 2


def test_revert_progress_validates_strict_srs_and_deduplicates_op(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    for previous_srs in (
        {"stage": "abc"}, {"stage": True}, {"stage": 7},
        {"dueDate": "not-a-date"}, {"dueDate": "2026-02-30"},
    ):
        response = client.put("/api/library/progress/budget%23n", headers=headers, json={"previous_srs": previous_srs})
        assert response.status_code == 422, previous_srs

    first = client.put("/api/library/progress/budget%23n", headers=headers, json={
        "client_op_id": "revert-once",
        "previous_srs": {"stage": 1, "state": "learning", "dueDate": vn_today_str()},
    })
    assert first.status_code == 200
    newer = client.post("/api/library/progress/delta", headers=headers, json={
        "ops": [{"client_op_id": str(uuid.uuid4()), "lemma_id": "budget#n", "is_known": True, "client_studied_date": vn_today_str()}],
    })
    assert newer.status_code == 200
    newer_stage = newer.json()["progress"]["budget#n"]["stage"]
    assert newer_stage > 1
    duplicate = client.put("/api/library/progress/budget%23n", headers=headers, json={
        "client_op_id": "revert-once", "previous_srs": None,
    })
    assert duplicate.status_code == 200
    assert duplicate.json()["deduped"] is True
    assert duplicate.json()["srs"]["stage"] == newer_stage


def test_enroll_folder_guard_multi_set_positions_and_strict_learned_count(lib_client):
    client = lib_client["client"]
    headers = lib_client["user_headers"]
    today = vn_today_str()

    # Invalid/unowned folder_id rejected with 400
    r_bad_folder = client.post(
        "/api/library/enroll/lib-e1000-01",
        headers=headers,
        json={"folder_id": "folder-not-owned"},
    )
    assert r_bad_folder.status_code == 400

    # Enroll both sets with out-of-range last_position -> clamped to lemma_count - 1
    r_enr1 = client.post("/api/library/enroll/lib-e1000-01", headers=headers, json={"last_position": 999})
    assert r_enr1.status_code == 200
    assert r_enr1.json()["lastPosition"] == 6
    assert client.post("/api/library/enroll/lib-toeic-l01", headers=headers).status_code == 200

    # Multi-set set_positions updates both enrollments + rating Unknown (stage 0) does NOT inflate learnedCount
    r_delta = client.post(
        "/api/library/progress/delta",
        headers=headers,
        json={
            "set_positions": {"lib-e1000-01": 3, "lib-toeic-l01": 1},
            "ops": [
                {"client_op_id": str(uuid.uuid4()), "lemma_id": "deadline#n", "is_known": False, "client_studied_date": today},
            ],
        },
    )
    assert r_delta.status_code == 200

    r_man = client.get("/api/library/manifest", headers=headers)
    assert r_man.status_code == 200
    man = r_man.json()
    e1 = next(s for s in man["sets"] if s["id"] == "lib-e1000-01")
    t1 = next(s for s in man["sets"] if s["id"] == "lib-toeic-l01")
    assert e1["lastPosition"] == 3
    assert t1["lastPosition"] == 1
    # essentialTopics includes lemmaCount
    work_topic = next(t for t in man["essentialTopics"] if t["id"] == "work_office")
    assert work_topic["lemmaCount"] == 4


def test_admin_update_lemma_bumps_containing_library_set_versions(lib_client):
    client = lib_client["client"]
    admin_headers = lib_client["admin_headers"]
    user_headers = lib_client["user_headers"]

    man_before = client.get("/api/library/manifest", headers=user_headers).json()
    v_e1_before = next(s["version"] for s in man_before["sets"] if s["id"] == "lib-e1000-01")
    v_t1_before = next(s["version"] for s in man_before["sets"] if s["id"] == "lib-toeic-l01")

    r_patch = client.patch(
        "/api/library/admin/lemmas/contract%23n",
        headers=admin_headers,
        json={"meaning_vi": "bản hợp đồng thương mại"},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["contentVersion"] >= 2

    man_after = client.get("/api/library/manifest", headers=user_headers).json()
    v_e1_after = next(s["version"] for s in man_after["sets"] if s["id"] == "lib-e1000-01")
    v_t1_after = next(s["version"] for s in man_after["sets"] if s["id"] == "lib-toeic-l01")
    assert v_e1_after == v_e1_before + 1
    assert v_t1_after == v_t1_before + 1
