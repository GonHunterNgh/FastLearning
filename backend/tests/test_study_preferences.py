from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from threading import Barrier

import models
import pytest
from auth import create_access_token
from database import SessionLocal
from fastapi.testclient import TestClient
from main import app

URL = "/api/study/preferences"


@pytest.fixture
def accounts():
    with SessionLocal() as db:
        users = [models.User(username=f"study_preference_{i}", is_approved=True)
                 for i in range(2)]
        db.add_all(users)
        db.commit()
        result = [(user.id, {"Authorization": "Bearer " + create_access_token(
            {"sub": str(user.id), "username": user.username})}) for user in users]
    yield result
    with SessionLocal() as db:
        for user_id, _ in result:
            user = db.get(models.User, user_id)
            if user:
                db.delete(user)
        db.commit()


@pytest.mark.parametrize("method", ["get", "put"])
def test_requires_authentication(method):
    with closing(TestClient(app)) as client:
        kwargs = {"json": {"dailyNewLimit": 20}} if method == "put" else {}
        assert getattr(client, method)(URL, **kwargs).status_code == 401


def test_default_does_not_create_row(accounts):
    user_id, headers = accounts[0]
    with closing(TestClient(app)) as client:
        response = client.get(URL, headers=headers)
    assert response.status_code == 200
    assert response.json() == {
        "dailyNewLimit": 20,
        "learningGoal": None,
        "currentLevel": None,
        "targetLevel": None,
        "onboardingGuideVersion": 0,
    }
    with SessionLocal() as db:
        assert db.get(models.StudyPreference, user_id) is None


@pytest.mark.parametrize("limit", [0, 37, 200])
def test_save_reload_idempotence_and_account_isolation(accounts, limit):
    user_id, headers = accounts[0]
    other_id, other_headers = accounts[1]
    with closing(TestClient(app)) as client:
        for _ in range(2):
            response = client.put(URL, headers=headers, json={
                "dailyNewLimit": limit, "user_id": other_id})
            assert response.status_code == 200
            assert response.json()["dailyNewLimit"] == limit
    with closing(TestClient(app)) as another_device:
        assert another_device.get(URL, headers=headers).json()["dailyNewLimit"] == limit
        assert another_device.get(URL, headers=other_headers).json()["dailyNewLimit"] == 20
    with SessionLocal() as db:
        assert db.get(models.StudyPreference, user_id).daily_new_limit == limit
        assert db.get(models.StudyPreference, other_id) is None
        assert db.query(models.StudyPreference).filter_by(user_id=user_id).count() == 1


@pytest.mark.parametrize("value", [-1, 201, 1.5, 20.0, "20", True, False, None])
def test_rejects_invalid_limits(accounts, value):
    user_id, headers = accounts[0]
    with closing(TestClient(app)) as client:
        assert client.put(URL, headers=headers, json={"dailyNewLimit": value}).status_code == 422
    with SessionLocal() as db:
        assert db.get(models.StudyPreference, user_id) is None


def test_requires_limit(accounts):
    with closing(TestClient(app)) as client:
        assert client.put(URL, headers=accounts[0][1], json={}).status_code == 422


def test_unapproved_account_rejected(accounts):
    user_id, headers = accounts[0]
    with SessionLocal() as db:
        db.get(models.User, user_id).is_approved = False
        db.commit()
    with closing(TestClient(app)) as client:
        assert client.get(URL, headers=headers).status_code in (401, 403)
        assert client.put(URL, headers=headers, json={"dailyNewLimit": 20}).status_code in (401, 403)


def test_concurrent_first_puts(accounts):
    user_id, headers = accounts[0]
    barrier = Barrier(2)

    def save(limit):
        # Separate clients/sessions contend on the existing isolated SQLite DB.
        client = TestClient(app)
        try:
            barrier.wait(timeout=10)
            return client.put(URL, headers=headers, json={"dailyNewLimit": limit})
        finally:
            client.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(save, [31, 42]))
    assert [response.status_code for response in responses] == [200, 200]
    with SessionLocal() as db:
        rows = db.query(models.StudyPreference).filter_by(user_id=user_id).all()
        assert len(rows) == 1
        assert rows[0].daily_new_limit in (31, 42)


def test_orm_user_delete_cascades(accounts):
    user_id, headers = accounts[0]
    with closing(TestClient(app)) as client:
        assert client.put(URL, headers=headers, json={"dailyNewLimit": 25}).status_code == 200
    with SessionLocal() as db:
        db.delete(db.get(models.User, user_id))
        db.commit()
    with SessionLocal() as db:
        assert db.get(models.StudyPreference, user_id) is None


def test_learning_profile_sync_preserves_daily_limit_and_validates_goal(accounts):
    user_id, headers = accounts[0]
    with closing(TestClient(app)) as client:
        assert client.put(URL, headers=headers, json={"dailyNewLimit": 35}).status_code == 200
        res = client.put(
            URL,
            headers=headers,
            json={
                "learningGoal": "ielts",
                "currentLevel": "ielts_4_5",
                "targetLevel": "ielts_7_0",
                "onboardingGuideVersion": 2,
            },
        )
        assert res.status_code == 200
        assert res.json() == {
            "dailyNewLimit": 35,
            "learningGoal": "ielts",
            "currentLevel": "ielts_4_5",
            "targetLevel": "ielts_7_0",
            "onboardingGuideVersion": 2,
        }
        # Updating dailyNewLimit must not clobber learning profile
        res2 = client.put(URL, headers=headers, json={"dailyNewLimit": 40})
        assert res2.status_code == 200
        assert res2.json()["learningGoal"] == "ielts"
        assert res2.json()["onboardingGuideVersion"] == 2
        # Invalid learningGoal rejected
        bad = client.put(URL, headers=headers, json={"learningGoal": "invalid_goal"})
        assert bad.status_code == 422
        # Mismatched level for goal rejected
        bad_lvl = client.put(URL, headers=headers, json={"learningGoal": "ielts", "currentLevel": "toeic_450"})
        assert bad_lvl.status_code == 422
        bad_tgt = client.put(URL, headers=headers, json={"learningGoal": "ielts", "targetLevel": "toeic_900"})
        assert bad_tgt.status_code == 422
        # Out-of-range onboardingGuideVersion rejected
        bad_ver = client.put(URL, headers=headers, json={"onboardingGuideVersion": 100})
        assert bad_ver.status_code == 422
        # Monotonic: cannot downgrade onboardingGuideVersion from 2 to 0
        downgrade = client.put(URL, headers=headers, json={"onboardingGuideVersion": 0})
        assert downgrade.status_code == 200
        assert downgrade.json()["onboardingGuideVersion"] == 2
        # Changing learningGoal alone resets stale levels from the previous goal
        switched = client.put(URL, headers=headers, json={"learningGoal": "toeic"})
        assert switched.status_code == 200
        assert switched.json()["learningGoal"] == "toeic"
        assert switched.json()["currentLevel"] is None
        assert switched.json()["targetLevel"] is None
        # Clearing learningGoal clears levels while preserving dailyNewLimit and onboardingGuideVersion
        cleared = client.put(URL, headers=headers, json={"learningGoal": None})
        assert cleared.status_code == 200
        assert cleared.json() == {
            "dailyNewLimit": 40,
            "learningGoal": None,
            "currentLevel": None,
            "targetLevel": None,
            "onboardingGuideVersion": 2,
        }
    with SessionLocal() as db:
        pref = db.get(models.StudyPreference, user_id)
        assert pref.daily_new_limit == 40
        assert pref.learning_goal is None
        assert pref.current_level is None
        assert pref.target_level is None
        assert pref.onboarding_guide_version == 2
