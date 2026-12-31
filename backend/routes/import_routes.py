import asyncio
import logging
import os
from typing import Annotated

from auth import get_admin_user, get_current_approved_user
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from middleware.rate_limiter import rate_limit
from models import User
from pydantic import BaseModel, Field, StringConstraints
from services.import_queue import import_queue_manager
from services.phonetics_service import get_batch_ipa, get_word_ipa
from services.sheet_service import parse_google_sheet_url

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Import & Scraper"])


def _ensure_server_quizlet_scraper_enabled() -> None:
    """Server-side Quizlet scraping is disabled by default (Extension-only policy)."""
    enabled = (os.getenv("ENABLE_SERVER_QUIZLET_SCRAPER") or "0").strip().lower() in ("1", "true", "yes")
    if not enabled:
        raise HTTPException(
            status_code=410,
            detail="Tính năng quét link Quizlet trên máy chủ đã tắt. Vui lòng dùng Extension QuizFast trên trình duyệt của bạn hoặc tab 'Dán danh sách từ'.",
        )

class ScrapeQuizletRequest(BaseModel):
    url: str = Field(..., min_length=5, description="Quizlet study set URL")

class EnqueueImportRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Quizlet set URL")
    folder_id: str | None = Field(None, description="Optional target folder ID")
    auto_ipa: bool = Field(True, description="Whether to automatically generate IPA")
    bypass_cache: bool = Field(False, description="Whether to force refetch without using cached result")

class PhoneticsBatchRequest(BaseModel):
    terms: list[Annotated[str, StringConstraints(max_length=200)]] = Field(
        ..., max_length=50, description="List of terms to get IPA transcription for"
    )

class ParseGoogleSheetRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Google Sheet public URL")

@router.post("/api/scrape-quizlet")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="scrape_quizlet", bypass_authenticated=False)
async def scrape_quizlet(
    req: ScrapeQuizletRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    _ensure_server_quizlet_scraper_enabled()
    try:
        job_info = await import_queue_manager.enqueue(url=req.url, user_id=str(current_user.id))
        return {"success": True, **job_info}
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.exception(f"Lỗi scrape_quizlet: {e}")
        raise HTTPException(status_code=500, detail="Lỗi máy chủ nội bộ. Vui lòng thử lại sau.")

@router.post("/api/import-quizlet/enqueue")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="import_quizlet_enqueue", bypass_authenticated=False)
async def enqueue_quizlet_import(
    req: EnqueueImportRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    _ensure_server_quizlet_scraper_enabled()
    try:
        job_info = await import_queue_manager.enqueue(
            url=req.url,
            folder_id=req.folder_id,
            auto_ipa=req.auto_ipa,
            bypass_cache=req.bypass_cache,
            user_id=str(current_user.id),
        )
        return {
            "success": True,
            **job_info,
        }
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.exception(f"Lỗi enqueue_quizlet_import: {e}")
        raise HTTPException(status_code=500, detail="Lỗi máy chủ nội bộ. Vui lòng thử lại sau.")

@router.delete("/api/import-quizlet/cache")
def purge_all_quizlet_cache(confirm: bool = False, admin: User = Depends(get_admin_user)):
    """(ADMIN ONLY) Purges all entries from QuizletCache (requires ?confirm=true)."""
    if not confirm:
        raise HTTPException(status_code=400, detail="Cần truyền ?confirm=true để xóa toàn bộ QuizletCache.")
    from database import SessionLocal
    from models import QuizletCache
    db = SessionLocal()
    try:
        deleted = db.query(QuizletCache).delete()
        db.commit()
        return {"success": True, "deleted_count": deleted}
    finally:
        db.close()

@router.delete("/api/import-quizlet/cache/{quizlet_id}")
def purge_quizlet_cache(quizlet_id: str, admin: User = Depends(get_admin_user)):
    """Purges a specific Quizlet set from QuizletCache table."""
    from database import SessionLocal
    from models import QuizletCache
    db = SessionLocal()
    try:
        deleted = db.query(QuizletCache).filter(QuizletCache.quizlet_id == quizlet_id).delete()
        db.commit()
        return {"success": True, "deleted_count": deleted}
    finally:
        db.close()

@router.get("/api/import-quizlet/status/{job_id}")
async def get_quizlet_import_status(
    job_id: str,
    current_user: User = Depends(get_current_approved_user),
):
    job = import_queue_manager.get_job(job_id)
    if not job or (job.user_id != str(current_user.id) and current_user.role != "admin"):
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình import này.")
    status = import_queue_manager.get_status(job_id)
    return {
        "success": True,
        **status,
    }

@router.post("/api/import-quizlet/cancel/{job_id}")
async def cancel_quizlet_import(
    job_id: str,
    current_user: User = Depends(get_current_approved_user),
):
    job = import_queue_manager.get_job(job_id)
    if not job or (job.user_id != str(current_user.id) and current_user.role != "admin"):
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình import này.")
    cancelled = await import_queue_manager.cancel(job_id)
    return {
        "success": cancelled,
        "message": "Đã hủy tiến trình thành công." if cancelled else "Không thể hủy (tiến trình đã bắt đầu hoặc đã hoàn thành).",
    }

@router.post("/api/phonetics/batch")
@rate_limit(max_requests=120, window_seconds=60, endpoint_name="phonetics_batch")
async def get_phonetics_batch(req: PhoneticsBatchRequest, request: Request):
    if len(req.terms) > 50:
        raise HTTPException(status_code=400, detail="Tối đa 50 từ mỗi lần tra phiên âm.")
    phonetics = await asyncio.to_thread(get_batch_ipa, req.terms)
    return {"success": True, "phonetics": phonetics}

@router.get("/api/phonetics")
@rate_limit(max_requests=120, window_seconds=60, endpoint_name="phonetics_single")
async def get_single_phonetic(request: Request, word: str = Query(..., max_length=200)):
    ipa = await asyncio.to_thread(get_word_ipa, word)
    return {"word": word, "ipa": ipa}

@router.post("/api/parse-google-sheet")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="parse_google_sheet", bypass_authenticated=False)
async def parse_google_sheet(
    req: ParseGoogleSheetRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    try:
        data = await parse_google_sheet_url(req.url)
        return data
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.exception(f"Lỗi parse_google_sheet: {e}")
        raise HTTPException(status_code=500, detail="Lỗi máy chủ nội bộ. Vui lòng thử lại sau.")
