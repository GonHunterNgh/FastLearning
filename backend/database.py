import os
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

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
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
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


def ensure_composite_pk() -> None:
    """
    Migration idempotent chạy mỗi lần boot (Postgres only): chuyển PK đơn (id)
    của study_sets/folders sang PK kép (id, user_id) cho khớp models.py.

    Bối cảnh: bảng production tạo trước commit composite-PK, create_all() không
    bao giờ ALTER bảng cũ -> user thứ 2 sync cùng id (vd: bộ/thư mục mẫu id cố
    định) nổ IntegrityError duplicate key -> POST /api/sync/delta 500 mãi mãi.
    Log Render 2026-10-06: duplicate key "folders_pkey" (id)=(folder-...-cm2h).
    """
    if USING_SQLITE_FALLBACK or not DATABASE_URL.startswith("postgresql"):
        return
    import logging
    from sqlalchemy import text

    logger = logging.getLogger("db_migration")
    try:
        with engine.begin() as conn:
            for table in ("study_sets", "folders"):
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
                if cols != ["id"]:
                    logger.warning("Bỏ qua %s: PK hiện tại %s (không phải dạng đơn cũ)", table, cols)
                    continue
                # PK cũ chặn cross-user: user_id NOT NULL sẵn (nullable=False) nên ALTER an toàn,
                # không đụng 1 byte dữ liệu (chỉ đổi constraint).
                conn.execute(text(f"ALTER TABLE {table} DROP CONSTRAINT {table}_pkey"))
                conn.execute(text(f"ALTER TABLE {table} ADD PRIMARY KEY (id, user_id)"))
                logger.warning("Đã migrate %s sang PRIMARY KEY (id, user_id)", table)
    except Exception as e:
        # Migration lỗi KHÔNG được crash boot (app sống quan trọng hơn);
        # log để xử lý thủ công, sync colliding user tiếp tục 500 cho tới lúc đó.
        logging.getLogger("db_migration").exception("ensure_composite_pk thất bại: %s", e)


def apply_schema_migrations(target_engine=None) -> None:
    """
    Auto-migration idempotent chạy mỗi lần boot (cả PostgreSQL và SQLite):
    Kiểm tra và tự động bổ sung các cột mới vào các bảng đã tồn tại từ trước.
    Dùng sqlalchemy.inspect để kiểm tra trước khi chạy ALTER TABLE, tránh lỗi duplicate column
    hoặc syntax không tương thích giữa các phiên bản DB.
    """
    eng = target_engine or engine
    import logging
    from sqlalchemy import inspect, text

    logger = logging.getLogger("db_migration")
    try:
        inspector = inspect(eng)
        tables = set(inspector.get_table_names())
    except Exception as e:
        logger.warning("Không thể đọc metadata bảng để chạy migration: %s", e)
        return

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
        ],
        "study_sets": [
            ("is_shared", "BOOLEAN DEFAULT FALSE"),
        ],
        "push_subscriptions": [
            ("user_agent", "VARCHAR(255) DEFAULT ''"),
        ],
        "feedbacks": [
            ("context_info", "TEXT DEFAULT '{}'"),
        ],
    }

    for table_name, cols in columns_to_ensure.items():
        if table_name not in tables:
            continue
        try:
            existing_cols = {c["name"] for c in inspector.get_columns(table_name)}
        except Exception as e:
            logger.warning("Không thể lấy danh sách cột của %s: %s", table_name, e)
            existing_cols = set()

        for col_name, col_ddl in cols:
            if col_name not in existing_cols:
                try:
                    with eng.begin() as conn:
                        conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_ddl}"))
                    logger.info("✅ Đã migrate thêm cột %s.%s", table_name, col_name)
                except Exception as ex:
                    logger.warning("Lỗi khi thêm cột %s.%s: %s", table_name, col_name, ex)

    if "users" in tables:
        try:
            with eng.begin() as conn:
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_reminder_time ON users (reminder_time)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_email ON users (email)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_google_sub ON users (google_sub)"))
                # One-time migration: Kích hoạt 1 lần duy nhất cho các tài khoản học viên cũ đang chờ duyệt
                conn.execute(text("CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"))
                marker = conn.execute(text("SELECT version FROM schema_migrations WHERE version = 'auto_approve_legacy_users_v1'")).fetchone()
                if not marker:
                    conn.execute(text("UPDATE users SET is_approved = TRUE WHERE is_approved = FALSE OR is_approved IS NULL"))
                    conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('auto_approve_legacy_users_v1')"))
                    logger.info("✅ Đã kích hoạt 1 lần cho học viên cũ đang chờ duyệt")
        except Exception as ex:
            logger.warning("Lỗi cấu hình users migration: %s", ex)


try:
    Base.metadata.create_all(bind=engine)
    apply_schema_migrations(engine)
except Exception:
    pass


