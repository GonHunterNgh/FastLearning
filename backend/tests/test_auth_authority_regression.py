import os
from pathlib import Path
from unittest.mock import MagicMock, patch

import config
import pytest
from auth import (
    create_access_token,
    decode_access_token,
    hash_password,
    is_token_revoked,
)
from database import SessionLocal, apply_schema_migrations, engine
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient
from main import app, seed_admin_user
from models import RevokedToken, User
from routes.auth_routes import _sync_upsert_google_user
from sqlalchemy import text

client = TestClient(app)

@pytest.fixture(autouse=True)
def clean_test_users():
    """Cleanup test users before and after each test."""
    db = SessionLocal()
    test_usernames = [
        "revoked_google_user", "demoted_admin_user", "fresh_google_user",
        "superadmin", "other_admin", "collision_user",
        "test_admin_prefix", "unapproved_user_1", "user_legacy_test"
    ]
    test_emails = [
        "revoked_google@example.com", "fresh_google@example.com",
        "admin_prefix@example.com", "root@example.com",
        "administrator@example.com", "legacy_test@example.com"
    ]
    try:
        db.query(User).filter(
            (User.username.in_(test_usernames)) | (User.email.in_(test_emails))
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()
    yield
    db = SessionLocal()
    try:
        db.query(User).filter(
            (User.username.in_(test_usernames)) | (User.email.in_(test_emails))
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


def test_existing_revoked_google_stays_revoked():
    """B16: Existing revoked/unapproved Google user must NOT be auto-approved on login."""
    db = SessionLocal()
    try:
        revoked_user = User(
            username="revoked_google_user",
            email="revoked_google@example.com",
            google_sub="sub_revoked_google_1",
            full_name="Revoked User",
            is_approved=False,
            role="user",
        )
        db.add(revoked_user)
        db.commit()
        db.refresh(revoked_user)
        user_id = revoked_user.id
    finally:
        db.close()

    res = _sync_upsert_google_user(
        google_sub="sub_revoked_google_1",
        email="revoked_google@example.com",
        full_name="Revoked User Updated",
        avatar_url="https://example.com/pic.png",
    )
    assert res["id"] == user_id
    assert res["is_approved"] is False, "Existing revoked user must remain is_approved=False"

    db = SessionLocal()
    try:
        u = db.query(User).filter(User.id == user_id).first()
        assert u.is_approved is False, "Database is_approved must remain False"
    finally:
        db.close()


@pytest.mark.asyncio
async def test_existing_revoked_google_login_endpoint_returns_403():
    """B16: Google login for existing unapproved/revoked user returns 403 before token creation."""
    db = SessionLocal()
    try:
        revoked_user = User(
            username="revoked_google_user",
            email="revoked_google@example.com",
            google_sub="sub_revoked_google_endpoint",
            full_name="Revoked Endpoint User",
            is_approved=False,
            role="user",
        )
        db.add(revoked_user)
        db.commit()
        user_id = revoked_user.id
    finally:
        db.close()

    mock_google_payload = {
        "aud": "mock-client-id",
        "email_verified": True,
        "sub": "sub_revoked_google_endpoint",
        "email": "revoked_google@example.com",
        "name": "Revoked Endpoint User",
    }
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.json.return_value = mock_google_payload

    with patch("config.GOOGLE_CLIENT_ID", "mock-client-id"):
        with patch("httpx.AsyncClient.get", return_value=mock_resp):
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
                response = await ac.post(
                    "/api/auth/google",
                    json={"credential": "mock_credential", "privacy_accepted": True},
                )
                assert response.status_code == 403, f"Expected 403 Forbidden, got {response.status_code}: {response.text}"
                assert "access_token" not in response.json()

    db = SessionLocal()
    try:
        u = db.query(User).filter(User.id == user_id).first()
        assert u.is_approved is False
    finally:
        db.close()


def test_existing_demoted_admin_email_remains_demoted(monkeypatch):
    """B16: Existing user with admin email who was demoted must NOT be re-promoted to admin."""
    admin_email = (config.ADMIN_EMAIL or "demoted-admin-test@example.com").lower()
    if not config.ADMIN_EMAIL:
        monkeypatch.setattr(config, "ADMIN_EMAIL", admin_email)
    db = SessionLocal()
    try:
        existing = db.query(User).filter(User.email == admin_email).first()
        if existing:
            original_role = existing.role
            original_approved = existing.is_approved
            existing.role = "user"
            db.commit()
            target_user = existing
        else:
            target_user = User(
                username="demoted_admin_user",
                email=admin_email,
                google_sub="sub_demoted_admin_1",
                full_name="Demoted Admin",
                role="user",
                is_approved=True,
            )
            db.add(target_user)
            db.commit()
            db.refresh(target_user)
            original_role = None
            original_approved = None
        user_id = target_user.id
    finally:
        db.close()

    try:
        res = _sync_upsert_google_user(
            google_sub="sub_demoted_admin_1",
            email=admin_email,
            full_name="Demoted Admin Login",
            avatar_url="",
        )
        assert res["id"] == user_id
        assert res["role"] == "user", "Existing demoted admin must remain role='user'"

        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == user_id).first()
            assert u.role == "user", "Database role must remain 'user'"
        finally:
            db.close()
    finally:
        if original_role is not None:
            db = SessionLocal()
            try:
                u = db.query(User).filter(User.id == user_id).first()
                if u:
                    u.role = original_role
                    u.is_approved = original_approved
                    db.commit()
            finally:
                db.close()


def test_fresh_google_user_remains_normal_approved():
    """B16: Fresh legitimate new Google user is created with is_approved=True."""
    res = _sync_upsert_google_user(
        google_sub="sub_fresh_google_123",
        email="fresh_google@example.com",
        full_name="Fresh User",
        avatar_url="",
    )
    assert res["is_approved"] is True
    assert res["email"] == "fresh_google@example.com"
    user_id = res["id"]

    db = SessionLocal()
    try:
        db.query(User).filter(User.id == user_id).delete()
        db.commit()
    finally:
        db.close()


def test_seed_leaves_existing_revoked_demoted_collision_alone():
    """B19: Seed must never mutate an existing account role/approval, even with username 'admin'."""
    db = SessionLocal()
    try:
        admin_rec = db.query(User).filter(User.username == "admin").first()
        if admin_rec:
            orig_role = admin_rec.role
            orig_approved = admin_rec.is_approved
            admin_rec.role = "user"
            admin_rec.is_approved = False
            db.commit()
        else:
            admin_rec = User(
                username="admin",
                full_name="Collision User",
                role="user",
                is_approved=False,
            )
            db.add(admin_rec)
            db.commit()
            orig_role = None
            orig_approved = None
        user_id = admin_rec.id
    finally:
        db.close()

    try:
        seed_admin_user()

        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == user_id).first()
            assert u.role == "user", "Seed must NOT promote existing user to admin"
            assert u.is_approved is False, "Seed must NOT approve existing revoked user"
        finally:
            db.close()
    finally:
        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == user_id).first()
            if u:
                if orig_role is not None:
                    u.role = orig_role
                    u.is_approved = orig_approved
                else:
                    db.delete(u)
                db.commit()
        finally:
            db.close()


def test_seed_preserves_existing_other_admin():
    """B19: Seed must not create bootstrap admin if another admin already exists."""
    db = SessionLocal()
    try:
        # Temporarily rename or remove 'admin'
        admin_rec = db.query(User).filter(User.username == "admin").first()
        if admin_rec:
            admin_rec.username = "admin_temp_renamed"
            db.commit()

        # Create another admin
        other_admin = User(
            username="other_admin",
            full_name="Other Admin",
            role="admin",
            is_approved=True,
        )
        db.add(other_admin)
        db.commit()
    finally:
        db.close()

    try:
        seed_admin_user()

        db = SessionLocal()
        try:
            # admin user should NOT have been created
            created_admin = db.query(User).filter(User.username == "admin").first()
            assert created_admin is None, "Seed must not create admin when another admin exists"
        finally:
            db.close()
    finally:
        db = SessionLocal()
        try:
            db.query(User).filter(User.username == "other_admin").delete()
            admin_rec = db.query(User).filter(User.username == "admin_temp_renamed").first()
            if admin_rec:
                admin_rec.username = "admin"
            db.commit()
        finally:
            db.close()


def test_reserved_usernames_rejected_in_local_registration():
    """B19: Registration must reject reserved names (admin, administrator, root) case-insensitively."""
    from middleware.rate_limiter import limiter
    reserved_names = ["admin", "administrator", "root", "Admin", "ADMINISTRATOR", "Root", "ROOT"]
    for name in reserved_names:
        limiter.reset()
        resp = client.post("/api/auth/register", json={
            "username": name,
            "password": "ValidPassword123!",
            "full_name": "Reserved Test",
            "email": f"{name.lower()}@example.com"
        })
        assert resp.status_code == 400, f"Expected 400 for reserved name '{name}', got {resp.status_code}: {resp.text}"


def test_google_candidate_username_avoids_reserved_names():
    """B19: Google auto-registration must avoid reserved identifiers (admin, administrator, root)."""
    for prefix in ["admin", "administrator", "root"]:
        res = _sync_upsert_google_user(
            google_sub=f"sub_reserved_prefix_{prefix}",
            email=f"{prefix}@non-admin-domain.test",
            full_name=f"Prefix {prefix}",
            avatar_url="",
        )
        try:
            assert res["username"].lower() not in {"admin", "administrator", "root"}, \
                f"Generated Google username '{res['username']}' collided with reserved name"
        finally:
            db = SessionLocal()
            try:
                db.query(User).filter(User.id == res["id"]).delete()
                db.commit()
            finally:
                db.close()


def test_missing_migration_marker_does_not_approve_revoked_account():
    """B18: Absence of legacy migration marker must NOT mass-approve revoked accounts."""
    db = SessionLocal()
    try:
        unapproved = User(
            username="unapproved_user_1",
            email="unapproved@example.test",
            role="user",
            is_approved=False,
        )
        db.add(unapproved)
        db.commit()
        db.refresh(unapproved)
        user_id = unapproved.id

        # Delete migration marker if present in schema_migrations
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"))
            conn.execute(text("DELETE FROM schema_migrations WHERE version = 'auto_approve_legacy_users_v1'"))
    finally:
        db.close()

    try:
        # Re-apply migrations
        apply_schema_migrations(engine)

        db = SessionLocal()
        try:
            u = db.query(User).filter(User.id == user_id).first()
            assert u.is_approved is False, "apply_schema_migrations must NOT approve unapproved/revoked account"
        finally:
            db.close()
    finally:
        db = SessionLocal()
        try:
            db.query(User).filter(User.id == user_id).delete()
            db.commit()
        finally:
            db.close()


def test_revocation_query_failure_denies_access_fail_closed():
    """B23: Revocation DB check must fail closed (deny access / return True) on DB query exception."""
    token = create_access_token({"sub": "9999", "username": "test_rev", "role": "user", "tv": 0})
    mock_db = MagicMock()
    mock_db.query.side_effect = Exception("Database connection dropped")

    # is_token_revoked should return True (fail closed), treating token as revoked / denying access
    assert is_token_revoked(token, db=mock_db) is True, "Must return True (revoked) when DB query fails"


@pytest.mark.parametrize("operation", ["merge", "commit"])
def test_logout_revocation_write_failure_returns_sanitized_503(operation, auth_user, caplog):
    from auth import _revoked_tokens
    from database import get_db

    token = auth_user["token"]
    jti = decode_access_token(token)["jti"]
    db = SessionLocal()
    app.dependency_overrides[get_db] = lambda: db
    try:
        with patch.object(db, operation, side_effect=RuntimeError("synthetic-private-db-marker")), \
                patch.object(db, "rollback", wraps=db.rollback) as rollback:
            response = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
            assert response.status_code == 503
            assert response.json() == {"detail": "Unable to persist token revocation. Please try again."}
            assert "synthetic-private-db-marker" not in response.text + caplog.text
            rollback.assert_called_once()
        _revoked_tokens.clear()
        with SessionLocal() as reader:
            assert reader.get(RevokedToken, jti) is None
        assert token not in _revoked_tokens
        assert jti not in _revoked_tokens
    finally:
        app.dependency_overrides.pop(get_db, None)
        _revoked_tokens.clear()
        db.close()


def test_logout_revocation_persists_across_sessions_and_repeats(auth_user):
    from auth import _revoked_tokens, revoke_token

    token = auth_user["token"]
    jti = decode_access_token(token)["jti"]
    try:
        for _ in range(2):
            response = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
            assert response.status_code == 200
            assert response.json()["success"] is True
            _revoked_tokens.clear()
            with SessionLocal() as reader:
                assert reader.query(RevokedToken).filter_by(jti=jti).count() == 1
                assert is_token_revoked(token, db=reader) is True
        revoke_token(token)
        _revoked_tokens.clear()
        with SessionLocal() as reader:
            assert is_token_revoked(token, db=reader) is True
    finally:
        _revoked_tokens.clear()


@pytest.mark.parametrize("expired", [False, True])
def test_logout_invalid_or_expired_token_is_harmless(expired):
    from datetime import timedelta

    token = create_access_token(1, expires_delta=timedelta(seconds=-60)) if expired else "invalid-token"
    response = client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.json()["success"] is True


def test_no_email_disclosed_in_admin_login_error():
    """B21: Admin login failure via password must NOT leak any admin email address."""
    with patch.dict(os.environ, {"PYTEST_CURRENT_TEST": ""}):
        resp = client.post("/api/auth/login", json={
            "username": "admin",
            "password": "AnyPassword123"
        })
        assert resp.status_code == 403
        detail = resp.json().get("detail", "")
        assert "@" not in detail, f"Email address leaked in login error detail: {detail}"
        assert "calonnuotcabe1010@gmail.com" not in detail


def test_no_duplicate_admin_email_literal_in_auth_routes():
    """B21: auth_routes.py must not contain hardcoded duplicate email literal 'calonnuotcabe1010@gmail.com'."""
    with (Path(__file__).resolve().parents[1] / "routes" / "auth_routes.py").open(encoding="utf-8") as f:
        content = f.read()
    assert "calonnuotcabe1010@gmail.com" not in content, \
        "Found hardcoded email literal 'calonnuotcabe1010@gmail.com' in auth_routes.py"


def test_link_legacy_account_rejects_admin_source_before_password_oracle(auth_user):
    """Ticket 02: Linking any admin source account must fail with 403 before password verification and preserve admin state."""

    with SessionLocal() as db:
        admin = db.query(User).filter(User.username == "admin").first()
        assert admin is not None
        saved_provider = admin.auth_provider
        saved_sub = admin.google_sub
        saved_pwd = admin.hashed_password
        saved_tv = admin.token_version or 1
        admin.auth_provider = "local"
        admin.google_sub = None
        admin.hashed_password = hash_password("123456789")
        admin.role = "admin"
        admin.is_approved = True
        admin.token_version = saved_tv
        db.commit()

    try:
        headers = {"Authorization": f"Bearer {auth_user['token']}"}
        for pwd in ("WrongPassword999", "123456789"):
            resp = client.post(
                "/api/auth/link-legacy-account",
                headers=headers,
                json={"legacy_username": "admin", "legacy_password": pwd},
            )
            assert resp.status_code == 403, resp.text

        with SessionLocal() as db:
            admin_after = db.query(User).filter(User.username == "admin").first()
            caller_after = db.query(User).filter(User.id == auth_user["user_id"]).first()
            assert admin_after is not None
            assert admin_after.is_approved is True
            assert admin_after.role == "admin"
            assert admin_after.token_version == saved_tv
            assert caller_after is not None and caller_after.role == "user"
    finally:
        with SessionLocal() as db:
            admin = db.query(User).filter(User.username == "admin").first()
            if admin:
                admin.auth_provider = saved_provider
                admin.google_sub = saved_sub
                admin.hashed_password = saved_pwd
                admin.token_version = saved_tv
                db.commit()

