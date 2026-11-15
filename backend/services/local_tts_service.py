"""Local TTS thay Azure: free, offline, chay tren GPU may nha.

Drop-in thay `TTSService` (cung signature, cung key cache md5 nen tai dung
toan bo `cache/audio/` cu: tu Azure co san giu nguyen, tu moi sinh bang MLX).

Mo 1 dong trong `backend/main.py` de bat:
    from services.tts_service import TTSService          # cu (ton tien)
    from services.local_tts_service import LocalTTSService as TTSService  # moi (free)

Cai dat:
  Mac Apple Silicon : pip install -e "git+https://github.com/ailuntx/OmniVoice-MLX.git#egg=omnivoice[mlx]"
  Server Linux GPU  : pip install git+https://github.com/k2-fsa/OmniVoice.git  (can CUDA)
  Chua cai gi ca    : van import duoc, chi loi khi goi synthesize (bao ro thieu gi).

Giong: mac dinh dung voice-design (khong can file mau, giong dem trong
`audio mau/`). Muon clone sat giong Azure cu (vd Sonia) thi tha file vao
`backend/assets/voice_refs/<voice>.wav` + `.txt` transcript, tu nhan.
"""

from __future__ import annotations

import asyncio
import os
import platform
import re
import tempfile
import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import config
from services.tts_service import (
    atomic_write_bytes,
    clean_text_for_tts,
    normalize_for_cache,
    validate_ssml_params,
)
from services.voice_slots import VOICE_SLOTS

# id -> instruct voice-design (tai dung bang canonical, khong dinh nghia lai).
VOICE_INSTRUCT: Dict[str, str] = {s["id"]: s["instruct"] for s in VOICE_SLOTS}

REF_DIR = Path(__file__).resolve().parent.parent / "assets" / "voice_refs"

_lock = threading.Lock()
_model = None
_model_kind = None  # "mlx" | "torch"


def _load_model():
    global _model, _model_kind
    if _model is not None:
        return _model, _model_kind
    with _lock:
        if _model is not None:
            return _model, _model_kind
        # Mac ARM + co mlx -> backend MLX (nhanh, on hai). # ponytail: 1 backend/lan chay, khong abstraction factory.
        if platform.machine() == "arm64":
            try:
                from omnivoice.mlx import OmniVoiceMLX

                _model = OmniVoiceMLX.from_pretrained("k2-fsa/OmniVoice", dtype="float16")
                _model_kind = "mlx"
                return _model, _model_kind
            except ImportError:
                pass
        try:
            import torch
            from omnivoice import OmniVoice

            device = "cuda:0" if torch.cuda.is_available() else ("mps" if platform.machine() == "arm64" else "cpu")
            _model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map=device, dtype=torch.float16)
            _model_kind = "torch"
            return _model, _model_kind
        except ImportError as e:
            raise RuntimeError(
                "Chua cai omnivoice. Mac: pip install 'omnivoice[mlx]'. "
                "Linux GPU: pip install git+https://github.com/k2-fsa/OmniVoice.git"
            ) from e


def _rate_to_speed(rate: str) -> float:
    m = re.match(r"^([+-]?)(\d{1,3})%$", (rate or "0%").strip())
    if not m:
        return 1.0
    return max(0.5, min(2.0, 1.0 + (int(m.group(2)) / 100.0) * (1 if m.group(1) != "-" else -1)))


class LocalTTSService:
    def __init__(self, cache_dir: Optional[Path] = None, num_step: int = 32):
        self.cache_dir = Path(cache_dir or config.AUDIO_CACHE_DIR)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.num_step = num_step

    def get_cached_file(self, text: str, voice: str = "en-GB-SoniaNeural",
                        rate: str = "0%", pitch: str = "0%") -> Optional[Path]:
        voice, rate, pitch = validate_ssml_params(voice, rate, pitch)
        if pitch != "0%":
            return None
        if rate != "0%" and _model_kind != "torch":
            return None
        f = self.cache_dir / f"{normalize_for_cache(f'{clean_text_for_tts(text)}_{rate}_{pitch}', voice)}.mp3"
        return f if f.exists() else None

    def _voice_kwargs(self, voice: str) -> dict:
        ref_wav = REF_DIR / f"{voice}.wav"
        ref_txt = REF_DIR / f"{voice}.txt"
        if ref_wav.exists() and ref_txt.exists():  # clone sat giong cu
            return {"ref_audio": str(ref_wav), "ref_text": ref_txt.read_text().strip()}
        if voice in VOICE_INSTRUCT:
            return {"instruct": VOICE_INSTRUCT[voice]}
        return {}  # auto voice

    async def synthesize_speech(self, text: str, voice: str = "en-GB-SoniaNeural",
                                rate: str = "0%", pitch: str = "0%") -> Tuple[bytes, bool]:
        voice, rate, pitch = validate_ssml_params(voice, rate, pitch)
        if pitch != "0%":
            raise ValueError(f"Local TTS không hỗ trợ điều chỉnh pitch (nhận được '{pitch}', chỉ hỗ trợ '0%').")

        cleaned = clean_text_for_tts(text)
        key = normalize_for_cache(f"{cleaned}_{rate}_{pitch}", voice)
        f = self.cache_dir / f"{key}.mp3"

        if rate == "0%":
            if await asyncio.to_thread(f.exists):
                return await asyncio.to_thread(f.read_bytes), True
        else:
            kind = _model_kind
            if kind is None:
                _, kind = await asyncio.to_thread(_load_model)
            if kind != "torch":
                raise ValueError(f"Local TTS backend MLX không hỗ trợ điều chỉnh tốc độ đọc (nhận được '{rate}', chỉ hỗ trợ '0%').")
            if await asyncio.to_thread(f.exists):
                return await asyncio.to_thread(f.read_bytes), True

        def _render():
            model, kind = _load_model()
            if kind == "mlx" and rate != "0%":
                raise ValueError(f"Local TTS backend MLX không hỗ trợ điều chỉnh tốc độ đọc (nhận được '{rate}', chỉ hỗ trợ '0%').")

            kw = {"text": cleaned, "num_step": self.num_step,
                  **self._voice_kwargs(voice)}
            if kind == "torch":
                kw["speed"] = _rate_to_speed(rate)
            with _lock:  # generate khong thread-safe
                audio = model.generate(**kw)[0]

            import soundfile as sf

            fd, tmp_path_str = tempfile.mkstemp(dir=str(f.parent), prefix=f"{f.name}.", suffix=".tmp")
            os.close(fd)
            tmp = Path(tmp_path_str)
            try:
                sf.write(str(tmp), audio, model.sampling_rate, format="MP3", bitrate_mode="VARIABLE")
                os.chmod(tmp, 0o644)
                os.replace(tmp, f)
                return f.read_bytes()
            finally:
                if tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass

        return await asyncio.to_thread(_render), False

    async def prefetch_words(self, words: List[str], voice: str = "en-GB-SoniaNeural",
                             rate: str = "0%", pitch: str = "0%") -> Dict:
        ok = cached = 0
        errors = []
        for w in words:
            w = (w or "").strip()
            if not w:
                continue
            try:
                _, hit = await self.synthesize_speech(w, voice=voice, rate=rate, pitch=pitch)
                cached, ok = cached + hit, ok + (not hit)
            except Exception as e:  # noqa: BLE001 - gop loi theo dung shape TTSService
                errors.append({"word": w, "error": str(e)})
        return {"total": len(words), "cached": cached, "synthesized": ok, "errors": len(errors)}
