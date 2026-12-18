import atexit
import os
import re
import sys
from pathlib import Path

# Đặt database test riêng biệt để không bao giờ ghi đè lên backend/data/quizfast.db thật
TEST_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
TEST_DATA_DIR.mkdir(parents=True, exist_ok=True)


def _sweep_dead_test_dbs() -> None:
    """Dọn các file test_quizfast_<pid>.db* bị rò rỉ từ process pytest đã thoát/crash."""
    pid_re = re.compile(r"^test_quizfast_(\d+)\.db(?:-wal|-shm|-journal|\.lock)?$")
    for p in TEST_DATA_DIR.glob("test_quizfast_*.db*"):
        m = pid_re.match(p.name)
        if not m:
            continue
        pid = int(m.group(1))
        if pid == os.getpid():
            continue
        alive = True
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            alive = False
        except PermissionError:
            alive = True
        except OSError:
            alive = True
        if not alive:
            try:
                p.unlink(missing_ok=True)
            except OSError:
                pass


_sweep_dead_test_dbs()

# Concurrent pytest processes must not unlink each other's database.
TEST_DB_PATH = TEST_DATA_DIR / f"test_quizfast_{os.getpid()}.db"
if TEST_DB_PATH.exists():
    try:
        TEST_DB_PATH.unlink()
    except Exception:
        pass
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_PATH}"

# Mật khẩu admin ổn định cho toàn bộ test (các test login admin/123456789 phụ thuộc vào đây)
os.environ.setdefault("ADMIN_INITIAL_PASSWORD", "123456789")

# Cho phép `from helpers_seed import ...` chạy được cả khi pytest lẫn chạy trực tiếp `python tests/test_*.py`
sys.path.insert(0, str(Path(__file__).resolve().parent))

import models
import pytest
from auth import create_access_token, hash_password
from database import Base, SessionLocal, engine
from main import seed_admin_user
from middleware.rate_limiter import limiter

# Đảm bảo bảng và admin được tạo trên test DB
Base.metadata.create_all(bind=engine)
seed_admin_user()


def _cleanup_test_db() -> None:
    try:
        engine.dispose()
    except Exception:
        pass
    for suffix in ("", "-wal", "-shm", "-journal", ".lock"):
        try:
            Path(f"{TEST_DB_PATH}{suffix}").unlink(missing_ok=True)
        except OSError:
            pass


atexit.register(_cleanup_test_db)

SHARED_SET_ID = "set-shared-privacy-test"

@pytest.fixture(autouse=True)
def reset_rate_limiter_each_test():
    limiter.reset()
    yield
    limiter.reset()
    db = SessionLocal()
    try:
        user1 = db.query(models.User).filter(models.User.id == 1).first()
        admin = db.query(models.User).filter(models.User.username == "admin").first()
        if not user1 or not admin or user1.id != admin.id:
            from routes.auth_routes import _cleanup_user_relations
            stale_users = db.query(models.User).filter((models.User.id == 1) | (models.User.username == "admin")).all()
            for su in stale_users:
                _cleanup_user_relations(db, su.id)
                db.delete(su)
            db.commit()
            admin = models.User(
                id=1,
                username="admin",
                full_name="Quản trị viên",
                hashed_password=hash_password("123456789"),
                role="admin",
                is_approved=True,
                token_version=0,
            )
            db.merge(admin)
            db.commit()
        else:
            changed = False
            if (admin.token_version or 0) != 0:
                admin.token_version = 0
                changed = True
            if not admin.is_approved:
                admin.is_approved = True
                changed = True
            if changed:
                db.commit()
    except Exception:
        pass
    finally:
        db.close()


@pytest.fixture
def auth_user():
    """Tạo/reset user approved + dọn dữ liệu cũ — dùng chung cho các test sync."""
    db = SessionLocal()
    try:
        user = db.query(models.User).filter(models.User.username == "sync_learner").first()
        if user:
            db.query(models.StudySet).filter(models.StudySet.user_id == user.id).delete()
            db.query(models.Folder).filter(models.Folder.user_id == user.id).delete()
            db.query(models.DeletedSet).filter(models.DeletedSet.user_id == user.id).delete()
            db.query(models.DeletedFolder).filter(models.DeletedFolder.user_id == user.id).delete()
            db.commit()
        else:
            user = models.User(
                username="sync_learner",
                full_name="Sync Learner",
                hashed_password=hash_password("testpass123"),
                role="user",
                is_approved=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)

        token = create_access_token({"sub": str(user.id), "username": user.username})
        return {"user_id": user.id, "token": token}
    finally:
        db.close()


@pytest.fixture
def privacy_users():
    """Tạo admin + user thường + 1 bộ từ công khai, dọn sạch dữ liệu cũ trước."""
    db = SessionLocal()
    try:
        db.query(models.StudySet).filter(models.StudySet.id == SHARED_SET_ID).delete()
        db.query(models.User).filter(models.User.username.in_(["privacy_admin", "privacy_learner"])).delete()
        db.commit()

        admin = models.User(
            username="privacy_admin",
            full_name="Privacy Admin",
            hashed_password=hash_password("testpass123"),
            role="admin",
            is_approved=True,
        )
        learner = models.User(
            username="privacy_learner",
            full_name="Privacy Learner",
            hashed_password=hash_password("testpass123"),
            role="user",
            is_approved=True,
        )
        db.add_all([admin, learner])
        db.commit()
        db.refresh(admin)
        db.refresh(learner)

        db.add(models.StudySet(
            id=SHARED_SET_ID,
            user_id=learner.id,
            title="Bộ chia sẻ thử",
            description="Dữ liệu test privacy",
            cards='[{"term": "shared", "definition": "chia sẻ"}]',
            is_shared=True,
        ))
        db.commit()

        return {
            "admin_token": create_access_token({"sub": str(admin.id), "username": admin.username}),
            "user_token": create_access_token({"sub": str(learner.id), "username": learner.username}),
        }
    finally:
        db.close()
