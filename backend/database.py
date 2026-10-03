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
