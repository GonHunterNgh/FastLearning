"""Audio cache disk helper, cross-process 1GiB admission control, and near-limit alerting."""

import fcntl
import hashlib
import json
import logging
import os
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import config

logger = logging.getLogger("audio_cache")

STALE_TMP_SECONDS = 3600
USAGE_RESCAN_INTERVAL_SECONDS = 600  # Periodic 10-minute full rescan to prevent drift


def disk_path(cache_dir: Path, cache_key: str) -> Path:
    return Path(cache_dir) / f"{cache_key}.mp3"


def _resolve_cache_dir(cache_dir: Path | None = None) -> Path:
    return Path(cache_dir or config.AUDIO_CACHE_DIR).resolve()


def _dir_hash(resolved_dir: Path) -> str:
    return hashlib.sha256(str(resolved_dir).encode("utf-8")).hexdigest()[:12]


@contextmanager
def _locked_file(lock_path: Path):
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+") as fh:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def _scan_dir_usage(resolved_dir: Path, *, sweep_stale_tmp: bool = False) -> tuple[int, int, int]:
    """Return (mp3_files, mp3_bytes, live_tmp_bytes) across cache_dir and its `human/` subfolder."""
    audio_files = 0
    audio_bytes = 0
    tmp_bytes = 0
    if not resolved_dir.is_dir():
        return 0, 0, 0
    now = time.time()
    dirs_to_scan = [resolved_dir]
    human_dir = resolved_dir / "human"
    if human_dir.is_dir() and not human_dir.is_symlink():
        dirs_to_scan.append(human_dir)
    for scan_dir in dirs_to_scan:
        try:
            with os.scandir(scan_dir) as entries:
                for entry in entries:
                    if not entry.is_file(follow_symlinks=False):
                        continue
                    name = entry.name
                    try:
                        st = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if name.endswith(".mp3"):
                        audio_files += 1
                        audio_bytes += st.st_size
                    elif name.endswith(".tmp"):
                        if sweep_stale_tmp and (now - st.st_mtime) > STALE_TMP_SECONDS:
                            try:
                                Path(entry.path).unlink(missing_ok=True)
                            except OSError:
                                tmp_bytes += st.st_size
                        else:
                            tmp_bytes += st.st_size
        except OSError:
            pass
    return audio_files, audio_bytes, tmp_bytes


def _build_stats(audio_files: int, audio_bytes: int, pending_tmp_bytes: int) -> dict[str, Any]:
    max_bytes = max(1, int(getattr(config, "AUDIO_CACHE_MAX_BYTES", 1024 * 1024 * 1024)))
    warn_ratio = min(0.99, max(0.1, float(getattr(config, "AUDIO_CACHE_WARN_RATIO", 0.85))))
    warn_bytes = max(1, int(max_bytes * warn_ratio))
    total_committed = audio_bytes
    if total_committed >= max_bytes:
        status = "full"
    elif total_committed >= warn_bytes:
        status = "warning"
    else:
        status = "ok"
    return {
        "audio_files": audio_files,
        "audio_bytes": audio_bytes,
        "pending_tmp_bytes": pending_tmp_bytes,
        "audio_limit_bytes": max_bytes,
        "audio_warn_bytes": warn_bytes,
        "audio_usage_percent": round((audio_bytes / max_bytes) * 100.0, 2),
        "audio_cache_status": status,
    }


def _usage_paths(resolved_dir: Path) -> tuple[Path, Path]:
    dhash = _dir_hash(resolved_dir)
    lock_path = resolved_dir.parent / f".audio_cache_{dhash}.lock"
    usage_path = resolved_dir.parent / f".audio_cache_usage_{dhash}.json"
    return lock_path, usage_path


def _dir_signature(resolved_dir: Path) -> list[int] | None:
    try:
        st = resolved_dir.stat()
        sig = [int(st.st_mtime_ns), int(st.st_ctime_ns), int(st.st_size)]
        human_dir = resolved_dir / "human"
        if human_dir.is_dir() and not human_dir.is_symlink():
            hst = human_dir.stat()
            sig.extend([int(hst.st_mtime_ns), int(hst.st_ctime_ns), int(hst.st_size)])
        return sig
    except OSError:
        return None


def _read_usage_state(usage_path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(usage_path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        if not all(k in data for k in ("audio_files", "audio_bytes", "tmp_bytes", "scanned_at", "dir_sig")):
            return None
        return data
    except Exception:
        return None


def _write_usage_state(
    usage_path: Path,
    audio_files: int,
    audio_bytes: int,
    tmp_bytes: int,
    scanned_at: float,
    dir_sig: list[int] | None,
) -> None:
    _write_alert_state_atomic(
        usage_path,
        {
            "audio_files": int(audio_files),
            "audio_bytes": int(audio_bytes),
            "tmp_bytes": int(tmp_bytes),
            "scanned_at": float(scanned_at),
            "dir_sig": dir_sig,
        },
    )


def _get_usage_under_lock(
    resolved_dir: Path,
    usage_path: Path,
    *,
    sweep_stale_tmp: bool = False,
) -> tuple[int, int, int, float]:
    """Return (audio_files, audio_bytes, tmp_bytes, scanned_at) in O(1) from tracked usage JSON.
    Automatically rescans if usage state is missing, >10 min old, or directory changed externally.
    """
    if not resolved_dir.is_dir():
        return 0, 0, 0, time.time()

    now = time.time()
    cur_sig = _dir_signature(resolved_dir)
    cached = _read_usage_state(usage_path)
    if cached is not None and cur_sig is not None:
        scanned_at = float(cached.get("scanned_at") or 0.0)
        age = now - scanned_at
        sig_matches = cached.get("dir_sig") == cur_sig
        tmp_ok = (not sweep_stale_tmp) or int(cached.get("tmp_bytes") or 0) == 0
        if 0.0 <= age < USAGE_RESCAN_INTERVAL_SECONDS and sig_matches and tmp_ok:
            return (
                int(cached["audio_files"]),
                int(cached["audio_bytes"]),
                int(cached["tmp_bytes"]),
                scanned_at,
            )

    audio_files, audio_bytes, tmp_bytes = _scan_dir_usage(resolved_dir, sweep_stale_tmp=sweep_stale_tmp)
    fresh_sig = _dir_signature(resolved_dir)
    _write_usage_state(usage_path, audio_files, audio_bytes, tmp_bytes, now, fresh_sig)
    return audio_files, audio_bytes, tmp_bytes, now


def get_audio_cache_stats(
    cache_dir: Path | None = None,
    *,
    sweep_stale_tmp: bool = False,
) -> dict[str, Any]:
    resolved_dir = _resolve_cache_dir(cache_dir)
    if not resolved_dir.is_dir():
        return _build_stats(0, 0, 0)
    lock_path, usage_path = _usage_paths(resolved_dir)
    with _locked_file(lock_path):
        audio_files, audio_bytes, tmp_bytes, _ = _get_usage_under_lock(
            resolved_dir, usage_path, sweep_stale_tmp=sweep_stale_tmp
        )
    return _build_stats(audio_files, audio_bytes, tmp_bytes)


def is_audio_cache_full(cache_dir: Path | None = None, incoming_bytes: int = 1) -> tuple[bool, dict[str, Any]]:
    resolved_dir = _resolve_cache_dir(cache_dir)
    if not resolved_dir.is_dir():
        stats = _build_stats(0, 0, 0)
        full = max(0, int(incoming_bytes)) > stats["audio_limit_bytes"]
        return full, stats
    lock_path, usage_path = _usage_paths(resolved_dir)
    with _locked_file(lock_path):
        audio_files, audio_bytes, tmp_bytes, _ = _get_usage_under_lock(
            resolved_dir, usage_path, sweep_stale_tmp=False
        )
    stats = _build_stats(audio_files, audio_bytes, tmp_bytes)
    full = (audio_bytes + tmp_bytes + max(0, int(incoming_bytes))) > stats["audio_limit_bytes"]
    return full, stats


def _read_alert_state(state_path: Path) -> dict[str, Any]:
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_alert_state_atomic(state_path: Path, state: dict[str, Any]) -> None:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = state_path.parent / f"{state_path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        tmp.write_text(json.dumps(state), encoding="utf-8")
        os.replace(tmp, state_path)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def maybe_trigger_audio_cache_alert(
    cache_dir: Path | None,
    level: str,
    stats: dict[str, Any],
    *,
    background: bool = True,
) -> bool:
    """Cross-process deduped Admin alert for >=85% warning and 100% full."""
    if level not in ("warning", "full"):
        return False

    resolved_dir = _resolve_cache_dir(cache_dir)
    dhash = _dir_hash(resolved_dir)
    state_path = resolved_dir.parent / f".audio_cache_alert_{dhash}.json"
    lock_path = resolved_dir.parent / f".audio_cache_alert_{dhash}.lock"

    cooldown = max(60, int(getattr(config, "AUDIO_CACHE_ALERT_COOLDOWN_SECONDS", 6 * 3600)))
    fail_backoff = max(30, int(getattr(config, "AUDIO_CACHE_ALERT_FAILURE_BACKOFF_SECONDS", 300)))
    now = time.time()

    with _locked_file(lock_path):
        state = _read_alert_state(state_path)
        prev_level = state.get("level")
        sent_at = float(state.get("sent_at") or 0.0)
        last_attempt_at = float(state.get("last_attempt_at") or 0.0)
        last_attempt_level = state.get("last_attempt_level")

        first_escalation_from_warning = (
            prev_level == "warning"
            and level == "full"
            and sent_at > 0.0
            and last_attempt_level != "full"
        )
        if not first_escalation_from_warning:
            if last_attempt_at > 0.0 and (now - last_attempt_at) < fail_backoff:
                return False
            if sent_at > 0.0 and (now - sent_at) < cooldown and (prev_level == level or prev_level == "full"):
                return False

        # Claim attempt slot atomically before spawning thread so 2 workers don't stampede
        state["last_attempt_at"] = now
        state["last_attempt_level"] = level
        _write_alert_state_atomic(state_path, state)

    used_bytes = int(stats.get("audio_bytes", 0))
    max_bytes = int(stats.get("audio_limit_bytes", getattr(config, "AUDIO_CACHE_MAX_BYTES", 1024 ** 3)))
    audio_files = int(stats.get("audio_files", 0))
    logger.warning(
        "Audio cache %s: %d/%d bytes (%.1f%%, %d files)",
        level.upper(),
        used_bytes,
        max_bytes,
        float(stats.get("audio_usage_percent", 0.0)),
        audio_files,
    )

    def _deliver() -> None:
        try:
            from services.email_service import send_audio_cache_alert_sync

            ok = bool(send_audio_cache_alert_sync(used_bytes, max_bytes, audio_files, level=level))
            if ok:
                with _locked_file(lock_path):
                    cur = _read_alert_state(state_path)
                    cur["level"] = level
                    cur["sent_at"] = time.time()
                    cur["last_attempt_at"] = cur["sent_at"]
                    _write_alert_state_atomic(state_path, cur)
        except Exception as exc:
            logger.warning("Failed sending audio cache alert (%s): %s", level, exc)

    if background:
        t = threading.Thread(target=_deliver, daemon=True)
        t.start()
    else:
        _deliver()
    return True


def admit_and_write_audio(
    cache_dir: Path | None,
    cache_key: str,
    data: bytes,
) -> tuple[bool, str, dict[str, Any]]:
    """
    Cross-process atomic ceiling check & write.
    Never prunes existing files; refuses new writes/growth when projected size > AUDIO_CACHE_MAX_BYTES.
    """
    resolved_dir = _resolve_cache_dir(cache_dir)
    lock_path, usage_path = _usage_paths(resolved_dir)

    alert_level: str | None = None
    final_stats: dict[str, Any]

    with _locked_file(lock_path):
        resolved_dir.mkdir(parents=True, exist_ok=True)
        audio_files, audio_bytes, tmp_bytes, scanned_at = _get_usage_under_lock(
            resolved_dir, usage_path, sweep_stale_tmp=True
        )
        target = disk_path(resolved_dir, cache_key)
        existing_size = 0
        existed = False
        try:
            if target.exists():
                existing_size = target.stat().st_size
                existed = True
        except OSError:
            existing_size = 0
            existed = False

        max_bytes = max(1, int(getattr(config, "AUDIO_CACHE_MAX_BYTES", 1024 * 1024 * 1024)))
        projected_with_tmp = audio_bytes + tmp_bytes - existing_size + len(data)
        if projected_with_tmp > max_bytes:
            final_stats = _build_stats(audio_files, audio_bytes, tmp_bytes)
            final_stats["audio_cache_status"] = "full"
            alert_level = "full"
            written = False
        else:
            tmp_file = resolved_dir / f".{cache_key}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
            try:
                tmp_file.write_bytes(data)
                os.replace(tmp_file, target)
            except Exception:
                try:
                    tmp_file.unlink(missing_ok=True)
                except OSError:
                    pass
                raise

            new_files = audio_files if existed else audio_files + 1
            new_bytes = max(0, audio_bytes - existing_size + len(data))
            _write_usage_state(
                usage_path,
                new_files,
                new_bytes,
                tmp_bytes,
                scanned_at,
                _dir_signature(resolved_dir),
            )
            final_stats = _build_stats(new_files, new_bytes, tmp_bytes)
            written = True
            if final_stats["audio_cache_status"] in ("warning", "full"):
                alert_level = final_stats["audio_cache_status"]

    if alert_level:
        maybe_trigger_audio_cache_alert(resolved_dir, alert_level, final_stats)

    return written, final_stats["audio_cache_status"], final_stats


def admit_and_write_subpath_audio(
    cache_dir: Path | None,
    subdir: str,
    filename: str,
    data: bytes,
) -> tuple[bool, str, dict[str, Any]]:
    """Atomic ceiling check & write for a subdirectory (e.g. `human/`) inside AUDIO_CACHE_DIR.

    Shares the exact same lock, usage ledger, and AUDIO_CACHE_MAX_BYTES ceiling as top-level cache files.
    """
    resolved_dir = _resolve_cache_dir(cache_dir)
    lock_path, usage_path = _usage_paths(resolved_dir)

    alert_level: str | None = None
    final_stats: dict[str, Any]

    with _locked_file(lock_path):
        sub_dir = resolved_dir / subdir
        sub_dir.mkdir(parents=True, exist_ok=True)
        audio_files, audio_bytes, tmp_bytes, scanned_at = _get_usage_under_lock(
            resolved_dir, usage_path, sweep_stale_tmp=True
        )
        target = sub_dir / filename
        existing_size = 0
        existed = False
        try:
            if target.exists():
                existing_size = target.stat().st_size
                existed = True
        except OSError:
            existing_size = 0
            existed = False

        max_bytes = max(1, int(getattr(config, "AUDIO_CACHE_MAX_BYTES", 1024 * 1024 * 1024)))
        projected_with_tmp = audio_bytes + tmp_bytes - existing_size + len(data)
        if projected_with_tmp > max_bytes:
            final_stats = _build_stats(audio_files, audio_bytes, tmp_bytes)
            final_stats["audio_cache_status"] = "full"
            alert_level = "full"
            written = False
        else:
            tmp_file = sub_dir / f".{filename}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
            try:
                tmp_file.write_bytes(data)
                os.replace(tmp_file, target)
            except Exception:
                try:
                    tmp_file.unlink(missing_ok=True)
                except OSError:
                    pass
                raise

            new_files = audio_files if existed else audio_files + 1
            new_bytes = max(0, audio_bytes - existing_size + len(data))
            _write_usage_state(
                usage_path,
                new_files,
                new_bytes,
                tmp_bytes,
                scanned_at,
                _dir_signature(resolved_dir),
            )
            final_stats = _build_stats(new_files, new_bytes, tmp_bytes)
            written = True
            if final_stats["audio_cache_status"] in ("warning", "full"):
                alert_level = final_stats["audio_cache_status"]

    if alert_level:
        maybe_trigger_audio_cache_alert(resolved_dir, alert_level, final_stats)

    return written, final_stats["audio_cache_status"], final_stats
