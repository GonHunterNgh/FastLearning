import logging
import os
import threading
import time
from contextlib import contextmanager

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

try:
    import fcntl
except ImportError:
    fcntl = None

logger = logging.getLogger("db_migration")
_IN_MEMORY_SQLITE_LOCK = threading.Lock()
QUIZFAST_MIGRATION_LOCK_ID = 0x5155495A46415354  # 5860714782061057364 (ASCII 'QUIZFAST')

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()
# True nếu KHÔNG có DATABASE_URL env hoặc URL trỏ sqlite scheme -> dùng SQLite local (ephemeral trên Render)
USING_SQLITE_FALLBACK = not DATABASE_URL or DATABASE_URL.startswith("sqlite")

if DATABASE_URL and not DATABASE_URL.startswith("sqlite"):
    # Fix postgres:// or postgresql:// -> postgresql+psycopg2:// for SQLAlchemy with psycopg2 driver
    if DATABASE_URL.startswith("postgres://"):
        DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg2://", 1)
    elif DATABASE_URL.startswith("postgresql://") and not DATABASE_URL.startswith("postgresql+"):
        DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg2://", 1)
    pool_size = int(os.getenv("DB_POOL_SIZE", "20"))
    max_overflow = int(os.getenv("DB_MAX_OVERFLOW", "30"))
    engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=30,
    )
else:
    # Local fallback to SQLite or custom SQLite DATABASE_URL (for tests)
    if not DATABASE_URL:
        base_dir = os.path.dirname(os.path.abspath(__file__))
        data_dir = os.path.join(base_dir, "data")
        os.makedirs(data_dir, exist_ok=True)
        sqlite_path = os.path.join(data_dir, "quizfast.db")
        DATABASE_URL = f"sqlite:///{sqlite_path}"
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=15000")
        cursor.execute("PRAGMA cache_size=-32000")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA mmap_size=268435456")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_durable_storage() -> None:
    """
    Fail-fast cho môi trường production: Render Free có disk ephemeral,
    SQLite trên đó sẽ bị xóa sạch mỗi redeploy -> bắt buộc phải có DATABASE_URL.
    """
    is_production = bool(os.getenv("RENDER")) or os.getenv("ENVIRONMENT") == "production"
    if USING_SQLITE_FALLBACK and is_production:
        raise RuntimeError(
            "DATABASE_URL chưa được cấu hình trên môi trường production. "
            "Disk trên Render Free là ephemeral (xóa sạch mỗi redeploy) — SQLite sẽ mất toàn bộ dữ liệu người dùng. "
            "Hãy đặt biến môi trường DATABASE_URL (Supabase PostgreSQL — xem docs/DEPLOYMENT_GUIDE.md) rồi khởi động lại."
        )


DEFAULT_LOCK_TIMEOUT_SECONDS = 30.0


@contextmanager
def schema_initialization_lock(eng, timeout_seconds: float = DEFAULT_LOCK_TIMEOUT_SECONDS):
    """
    Context manager to serialize schema initialization across worker processes (B43).
    - PostgreSQL: Holds a session-level advisory lock on a dedicated connection for the entire block,
      with bounded lock_timeout / statement_timeout diagnostics.
    - SQLite (file): Uses fcntl.flock with LOCK_NB deadline loop (<=30s) on a lock file derived from
      the database path (no lock deletion).
    - SQLite (in-memory): Uses process-level lock with timeout sufficient for tests.
    Guarantees all locks are released on completion or failure.
    """
    dialect_name = eng.dialect.name
    if dialect_name == "postgresql":
        conn = eng.connect().execution_options(isolation_level="AUTOCOMMIT")
        logger.info("Đang lấy PostgreSQL advisory lock (%s)...", QUIZFAST_MIGRATION_LOCK_ID)
        try:
            timeout_ms = max(1000, int(timeout_seconds * 1000))
            conn.execute(text(f"SET lock_timeout = '{timeout_ms}ms'"))
            conn.execute(text(f"SET statement_timeout = '{timeout_ms * 2}ms'"))
            conn.execute(text("SELECT pg_advisory_lock(:id)"), {"id": QUIZFAST_MIGRATION_LOCK_ID})
            logger.info("Đã lấy PostgreSQL advisory lock thành công.")
            yield
        except Exception as e:
            logger.error("Lỗi lấy PostgreSQL advisory lock (%s) trong %ss: %s", QUIZFAST_MIGRATION_LOCK_ID, timeout_seconds, e)
            raise
        finally:
            try:
                conn.execute(text("SELECT pg_advisory_unlock(:id)"), {"id": QUIZFAST_MIGRATION_LOCK_ID})
                logger.info("Đã giải phóng PostgreSQL advisory lock.")
            except Exception as e:
                logger.warning("Lỗi giải phóng PostgreSQL advisory lock: %s", e)
            finally:
                conn.close()
    elif dialect_name == "sqlite":
        db_path = getattr(eng.url, "database", None)
        if not db_path or db_path == ":memory:" or ":memory:" in str(eng.url):
            acquired = _IN_MEMORY_SQLITE_LOCK.acquire(timeout=timeout_seconds)
            if not acquired:
                raise TimeoutError(f"Không thể lấy in-memory SQLite lock sau {timeout_seconds}s.")
            try:
                yield
            finally:
                _IN_MEMORY_SQLITE_LOCK.release()
        else:
            lock_path = f"{db_path}.lock"
            os.makedirs(os.path.dirname(os.path.abspath(lock_path)), exist_ok=True)
            lock_file = open(lock_path, "a")
            acquired = False
            try:
                if fcntl:
                    deadline = time.time() + timeout_seconds
                    while time.time() < deadline:
                        try:
                            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                            acquired = True
                            break
                        except (BlockingIOError, OSError):
                            time.sleep(0.05)
                    if not acquired:
                        raise TimeoutError(
                            f"Không thể lấy SQLite file lock ({lock_path}) sau {timeout_seconds}s. "
                            "Có tiến trình khác đang thực hiện khởi tạo database hoặc file lock bị kẹt."
                        )
                else:
                    logger.warning(
                        "CẢNH BÁO BẢO MẬT: Module fcntl không khả dụng trên môi trường này. "
                        "Bỏ qua SQLite file lock — không đảm bảo serialize đa tiến trình!"
                    )
                yield
            finally:
                try:
                    if fcntl and acquired:
                        fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
                except Exception:
                    pass
                finally:
                    lock_file.close()
                    # CRITICAL: Do NOT unlink lock_path to prevent file lock race conditions
    else:
        yield


def ensure_composite_pk(target_engine=None) -> None:
    """
    Migration idempotent chạy mỗi lần boot (Postgres only): chuyển PK đơn (id)
    của study_sets/folders sang PK kép (id, user_id) cho khớp models.py.
    Nếu bảng có PK không khớp hình dạng kỳ vọng (khác ['id'] hoặc ['id', 'user_id']),
    hệ thống sẽ raise RuntimeError để dừng startup thay vì chạy trên schema không tương thích.
    """
    eng = target_engine or engine
    url_str = str(eng.url)
    if not url_str.startswith("postgresql"):
        return

    logger = logging.getLogger("db_migration")
    try:
        with eng.begin() as conn:
            for table in ("study_sets", "folders"):
                # Kiểm tra bảng có tồn tại không trong information_schema (nếu bảng chưa được tạo, bỏ qua)
                table_exists = conn.execute(
                    text(
                        "SELECT 1 FROM information_schema.tables "
                        "WHERE table_name = :t AND table_schema = ANY (current_schemas(false))"
                    ),
                    {"t": table},
                ).scalar()
                if not table_exists:
                    continue

                cols = [
                    r[0]
                    for r in conn.execute(
                        text(
                            "SELECT kcu.column_name "
                            "FROM information_schema.table_constraints tc "
                            "JOIN information_schema.key_column_usage kcu "
                            "ON tc.constraint_name = kcu.constraint_name "
                            "AND tc.table_schema = kcu.table_schema "
                            "WHERE tc.table_name = :t AND tc.constraint_type = 'PRIMARY KEY' "
                            "ORDER BY kcu.ordinal_position"
                        ),
                        {"t": table},
                    ).fetchall()
                ]
                if cols == ["id", "user_id"]:
                    continue  # đã đúng schema, không đụng
                if cols == ["id"]:
                    conn.execute(text(f"ALTER TABLE {table} DROP CONSTRAINT {table}_pkey"))
                    conn.execute(text(f"ALTER TABLE {table} ADD PRIMARY KEY (id, user_id)"))
                    logger.warning("Đã migrate %s sang PRIMARY KEY (id, user_id)", table)
                    continue

                # Bất kỳ hình dạng khóa chính nào khác đều coi là không tương thích -> fail-fast
                err_msg = (
                    f"Bảng '{table}' có khóa chính không hợp lệ: {cols}. "
                    "Chỉ chấp nhận dạng đơn cũ ['id'] để nâng cấp hoặc dạng chuẩn ['id', 'user_id']."
                )
                logger.error(err_msg)
                raise RuntimeError(err_msg)
    except Exception as e:
        logger.exception("ensure_composite_pk thất bại: %s", e)
        raise


def apply_schema_migrations(target_engine=None) -> None:
    """
    Auto-migration idempotent chạy mỗi lần boot (cả PostgreSQL và SQLite):
    Kiểm tra và tự động bổ sung các cột mới vào các bảng đã tồn tại từ trước.
    Dùng sqlalchemy.inspect để kiểm tra trước khi chạy ALTER TABLE, tránh lỗi duplicate column
    hoặc syntax không tương thích giữa các phiên bản DB.
    """
    eng = target_engine or engine
    logger = logging.getLogger("db_migration")
    try:
        inspector = inspect(eng)
        tables = set(inspector.get_table_names())
    except Exception as e:
        logger.error("Không thể đọc metadata bảng để chạy migration: %s", e)
        raise

    # Mapping: table_name -> list of (column_name, column_ddl)
    columns_to_ensure = {
        "users": [
            ("email", "VARCHAR(255)"),
            ("google_sub", "VARCHAR(128)"),
            ("avatar_url", "VARCHAR(500)"),
            ("auth_provider", "VARCHAR(20) DEFAULT 'local'"),
            ("privacy_accepted_at", "TIMESTAMP"),
            ("privacy_version", "VARCHAR(20) DEFAULT 'v1.0'"),
            ("class_name", "VARCHAR(50) DEFAULT 'Lớp A'"),
            ("reminder_time", "VARCHAR(10) DEFAULT '20:00'"),
            ("reminder_times", "VARCHAR(32)"),
            ("last_reminder_sent_date", "VARCHAR(10)"),
            ("last_reminder_sent_slots", "VARCHAR(64)"),
            ("token_version", "INTEGER DEFAULT 0"),
            ("must_change_password", "BOOLEAN DEFAULT FALSE"),
            ("created_at", "TIMESTAMP"),
        ],
        "study_sets": [
            ("is_shared", "BOOLEAN DEFAULT FALSE"),
        ],
        "extension_imports": [
            ("set_id", "VARCHAR(100)"),
        ],
        "push_subscriptions": [
            ("user_agent", "VARCHAR(255) DEFAULT ''"),
        ],
        "feedbacks": [
            ("context_info", "TEXT DEFAULT '{}'"),
            ("is_public", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ],
        "word_bank": [
            ("source_kind", "VARCHAR(24) DEFAULT 'base'"),
            ("field_sources", "TEXT DEFAULT '{}'"),
            ("confidence", "FLOAT"),
            ("reviewed_at", "TIMESTAMP"),
            ("reviewed_by", "VARCHAR(64)"),
            ("dataset_version", "VARCHAR(32)"),
            ("enriched_at", "TIMESTAMP"),
            ("synonyms", "TEXT DEFAULT '[]'"),
            ("antonyms", "TEXT DEFAULT '[]'"),
            ("confusables", "TEXT DEFAULT '[]'"),
            ("register", "VARCHAR(64) DEFAULT ''"),
            ("short_meaning_vi", "VARCHAR(80)"),
            ("short_meaning_status", "VARCHAR(20) DEFAULT 'missing'"),
            ("short_meaning_version", "INTEGER DEFAULT 1"),
        ],
        "user_lemma_progress": [
            ("lapse_count", "INTEGER NOT NULL DEFAULT 0"),
        ],
        "study_preferences": [
            ("learning_goal", "VARCHAR(32)"),
            ("current_level", "VARCHAR(32)"),
            ("target_level", "VARCHAR(32)"),
            ("onboarding_guide_version", "INTEGER NOT NULL DEFAULT 0"),
        ],
    }

    for table_name, cols in columns_to_ensure.items():
        if table_name not in tables:
            continue
        try:
            existing_cols = {c["name"] for c in inspector.get_columns(table_name)}
        except Exception as e:
            logger.error("Không thể lấy danh sách cột của %s: %s", table_name, e)
            raise

        for col_name, col_ddl in cols:
            if col_name not in existing_cols:
                try:
                    with eng.begin() as conn:
                        conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))
                    logger.info("✅ Đã migrate thêm cột %s.%s", table_name, col_name)
                except Exception as ex:
                    re_inspect = set()
                    try:
                        re_inspect = {c["name"] for c in inspect(eng).get_columns(table_name)}
                    except Exception:
                        pass
                    if col_name in re_inspect:
                        continue
                    logger.error("Lỗi khi thêm cột %s.%s: %s", table_name, col_name, ex)
                    raise

    if "users" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_reminder_time ON users (reminder_time)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_email ON users (email)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_google_sub ON users (google_sub)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_created_at ON users (created_at)"))
                # Legacy blanket auto-approval retired: do not mutate existing unapproved/revoked users
                conn.execute(text("CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"))
                marker = conn.execute(text("SELECT version FROM schema_migrations WHERE version = 'auto_approve_legacy_users_v1'")).fetchone()
                if not marker:
                    conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('auto_approve_legacy_users_v1')"))
                    logger.info("✅ Migration auto_approve_legacy_users_v1 đã bãi bỏ blanket auto-approval")
        except Exception as ex:
            logger.error("Lỗi cấu hình users migration: %s", ex)
            raise

    if "extension_imports" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text(
                    "CREATE INDEX IF NOT EXISTS ix_extension_import_user_set "
                    "ON extension_imports (user_id, set_id)"
                ))
        except Exception as ex:
            logger.error("Lỗi cấu hình extension import index: %s", ex)
            raise

    if "user_lemma_progress" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text(
                    "CREATE INDEX IF NOT EXISTS ix_ulp_user_due "
                    "ON user_lemma_progress (user_id, due_date)"
                ))
        except Exception as ex:
            logger.error("Lỗi cấu hình user_lemma_progress index: %s", ex)
            raise

    if "library_set_items" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text(
                    "CREATE INDEX IF NOT EXISTS ix_lib_set_items_set_pos "
                    "ON library_set_items (set_id, position)"
                ))
        except Exception as ex:
            logger.error("Lỗi cấu hình library_set_items index: %s", ex)
            raise

    if "word_bank" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_word_bank_word ON word_bank (word)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_word_bank_lower_word ON word_bank (LOWER(word))"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_word_bank_status_freq ON word_bank (status, frequency_rank)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_word_bank_source_kind ON word_bank (source_kind)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_word_bank_dataset_version ON word_bank (dataset_version)"))
        except Exception as ex:
            logger.error("Lỗi cấu hình word_bank index: %s", ex)
            raise
        try:
            with eng.begin() as conn:
                conn.execute(
                    text(
                        "UPDATE word_bank SET ipa = '/ðə/', ipa_us = '/ðə/' "
                        "WHERE lemma_id = 'the__n' AND (ipa = '/ðə' OR ipa_us = '/ˈðə/')"
                    )
                )
        except Exception as ex:
            logger.warning("Bỏ qua sửa IPA cho the__n: %s", ex)

    if "user_activity_logs" in tables:
        try:
            with eng.begin() as conn:
                dups = conn.execute(
                    text(
                        "SELECT user_id, activity_date, MIN(id) AS keep_id, "
                        "SUM(cards_studied), SUM(reviews_count), SUM(correct_count), "
                        "SUM(incorrect_count), SUM(study_seconds), SUM(tts_count), SUM(ai_count) "
                        "FROM user_activity_logs "
                        "GROUP BY user_id, activity_date "
                        "HAVING COUNT(*) > 1"
                    )
                ).fetchall()
                for uid, act_date, keep_id, c_st, rev, cor, inc, sec, tts_c, ai_c in dups:
                    conn.execute(
                        text(
                            "UPDATE user_activity_logs SET "
                            "cards_studied = :c_st, reviews_count = :rev, correct_count = :cor, "
                            "incorrect_count = :inc, study_seconds = :sec, tts_count = :tts_c, ai_count = :ai_c "
                            "WHERE id = :keep_id"
                        ),
                        {
                            "c_st": int(c_st or 0),
                            "rev": int(rev or 0),
                            "cor": int(cor or 0),
                            "inc": int(inc or 0),
                            "sec": int(sec or 0),
                            "tts_c": int(tts_c or 0),
                            "ai_c": int(ai_c or 0),
                            "keep_id": keep_id,
                        },
                    )
                    conn.execute(
                        text(
                            "DELETE FROM user_activity_logs "
                            "WHERE user_id = :uid AND activity_date = :act_date AND id != :keep_id"
                        ),
                        {"uid": uid, "act_date": act_date, "keep_id": keep_id},
                    )
                conn.execute(
                    text(
                        "CREATE UNIQUE INDEX IF NOT EXISTS uq_user_activity_user_date "
                        "ON user_activity_logs (user_id, activity_date)"
                    )
                )
        except Exception as ex:
            logger.error("Lỗi cấu hình user_activity_logs unique index: %s", ex)
            raise

    composite_indexes = [
        ("render_jobs", "CREATE INDEX IF NOT EXISTS ix_render_jobs_status_created ON render_jobs (status, created_at)"),
        ("deleted_sets", "CREATE INDEX IF NOT EXISTS ix_deleted_sets_user_set ON deleted_sets (user_id, set_id)"),
        ("deleted_folders", "CREATE INDEX IF NOT EXISTS ix_deleted_folders_user_folder ON deleted_folders (user_id, folder_id)"),
        ("study_schedules", "CREATE INDEX IF NOT EXISTS ix_study_schedules_date_class ON study_schedules (scheduled_date, class_name)"),
        ("feedbacks", "CREATE INDEX IF NOT EXISTS ix_feedbacks_status_created ON feedbacks (status, created_at)"),
    ]
    for table_name, ddl in composite_indexes:
        if table_name in tables:
            try:
                with eng.begin() as conn:
                    conn.execute(text(ddl))
            except Exception as ex:
                logger.error("Lỗi cấu hình index bảng %s: %s", table_name, ex)
                raise


def initialize_database(target_engine=None, timeout_seconds: float = DEFAULT_LOCK_TIMEOUT_SECONDS) -> None:
    """
    Explicit database startup initializer (B43).
    Invoked exactly once by application lifespan.
    Serializes all initializers across worker processes via database-specific lock
    (PostgreSQL advisory lock or SQLite file lock derived from DB file).
    Executes Base.metadata.create_all, composite PK migration, and column migrations.
    Propagates required schema failures so that the application fails fast rather
    than running on an incompatible schema.
    """
    eng = target_engine or engine
    logger = logging.getLogger("db_migration")
    logger.info("Bắt đầu khởi tạo cấu trúc cơ sở dữ liệu...")

    with schema_initialization_lock(eng, timeout_seconds=timeout_seconds):
        try:
            Base.metadata.create_all(bind=eng)
            ensure_composite_pk(target_engine=eng)
            apply_schema_migrations(target_engine=eng)
        except Exception as e:
            logger.critical("❌ Khởi tạo cơ sở dữ liệu thất bại: %s", e)
            raise

    logger.info("✅ Hoàn tất khởi tạo cơ sở dữ liệu thành công.")


