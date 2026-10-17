import shutil
from pathlib import Path

from fastapi import APIRouter, Depends

import config
from auth import get_admin_user
from models import User

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/disk")
def disk_usage(admin: User = Depends(get_admin_user)):
    """(CHỈ ADMIN) Dung lượng cache audio + ổ đĩa — read-only, không xóa gì cả."""
    d = Path(config.AUDIO_CACHE_DIR)
    files = list(d.glob("*.mp3")) if d.is_dir() else []
    audio_bytes = sum(f.stat().st_size for f in files)
    du = shutil.disk_usage(d if d.is_dir() else Path("/tmp"))
    return {
        "success": True,
        "audio_files": len(files),
        "audio_bytes": audio_bytes,
        "disk_total": du.total,
        "disk_used": du.used,
        "disk_free": du.free,
    }
