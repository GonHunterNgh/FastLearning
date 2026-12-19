"""Pronunciation Assessment API Routes (Prefix: /api/pronunciation).

Endpoints:
- POST /api/pronunciation/phonemes -> Text to IPA, discrete phoneme tokens, and CMU39 visemes.
- POST /api/pronunciation/assess   -> Phoneme-level alignment, scoring, visemes, and Vietnamese coaching tips
                                      (Tier 1 deterministic always-on + optional Tier 2 OPENPRONOUNCE_ENABLED=1).
"""

from __future__ import annotations

import asyncio
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, status
from middleware.rate_limiter import (
    get_authenticated_user_payload,
    limiter,
    resolve_client_ip,
)
from pydantic import BaseModel, Field, field_validator
from services.pronunciation_service import (
    assess_pronunciation,
    run_in_pronunciation_executor,
    text_to_phonemes,
)

router = APIRouter(prefix="/api/pronunciation", tags=["Pronunciation"])


class PhonemesRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=300, description="English text to transcribe (1..300 chars)")
    accent: Literal["us", "uk"] = Field("us", description="Target accent: 'us' or 'uk'")

    @field_validator("text")
    @classmethod
    def _validate_non_blank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("text must not be empty or whitespace only")
        return value


class PronunciationAssessRequest(BaseModel):
    expected_text: str = Field(..., min_length=1, max_length=300, description="Target English text (1..300 chars)")
    spoken_transcript: str = Field("", min_length=0, max_length=400, description="Spoken transcript (0..400 chars)")
    accent: Literal["us", "uk"] = Field("us", description="Target accent: 'us' or 'uk'")
    duration_ms: int | None = Field(None, ge=0, le=60000, description="Optional recording duration in milliseconds")
    audio_base64: str | None = Field(None, max_length=3_500_000, description="Optional base64 audio for Tier 2 adapter")

    @field_validator("expected_text")
    @classmethod
    def _validate_non_blank_expected(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("expected_text must not be empty or whitespace only")
        return value


async def _check_pronunciation_rate_limit(
    request: Request,
    bucket: str,
    *,
    user_limit: int,
    guest_limit: int,
    window_seconds: int = 60,
) -> None:
    """Lightweight per-user / per-IP sliding-window rate limit consistent with other routes."""
    payload = await asyncio.to_thread(get_authenticated_user_payload, request)
    if isinstance(payload, dict) and payload.get("sub"):
        if payload.get("role") == "admin":
            return
        if limiter.is_rate_limited(f"user:{payload['sub']}:{bucket}", user_limit, window_seconds):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Bạn luyện phát âm hơi nhanh, vui lòng thử lại sau giây lát.",
                headers={"Retry-After": str(window_seconds)},
            )
        return

    ip = resolve_client_ip(request)
    if limiter.is_rate_limited(f"guest:{ip}:{bucket}", guest_limit, window_seconds):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Bạn gửi yêu cầu chấm phát âm quá nhanh, vui lòng thử lại sau ít phút.",
            headers={"Retry-After": str(window_seconds)},
        )


@router.post("/phonemes")
async def get_pronunciation_phonemes(body: PhonemesRequest, request: Request):
    await _check_pronunciation_rate_limit(
        request,
        "pronunciation_phonemes",
        user_limit=120,
        guest_limit=45,
    )
    return await run_in_pronunciation_executor(text_to_phonemes, body.text, accent=body.accent)


@router.post("/assess")
async def assess_pronunciation_endpoint(body: PronunciationAssessRequest, request: Request):
    await _check_pronunciation_rate_limit(
        request,
        "pronunciation_assess",
        user_limit=90,
        guest_limit=30,
    )
    return await assess_pronunciation(
        expected_text=body.expected_text,
        spoken_transcript=body.spoken_transcript,
        accent=body.accent,
        duration_ms=body.duration_ms,
        audio_base64=body.audio_base64,
    )
