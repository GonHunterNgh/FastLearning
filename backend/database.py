import os
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

DATABASE_URL = (os.getenv("DATABASE_URL") or "").strip()
# True nếu KHÔNG có DATABASE_URL env hoặc URL trỏ sqlite scheme -> dùng SQLite local (ephemeral trên Render)
USING_SQLITE_FALLBACK = not DATABASE_URL or DATABASE_URL.startswith("sqlite")

if DATABASE_URL:
    # Fix postgres:// or postgresql:// -> postgresql+psycopg2:// for SQLAlchemy with psycopg2 driver
    if DATABASE_URL.startswith("postgres://"):
        DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+psycopg2://", 1)
    elif DATABASE_URL.startswith("postgresql://") and not DATABASE_URL.startswith("postgresql+"):
        DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+psycopg2://", 1)
    engine = create_engine(DATABASE_URL, pool_pre_ping=True)
else:
    # Local fallback to SQLite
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
