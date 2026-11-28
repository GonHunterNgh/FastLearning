import shutil
import time
from pathlib import Path

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

import config
import models
from auth import get_admin_user
from database import get_db
from models import User
from services.audio_serve import get_audio_cache_stats

router = APIRouter(prefix="/api/admin", tags=["admin"])

_disk_cache = {"result": None, "expires_at": 0.0, "key": None}


def _calculate_db_audio_stats(db: Session):
    row_count = db.query(func.count(models.AudioCache.cache_key)).scalar() or 0
    dialect = getattr(getattr(db, "bind", None), "dialect", None)
    dialect_name = getattr(dialect, "name", "")
    len_fn = func.octet_length if dialect_name == "postgresql" else func.length
    total_bytes = db.query(func.coalesce(func.sum(len_fn(models.AudioCache.mp3)), 0)).scalar() or 0
    return int(row_count), int(total_bytes)


def _calculate_disk_stats(db: Session = None):
    d = Path(config.AUDIO_CACHE_DIR)
    stats = get_audio_cache_stats(d, sweep_stale_tmp=False)
    du = shutil.disk_usage(d if d.is_dir() else Path("/tmp"))
    db_rows, db_bytes = _calculate_db_audio_stats(db) if db is not None else (0, 0)
    return {
        "success": True,
        "audio_files": stats["audio_files"],
        "audio_bytes": stats["audio_bytes"],
        "db_audio_rows": db_rows,
        "db_audio_bytes": db_bytes,
        "audio_limit_bytes": stats["audio_limit_bytes"],
        "audio_warn_bytes": stats["audio_warn_bytes"],
        "audio_usage_percent": stats["audio_usage_percent"],
        "audio_cache_status": stats["audio_cache_status"],
        "disk_total": du.total,
        "disk_used": du.used,
        "disk_free": du.free,
    }


@router.get("/disk")
def disk_usage(admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    """(CHỈ ADMIN) Dung lượng cache audio (disk + SQL DB aggregate) & ngưỡng trần — cache 60s."""
    now = time.time()
    cache_key = (
        str(Path(config.AUDIO_CACHE_DIR).resolve()),
        int(getattr(config, "AUDIO_CACHE_MAX_BYTES", 1024 ** 3)),
        float(getattr(config, "AUDIO_CACHE_WARN_RATIO", 0.85)),
    )
    if _disk_cache["result"] is not None and _disk_cache["key"] == cache_key and now < _disk_cache["expires_at"]:
        return _disk_cache["result"]
    res = _calculate_disk_stats(db)
    _disk_cache["result"] = res
    _disk_cache["expires_at"] = now + 60.0
    _disk_cache["key"] = cache_key
    return res

