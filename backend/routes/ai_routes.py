import re
import logging
from typing import Optional, List
from fastapi import APIRouter, HTTPException, Request, Depends
from pydantic import BaseModel, Field

from models import User
from auth import get_current_approved_user
from services.ai_service import AIService, AIServiceUnavailableError
from middleware.rate_limiter import rate_limit

logger = logging.getLogger(__name__)

router = APIRouter(tags=["AI"])

ai_service = AIService()

class EnrichRequest(BaseModel):
    words: List[str] = Field(..., min_length=1, max_length=50, description="List of English words to enrich (max 50 words)")
    api_key: Optional[str] = Field(None, description="Optional override API key")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")
    model: Optional[str] = Field(None, description="Model name, e.g. llama-3.3-70b-versatile or zen-default")

class SuggestWordRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=100, description="Word to suggest details for (1-100 chars)")
    api_key: Optional[str] = Field(None, description="Optional override API key")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")

class TranslateExampleRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000, description="English example sentence to translate")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")

class SenseItem(BaseModel):
    id: Optional[str] = Field(None, description="Sense ID")
    pos: Optional[str] = Field(None, description="Part of speech")
    definition: str = Field(..., description="Vietnamese definition")

class SenseExamplesRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=100, description="Target word")
    senses: List[SenseItem] = Field(..., min_length=1, max_length=10, description="List of senses")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")
    api_key: Optional[str] = Field(None, description="Optional override API key")

class BatchFillItem(BaseModel):
    id: str = Field(..., description="Card ID")
    term: str = Field(..., min_length=1, max_length=150, description="English term")
    definition: str = Field("", min_length=0, max_length=500, description="Definition serving as semantic anchor")
    pos: Optional[str] = Field(None, description="Part of speech tag (n, v, adj...)")
    needs_ipa: bool = Field(False, description="Whether to also generate US IPA for this term")

class BatchFillExamplesRequest(BaseModel):
    items: List[BatchFillItem] = Field(..., min_length=1, max_length=50, description="List of items to fill (max 50)")
    api_key: Optional[str] = Field(None, description="Optional override API key")
    groq_api_key: Optional[str] = Field(None, description="Optional override Groq API key")

@router.post("/api/ai/enrich")
@rate_limit(max_requests=10, window_seconds=60, endpoint_name="ai_enrich", bypass_authenticated=False)
async def enrich_vocabulary(
    req: EnrichRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    try:
        results = await ai_service.enrich_words(
            words=req.words,
            api_key=req.api_key,
            model=req.model,
            groq_api_key=req.groq_api_key,
        )
        return {"success": True, "cards": results}
    except Exception as e:
        logger.exception(f"Lỗi enrich_vocabulary: {e}")
        raise HTTPException(status_code=500, detail="Lỗi xử lý, vui lòng thử lại.")

@router.post("/api/ai/suggest")
@rate_limit(max_requests=30, window_seconds=60, endpoint_name="ai_suggest", bypass_authenticated=False)
async def suggest_word(
    req: SuggestWordRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    clean_word = (req.word or "").strip()
    if not clean_word:
        raise HTTPException(status_code=400, detail="Từ vựng không được để trống.")

    try:
        suggestion = await ai_service.suggest_word_details(
            word=clean_word,
            groq_api_key=req.groq_api_key,
            api_key=req.api_key,
        )
        return {"success": True, "suggestion": suggestion}
    except HTTPException:
        raise
    except (AIServiceUnavailableError, RuntimeError) as e:
        logger.warning(f"AI service unavailable for suggest: {e}")
        raise HTTPException(status_code=503, detail="Dịch vụ AI hiện không khả dụng. Vui lòng thử lại sau.")
    except ValueError as e:
        if str(e) == "Từ vựng không được để trống.":
            raise HTTPException(status_code=400, detail="Từ vựng không được để trống.")
        logger.exception(f"Unexpected ValueError in suggest_word: {e}")
        raise HTTPException(status_code=500, detail="Lỗi máy chủ nội bộ. Vui lòng thử lại sau.")
    except Exception as e:
        logger.exception(f"Lỗi suggest_word: {e}")
        raise HTTPException(status_code=500, detail="Lỗi máy chủ nội bộ. Vui lòng thử lại sau.")

@router.post("/api/ai/sense-examples")
@rate_limit(max_requests=30, window_seconds=60, endpoint_name="sense_examples", bypass_authenticated=False)
async def generate_sense_examples_route(
    req: SenseExamplesRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    try:
        senses_dict = [{"id": s.id, "pos": s.pos, "definition": s.definition} for s in req.senses]
        examples = await ai_service.generate_sense_examples(
            word=req.word,
            senses=senses_dict,
            groq_api_key=req.groq_api_key,
            api_key=req.api_key,
        )
        return {"success": True, "examples": examples}
    except Exception as e:
        logger.exception(f"Lỗi generate_sense_examples: {e}")
        raise HTTPException(status_code=500, detail="Lỗi xử lý, vui lòng thử lại.")

@router.post("/api/ai/translate-example")
@rate_limit(max_requests=60, window_seconds=3600, endpoint_name="translate_example", bypass_authenticated=False)
async def translate_example_sentence(
    req: TranslateExampleRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    raw_text = req.text.strip()
    if not raw_text:
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp câu ví dụ cần dịch.")

    # Strip term / POS header if user sent whole card term
    clean_sentence = raw_text
    if "\n" in raw_text:
        lines = [l.strip() for l in raw_text.splitlines() if l.strip()]
        clean_sentence = " ".join(lines[1:]) if len(lines) > 1 else lines[0]

    # Strip any dangling (v), (n) tags
    clean_sentence = re.sub(r"\s*\([^)]*\)", "", clean_sentence).strip()
    if not clean_sentence:
        raise HTTPException(status_code=400, detail="Không tìm thấy câu ví dụ hợp lệ sau khi làm sạch.")

    from services.llm_router import llm_router
    translated = await llm_router.translate_text(
        text=clean_sentence,
        source_lang="en",
        target_lang="vi",
        custom_key=req.groq_api_key
    )

    return {
        "success": True,
        "original_text": clean_sentence,
        "translated_text": translated,
    }

@router.post("/api/ai/batch-fill-examples")
@rate_limit(max_requests=15, window_seconds=60, endpoint_name="batch_fill_examples", bypass_authenticated=False)
async def batch_fill_examples_route(
    req: BatchFillExamplesRequest,
    request: Request,
    current_user: User = Depends(get_current_approved_user),
):
    if len(req.items) > 50:
        raise HTTPException(status_code=400, detail="Mỗi lượt xử lý tối đa 50 từ.")

    try:
        items_data = [item.model_dump() for item in req.items]
        res = await ai_service.batch_fill_examples(
            items=items_data,
            groq_api_key=req.groq_api_key,
            api_key=req.api_key,
        )
        # Upstream AI fail toàn bộ (không sinh được kết quả nào cho các item chưa có
        # trong cache): trả tín hiệu lỗi thật thay vì HTTP 200 với 0 kết quả, để
        # frontend retry theo backoff/Retry-After thay vì báo "thành công 0 từ".
        upstream_error = res.get("upstream_error") if isinstance(res, dict) else None
        if upstream_error and not res.get("results"):
            status = upstream_error.get("status")
            retry_after = upstream_error.get("retry_after")
            if status in (429, 413):
                raise HTTPException(
                    status_code=429,
                    detail="AI đang quá tải (vượt giới hạn tốc độ). Vui lòng thử lại sau ít giây.",
                    headers={"Retry-After": str(retry_after or 20)},
                )
            raise HTTPException(
                status_code=502,
                detail="Máy chủ AI tạm thời không phản hồi. Vui lòng thử lại sau.",
                headers={"Retry-After": str(retry_after or 5)},
            )
        return res
    except HTTPException:
        raise
    except Exception as e:
        logger.exception(f"Lỗi batch_fill_examples: {e}")
        raise HTTPException(status_code=500, detail="Lỗi xử lý hàng loạt ví dụ, vui lòng thử lại.")

