import importlib

import pytest

import database


def test_production_without_database_url_fails_fast(monkeypatch):
    """Render (RENDER=true) mà thiếu DATABASE_URL -> app phải từ chối khởi động."""
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.setenv("RENDER", "true")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        database.ensure_durable_storage()


def test_production_with_database_url_allowed(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", False)
    monkeypatch.setenv("RENDER", "true")
    database.ensure_durable_storage()  # không raise


def test_production_via_environment_var_also_enforced(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.setenv("ENVIRONMENT", "production")
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        database.ensure_durable_storage()


def test_local_dev_sqlite_still_allowed(monkeypatch):
    monkeypatch.setattr(database, "USING_SQLITE_FALLBACK", True)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    database.ensure_durable_storage()  # dev local chạy SQLite bình thường


def test_sqlite_database_url_on_production_fails_fast(monkeypatch):
    """DATABASE_URL trỏ sqlite scheme trên production cũng phải fail-fast (không lọt guard)."""
    # Snapshot module state TRƯỚC reload — reload với env khác sẽ rebind engine/SessionLocal/Base
    # sang DB sai, phá các test khác (mỗi test module set DATABASE_URL tempfile lúc collection).
    saved = {
        attr: getattr(database, attr)
        for attr in ("DATABASE_URL", "USING_SQLITE_FALLBACK", "engine", "SessionLocal", "Base")
    }
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("DATABASE_URL", "sqlite:///tmp/x.db")
    importlib.reload(database)  # refresh flag như lúc import-time với env mới
    try:
        with pytest.raises(RuntimeError, match="DATABASE_URL"):
            database.ensure_durable_storage()
        assert database.USING_SQLITE_FALLBACK is True
    finally:
        for attr, value in saved.items():
            setattr(database, attr, value)
