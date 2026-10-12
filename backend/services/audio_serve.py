"""Audio cache disk helper."""

from pathlib import Path
import config


def disk_path(cache_dir: Path, cache_key: str) -> Path:
    return Path(cache_dir) / f"{cache_key}.mp3"
