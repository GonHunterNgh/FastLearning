import json

import pytest
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from fastapi.testclient import TestClient
from main import app
from models import StudySet, User, UserActivityLog

Base.metadata.create_all(bind=engine)

@pytest.fixture
def test_data():
    db = SessionLocal()
    # 1. Admin
    admin = db.query(User).filter(User.username == "test_rep_admin").first()
    if not admin:
        admin = User(
            username="test_rep_admin",
            hashed_password=hash_password("adminpass"),
            full_name="Quản Trị Viên",
            role="admin",
            is_approved=True,
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)

    # 2. Students
    student1 = db.query(User).filter(User.username == "test_rep_student1").first()
    if not student1:
        student1 = User(
            username="test_rep_student1",
            hashed_password=hash_password("studentpass"),
            full_name="Nguyễn Văn A",
            role="user",
            class_name="Lớp A",
            is_approved=True,
        )
        db.add(student1)
        db.commit()
        db.refresh(student1)

    student2 = db.query(User).filter(User.username == "test_rep_student2").first()
    if not student2:
        student2 = User(
            username="test_rep_student2",
            hashed_password=hash_password("studentpass"),
            full_name="Trần Thị B",
            role="user",
            class_name="Lớp B",
            is_approved=True,
        )
        db.add(student2)
        db.commit()
        db.refresh(student2)

    # 3. Sets for student1 (stage >= 5 is mastered, stage 3 is learning)
    cards_data = [
        {"term": "cat", "definition": "con mèo", "srs": {"stage": 5, "lastReviewedDate": "2026-10-10", "totalReviews": 6}},
        {"term": "tiger", "definition": "con hổ", "srs": {"stage": 3, "lastReviewedDate": "2026-10-10", "totalReviews": 3}},
        {"term": "dog", "definition": "con chó", "srs": {"stage": 1, "lastReviewedDate": "2026-10-10", "totalReviews": 1}},
    ]
    st1 = db.query(StudySet).filter(StudySet.id == "set_rep_1", StudySet.user_id == student1.id).first()
    if not st1:
        st1 = StudySet(
            id="set_rep_1",
            user_id=student1.id,
            title="Động vật",
            cards=json.dumps(cards_data),
        )
        db.add(st1)
    else:
        st1.cards = json.dumps(cards_data)
    db.commit()

    # 4. Activity Log for student1
    log1 = db.query(UserActivityLog).filter(
        UserActivityLog.user_id == student1.id,
        UserActivityLog.activity_date == "2026-10-10"
    ).first()
    if not log1:
        log1 = UserActivityLog(
            user_id=student1.id,
            activity_date="2026-10-10",
            cards_studied=20,
            reviews_count=25,
            correct_count=22,
            incorrect_count=3,
            tts_count=10,
            ai_count=2,
            study_seconds=600,
        )
        db.add(log1)
        db.commit()

    admin_token = create_access_token({"sub": str(admin.id), "username": admin.username, "role": "admin"})
    student_token = create_access_token({"sub": str(student1.id), "username": student1.username, "role": "user"})

    yield {
        "admin_token": admin_token,
        "student_token": student_token,
        "admin": admin,
        "student1": student1,
        "student2": student2,
    }
    db.close()

def test_admin_reports_endpoint(test_data):
    client = TestClient(app)
    admin_token = test_data["admin_token"]
    student_token = test_data["student_token"]

    # 1. Admin request
    resp = client.get(
        "/api/admin/reports/learning?period=today&date=2026-10-10",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert "summary" in data
    assert "leaderboard" in data
    assert "students" in data
    assert data["summary"]["total_students"] >= 2
    assert len(data["leaderboard"]) <= 3

    # Check top student: stage 5 = mastered (1), stage 3 + stage 1 = learning (2)
    stu1 = next((s for s in data["students"] if s["username"] == "test_rep_student1"), None)
    assert stu1 is not None
    assert stu1["cards_studied"] >= 20
    assert stu1["mastered"] == 1
    assert stu1["learning"] == 2
    assert stu1["tts_count"] >= 10
    assert stu1["ai_count"] >= 2

    # Check admin is included in students/users list
    admin_user = next((s for s in data["students"] if s["username"] == "test_rep_admin"), None)
    assert admin_user is not None
    assert admin_user["role"] == "admin"

    # 2. Non-admin request -> 403 Forbidden
    resp_unauth = client.get(
        "/api/admin/reports/learning",
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert resp_unauth.status_code == 403

def test_admin_reports_filters(test_data):
    client = TestClient(app)
    admin_token = test_data["admin_token"]

    resp_class = client.get(
        "/api/admin/reports/learning?class_name=Lớp A",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp_class.status_code == 200
    students_a = resp_class.json()["students"]
    assert all(s["class_name"] == "Lớp A" for s in students_a)

    resp_search = client.get(
        "/api/admin/reports/learning?search=Nguyễn",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp_search.status_code == 200
    students_search = resp_search.json()["students"]
    assert any("Nguyễn" in s["full_name"] for s in students_search)

    for p in ["today", "week", "month", "year", "all"]:
        r = client.get(
            f"/api/admin/reports/learning?period={p}&date=2026-10-10",
            headers={"Authorization": f"Bearer {admin_token}"}
        )
        assert r.status_code == 200

def test_admin_reports_export_csv(test_data):
    client = TestClient(app)
    admin_token = test_data["admin_token"]
    student_token = test_data["student_token"]

    resp_header = client.get(
        "/api/admin/reports/export-csv?period=today&date=2026-10-10",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp_header.status_code == 200
    assert "text/csv" in resp_header.headers["content-type"]
    assert "Hạng" in resp_header.text
    assert "test_rep_student1" in resp_header.text

    # Query param token is rejected without Authorization header
    resp_query = client.get(
        f"/api/admin/reports/export-csv?period=today&date=2026-10-10&token={admin_token}"
    )
    assert resp_query.status_code in (401, 403)

    # Student Bearer token is forbidden
    resp_forbid = client.get(
        "/api/admin/reports/export-csv",
        headers={"Authorization": f"Bearer {student_token}"}
    )
    assert resp_forbid.status_code == 403

def test_admin_class_progress_includes_streak_and_mastered_parity(test_data):
    client = TestClient(app)
    admin_token = test_data["admin_token"]
    
    resp = client.get(
        "/api/admin/class-progress?date=2026-10-10",
        headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "students" in data
    stu1 = next((s for s in data["students"] if s["username"] == "test_rep_student1"), None)
    assert stu1 is not None
    assert "streak" in stu1
    assert stu1["streak"] >= 1
    assert stu1["mastered_cards"] == 1
    assert stu1["has_studied_today"] is True
