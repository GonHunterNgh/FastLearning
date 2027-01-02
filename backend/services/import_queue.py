import asyncio
import time
import uuid
from typing import Any

from services.phonetics_service import get_batch_ipa
from services.quizlet_scraper import (
    extract_quizlet_id,
    get_cached_quizlet_set,
    validate_quizlet_url,
)

AVERAGE_JOB_DURATION_SEC = 8
IMPORT_JOB_TIMEOUT_SEC = 135

class ImportJob:
    def __init__(self, job_id: str, url: str, folder_id: str | None = None, auto_ipa: bool = True, bypass_cache: bool = False, user_id: str | None = None):
        self.job_id: str = job_id
        self.url: str = url
        self.user_id: str | None = user_id
        self.folder_id: str | None = folder_id
        self.auto_ipa: bool = auto_ipa
        self.bypass_cache: bool = bypass_cache
        self.status: str = "queued"  # queued | processing | completed | failed | cancelled
        self.progress_msg: str = "Đang chờ đến lượt trong hàng đợi..."
        self.progress_percent: int = 5
        self.created_at: float = time.time()
        self.started_at: float | None = None
        self.completed_at: float | None = None
        self.result: dict[str, Any] | None = None
        self.error: str | None = None

    def to_dict(self, position: int = 0, eta_seconds: int = 0) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "url": self.url,
            "folder_id": self.folder_id,
            "status": self.status,
            "position": position,
            "eta_seconds": eta_seconds,
            "progress_msg": self.progress_msg,
            "progress_percent": self.progress_percent,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "completed_at": self.completed_at,
            "result": self.result,
            "error": self.error,
        }

class ImportQueueManager:
    """
    Manages asynchronous Quizlet import jobs with strict Concurrency = 1.
    Prevents server memory exhaustion and Cloudflare/PerimeterX IP rate limits.
    """
    def __init__(self):
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._jobs: dict[str, ImportJob] = {}
        self._queued_job_ids: list[str] = []
        self._current_job_id: str | None = None
        self._worker_task: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    def start_worker(self):
        if self._worker_task is None or self._worker_task.done():
            self._worker_task = asyncio.create_task(self._worker_loop())
            print("🚀 [ImportQueue] Đã khởi chạy tiến trình hàng đợi ngầm (Concurrency = 1).")

    async def stop_worker(self):
        if self._worker_task and not self._worker_task.done():
            self._worker_task.cancel()
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
            self._worker_task = None
            print("🛑 [ImportQueue] Đã dừng tiến trình hàng đợi ngầm.")

    async def enqueue(self, url: str, folder_id: str | None = None, auto_ipa: bool = True, bypass_cache: bool = False, user_id: str | None = None) -> dict[str, Any]:
        # Validate URL immediately before queueing
        safe_url = validate_quizlet_url(url)
        if bypass_cache:
            raise ValueError(
                "Không hỗ trợ tải lại trực tiếp từ máy chủ. Vui lòng dùng QuizFast Chrome Extension để nhập bản mới nhất từ Quizlet."
            )
        job_id = f"job-{uuid.uuid4().hex[:12]}"
        job = ImportJob(job_id=job_id, url=safe_url, folder_id=folder_id, auto_ipa=auto_ipa, bypass_cache=bypass_cache, user_id=user_id)

        async with self._lock:
            # Clean up ancient jobs (> 1 hour old)
            now = time.time()
            expired = [jid for jid, j in self._jobs.items() if j.completed_at and (now - j.completed_at > 3600)]
            for jid in expired:
                del self._jobs[jid]

            user_jobs = [j for j in self._jobs.values() if j.user_id == user_id and j.status in ("queued", "processing")]
            if len(user_jobs) >= 5:
                raise ValueError("Quá nhiều job đang xử lý, thử lại sau.")
            if len(self._queued_job_ids) >= 50:
                raise ValueError("Hàng đợi đầy, thử lại sau.")

            self._jobs[job_id] = job
            self._queued_job_ids.append(job_id)
            await self._queue.put(job_id)

            pos, eta = self._calc_position_and_eta(job_id)
            return job.to_dict(position=pos, eta_seconds=eta)

    def _calc_position_and_eta(self, job_id: str) -> tuple[int, int]:
        job = self._jobs.get(job_id)
        if not job:
            return 0, 0

        if job.status == "processing":
            elapsed = time.time() - (job.started_at or time.time())
            # Multi-tier dynamic ETA:
            # Stage 1: Quick scrape or cache hit (< 12s)
            # Stage 2: ScraperAPI fallback / large set parsing (12s - 35s)
            # Hard ceiling: IMPORT_JOB_TIMEOUT_SEC (75s)
            if elapsed < 12:
                remaining = max(3, int(16 - elapsed))
            elif elapsed < 35:
                remaining = max(3, int(42 - elapsed))
            else:
                remaining = max(1, int(IMPORT_JOB_TIMEOUT_SEC - elapsed))
            return 0, remaining

        if job.status == "queued":
            try:
                idx = self._queued_job_ids.index(job_id)
                position = idx + 1
            except ValueError:
                position = 1

            # Estimate current processing remaining
            current_remaining = 0
            if self._current_job_id and self._current_job_id in self._jobs:
                cur_job = self._jobs[self._current_job_id]
                if cur_job.started_at:
                    cur_elapsed = time.time() - cur_job.started_at
                    current_remaining = max(1, int(AVERAGE_JOB_DURATION_SEC - cur_elapsed))
                else:
                    current_remaining = AVERAGE_JOB_DURATION_SEC

            eta = current_remaining + ((position - 1) * AVERAGE_JOB_DURATION_SEC)
            return position, eta

        return 0, 0

    def get_job(self, job_id: str) -> ImportJob | None:
        return self._jobs.get(job_id)

    def get_status(self, job_id: str) -> dict[str, Any] | None:
        job = self._jobs.get(job_id)
        if not job:
            return None
        pos, eta = self._calc_position_and_eta(job_id)
        return job.to_dict(position=pos, eta_seconds=eta)

    async def cancel(self, job_id: str) -> bool:
        async with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False

            if job.status == "queued":
                job.status = "cancelled"
                job.progress_msg = "Đã hủy bởi người dùng."
                if job_id in self._queued_job_ids:
                    self._queued_job_ids.remove(job_id)
                return True

            return False

    async def _worker_loop(self):
        """Worker loop strictly executing 1 job at a time (Concurrency = 1)."""
        while True:
            try:
                job_id = await self._queue.get()
            except asyncio.CancelledError:
                break

            async with self._lock:
                if job_id in self._queued_job_ids:
                    self._queued_job_ids.remove(job_id)

                job = self._jobs.get(job_id)
                if not job or job.status == "cancelled":
                    self._queue.task_done()
                    continue

                self._current_job_id = job_id
                job.status = "processing"
                job.started_at = time.time()
                job.progress_msg = "Đang kết nối Quizlet và trích xuất thẻ từ vựng..."
                job.progress_percent = 25

            # Execute scrape outside lock so status requests are not blocked
            try:
                safe_url = validate_quizlet_url(job.url)
                quizlet_id = extract_quizlet_id(safe_url)
                
                # Step 1: Cache-only lookup (server-side Quizlet scraping disabled; use Extension for uncached sets)
                result = await asyncio.to_thread(get_cached_quizlet_set, quizlet_id) if quizlet_id else None
                if not result or not result.terms:
                    raise ValueError(
                        "Bộ từ này chưa có trong bộ nhớ đệm. Vui lòng dùng QuizFast Chrome Extension để nhập trực tiếp từ Quizlet."
                    )

                job.progress_msg = f"Đã trích xuất {len(result.terms)} từ. Đang xử lý phiên âm..."
                job.progress_percent = 65

                # Step 2: Auto generate IPA if requested
                cards_terms = result.terms
                if job.auto_ipa:
                    missing = [t["term"] for t in cards_terms if not t.get("ipa")]
                    if missing:
                        try:
                            # Chạy qua threadpool để không khóa event loop của worker khi bộ thẻ lớn
                            ipa_map = await asyncio.to_thread(get_batch_ipa, missing)
                            for t in cards_terms:
                                if not t.get("ipa") and t["term"] in ipa_map:
                                    t["ipa"] = ipa_map[t["term"]]
                        except Exception as ipa_err:
                            print(f"[ImportQueue] Lỗi gán IPA tự động: {ipa_err}")

                job.progress_msg = (
                    f"Nhận được {len(cards_terms)}/{result.total_declared} từ (Quizlet giới hạn xem trước). Hãy dùng Dán text để lấy đủ!"
                    if result.is_truncated
                    else "Hoàn tất nhập học phần!"
                )
                job.progress_percent = 100
                job.status = "completed"
                job.completed_at = time.time()
                job.result = {
                    "title": result.title or "Học phần Quizlet",
                    "count": len(cards_terms),
                    "terms": cards_terms,
                    "quizlet_id": quizlet_id or "",
                    "folder_id": job.folder_id,
                    "is_truncated": result.is_truncated,
                    "total_declared": result.total_declared,
                }
                print(f"✅ [ImportQueue] Job {job_id} hoàn tất: {result.title} ({len(cards_terms)} từ). Truncated: {result.is_truncated}")

            except Exception as e:
                job.status = "failed"
                job.completed_at = time.time()
                job.error = str(e)
                job.progress_msg = f"Lỗi: {e!s}"
                job.progress_percent = 100
                print(f"❌ [ImportQueue] Job {job_id} thất bại: {e}")

            finally:
                async with self._lock:
                    self._current_job_id = None
                self._queue.task_done()

# Global Singleton instance
import_queue_manager = ImportQueueManager()
