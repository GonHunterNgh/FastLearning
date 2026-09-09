from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import Optional

import config
from services.tts_service import TTSService

app = FastAPI(title="Quizlet Azure TTS & OpenCode Zen API")

# Enable CORS for frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

tts_service = TTSService()

class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, description="Text to pronounce")
    voice: Optional[str] = Field("en-US-JennyNeural", description="Azure Voice name")
    rate: Optional[str] = Field("0%", description="Speech rate adjust, e.g. -10% or 0%")
    pitch: Optional[str] = Field("0%", description="Pitch adjustment")
    speech_key: Optional[str] = Field(None, description="Optional override speech key")
    speech_region: Optional[str] = Field(None, description="Optional override speech region")

@app.get("/api/health")
async def health():
    return {
        "status": "healthy",
        "azure_configured": bool(config.SPEECH_KEY),
        "opencode_zen_configured": bool(config.OPENCODE_API_KEY),
    }

@app.post("/api/tts")
async def text_to_speech(req: TTSRequest):
    try:
        service = tts_service
        if req.speech_key or req.speech_region:
            service = TTSService(
                speech_key=req.speech_key or config.SPEECH_KEY,
                speech_region=req.speech_region or config.SPEECH_REGION,
            )

        audio_bytes, is_cached = await service.synthesize_speech(
            text=req.text,
            voice=req.voice or "en-US-JennyNeural",
            rate=req.rate or "0%",
            pitch=req.pitch or "0%",
        )

        return Response(
            content=audio_bytes,
            media_type="audio/mpeg",
            headers={
                "X-Audio-Cached": "true" if is_cached else "false",
                "Cache-Control": "public, max-age=31536000",
            },
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
