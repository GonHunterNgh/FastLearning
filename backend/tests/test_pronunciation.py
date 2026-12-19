import asyncio
import base64
import shutil
import subprocess
import sys
import threading
import time
import types
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from main import app
from routes.pronunciation_routes import PronunciationAssessRequest
from services import pronunciation_service
from services.pronunciation_service import (
    APPROX_COST,
    FULL_COST,
    MAX_DECODED_AUDIO_BYTES,
    VALID_CMU39_VISEMES,
    assess_pronunciation,
    lookup_word_ipa,
    phoneme_substitution_cost,
    phonemes_to_visemes,
    text_to_phonemes,
    tokenize_ipa,
)

client = TestClient(app)


# ---------------------------------------------------------------------------
# Unit tests: IPA Tokenizer, Visemes, Weighted Substitution Cost, G2P/espeak
# ---------------------------------------------------------------------------
def test_tokenize_ipa_handles_diphthongs_affricates_and_long_vowels():
    # Diphthongs
    assert tokenize_ipa("/eɪ aɪ ɔɪ oʊ əʊ aʊ ɪə eə ʊə/") == [
        "eɪ", "aɪ", "ɔɪ", "oʊ", "əʊ", "aʊ", "ɪə", "eə", "ʊə"
    ]
    # Affricates (standard + eng_to_ipa ligatures)
    assert tokenize_ipa("/tʃɜːtʃ dʒʌdʒ/") == ["tʃ", "ɜː", "tʃ", "dʒ", "ʌ", "dʒ"]
    assert tokenize_ipa("/ˈfɔrʧən ʤəʤ/") == ["f", "ɔ", "ɹ", "tʃ", "ə", "n", "dʒ", "ə", "dʒ"]
    # Long vowels
    assert tokenize_ipa("/iː uː ɑː ɔː ɜː/") == ["iː", "uː", "ɑː", "ɔː", "ɜː"]


def test_all_ipa_phonemes_map_to_valid_cmu39_visemes():
    sample = (
        "p b m f v θ ð t d n s z ʃ ʒ tʃ dʒ k ɡ ŋ l ɹ w j h "
        "iː ɪ ɛ æ ɑː ɔː ɒ ʌ ə ɜː uː ʊ eɪ aɪ ɔɪ oʊ əʊ aʊ ɪə eə ʊə"
    )
    tokens = tokenize_ipa(sample)
    visemes = phonemes_to_visemes(tokens)
    assert len(visemes) == len(tokens)
    assert all(v in VALID_CMU39_VISEMES for v in visemes)
    assert phonemes_to_visemes([]) == ["REST"]


def test_weighted_phonetic_substitution_costs():
    # Exact matches & canonical equivalents
    assert phoneme_substitution_cost("θ", "θ") == 0.0
    assert phoneme_substitution_cost("ɹ", "r") == 0.0
    assert phoneme_substitution_cost("ɡ", "g") == 0.0
    assert phoneme_substitution_cost("ɛ", "e") == 0.0

    # Close articulatory / voicing / tense-lax pairs -> 0.45
    close_pairs = [
        ("θ", "t"), ("θ", "s"), ("ð", "d"), ("ð", "z"),
        ("ʃ", "s"), ("ʒ", "z"), ("tʃ", "ʃ"), ("tʃ", "t"),
        ("dʒ", "ʒ"), ("dʒ", "d"), ("iː", "ɪ"), ("uː", "ʊ"),
        ("æ", "ɛ"), ("æ", "e"), ("l", "ɹ"), ("l", "r"),
        ("p", "b"), ("t", "d"), ("k", "ɡ"), ("f", "v"), ("v", "w"),
    ]
    for a, b in close_pairs:
        assert phoneme_substitution_cost(a, b) == APPROX_COST, f"Expected approx for {a}<->{b}"
        assert phoneme_substitution_cost(b, a) == APPROX_COST, f"Expected symmetric approx for {b}<->{a}"

    # Unrelated pairs -> 1.0
    assert phoneme_substitution_cost("p", "iː") == FULL_COST
    assert phoneme_substitution_cost("θ", "m") == FULL_COST
    assert phoneme_substitution_cost("k", "aʊ") == FULL_COST


def test_deterministic_oov_g2p_without_espeak(monkeypatch):
    lookup_word_ipa.cache_clear()
    monkeypatch.setattr(shutil, "which", lambda _cmd: None)

    oov = "blorptation"
    res1 = text_to_phonemes(oov, accent="us")
    res2 = text_to_phonemes(oov, accent="us")
    assert res1 == res2
    assert len(res1["words"]) == 1
    assert res1["words"][0]["phonemes"]
    assert all(v in VALID_CMU39_VISEMES for v in res1["words"][0]["visemes"])
    assert "ʃ" in res1["words"][0]["phonemes"]


def test_optional_espeak_subprocess_strict_argv_and_timeout_fallback(monkeypatch):
    lookup_word_ipa.cache_clear()
    monkeypatch.setattr(shutil, "which", lambda cmd: "/usr/bin/espeak-ng" if cmd == "espeak-ng" else None)

    captured_calls = []

    def _fake_run(argv, **kwargs):
        captured_calls.append((argv, kwargs))
        assert isinstance(argv, list), "espeak-ng must be called with argv list, never shell string"
        assert kwargs.get("shell", False) is False
        assert kwargs.get("timeout") == 1.5
        assert "--" in argv
        return subprocess.CompletedProcess(argv, 0, stdout="zˈɑːɹkɪŋ\n", stderr="")

    monkeypatch.setattr(subprocess, "run", _fake_run)
    ipa = lookup_word_ipa("zarking", accent="uk")
    assert "z" in ipa
    assert len(captured_calls) == 1
    assert captured_calls[0][0][:5] == ["/usr/bin/espeak-ng", "--ipa", "-q", "-v", "en-gb"]

    # Verify TimeoutExpired falls back cleanly to deterministic G2P
    lookup_word_ipa.cache_clear()

    def _timeout_run(argv, **kwargs):
        raise subprocess.TimeoutExpired(argv, 1.5)

    monkeypatch.setattr(subprocess, "run", _timeout_run)
    ipa_fallback = lookup_word_ipa("zarking", accent="us")
    assert ipa_fallback != ""


# ---------------------------------------------------------------------------
# FastAPI Endpoint Tests: POST /api/pronunciation/phonemes
# ---------------------------------------------------------------------------
def test_phonemes_endpoint_us_and_uk_accents():
    r_us = client.post("/api/pronunciation/phonemes", json={"text": "water schedule car go", "accent": "us"})
    r_uk = client.post("/api/pronunciation/phonemes", json={"text": "water schedule car go", "accent": "uk"})

    assert r_us.status_code == 200
    assert r_uk.status_code == 200
    us_data = r_us.json()
    uk_data = r_uk.json()

    assert us_data["ipa_text"].startswith("/") and us_data["ipa_text"].endswith("/")
    assert uk_data["ipa_text"].startswith("/") and uk_data["ipa_text"].endswith("/")
    assert us_data["ipa_text"] != uk_data["ipa_text"]

    assert len(us_data["words"]) == 4
    assert len(uk_data["words"]) == 4

    # Check specific US vs UK contrasts
    us_by_word = {w["word"]: w for w in us_data["words"]}
    uk_by_word = {w["word"]: w for w in uk_data["words"]}

    assert "ɹ" in us_by_word["car"]["phonemes"]
    assert "ɹ" not in uk_by_word["car"]["phonemes"]
    assert "sk" in us_by_word["schedule"]["ipa"]
    assert "ʃ" in uk_by_word["schedule"]["phonemes"]
    assert "oʊ" in us_by_word["go"]["phonemes"]
    assert "əʊ" in uk_by_word["go"]["phonemes"]

    for payload in (us_data, uk_data):
        for w in payload["words"]:
            assert w["phonemes"]
            assert len(w["visemes"]) == len(w["phonemes"])
            assert all(v in VALID_CMU39_VISEMES for v in w["visemes"])


# ---------------------------------------------------------------------------
# FastAPI Endpoint Tests: POST /api/pronunciation/assess
# ---------------------------------------------------------------------------
def test_assess_exact_match_returns_100():
    resp = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "I think sheep are nice",
            "spoken_transcript": "I think sheep are nice",
            "accent": "us",
            "duration_ms": 1800,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["score"] == 100
    assert data["engine"] == "phoneme_aligner"
    assert data["phoneme_error_rate"] == 0.0
    assert data["word_error_rate"] == 0.0
    assert data["expected_ipa"] == data["heard_ipa"]
    assert data["coaching_tips_vi"] == []
    assert len(data["words"]) == 5
    for w in data["words"]:
        assert w["status"] == "ok"
        assert w["confidence"] == 1.0
        assert all(p["status"] == "ok" and p["tip_vi"] is None for p in w["phonemes"])
        assert all(v in VALID_CMU39_VISEMES for v in w["visemes"])


def test_assess_vietnamese_near_miss_thin_to_tin():
    resp = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin", "spoken_transcript": "tin", "accent": "us"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["engine"] == "phoneme_aligner"
    assert 0 < data["score"] < 100
    assert len(data["words"]) == 1
    w = data["words"][0]
    assert w["word"] == "thin"
    assert w["status"] == "approx"
    assert w["expected_ipa"] == "/θɪn/"
    assert w["heard_ipa"] == "/tɪn/"
    assert w["visemes"] == ["TH", "IH", "N"]

    first_ph = w["phonemes"][0]
    assert first_ph["expected"] == "θ"
    assert first_ph["heard"] == "t"
    assert first_ph["status"] == "approx"
    assert first_ph["tip_vi"] is not None and "/θ/" in first_ph["tip_vi"]
    assert any("/θ/" in tip for tip in data["coaching_tips_vi"])


def test_assess_vietnamese_near_miss_sheep_to_ship():
    resp = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "sheep", "spoken_transcript": "ship", "accent": "uk"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert 0 < data["score"] < 100
    w = data["words"][0]
    assert w["status"] == "approx"
    vowel_ph = next(p for p in w["phonemes"] if p["expected"] == "iː")
    assert vowel_ph["heard"] == "ɪ"
    assert vowel_ph["status"] == "approx"
    assert vowel_ph["tip_vi"] is not None and "/iː/" in vowel_ph["tip_vi"]
    assert any("/iː/" in tip for tip in data["coaching_tips_vi"])


@pytest.mark.parametrize(
    "expected,spoken,target_phoneme,expected_tip_token",
    [
        ("she", "see", "ʃ", "/ʃ/"),
        ("this", "dis", "ð", "/ð/"),
        ("fool", "full", "uː", "/uː/"),
        ("light", "right", "l", "/l/"),
        ("bad", "bed", "æ", "/æ/"),
    ],
)
def test_assess_vietnamese_learner_minimal_pairs(expected, spoken, target_phoneme, expected_tip_token):
    resp = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": expected, "spoken_transcript": spoken, "accent": "us"},
    )
    assert resp.status_code == 200
    data = resp.json()
    w = data["words"][0]
    assert w["status"] == "approx"
    matched = [p for p in w["phonemes"] if p["expected"] == target_phoneme]
    assert matched, f"Expected phoneme {target_phoneme} in {w['phonemes']}"
    assert matched[0]["status"] == "approx"
    assert matched[0]["tip_vi"] and expected_tip_token in matched[0]["tip_vi"]
    assert any(expected_tip_token in t for t in data["coaching_tips_vi"])


def test_assess_missing_final_consonant_triggers_vietnamese_final_tip():
    resp = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "cat", "spoken_transcript": "ca", "accent": "us"},
    )
    assert resp.status_code == 200
    data = resp.json()
    final_t = next(p for p in data["words"][0]["phonemes"] if p["expected"] == "t")
    assert final_t["status"] == "miss"
    assert final_t["heard"] is None
    assert final_t["tip_vi"] and "Âm cuối /t/" in final_t["tip_vi"]


def test_assess_missing_words_in_multi_word_sentence():
    resp = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "I think sheep are nice",
            "spoken_transcript": "I think nice",
            "accent": "us",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    statuses = {w["word"]: w["status"] for w in data["words"]}
    assert statuses["I"] == "ok"
    assert statuses["think"] == "ok"
    assert statuses["nice"] == "ok"
    assert statuses["sheep"] == "miss"
    assert statuses["are"] == "miss"
    assert data["word_error_rate"] == pytest.approx(0.4, abs=1e-4)
    assert 0 < data["score"] < 80
    assert len(data["coaching_tips_vi"]) <= 3


def test_assess_empty_spoken_transcript():
    resp = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin sheep", "spoken_transcript": "", "accent": "us"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["score"] == 0
    assert data["phoneme_error_rate"] == 1.0
    assert data["word_error_rate"] == 1.0
    assert data["heard_ipa"] == ""
    assert all(w["status"] == "miss" and w["confidence"] == 0.0 for w in data["words"])
    assert 1 <= len(data["coaching_tips_vi"]) <= 3


def test_assess_mild_pacing_penalty_for_wildly_short_multiword_duration():
    r_normal = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "hello world",
            "spoken_transcript": "hello world",
            "duration_ms": 900,
        },
    )
    r_too_fast = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "hello world",
            "spoken_transcript": "hello world",
            "duration_ms": 80,
        },
    )
    r_single_fast = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "hello",
            "spoken_transcript": "hello",
            "duration_ms": 80,
        },
    )
    assert r_normal.json()["score"] == 100
    assert 90 <= r_too_fast.json()["score"] < 100
    assert r_single_fast.json()["score"] == 100


# ---------------------------------------------------------------------------
# Validation Bounds Tests (422)
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "endpoint,payload",
    [
        ("/api/pronunciation/phonemes", {"text": ""}),
        ("/api/pronunciation/phonemes", {"text": "   "}),
        ("/api/pronunciation/phonemes", {"text": "a" * 301}),
        ("/api/pronunciation/phonemes", {"text": "hello", "accent": "au"}),
        ("/api/pronunciation/assess", {"expected_text": "", "spoken_transcript": "hi"}),
        ("/api/pronunciation/assess", {"expected_text": "   ", "spoken_transcript": "hi"}),
        ("/api/pronunciation/assess", {"expected_text": "a" * 301, "spoken_transcript": "hi"}),
        ("/api/pronunciation/assess", {"expected_text": "hi", "spoken_transcript": "a" * 401}),
        ("/api/pronunciation/assess", {"expected_text": "hi", "spoken_transcript": "hi", "accent": "ca"}),
        ("/api/pronunciation/assess", {"expected_text": "hi", "spoken_transcript": "hi", "duration_ms": -1}),
        ("/api/pronunciation/assess", {"expected_text": "hi", "spoken_transcript": "hi", "duration_ms": 60001}),
    ],
)
def test_validation_bounds_return_422(endpoint, payload):
    resp = client.post(endpoint, json=payload)
    assert resp.status_code == 422


def test_audio_base64_max_length_validation():
    with pytest.raises(ValidationError):
        PronunciationAssessRequest(
            expected_text="hello",
            spoken_transcript="hello",
            audio_base64="A" * 3_500_001,
        )


# ---------------------------------------------------------------------------
# Tier 2 OpenPronounce Adapter & Fallback Tests
# ---------------------------------------------------------------------------
def test_tier2_openpronounce_adapter_and_semaphore(monkeypatch):
    monkeypatch.setenv("OPENPRONOUNCE_ENABLED", "1")

    active_calls = 0
    max_concurrent = 0
    lock = threading.Lock()
    received_paths = []

    def _fake_compare(audio_path: str, expected_text: str):
        nonlocal active_calls, max_concurrent
        with lock:
            active_calls += 1
            max_concurrent = max(max_concurrent, active_calls)
        try:
            # Temp file must exist during inference
            assert Path(audio_path).is_file()
            received_paths.append(audio_path)
            time.sleep(0.03)
            return {
                "expected_ipa": "/θɪn/",
                "heard_ipa": "/tɪn/",
            }
        finally:
            with lock:
                active_calls -= 1

    fake_mod = types.ModuleType("openpronounce")
    fake_mod.compare_audio_with_text = _fake_compare
    monkeypatch.setitem(sys.modules, "openpronounce", fake_mod)

    dummy_wav_b64 = base64.b64encode(b"RIFF\x24\x00\x00\x00WAVEfmt ").decode("ascii")

    # 1. Endpoint test via TestClient
    resp = client.post(
        "/api/pronunciation/assess",
        json={
            "expected_text": "thin",
            "spoken_transcript": "thin",
            "accent": "us",
            "audio_base64": dummy_wav_b64,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["engine"] == "openpronounce_wav2vec2"
    assert data["words"][0]["status"] == "approx"
    assert data["words"][0]["heard_ipa"] == "/tɪn/"
    assert any("/θ/" in tip for tip in data["coaching_tips_vi"])
    # Temp file must be cleaned up after inference
    assert not Path(received_paths[-1]).exists()

    # 2. Verify Semaphore(1) serializes concurrent Tier 2 calls
    async def _run_concurrent():
        return await asyncio.gather(
            assess_pronunciation("thin", "thin", "us", audio_base64=dummy_wav_b64),
            assess_pronunciation("thin", "thin", "us", audio_base64=dummy_wav_b64),
        )

    res_pair = asyncio.run(_run_concurrent())
    assert all(r["engine"] == "openpronounce_wav2vec2" for r in res_pair)
    assert max_concurrent == 1


def test_tier2_graceful_fallback_conditions(monkeypatch):
    dummy_wav_b64 = base64.b64encode(b"RIFF\x24\x00\x00\x00WAVEfmt ").decode("ascii")

    # A. Disabled via env -> Tier 1 even if openpronounce & audio_base64 are present
    monkeypatch.setenv("OPENPRONOUNCE_ENABLED", "0")
    called = False
    fake_mod = types.ModuleType("openpronounce")

    def _should_not_run(*_args, **_kwargs):
        nonlocal called
        called = True
        return {"heard_ipa": "/tɪn/"}

    fake_mod.compare_audio_with_text = _should_not_run
    monkeypatch.setitem(sys.modules, "openpronounce", fake_mod)

    r_disabled = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin", "spoken_transcript": "thin", "audio_base64": dummy_wav_b64},
    )
    assert r_disabled.status_code == 200
    assert r_disabled.json()["engine"] == "phoneme_aligner"
    assert called is False

    # B. Enabled but no audio_base64 -> Tier 1
    monkeypatch.setenv("OPENPRONOUNCE_ENABLED", "1")
    r_no_audio = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin", "spoken_transcript": "thin"},
    )
    assert r_no_audio.status_code == 200
    assert r_no_audio.json()["engine"] == "phoneme_aligner"

    # C. Enabled but openpronounce raises RuntimeError -> graceful fallback to Tier 1
    def _boom(*_args, **_kwargs):
        raise RuntimeError("wav2vec2 OOM")

    fake_mod.compare_audio_with_text = _boom
    r_err = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin", "spoken_transcript": "tin", "audio_base64": dummy_wav_b64},
    )
    assert r_err.status_code == 200
    assert r_err.json()["engine"] == "phoneme_aligner"
    assert r_err.json()["words"][0]["status"] == "approx"

    # D. Enabled but openpronounce not installed -> graceful fallback to Tier 1
    monkeypatch.delitem(sys.modules, "openpronounce", raising=False)

    def _raise_import(name):
        if name == "openpronounce":
            raise ImportError("No module named 'openpronounce'")
        return __import__(name)

    monkeypatch.setattr(pronunciation_service.importlib, "import_module", _raise_import)
    r_missing = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "thin", "spoken_transcript": "thin", "audio_base64": dummy_wav_b64},
    )
    assert r_missing.status_code == 200
    assert r_missing.json()["engine"] == "phoneme_aligner"

    # E. Oversized decoded audio (> 2.5 MB) rejected cleanly without invoking adapter
    oversized_b64 = base64.b64encode(b"\x00" * (MAX_DECODED_AUDIO_BYTES + 16)).decode("ascii")
    assert pronunciation_service._decode_audio_base64(oversized_b64) is None


# ---------------------------------------------------------------------------
# Rate Limiting Test
# ---------------------------------------------------------------------------
def test_pronunciation_assess_rate_limit_guest():
    # Guest limit is 30 / 60s
    for _ in range(30):
        r = client.post(
            "/api/pronunciation/assess",
            json={"expected_text": "hello", "spoken_transcript": "hello"},
        )
        assert r.status_code == 200

    r_limited = client.post(
        "/api/pronunciation/assess",
        json={"expected_text": "hello", "spoken_transcript": "hello"},
    )
    assert r_limited.status_code == 429
    assert r_limited.headers.get("retry-after") == "60"
