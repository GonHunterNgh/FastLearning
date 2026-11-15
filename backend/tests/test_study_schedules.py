import pytest
from datetime import datetime, timedelta, timezone
from fastapi.testclient import TestClient
from main import app
from database import SessionLocal, Base, engine
from models import User, StudySchedule
from auth import create_access_token, hash_password

client = TestClient(app)

@pytest.fixture(scope="module", autouse=True)
def setup_schedule_db():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        # Create student A
        user_a = db.query(User).filter(User.username == "student_a_sched").first()
        if not user_a:
            user_a = User(
                username="student_a_sched",
                hashed_password=hash_password("pass123"),
                full_name="Học viên Lớp A",
                role="user",
                is_approved=True,
                class_name="Lớp A",
            )
            db.add(user_a)

        # Create student B
        user_b = db.query(User).filter(User.username == "student_b_sched").first()
        if not user_b:
            user_b = User(
                username="student_b_sched",
                hashed_password=hash_password("pass123"),
                full_name="Học viên Lớp B",
                role="user",
                is_approved=True,
                class_name="Lớp B",
            )
            db.add(user_b)

        # Ensure admin user
        admin = db.query(User).filter(User.username == "admin_sched").first()
        if not admin:
            admin = User(
                username="admin_sched",
                hashed_password=hash_password("admin123"),
                full_name="Admin Sched",
                role="admin",
                is_approved=True,
            )
            db.add(admin)

        db.commit()
    finally:
        db.close()

def get_token(username: str, role: str = "user") -> str:
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.username == username).first()
        return create_access_token(data={"sub": str(user.id), "username": user.username, "role": role})
    finally:
        db.close()

def test_guest_cannot_see_class_schedules():
    """Khách chưa đăng nhập luôn nhận danh sách rỗng (khách chỉ xem bộ từ mặc định)"""
    resp = client.get("/api/schedules/today")
    assert resp.status_code == 200
    assert resp.json() == []

def test_admin_rbac_protection():
    """Học viên bình thường không thể truy cập các endpoint quản trị lịch"""
    student_token = get_token("student_a_sched")
    headers = {"Authorization": f"Bearer {student_token}"}

    resp = client.get("/api/admin/schedules", headers=headers)
    assert resp.status_code == 403

    resp = client.post("/api/admin/schedules/mock-seed", headers=headers)
    assert resp.status_code == 403

def test_admin_mock_seed_and_crud():
    """Admin có thể sinh lịch mẫu 7 ngày và quản lý CRUD"""
    admin_token = get_token("admin_sched", role="admin")
    headers = {"Authorization": f"Bearer {admin_token}"}

    # 1. Clear all first
    del_resp = client.delete("/api/admin/schedules-clear-all", headers=headers)
    assert del_resp.status_code == 200

    # 2. Seed mock 7-day schedule
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    seed_resp = client.post(f"/api/admin/schedules/mock-seed?base_date={today_str}", headers=headers)
    assert seed_resp.status_code == 200
    data = seed_resp.json()
    assert data["status"] == "success"
    assert data["seeded_count"] >= 6

    # 3. Get all admin schedules
    list_resp = client.get("/api/admin/schedules", headers=headers)
    assert list_resp.status_code == 200
    all_scheds = list_resp.json()
    assert len(all_scheds) >= 6

    # 4. Create custom schedule
    custom_resp = client.post(
        "/api/admin/schedules",
        headers=headers,
        json={
            "set_id": "set-test-custom",
            "set_title": "Bộ Test Tùy Chỉnh",
            "class_name": "Lớp A",
            "scheduled_date": today_str,
            "note": "Ghi chú kiểm thử riêng",
        },
    )
    assert custom_resp.status_code == 200
    created_id = custom_resp.json()["schedule"]["id"]

    # 5. Delete schedule
    del_single = client.delete(f"/api/admin/schedules/{created_id}", headers=headers)
    assert del_single.status_code == 200

def test_student_class_isolation_and_time_travel():
    """Học viên Lớp A chỉ thấy lịch của Lớp A và ALL; hỗ trợ Time-Travel query param date"""
    token_a = get_token("student_a_sched")
    token_b = get_token("student_b_sched")
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    # Lớp A hôm nay
    resp_a = client.get(f"/api/schedules/today?date={today_str}", headers={"Authorization": f"Bearer {token_a}"})
    assert resp_a.status_code == 200
    scheds_a = resp_a.json()
    assert len(scheds_a) > 0
    # Đảm bảo không có lịch của riêng Lớp B
    for s in scheds_a:
        assert s["class_name"] in ["Lớp A", "all"]
        assert s["class_name"] != "Lớp B"

    # Lớp B hôm nay
    resp_b = client.get(f"/api/schedules/today?date={today_str}", headers={"Authorization": f"Bearer {token_b}"})
    assert resp_b.status_code == 200
    scheds_b = resp_b.json()
    assert len(scheds_b) > 0
    for s in scheds_b:
        assert s["class_name"] in ["Lớp B", "all"]
        assert s["class_name"] != "Lớp A"

    # Time-travel sang Ngày mai (+1 day)
    tomorrow_str = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")
    resp_tomorrow = client.get(f"/api/schedules/today?date={tomorrow_str}", headers={"Authorization": f"Bearer {token_a}"})
    assert resp_tomorrow.status_code == 200
    scheds_tomorrow = resp_tomorrow.json()
    assert len(scheds_tomorrow) > 0
    assert scheds_tomorrow[0]["scheduled_date"] == tomorrow_str


def test_schedule_push_opens_owned_set_after_sharing_removal(monkeypatch):
    from urllib.parse import parse_qs, urlsplit
    from models import PushSubscription
    from routes import push_routes

    sent = []
    monkeypatch.setattr(push_routes, "_send_and_prune", lambda *args: sent.append(args))
    with SessionLocal() as db:
        student = db.query(User).filter_by(username="student_a_sched").one()
        subscription = PushSubscription(user_id=student.id, endpoint="https://push.test/schedule-link",
                                        p256dh="test", auth="test")
        db.add(subscription)
        db.commit()
        subscription_id = subscription.id
    try:
        response = client.post("/api/admin/schedules", headers={
            "Authorization": f"Bearer {get_token('admin_sched', role='admin')}"}, json={
                "set_id": "owned&deck#+", "set_title": "Owned deck", "class_name": "Lớp A",
                "scheduled_date": "2026-11-15"})
        assert response.status_code == 200
        assert sent, "schedule creation must send its notification"
        payloads = [arg for call in sent for arg in call if isinstance(arg, dict) and "url" in arg]
        assert any(parse_qs(urlsplit(payload["url"]).query) == {"open_set": ["owned&deck#+"]}
                   for payload in payloads)
    finally:
        with SessionLocal() as db:
            db.query(PushSubscription).filter_by(id=subscription_id).delete()
            db.query(StudySchedule).filter_by(set_id="owned&deck#+").delete()
            db.commit()
