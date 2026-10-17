from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from middleware.rate_limiter import rate_limit
from services.import_queue import import_queue_manager
from services.phonetics_service import get_word_ipa, get_batch_ipa
from services.sheet_service import parse_google_sheet_url
from auth import get_admin_user
from models import User

router = APIRouter(tags=["Import & Scraper"])

class ScrapeQuizletRequest(BaseModel):
    url: str = Field(..., min_length=5, description="Quizlet study set URL")

class EnqueueImportRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Quizlet set URL")
    folder_id: Optional[str] = Field(None, description="Optional target folder ID")
    auto_ipa: bool = Field(True, description="Whether to automatically generate IPA")
    bypass_cache: bool = Field(False, description="Whether to force refetch without using cached result")

class PhoneticsBatchRequest(BaseModel):
    terms: List[str] = Field(..., description="List of terms to get IPA transcription for")

class ParseGoogleSheetRequest(BaseModel):
    url: str = Field(..., min_length=10, description="Google Sheet public URL")

@router.post("/api/scrape-quizlet")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="scrape_quizlet", bypass_authenticated=True)
async def scrape_quizlet(req: ScrapeQuizletRequest, request: Request):
    try:
        job_info = await import_queue_manager.enqueue(url=req.url)
        return {"success": True, **job_info}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/api/import-quizlet/enqueue")
@rate_limit(max_requests=20, window_seconds=60, endpoint_name="import_quizlet_enqueue", bypass_authenticated=True)
async def enqueue_quizlet_import(req: EnqueueImportRequest, request: Request):
    try:
        job_info = await import_queue_manager.enqueue(
            url=req.url,
            folder_id=req.folder_id,
            auto_ipa=req.auto_ipa,
            bypass_cache=req.bypass_cache,
        )
        return {
            "success": True,
            **job_info,
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/api/import-quizlet/cache/{quizlet_id}")
async def purge_quizlet_cache(quizlet_id: str, admin: User = Depends(get_admin_user)):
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
async def get_quizlet_import_status(job_id: str):
    status = import_queue_manager.get_status(job_id)
    if not status:
        raise HTTPException(status_code=404, detail="Không tìm thấy tiến trình import này.")
    return {
        "success": True,
        **status,
    }

@router.post("/api/import-quizlet/cancel/{job_id}")
async def cancel_quizlet_import(job_id: str):
    cancelled = await import_queue_manager.cancel(job_id)
    return {
        "success": cancelled,
        "message": "Đã hủy tiến trình thành công." if cancelled else "Không thể hủy (tiến trình đã bắt đầu hoặc đã hoàn thành).",
    }

@router.post("/api/phonetics/batch")
async def get_phonetics_batch(req: PhoneticsBatchRequest):
    if len(req.terms) > 50:
        raise HTTPException(status_code=400, detail="Tối đa 50 từ mỗi lần tra phiên âm.")
    return {"success": True, "phonetics": get_batch_ipa(req.terms)}

@router.get("/api/phonetics")
async def get_single_phonetic(word: str):
    return {"word": word, "ipa": get_word_ipa(word)}

@router.post("/api/parse-google-sheet")
async def parse_google_sheet(req: ParseGoogleSheetRequest):
    try:
        data = await parse_google_sheet_url(req.url)
        return data
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
