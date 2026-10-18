import os
import time
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends

import config
from auth import get_admin_user
from models import User

router = APIRouter(prefix="/api/admin", tags=["admin"])

_disk_cache = {"result": None, "expires_at": 0.0}


def _calculate_disk_stats():
    d = Path(config.AUDIO_CACHE_DIR)
    audio_files = 0
    audio_bytes = 0
    if d.is_dir():
        try:
            with os.scandir(d) as entries:
                for entry in entries:
                    if entry.is_file() and entry.name.endswith(".mp3"):
                        audio_files += 1
                        try:
                            audio_bytes += entry.stat().st_size
                        except OSError:
                            pass
        except OSError:
            pass
    du = shutil.disk_usage(d if d.is_dir() else Path("/tmp"))
    return {
        "success": True,
        "audio_files": audio_files,
        "audio_bytes": audio_bytes,
        "disk_total": du.total,
        "disk_used": du.used,
        "disk_free": du.free,
    }


@router.get("/disk")
def disk_usage(admin: User = Depends(get_admin_user)):
    """(CHỈ ADMIN) Dung lượng cache audio + ổ đĩa — cache 60s, dùng scandir."""
    now = time.time()
    if _disk_cache["result"] is not None and now < _disk_cache["expires_at"]:
        return _disk_cache["result"]
    res = _calculate_disk_stats()
    _disk_cache["result"] = res
    _disk_cache["expires_at"] = now + 60.0
    return res

