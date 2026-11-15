import os
import sys
import json
import asyncio
import tempfile
import subprocess
from pathlib import Path
from unittest.mock import patch, MagicMock

import pytest
from sqlalchemy import create_engine, inspect, text, Column, Integer, String, Table, MetaData
from sqlalchemy.orm import sessionmaker

# Ensure backend directory is in python path
backend_dir = Path(__file__).resolve().parent.parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

import models
from database import Base, SessionLocal, engine


# ==============================================================================
# B36 TESTS: Bounded Payload Size Middleware
# ==============================================================================

class DummyASGIApp:
    def __init__(self):
        self.called = False
        self.received_body = b""
        self.received_scope = None

    async def __call__(self, scope, receive, send):
        self.called = True
        self.received_scope = scope
        if scope["type"] == "http":
            chunks = []
            while True:
                msg = await receive()
                if msg["type"] == "http.disconnect":
                    break
                if msg["type"] == "http.request":
                    chunks.append(msg.get("body", b""))
                    if not msg.get("more_body", False):
                        break
            self.received_body = b"".join(chunks)
            await send({
                "type": "http.response.start",
                "status": 200,
                "headers": [(b"content-type", b"application/json")],
            })
            await send({
                "type": "http.response.body",
                "body": b'{"status": "ok"}',
            })
        elif scope["type"] == "lifespan":
            msg = await receive()
            if msg["type"] == "lifespan.startup":
                await send({"type": "lifespan.startup.complete"})
            elif msg["type"] == "lifespan.shutdown":
                await send({"type": "lifespan.shutdown.complete"})


@pytest.mark.asyncio
async def test_b36_declared_oversized_payload_rejected_early():
    """B36: Rejects requests with Content-Length > 2MB early without invoking endpoint."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    oversized_len = 2 * 1024 * 1024 + 50
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", str(oversized_len).encode("ascii"))],
    }

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    async def receive():
        pytest.fail("receive() should not be called when Content-Length header is oversized")

    await middleware(scope, receive, send)

    assert not inner_app.called, "Endpoint must not be invoked on oversized Content-Length"
    assert len(sent_messages) == 2
    assert sent_messages[0]["type"] == "http.response.start"
    assert sent_messages[0]["status"] == 413
    assert b"2MB" in sent_messages[1]["body"]


@pytest.mark.asyncio
async def test_b36_one_chunk_under_limit_allowed():
    """B36: Allows single chunk under 2MB limit and delivers body to downstream."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    test_payload = b"small single chunk payload"
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", str(len(test_payload)).encode("ascii"))],
    }

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    async def receive():
        return {
            "type": "http.request",
            "body": test_payload,
            "more_body": False,
        }

    await middleware(scope, receive, send)

    assert inner_app.called, "Endpoint must be invoked for valid payload"
    assert inner_app.received_body == test_payload
    assert sent_messages[0]["status"] == 200


@pytest.mark.asyncio
async def test_b36_multi_chunk_no_content_length_under_limit_allowed():
    """B36: Replays chunked request without Content-Length header when total size is within limit."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"transfer-encoding", b"chunked")],
    }

    chunks = [b"chunk1_", b"chunk2_", b"chunk3"]
    chunk_iter = iter(chunks)

    async def receive():
        try:
            chunk = next(chunk_iter)
            is_last = chunk == chunks[-1]
            return {
                "type": "http.request",
                "body": chunk,
                "more_body": not is_last,
            }
        except StopIteration:
            return {"type": "http.disconnect"}

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    await middleware(scope, receive, send)

    assert inner_app.called
    assert inner_app.received_body == b"chunk1_chunk2_chunk3"
    assert sent_messages[0]["status"] == 200


@pytest.mark.asyncio
async def test_b36_multi_chunk_no_content_length_oversized_rejected():
    """B36: Rejects chunked body exceeding 2MB with 413 without invoking endpoint or buffering unboundedly."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"transfer-encoding", b"chunked")],
    }

    # Send chunks of 512KB. 5 chunks = 2.5MB > 2MB limit
    chunk_size = 512 * 1024
    chunk = b"x" * chunk_size
    sent_count = 0

    async def receive():
        nonlocal sent_count
        sent_count += 1
        return {
            "type": "http.request",
            "body": chunk,
            "more_body": True,
        }

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    await middleware(scope, receive, send)

    assert not inner_app.called, "Endpoint must NOT be invoked when chunked stream exceeds 2MB"
    assert sent_count <= 5, f"Middleware must stop reading once limit exceeded (sent_count={sent_count})"
    assert sent_messages[0]["status"] == 413
    assert b"2MB" in sent_messages[1]["body"]


@pytest.mark.asyncio
async def test_b36_misleading_smaller_header_oversized_rejected():
    """B36: Reject request claiming Content-Length: 10 but transmitting > 2MB in body."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", b"10")],
    }

    # Transmit 2.1MB
    oversized_data = b"A" * (2 * 1024 * 1024 + 100)

    async def receive():
        return {
            "type": "http.request",
            "body": oversized_data,
            "more_body": False,
        }

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    await middleware(scope, receive, send)

    assert not inner_app.called, "Endpoint must not be invoked on misleading oversized body"
    assert sent_messages[0]["status"] == 413
    assert b"2MB" in sent_messages[1]["body"]


@pytest.mark.asyncio
async def test_b36_exact_boundary_payload():
    """B36: Exactly 2*1024*1024 bytes is accepted, 2*1024*1024 + 1 bytes is rejected with 413."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    max_bytes = 2 * 1024 * 1024

    # 1. Exactly max_bytes -> Allowed
    app_exact = DummyASGIApp()
    mw_exact = PayloadSizeLimitMiddleware(app_exact, max_bytes=max_bytes)
    data_exact = b"E" * max_bytes

    scope_exact = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", str(max_bytes).encode("ascii"))],
    }
    sent_exact = []
    await mw_exact(
        scope_exact,
        lambda: asyncio.sleep(0, result={"type": "http.request", "body": data_exact, "more_body": False}),
        lambda m: asyncio.sleep(0, result=sent_exact.append(m)),
    )
    assert app_exact.called
    assert len(app_exact.received_body) == max_bytes
    assert sent_exact[0]["status"] == 200

    # 2. Exactly max_bytes + 1 -> Rejected 413
    app_plus1 = DummyASGIApp()
    mw_plus1 = PayloadSizeLimitMiddleware(app_plus1, max_bytes=max_bytes)
    data_plus1 = b"E" * (max_bytes + 1)

    scope_plus1 = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", str(max_bytes + 1).encode("ascii"))],
    }
    sent_plus1 = []
    await mw_plus1(
        scope_plus1,
        lambda: asyncio.sleep(0, result={"type": "http.request", "body": data_plus1, "more_body": False}),
        lambda m: asyncio.sleep(0, result=sent_plus1.append(m)),
    )
    assert not app_plus1.called
    assert sent_plus1[0]["status"] == 413


@pytest.mark.asyncio
async def test_b36_ordinary_json_consumption_via_fastapi():
    """B36: Standard FastAPI JSON route receives and parses payload smoothly."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    test_app = FastAPI()
    test_app.add_middleware(PayloadSizeLimitMiddleware, max_bytes=2 * 1024 * 1024)

    @test_app.post("/test-json")
    async def handle_json(payload: dict):
        return {"received": payload}

    client = TestClient(test_app)
    resp = client.post("/test-json", json={"key": "value", "items": [1, 2, 3]})
    assert resp.status_code == 200
    assert resp.json() == {"received": {"key": "value", "items": [1, 2, 3]}}


@pytest.mark.asyncio
async def test_b36_disconnect_handling_does_not_forward_partial_data():
    """B36: Premature disconnect during upload does not invoke endpoint with partial unsafe data."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"transfer-encoding", b"chunked")],
    }

    # Simulate client sending partial chunk then disconnecting
    messages = [
        {"type": "http.request", "body": b'{"partial":', "more_body": True},
        {"type": "http.disconnect"},
    ]
    msg_iter = iter(messages)

    async def receive():
        return next(msg_iter)

    sent_messages = []
    async def send(msg):
        sent_messages.append(msg)

    await middleware(scope, receive, send)

    assert not inner_app.called, "Endpoint must not see partial unsafe data on disconnect"
    assert len(sent_messages) == 0, "No duplicate or premature response should be sent to disconnected client"


@pytest.mark.asyncio
async def test_b36_non_http_scope_passed_through():
    """B36: Non-HTTP scopes (e.g. lifespan, websocket) pass through untouched."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    scope = {"type": "lifespan"}
    sent_messages = []

    async def receive():
        return {"type": "lifespan.startup"}

    async def send(msg):
        sent_messages.append(msg)

    await middleware(scope, receive, send)

    assert inner_app.called
    assert inner_app.received_scope["type"] == "lifespan"
    assert sent_messages == [{"type": "lifespan.startup.complete"}]


# ==============================================================================
# B43 TESTS: Observable Serialized Database Initialization
# ==============================================================================

def test_b43_importing_models_and_database_does_no_ddl():
    """B43: Importing backend.models or backend.database executes zero DDL."""
    with tempfile.TemporaryDirectory() as tmpdir:
        test_db_path = Path(tmpdir) / "no_ddl_test.db"
        assert not test_db_path.exists()

        code = (
            "import os, sys\n"
            f"sys.path.insert(0, {repr(str(backend_dir))})\n"
            f"os.environ['DATABASE_URL'] = 'sqlite:///{str(test_db_path)}'\n"
            "import database\n"
            "import models\n"
        )
        res = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
        assert res.returncode == 0, f"Import failed: {res.stderr}"

        # Ensure that no tables were created in the database file
        if test_db_path.exists():
            test_eng = create_engine(f"sqlite:///{test_db_path}")
            inspector = inspect(test_eng)
            tables = inspector.get_table_names()
            assert len(tables) == 0, f"Importing models/database must NOT create tables, found: {tables}"


def test_b43_initialize_database_creates_tables_and_adds_missing_columns():
    """B43: initialize_database creates baseline tables and migrates missing columns idempotently."""
    from database import initialize_database, apply_schema_migrations

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "test_init.db"
        eng = create_engine(f"sqlite:///{db_path}")

        # 1. Simulate existing legacy schema with missing columns
        with eng.begin() as conn:
            conn.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(50))"))

        inspector = inspect(eng)
        initial_cols = {c["name"] for c in inspector.get_columns("users")}
        assert "reminder_time" not in initial_cols
        assert "email" not in initial_cols

        # 2. Run explicit initializer
        initialize_database(target_engine=eng)

        inspector = inspect(eng)
        updated_cols = {c["name"] for c in inspector.get_columns("users")}
        assert "reminder_time" in updated_cols
        assert "email" in updated_cols
        assert "token_version" in updated_cols
        assert "google_sub" in updated_cols

        # Verify other model tables created
        tables = set(inspector.get_table_names())
        assert "study_sets" in tables
        assert "schema_migrations" in tables


def test_b43_second_startup_is_noop_idempotent():
    """B43: Running initialize_database a second time on an already-migrated database is an error-free no-op."""
    from database import initialize_database

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "test_noop.db"
        eng = create_engine(f"sqlite:///{db_path}")

        # First run
        initialize_database(target_engine=eng)

        # Insert user via model to ensure all schema constraints and defaults are met
        Session = sessionmaker(bind=eng)
        with Session() as s:
            s.add(models.User(username="test_user", full_name="Test User", role="user", is_approved=True))
            s.commit()

        # Second run
        initialize_database(target_engine=eng)

        # Verify user still exists and no corruption
        with eng.connect() as conn:
            row = conn.execute(text("SELECT username, is_approved FROM users WHERE username = 'test_user'")).fetchone()
            assert row is not None
            assert row[0] == "test_user"
            assert row[1] in (1, True)


def test_b43_migration_failure_visible_and_propagates():
    """B43: Required schema migration failures are logged and raised rather than swallowed."""
    from database import initialize_database

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "test_fail.db"
        eng = create_engine(f"sqlite:///{db_path}")

        # Patch apply_schema_migrations to raise an exception
        with patch("database.apply_schema_migrations", side_effect=RuntimeError("Critical DDL failure")):
            with pytest.raises(RuntimeError, match="Critical DDL failure"):
                initialize_database(target_engine=eng)


def test_b43_concurrent_initializer_serialized():
    """B43: Concurrent initializers across worker processes/threads are serialized cleanly."""
    from database import initialize_database
    import concurrent.futures

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "test_concurrent.db"
        eng = create_engine(f"sqlite:///{db_path}")

        errors = []

        def run_init():
            try:
                # Use a fresh engine per worker pointing to same file
                worker_eng = create_engine(f"sqlite:///{db_path}")
                initialize_database(target_engine=worker_eng)
            except Exception as e:
                errors.append(e)

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
            futures = [executor.submit(run_init) for _ in range(4)]
            concurrent.futures.wait(futures)

        assert len(errors) == 0, f"Concurrent initializers produced errors: {errors}"

        # Verify database is intact
        inspector = inspect(eng)
        tables = set(inspector.get_table_names())
        assert "users" in tables
        assert "study_sets" in tables


def test_real_main_app_lifespan_and_payload_limiter():
    """Verify backend.main:app boots through lifespan without error and has PayloadSizeLimitMiddleware active."""
    from main import app
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        resp = client.get("/api/health")
        assert resp.status_code == 200
        assert resp.json() == {"status": "healthy"}

        # Test over-limit POST
        oversized_data = b"x" * (2 * 1024 * 1024 + 50)
        resp_oversized = client.post("/api/auth/login", content=oversized_data, headers={"content-type": "application/json"})
        assert resp_oversized.status_code == 413
        assert "2MB" in resp_oversized.text


# ==============================================================================
# ISSUE 15 FOLLOW-UP REGRESSION TESTS (F1, F3, F4, F5, F6, F7)
# ==============================================================================

@pytest.mark.asyncio
async def test_f1_many_small_chunks_bounded_memory_and_fast_replay():
    """
    F1 / B36: Stream >100,000 tiny/empty chunks.
    Assert bounded buffered structure, fast completion (<1.5s), O(1) single synthetic replay,
    and correct data reconstruction without allocating unbounded ASGI message dicts.
    """
    import time
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    received_messages = []
    class RecordingASGIApp:
        async def __call__(self, scope, receive, send):
            while True:
                msg = await receive()
                received_messages.append(msg)
                if not msg.get("more_body", False):
                    break
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

    inner_app = RecordingASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=2 * 1024 * 1024)

    # 100,005 chunks: mostly empty b"" and 1-byte chunks, totaling 50,002 bytes (< 2MB)
    num_chunks = 100_005
    chunk_pattern = [b"a", b"", b"b", b""]
    expected_body = bytearray()

    def chunk_generator():
        for i in range(num_chunks):
            c = chunk_pattern[i % len(chunk_pattern)]
            expected_body.extend(c)
            is_last = (i == num_chunks - 1)
            yield {
                "type": "http.request",
                "body": c,
                "more_body": not is_last,
            }

    gen = chunk_generator()
    async def receive():
        return next(gen)

    sent = []
    async def send(msg):
        sent.append(msg)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/upload",
        "headers": [(b"transfer-encoding", b"chunked")],
    }

    t0 = time.perf_counter()
    await middleware(scope, receive, send)
    elapsed = time.perf_counter() - t0

    # 1. Must complete fast (< 1.5s in Python asyncio loop)
    assert elapsed < 1.5, f"100k chunk processing took too long: {elapsed:.3f}s"

    # 2. Downstream must receive exactly 1 synthetic http.request message (O(1) replay)
    assert len(received_messages) == 1, f"Expected 1 synthetic replay message, got {len(received_messages)}"
    assert received_messages[0]["type"] == "http.request"
    assert received_messages[0]["more_body"] is False
    assert received_messages[0]["body"] == bytes(expected_body)
    assert sent[0]["status"] == 200


@pytest.mark.asyncio
async def test_f4_send_413_includes_connection_close():
    """F4: 413 responses include 'Connection: close' to ensure connection termination on abandoned body."""
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    inner_app = DummyASGIApp()
    middleware = PayloadSizeLimitMiddleware(inner_app, max_bytes=100)

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/test",
        "headers": [(b"content-length", b"200")],
    }
    sent = []
    await middleware(scope, lambda: None, lambda m: asyncio.sleep(0, result=sent.append(m)))

    assert len(sent) == 2
    assert sent[0]["type"] == "http.response.start"
    assert sent[0]["status"] == 413
    headers_dict = dict(sent[0]["headers"])
    assert headers_dict.get(b"connection") == b"close"


@pytest.mark.asyncio
async def test_f3_limiter_outermost_disconnect_avoids_base_http_middleware_runtime_error():
    """
    F3: In real app middleware ordering, PayloadSizeLimitMiddleware is outermost.
    A premature client disconnect during body buffering terminates cleanly without
    calling BaseHTTPMiddleware and without raising RuntimeError('No response returned.').
    """
    from main import app
    from middleware.payload_limiter import PayloadSizeLimitMiddleware

    # Verify PayloadSizeLimitMiddleware is the outermost middleware class in app.user_middleware
    assert app.user_middleware[0].cls == PayloadSizeLimitMiddleware

    # Simulate client disconnect on the app's full middleware stack
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/auth/login",
        "headers": [(b"transfer-encoding", b"chunked")],
    }

    messages = [
        {"type": "http.request", "body": b'{"chunk": 1}', "more_body": True},
        {"type": "http.disconnect"},
    ]
    msg_iter = iter(messages)
    async def receive():
        return next(msg_iter)

    sent = []
    async def send(msg):
        sent.append(msg)

    # Executing the full app stack must NOT raise RuntimeError("No response returned.")
    await app(scope, receive, send)
    assert len(sent) == 0, "No response sent on client disconnect"


def test_f5_warm_audio_cache_initializes_database_on_fresh_db():
    """
    F5: warm_audio_cache.py command entry executes initialize_database() before queries,
    enabling it to run on a fresh database without 'no such table' errors and without paid calls.
    """
    with tempfile.TemporaryDirectory() as tmpdir:
        fresh_db = Path(tmpdir) / "fresh_audio_test.db"
        assert not fresh_db.exists()

        env = os.environ.copy()
        env["DATABASE_URL"] = f"sqlite:///{fresh_db}"
        env["NO_PROXY"] = "localhost,127.0.0.1"

        script_path = backend_dir / "tools" / "warm_audio_cache.py"

        # Run warm_audio_cache CLI
        res = subprocess.run(
            [sys.executable, str(script_path)],
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
        )

        assert res.returncode == 0, f"Script failed with output:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        assert "HOÀN TẤT PRE-CACHE ÂM THANH" in res.stdout or "Không có từ vựng nào cần nạp" in res.stdout

        # Verify tables were initialized in the database
        eng = create_engine(f"sqlite:///{fresh_db}")
        inspector = inspect(eng)
        tables = set(inspector.get_table_names())
        assert "study_sets" in tables
        assert "users" in tables
        assert "schema_migrations" in tables


def test_f6_ensure_composite_pk_raises_on_unexpected_shape():
    """
    F6: ensure_composite_pk must fail-fast with RuntimeError on unexpected PK shapes,
    preventing startup on incompatible schemas.
    """
    from database import ensure_composite_pk

    # Create a mock postgres engine
    mock_eng = MagicMock()
    mock_eng.url = MagicMock()
    mock_eng.url.__str__.return_value = "postgresql+psycopg2://user:pass@localhost/db"

    # 1. Test unexpected PK shape: ['user_id'] or ['id', 'title']
    mock_conn = MagicMock()
    mock_eng.begin.return_value.__enter__.return_value = mock_conn

    # Table exists check returns 1
    mock_conn.execute.return_value.scalar.return_value = 1
    # PK query returns unexpected column
    mock_conn.execute.return_value.fetchall.return_value = [("user_id",)]

    with pytest.raises(RuntimeError, match="khóa chính không hợp lệ"):
        ensure_composite_pk(target_engine=mock_eng)

    # 2. Test expected legacy single PK: ['id'] -> successfully executes ALTER TABLE
    mock_conn.reset_mock()
    mock_conn.execute.return_value.scalar.return_value = 1
    mock_conn.execute.return_value.fetchall.return_value = [("id",)]
    ensure_composite_pk(target_engine=mock_eng)
    executed_sqls = [str(call[0][0]) for call in mock_conn.execute.call_args_list]
    assert any("ADD PRIMARY KEY (id, user_id)" in s for s in executed_sqls)

    # 3. Test expected current composite PK: ['id', 'user_id'] -> no-op idempotent
    mock_conn.reset_mock()
    mock_conn.execute.return_value.scalar.return_value = 1
    mock_conn.execute.return_value.fetchall.return_value = [("id",), ("user_id",)]
    ensure_composite_pk(target_engine=mock_eng)
    executed_sqls = [str(call[0][0]) for call in mock_conn.execute.call_args_list]
    assert not any("ADD PRIMARY KEY" in s for s in executed_sqls)


def test_f7_sqlite_lock_timeout_diagnostics():
    """
    F7: SQLite file lock deadline loop raises TimeoutError after timeout_seconds,
    providing actionable diagnostics rather than hanging forever.
    """
    import time
    from database import schema_initialization_lock

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "lock_timeout_test.db"
        eng = create_engine(f"sqlite:///{db_path}")

        # Simulate another worker holding the lock file
        lock_file_path = f"{db_path}.lock"
        holder_fd = open(lock_file_path, "a")
        import fcntl
        fcntl.flock(holder_fd.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

        try:
            # Attempt to acquire lock with short timeout (0.2s)
            t0 = time.time()
            with pytest.raises(TimeoutError, match="Không thể lấy SQLite file lock"):
                with schema_initialization_lock(eng, timeout_seconds=0.2):
                    pass
            elapsed = time.time() - t0
            assert 0.15 <= elapsed <= 1.0, f"Lock acquisition should timeout around 0.2s, took {elapsed:.2f}s"
        finally:
            fcntl.flock(holder_fd.fileno(), fcntl.LOCK_UN)
            holder_fd.close()


def test_f7_postgresql_lock_sets_timeout():
    """
    F7: PostgreSQL advisory lock sets lock_timeout and statement_timeout before acquiring lock.
    """
    from database import schema_initialization_lock

    mock_eng = MagicMock()
    mock_eng.dialect.name = "postgresql"
    mock_conn = MagicMock()
    mock_eng.connect.return_value.execution_options.return_value = mock_conn

    with schema_initialization_lock(mock_eng, timeout_seconds=15.0):
        pass

    executed_sqls = [str(call[0][0]) for call in mock_conn.execute.call_args_list]
    assert any("SET lock_timeout = '15000ms'" in s for s in executed_sqls)
    assert any("SET statement_timeout = '30000ms'" in s for s in executed_sqls)
    assert any("SELECT pg_advisory_lock" in s for s in executed_sqls)
    assert any("SELECT pg_advisory_unlock" in s for s in executed_sqls)
