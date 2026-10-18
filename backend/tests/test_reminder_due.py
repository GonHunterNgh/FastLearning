import pytest
import json
from routes.push_routes import is_card_due, build_daily_due_notification_payload


class TestIsCardDue:
    """Test suite cho hàm is_card_due phản chiếu chuẩn xác logic SRS."""

    def test_srs_is_none_treated_as_due(self):
        # Thẻ mới chưa từng học (srs=None) coi như đến hạn
        assert is_card_due(None, "2026-10-17") is True

    def test_srs_is_empty_dict_treated_as_due(self):
        assert is_card_due({}, "2026-10-17") is True

    def test_srs_has_none_due_date_treated_as_due(self):
        assert is_card_due({"dueDate": None}, "2026-10-17") is True

    def test_srs_has_empty_due_date_treated_as_due(self):
        assert is_card_due({"dueDate": ""}, "2026-10-17") is True

    def test_srs_overdue_card(self):
        # dueDate hôm qua -> đến hạn
        assert is_card_due({"dueDate": "2026-10-16"}, "2026-10-17") is True

    def test_srs_due_today(self):
        # dueDate đúng hôm nay -> đến hạn
        assert is_card_due({"dueDate": "2026-10-17"}, "2026-10-17") is True

    def test_srs_due_future(self):
        # dueDate ngày mai -> chưa đến hạn
        assert is_card_due({"dueDate": "2026-10-18"}, "2026-10-17") is False

    def test_srs_due_iso_timestamp_normalized(self):
        # dueDate định dạng ISO timestamp (e.g. 2026-10-17T08:30:00Z)
        assert is_card_due({"dueDate": "2026-10-17T08:30:00Z"}, "2026-10-17") is True
        assert is_card_due({"dueDate": "2026-10-18T00:00:00Z"}, "2026-10-17") is False

    def test_srs_invalid_type_fallback(self):
        # Non-dict inputs
        assert is_card_due("not-a-dict", "2026-10-17") is True
        assert is_card_due(12345, "2026-10-17") is True


class TestBuildDailyDueNotificationPayload:
    """Test suite cho hàm build_daily_due_notification_payload và ma trận payload."""

    def test_new_cards_srs_none_generates_due_payload(self):
        """User có thẻ mới với srs=None (chưa học) -> phải sinh payload nhắc ôn."""
        user_sets = [
            (
                "3000 Oxford Words",
                json.dumps([
                    {"term": "abandon (v)", "definition": "từ bỏ", "srs": None},
                    {"term": "ability", "definition": "khả năng", "srs": None},
                ]),
            )
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=20,
            user_id=1,
        )
        assert payload is not None
        assert payload["tag"] == "due-reminder-2026-10-17"
        assert payload["url"] == "/"
        assert "abandon" in payload["body"] or "3000 Oxford Words" in payload["body"]

    def test_overdue_and_due_today_cards(self):
        """Thẻ có dueDate <= today -> sinh payload nhắc học."""
        user_sets = [
            {
                "title": "IELTS Vocab",
                "cards": [
                    {"term": "lucid", "srs": {"dueDate": "2026-10-15"}},
                    {"term": "meticulous", "srs": {"dueDate": "2026-10-17"}},
                ],
            }
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=8,
            user_id=2,
        )
        assert payload is not None
        assert payload["tag"] == "due-reminder-2026-10-17"
        assert "IELTS Vocab" in payload["body"]

    def test_all_cards_in_future_and_none_studied_returns_motivational_payload(self):
        """Tất cả thẻ đều có dueDate tương lai, chưa học từ nào hôm nay -> vẫn sinh payload động viên học tập."""
        user_sets = [
            (
                "Basic English",
                json.dumps([
                    {"term": "apple", "srs": {"dueDate": "2026-10-25"}},
                    {"term": "banana", "srs": {"dueDate": "2026-10-28"}},
                ]),
            )
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=20,
            user_id=1,
        )
        assert payload is not None
        assert payload["tag"] == "due-reminder-2026-10-17"
        assert payload["url"] == "/"
        assert len(payload["title"]) > 0
        assert len(payload["body"]) > 0

    def test_empty_set_returns_motivational_payload(self):
        """Set rỗng không có thẻ nào -> vẫn sinh payload động viên giữ lửa học tập."""
        user_sets = [("Empty Set", "[]")]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=20,
            user_id=1,
        )
        assert payload is not None
        assert payload["tag"] == "due-reminder-2026-10-17"
        assert payload["url"] == "/"
        assert len(payload["title"]) > 0
        assert len(payload["body"]) > 0

    def test_due_zero_but_studied_today_returns_streak_payload(self):
        """Học viên đã hoàn thành hết từ trong ngày (due=0) nhưng có studied_today > 0 -> payload streak."""
        user_sets = [
            (
                "TOEIC 900",
                json.dumps([
                    {
                        "term": "contract",
                        "srs": {
                            "dueDate": "2026-10-20",
                            "lastReviewedDate": "2026-10-17T09:00:00Z",
                        },
                    },
                    {
                        "term": "negotiate",
                        "srs": {
                            "dueDate": "2026-10-22",
                            "lastReviewedDate": "2026-10-17T09:05:00Z",
                        },
                    },
                ]),
            )
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=21,
            user_id=1,
        )
        assert payload is not None
        assert payload["tag"] == "quizfast-streak-done"
        assert "Tuyệt vời! Bạn đã hoàn thành 2 từ hôm nay 🎉" in payload["title"]
        assert "Bạn đã giữ vững chuỗi học tập hôm nay" in payload["body"]
        assert payload["url"] == "/"

    def test_due_zero_with_studied_today_extra_returns_streak_payload(self):
        """Học viên có studied_today_extra từ ActivityLog khi set cards không ghi lastReviewedDate."""
        user_sets = [
            (
                "Empty Due Set",
                json.dumps([
                    {"term": "cat", "srs": {"dueDate": "2026-10-25"}},
                ]),
            )
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=21,
            user_id=1,
            studied_today_extra=15,
        )
        assert payload is not None
        assert payload["tag"] == "quizfast-streak-done"
        assert "15 từ hôm nay" in payload["title"]

    def test_mixed_due_and_studied_today(self):
        """Vừa có từ đã học hôm nay vừa còn từ đến hạn -> payload nhắc học kèm đếm tiến độ."""
        user_sets = [
            (
                "Daily English",
                json.dumps([
                    {
                        "term": "morning",
                        "srs": {
                            "dueDate": "2026-10-25",
                            "lastReviewedDate": "2026-10-17",
                        },
                    },
                    {
                        "term": "evening",
                        "srs": {
                            "dueDate": "2026-10-17",
                        },
                    },
                ]),
            )
        ]
        payload = build_daily_due_notification_payload(
            user_sets=user_sets,
            today_str="2026-10-17",
            vn_hour=20,
            user_id=1,
        )
        assert payload is not None
        assert payload["tag"] == "due-reminder-2026-10-17"
        assert "1 từ hôm nay" in payload["body"]
        assert "Chỉ còn 1 từ ở 'Daily English'" in payload["body"]


class TestSelectReminderCandidates:
    """Test suite cho hàm select_reminder_candidates (bỏ lọc admin, lọc theo reminder_time & push_subscriptions)."""

    def test_admin_with_subscription_is_included(self):
        from database import SessionLocal
        from models import User, PushSubscription
        from routes.push_routes import select_reminder_candidates

        db = SessionLocal()
        try:
            # Dọn dữ liệu test cũ
            db.query(PushSubscription).filter(PushSubscription.endpoint.like("%test-cand-%")).delete()
            db.query(User).filter(User.username.in_(["cand_admin", "cand_user", "cand_no_sub"])).delete()
            db.commit()

            admin = User(
                username="cand_admin",
                full_name="Admin Learner",
                hashed_password="hash",
                role="admin",
                is_approved=True,
                reminder_time="08:00",
            )
            user = User(
                username="cand_user",
                full_name="User Learner",
                hashed_password="hash",
                role="user",
                is_approved=True,
                reminder_time="08:00",
            )
            no_sub_user = User(
                username="cand_no_sub",
                full_name="No Sub",
                hashed_password="hash",
                role="user",
                is_approved=True,
                reminder_time="08:00",
            )
            db.add_all([admin, user, no_sub_user])
            db.commit()

            # Thêm subscription cho admin và user
            sub_admin = PushSubscription(
                user_id=admin.id,
                endpoint="https://push.example.com/test-cand-admin",
                p256dh="key1",
                auth="auth1",
            )
            sub_user = PushSubscription(
                user_id=user.id,
                endpoint="https://push.example.com/test-cand-user",
                p256dh="key2",
                auth="auth2",
            )
            db.add_all([sub_admin, sub_user])
            db.commit()

            # Quét lúc 08:00 -> Cả admin và user phải có mặt (admin KHÔNG bị loại trừ)
            candidates_0800 = select_reminder_candidates(db, "08:00")
            candidate_ids = [c.id for c in candidates_0800]
            assert admin.id in candidate_ids, "Admin có subscription phải được chọn nhận nhắc học"
            assert user.id in candidate_ids
            assert no_sub_user.id not in candidate_ids, "User không có subscription không được chọn"

            # Quét lúc 09:00 -> Không khớp reminder_time
            candidates_0900 = select_reminder_candidates(db, "09:00")
            candidate_0900_ids = [c.id for c in candidates_0900]
            assert admin.id not in candidate_0900_ids
            assert user.id not in candidate_0900_ids

            # Quét không truyền hhmm -> Lấy tất cả user có subscription
            all_subs = select_reminder_candidates(db)
            all_sub_ids = [c.id for c in all_subs]
            assert admin.id in all_sub_ids
            assert user.id in all_sub_ids
            assert no_sub_user.id not in all_sub_ids

        finally:
            db.query(PushSubscription).filter(PushSubscription.endpoint.like("%test-cand-%")).delete()
            db.query(User).filter(User.username.in_(["cand_admin", "cand_user", "cand_no_sub"])).delete()
            db.commit()
            db.close()

    def test_multi_slot_reminder_candidates_and_max_3_validation(self):
        from fastapi.testclient import TestClient
        from main import app
        from database import SessionLocal
        from models import User, PushSubscription
        from auth import create_access_token
        from routes.push_routes import select_reminder_candidates

        db = SessionLocal()
        try:
            db.query(PushSubscription).filter(PushSubscription.endpoint.like("%test-multi-%")).delete()
            db.query(User).filter(User.username == "multi_slot_user").delete()
            db.commit()

            u = User(
                username="multi_slot_user",
                full_name="Multi Slot Learner",
                hashed_password="hash",
                role="user",
                is_approved=True,
                reminder_time="20:00",
            )
            db.add(u)
            db.commit()
            db.refresh(u)

            sub = PushSubscription(
                user_id=u.id,
                endpoint="https://push.example.com/test-multi-user",
                p256dh="key_m",
                auth="auth_m",
            )
            db.add(sub)
            db.commit()

            token = create_access_token({"sub": str(u.id), "username": u.username, "role": "user", "tv": u.token_version or 0})
            client = TestClient(app)

            # 1. Đặt 3 khung giờ riêng/ngày hợp lệ (sắp xếp tự động, không trùng giờ hệ thống)
            res_ok = client.put(
                "/api/auth/reminder-time",
                json={"reminder_times": ["21:00", "08:00", "15:00"]},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert res_ok.status_code == 200
            data_ok = res_ok.json()
            assert data_ok["reminder_times"] == ["08:00", "15:00", "21:00"]
            assert data_ok["reminder_time"] == "08:00"

            # 2. Đặt khung giờ trùng với 3 giờ cố định hệ thống (07:59, 12:29, 20:29) -> bị chặn 400
            for fixed_slot in ("07:59", "12:29", "20:29"):
                res_fixed = client.put(
                    "/api/auth/reminder-time",
                    json={"reminder_times": [fixed_slot]},
                    headers={"Authorization": f"Bearer {token}"},
                )
                assert res_fixed.status_code == 400
                assert "cố định mặc định của hệ thống" in res_fixed.json()["detail"]

            # 3. Đặt quá 3 khung giờ riêng -> bị chặn 400 Bad Request
            res_over = client.put(
                "/api/auth/reminder-time",
                json={"reminder_times": ["07:00", "12:00", "17:00", "22:00"]},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert res_over.status_code == 400
            assert "tối đa 3" in res_over.json()["detail"]

            # 4. Đặt giờ trùng lặp -> bị chặn 400 Bad Request
            res_dup = client.put(
                "/api/auth/reminder-time",
                json={"reminder_times": ["08:00", "08:00"]},
                headers={"Authorization": f"Bearer {token}"},
            )
            assert res_dup.status_code == 400

            # 5. Kiểm tra select_reminder_candidates khớp cả 3 khung giờ cố định hệ thống
            db.expire_all()
            for sys_slot in ("07:59", "12:29", "20:29"):
                cands_sys = select_reminder_candidates(db, sys_slot)
                assert any(c.id == u.id for c in cands_sys), f"Mọi user có subscription phải được chọn ở giờ cố định {sys_slot}"

            # 6. Kiểm tra select_reminder_candidates khớp cả 3 khung giờ riêng
            for slot in ("08:00", "15:00", "21:00"):
                cands = select_reminder_candidates(db, slot)
                assert any(c.id == u.id for c in cands), f"User phải được chọn ở khung giờ riêng {slot}"

            cands_miss = select_reminder_candidates(db, "09:15")
            assert not any(c.id == u.id for c in cands_miss)
        finally:
            db.query(PushSubscription).filter(PushSubscription.endpoint.like("%test-multi-%")).delete()
            db.query(User).filter(User.username == "multi_slot_user").delete()
            db.commit()
            db.close()


