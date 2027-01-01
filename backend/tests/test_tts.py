import sys
from pathlib import Path

import pytest

# Add backend to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import config
from services.audio_serve import disk_path
from services.render_queue import cache_key_for
from services.tts_service import (
    TTSService,
    atomic_write_bytes,
    clean_text_for_tts,
    get_audio_cache_key,
    normalize_for_cache,
)
from services.voice_slots import AZURE_FALLBACK_VOICE, DEFAULT_VOICE


def test_audio_cache_key():
    key1 = get_audio_cache_key("hello", "en-US-JennyNeural")
    key2 = get_audio_cache_key("  HELLO  ", "en-US-JennyNeural")
    assert key1 == key2
    assert len(key1) == 32  # md5 hex length
    # Parity with normalize_for_cache
    assert key1 == normalize_for_cache("hello", "en-US-JennyNeural")

@pytest.mark.asyncio
async def test_tts_service_synthesis_and_cache(tmp_path, monkeypatch):
    import config
    import services.tts_service as tts_mod
    from routes import tts_routes

    monkeypatch.setattr(config, "SPEECH_KEY", "test-ci-speech-key")
    monkeypatch.setattr(tts_routes.tts_service, "speech_key", "test-ci-speech-key")

    class MockResponse:
        status_code = 200
        content = b"\xff\xf3mock_azure_mp3_data"
        text = "OK"

    class MockClient:
        is_closed = False
        async def post(self, url, headers=None, content=None):
            return MockResponse()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockClient())

    service = TTSService(speech_key="mock_key", speech_region="eastus", cache_dir=tmp_path)
    
    # Test synthesizing a short word
    audio_bytes, is_cached = await service.synthesize_speech("test", voice="en-US-JennyNeural")
    assert len(audio_bytes) > 0
    assert is_cached is False
    
    # Second call for the same word should be loaded from cache
    audio_bytes_2, is_cached_2 = await service.synthesize_speech("test", voice="en-US-JennyNeural")
    assert audio_bytes == audio_bytes_2
    assert is_cached_2 is True

def test_atomic_write_bytes_leaves_no_tmp_file(tmp_path):
    from services.tts_service import atomic_write_bytes

    target = tmp_path / "voice.mp3"
    atomic_write_bytes(target, b"mp3-bytes")

    assert target.read_bytes() == b"mp3-bytes"
    assert list(tmp_path.glob("*.tmp")) == []

def test_partial_tmp_file_is_never_served(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    key = normalize_for_cache("hello_0%_0%", "en-GB-SoniaNeural")

    # Giả lập process chết giữa chừng khi ghi file
    (tmp_path / f"{key}.mp3.tmp").write_bytes(b"truncated")

    assert service.get_cached_file("hello", voice="en-GB-SoniaNeural") is None

@pytest.mark.asyncio
async def test_prefetch_words_batch(tmp_path, monkeypatch):
    import config
    import services.tts_service as tts_mod
    from routes import tts_routes

    monkeypatch.setattr(config, "SPEECH_KEY", "test-ci-speech-key")
    monkeypatch.setattr(tts_routes.tts_service, "speech_key", "test-ci-speech-key")

    class MockResponse:
        status_code = 200
        content = b"\xff\xf3mock_azure_mp3_data"
        text = "OK"

    class MockClient:
        is_closed = False
        async def post(self, url, headers=None, content=None):
            return MockResponse()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockClient())

    service = TTSService(speech_key="mock_key", speech_region="eastus", cache_dir=tmp_path)
    res = await service.prefetch_words(["apple", "banana"], voice="en-US-JennyNeural")
    assert res["total"] == 2
    assert res["errors"] == 0
    assert (res["cached"] + res["synthesized"]) == 2

def test_audio_cache_key_normalization():
    # Whitespace collapsing
    key1 = get_audio_cache_key("hello   world", "en-US-JennyNeural")
    key2 = get_audio_cache_key("hello world", "en-US-JennyNeural")
    assert key1 == key2

    # Smart quotes and apostrophes
    key_curly = get_audio_cache_key("“It’s a wonderful day”", "en-US-JennyNeural")
    key_straight = get_audio_cache_key('"It\'s a wonderful day"', "en-US-JennyNeural")
    assert key_curly == key_straight

def test_shared_active_tasks_deduplication():
    from services.tts_service import _SHARED_ACTIVE_TASKS
    s1 = TTSService(speech_key="key1")
    s2 = TTSService(speech_key="key2")
    assert s1._active_tasks is s2._active_tasks
    assert s1._active_tasks is _SHARED_ACTIVE_TASKS

def test_cache_key_pos_stripped():
    assert normalize_for_cache("abandon (v)", "en-US-ChristopherNeural") == normalize_for_cache("abandon", "en-US-ChristopherNeural")

def test_abbreviations_expanded_for_tts():
    assert clean_text_for_tts("tell sb sth") == "tell somebody something"
    assert clean_text_for_tts("ask s.o. sth") == "ask someone something"
    assert clean_text_for_tts("so good") == "so good"

def test_pos_full_words_stripped_for_tts():
    assert clean_text_for_tts("abandon (noun)") == "abandon"
    assert clean_text_for_tts("abandon (verb)") == "abandon"
    assert clean_text_for_tts(" acquire (verb) ") == "acquire"
    assert clean_text_for_tts("word (informal)") == "word"
    assert clean_text_for_tts("so good") == "so good"

def test_ssml_parity_with_cache_key_for_dirty_pos():
    for dirty, expect in [
        ("conversion (noun)", "conversion"),
        ("run (informal)", "run"),
        ("hello [adj]", "hello"),
        ("at present (phr v)", "at present"),
        ("abandon (v)", "abandon"),
    ]:
        assert clean_text_for_tts(dirty) == expect
        assert normalize_for_cache(f"{clean_text_for_tts(dirty)}_0%_0%", "en-GB-SoniaNeural") == \
               normalize_for_cache(f"{expect}_0%_0%", "en-GB-SoniaNeural")

def test_split_brain_cache_key_parity_between_tts_and_render_queue():
    """Đảm bảo key sinh bởi TTSService.synthesize_speech khớp 100% với render_queue.cache_key_for."""
    from services.render_queue import cache_key_for
    for raw_word in ["abandon", "abandon (v)", "acquisition (noun)"]:
        cleaned = clean_text_for_tts(raw_word)
        tts_key = normalize_for_cache(f"{cleaned}_0%_0%", "en-GB-SoniaNeural")
        rq_key = cache_key_for(raw_word, "en-GB-SoniaNeural", "0%", "0%")
        assert tts_key == rq_key

def test_byok_cache_namespaced_server_key_unchanged():
    import config
    svc_server = TTSService()
    assert svc_server._key_hash == ""
    svc_byok = TTSService(speech_key="CUSTOMER_KEY_123", speech_region="southeastasia")
    assert svc_byok._key_hash != ""
    f_s = svc_server.cache_dir / f"{normalize_for_cache('hello_0%_0%', 'en-GB-SoniaNeural', svc_server._key_hash)}.mp3"
    f_b = svc_byok.cache_dir / f"{normalize_for_cache('hello_0%_0%', 'en-GB-SoniaNeural', svc_byok._key_hash)}.mp3"
    assert f_s.name != f_b.name
    svc_explicit = TTSService(speech_key=config.SPEECH_KEY, speech_region=config.SPEECH_REGION)
    assert svc_explicit._key_hash == ""

@pytest.mark.asyncio
async def test_synthesize_speech_rejects_empty_or_pos_only(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("   ")
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("(n)")
    with pytest.raises(ValueError, match="không hợp lệ"):
        await service.synthesize_speech("[adj]")

def test_clean_text_parity_features():
    assert clean_text_for_tts("hello 你好 world") == "hello world"
    assert clean_text_for_tts("abandon (v") == "abandon"
    assert clean_text_for_tts("adapt [adj") == "adapt"
    assert clean_text_for_tts("abandon - v") == "abandon"
    assert clean_text_for_tts("abandon: n.") == "abandon"
    assert clean_text_for_tts("adapt, adj") == "adapt"
    assert clean_text_for_tts("“wonderful” day") == '"wonderful" day'
    assert clean_text_for_tts("don’t stop") == "don't stop"
    assert clean_text_for_tts("play ~ guitar") == "play guitar"

@pytest.mark.asyncio
async def test_prefetch_skips_empty_cleaned_terms(tmp_path):
    service = TTSService(cache_dir=tmp_path)
    res = await service.prefetch_words(["(v)", "  ", "[n]"], voice="en-US-JennyNeural")
    assert res["total"] == 3
    assert res["synthesized"] == 0
    assert res["errors"] == 0

def test_azure_voice_sanitization_and_fallback():
    from services.tts_service import (
        DEFAULT_AZURE_VOICE,
        is_valid_azure_voice,
        sanitize_azure_voice,
        validate_ssml_params,
    )

    assert is_valid_azure_voice("en-GB-SoniaNeural") is True
    assert is_valid_azure_voice("en-US-ChristopherNeural") is True
    assert is_valid_azure_voice("en-GB-RyanNeural") is True
    assert is_valid_azure_voice("en-US-Nova:DragonHDLatestNeural", allow_custom_key=False) is False
    assert is_valid_azure_voice("en-US-Nova:DragonHDLatestNeural", allow_custom_key=True) is True

    assert is_valid_azure_voice("local-nu-anh-nhe") is False
    assert is_valid_azure_voice("local-nu-my-tre") is False
    assert is_valid_azure_voice("local-nam-my-teen") is False
    assert is_valid_azure_voice("random_voice") is False
    assert is_valid_azure_voice("") is False
    assert is_valid_azure_voice(None) is False

    assert sanitize_azure_voice("local-nu-anh-nhe") == DEFAULT_AZURE_VOICE
    assert sanitize_azure_voice("random_voice") == DEFAULT_AZURE_VOICE
    assert sanitize_azure_voice("en-GB-SoniaNeural") == "en-GB-SoniaNeural"

    voice, _rate, _pitch = validate_ssml_params("local-nu-anh-nhe", "0%", "0%")
    assert voice == DEFAULT_AZURE_VOICE


def test_tts_route_voice_fallback_no_name_error(monkeypatch):
    """Regression test: ensuring is_local_voice and AZURE_FALLBACK_VOICE are properly imported in tts_routes."""
    import config
    import services.tts_service as tts_mod
    from fastapi.testclient import TestClient
    from main import app
    from routes import tts_routes

    monkeypatch.setattr(config, "SPEECH_KEY", "test-ci-speech-key")
    monkeypatch.setattr(tts_routes.tts_service, "speech_key", "test-ci-speech-key")

    class MockResponse:
        status_code = 200
        content = b"\xff\xf3mock_mp3_data"
        text = "OK"

    class MockClient:
        is_closed = False
        async def post(self, url, headers=None, content=None):
            return MockResponse()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockClient())

    client = TestClient(app)
    # 1. Non-admin requesting local voice should fallback to SoniaNeural without 500 NameError
    res = client.post("/api/tts", json={"text": "hello test", "voice": "local-nu-anh-nhe"})
    assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"

    # 2. Azure voice should also succeed without NameError
    res_azure = client.post("/api/tts", json={"text": "world test", "voice": "en-GB-SoniaNeural"})
    assert res_azure.status_code == 200, f"Expected 200, got {res_azure.status_code}: {res_azure.text}"


# ── C4: cache_key_for BYOK key_hash parity ──

def test_cache_key_for_byok_key_hash_parity():
    """C4: cache_key_for với key_hash phải khớp với normalize_for_cache trong TTSService."""
    kh = "abcdef123456"  # 12-char BYOK key_hash
    text, voice, rate, pitch = "abandon (v)", "en-GB-SoniaNeural", "0%", "0%"
    rq_key = cache_key_for(text, voice, rate, pitch, kh)
    tts_key = normalize_for_cache(f"{clean_text_for_tts(text)}_{rate}_{pitch}", voice, kh)
    assert rq_key == tts_key, "BYOK cache_key_for phải khớp normalize_for_cache"
    # Backward compat: key_hash="" → giống key cũ
    assert cache_key_for(text, voice, rate, pitch, "") == normalize_for_cache(
        f"{clean_text_for_tts(text)}_{rate}_{pitch}", voice
    )
    # BYOK ≠ server key
    assert cache_key_for(text, voice, rate, pitch, kh) != cache_key_for(text, voice, rate, pitch, "")


# ── H1: _request_is_admin rejects revoked token ──

def test_request_is_admin_rejects_revoked_token():
    """H1: Admin token đã logout → _request_is_admin trả về False → local voice fallback Azure Sonia."""
    from auth import revoke_token
    from fastapi.testclient import TestClient
    from main import app

    client = TestClient(app)

    # Issue admin token directly (Google-only auth; /api/auth/login removed)
    from auth import create_access_token
    from database import SessionLocal
    from models import User
    db_adm = SessionLocal()
    try:
        adm = db_adm.query(User).filter(User.username == "admin").first()
        admin_token = create_access_token({"sub": str(adm.id), "username": adm.username, "role": adm.role, "tv": adm.token_version or 0})
    finally:
        db_adm.close()
    headers = {"Authorization": f"Bearer {admin_token}"}

    # Pre-create disk files cho cả local và Sonia
    word = "h1_admin_voice_test"
    local_key = cache_key_for(word, DEFAULT_VOICE, "0%", "0%")
    sonia_key = cache_key_for(word, AZURE_FALLBACK_VOICE, "0%", "0%")
    local_disk = disk_path(Path(config.AUDIO_CACHE_DIR), local_key)
    sonia_disk = disk_path(Path(config.AUDIO_CACHE_DIR), sonia_key)
    atomic_write_bytes(local_disk, b"\xff\xf3mock_local_h1")
    atomic_write_bytes(sonia_disk, b"\xff\xf3mock_sonia_h1")

    try:
        # Trước revoke: admin được local voice (disk hit)
        resp = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=headers)
        assert resp.status_code == 200
        assert resp.content == b"\xff\xf3mock_local_h1"

        # Revoke token
        revoke_token(admin_token)

        # Sau revoke: _request_is_admin → False → voice fallback Sonia
        resp2 = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=headers)
        assert resp2.status_code == 200
        assert resp2.content == b"\xff\xf3mock_sonia_h1", \
            "Revoked admin token must NOT get local voice (must fallback to Sonia)"
    finally:
        if local_disk.exists():
            local_disk.unlink()
        if sonia_disk.exists():
            sonia_disk.unlink()


# ── H1b: admin bị hạ quyền → token cũ không còn dùng local voice ──

def test_admin_toggle_role_revokes_old_token_local_voice():
    """H1b: _request_is_admin check DB (role) → admin bị hạ quyền không giữ quyền local voice."""
    import models
    from database import SessionLocal
    from fastapi.testclient import TestClient
    from main import app

    client = TestClient(app)

    from auth import create_access_token
    db_adm = SessionLocal()
    try:
        adm = db_adm.query(models.User).filter(models.User.username == "admin").first()
        admin_id = adm.id
        admin_token = create_access_token({"sub": str(adm.id), "username": adm.username, "role": adm.role, "tv": adm.token_version or 0})
    finally:
        db_adm.close()
    headers = {"Authorization": f"Bearer {admin_token}"}

    word = "h1b_toggle_role_test"
    local_key = cache_key_for(word, DEFAULT_VOICE, "0%", "0%")
    sonia_key = cache_key_for(word, AZURE_FALLBACK_VOICE, "0%", "0%")
    local_disk = disk_path(Path(config.AUDIO_CACHE_DIR), local_key)
    sonia_disk = disk_path(Path(config.AUDIO_CACHE_DIR), sonia_key)
    atomic_write_bytes(local_disk, b"\xff\xf3mock_local_h1b")
    atomic_write_bytes(sonia_disk, b"\xff\xf3mock_sonia_h1b")

    try:
        # Trước khi hạ quyền: admin dùng local voice
        resp = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=headers)
        assert resp.status_code == 200
        assert resp.content == b"\xff\xf3mock_local_h1b"

        # Hạ quyền admin -> user (DB)
        db = SessionLocal()
        try:
            admin = db.query(models.User).filter(models.User.id == admin_id).first()
            admin.role = "user"
            db.commit()
        finally:
            db.close()

        # Token cũ: _request_is_admin check DB -> role không còn admin -> fallback Sonia
        resp2 = client.post("/api/tts", json={"text": word, "voice": DEFAULT_VOICE}, headers=headers)
        assert resp2.status_code == 200
        assert resp2.content == b"\xff\xf3mock_sonia_h1b", \
            "H1b: token của admin đã hạ quyền phải fallback Sonia"

        # Khôi phục role admin
        db = SessionLocal()
        try:
            admin = db.query(models.User).filter(models.User.id == admin_id).first()
            admin.role = "admin"
            db.commit()
        finally:
            db.close()
    finally:
        if local_disk.exists():
            local_disk.unlink()
        if sonia_disk.exists():
            sonia_disk.unlink()


def test_clean_text_strips_br_and_ipa_slashes_preserves_normal_slashes():
    assert clean_text_for_tts("hello<br>world") == "hello world"
    assert clean_text_for_tts("hello<br/>world") == "hello world"
    assert clean_text_for_tts("apple /ˈæp.əl/ (n)") == "apple"
    assert clean_text_for_tts("fluid /ˈfluːɪd/ (n)") == "fluid"
    assert clean_text_for_tts("and/or") == "and/or"
    assert clean_text_for_tts("input/output") == "input/output"


@pytest.mark.asyncio
async def test_ssml_xml_lang_derived_from_voice_prefix(tmp_path, monkeypatch):
    import config
    import services.tts_service as tts_mod
    from routes import tts_routes

    monkeypatch.setattr(config, "SPEECH_KEY", "test-ci-speech-key")
    monkeypatch.setattr(tts_routes.tts_service, "speech_key", "test-ci-speech-key")

    captured_ssml = []

    class MockResponse:
        status_code = 200
        content = b"\xff\xf3mock_mp3"
        text = "OK"

    class MockClient:
        is_closed = False

        async def post(self, url, headers=None, content=None):
            captured_ssml.append(content.decode("utf-8"))
            return MockResponse()

    monkeypatch.setattr(tts_mod, "get_shared_http_client", lambda: MockClient())

    svc_server = TTSService(speech_key="mock_server_key", speech_region="eastus", cache_dir=tmp_path)
    await svc_server.synthesize_speech("british", voice="en-GB-SoniaNeural")
    assert "xml:lang='en-GB'" in captured_ssml[-1]
    assert "xml:lang='en-US'" not in captured_ssml[-1]

    svc_byok = TTSService(speech_key="custom_byok_key", speech_region="eastus", cache_dir=tmp_path)
    await svc_byok.synthesize_speech("aussie", voice="en-AU-NatashaNeural")
    assert "xml:lang='en-AU'" in captured_ssml[-1]
    assert "xml:lang='en-US'" not in captured_ssml[-1]

    await svc_server.synthesize_speech("american", voice="en-US-JennyNeural")
    assert "xml:lang='en-US'" in captured_ssml[-1]


def test_rate_limiter_auth_and_non_polluting_reserve(monkeypatch):
    import models
    from auth import create_access_token
    from database import SessionLocal
    from fastapi.testclient import TestClient
    from main import app
    from middleware.rate_limiter import limiter

    limiter.reset()
    # reserve_slots failure on new key must NOT pollute _requests or _key_windows
    assert limiter.reserve_slots("unpolluted_new_key", 50, 45, 60) is None
    assert "unpolluted_new_key" not in limiter._requests
    assert "unpolluted_new_key" not in limiter._key_windows

    # Authenticated /api/phonetics/batch preserves max(120, 60) = 120 req/min instead of halving to 60
    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.username == "phonetics_cap_user").first()
        if not u:
            u = models.User(username="phonetics_cap_user", hashed_password="pw", role="user", is_approved=True, token_version=0)
            db.add(u)
            db.commit()
            db.refresh(u)
        tok = create_access_token({"sub": str(u.id), "username": u.username, "role": "user", "tv": 0})
    finally:
        db.close()

    tc = TestClient(app)
    headers = {"Authorization": f"Bearer {tok}", "X-Forwarded-For": "198.51.100.130"}
    for i in range(65):
        r = tc.post("/api/phonetics/batch", json={"terms": ["hello"]}, headers=headers)
        assert r.status_code == 200, f"Req {i+1} unexpectedly blocked: {r.status_code} {r.text}"


def test_revoked_or_demoted_admin_cannot_bypass_cached_playback_limit(tmp_path, monkeypatch):
    import models
    from auth import create_access_token, revoke_token
    from database import SessionLocal
    from fastapi import HTTPException
    from middleware.rate_limiter import check_cached_playback_rate_limit, limiter
    from starlette.requests import Request

    limiter.reset()
    db = SessionLocal()
    try:
        u = db.query(models.User).filter(models.User.username == "demoted_cached_admin").first()
        if not u:
            u = models.User(username="demoted_cached_admin", hashed_password="pw", role="admin", is_approved=True, token_version=0)
            db.add(u)
        else:
            u.role = "admin"
            u.is_approved = True
        db.commit()
        db.refresh(u)
        admin_tok = create_access_token({"sub": str(u.id), "username": u.username, "role": "admin", "tv": u.token_version or 0})
        revoked_tok = create_access_token({"sub": str(u.id), "username": u.username, "role": "admin", "tv": u.token_version or 0})
        revoke_token(revoked_tok, db=db)

        # Demote user in DB without changing JWT claim
        u.role = "user"
        db.commit()
    finally:
        db.close()

    def _req(tok):
        return Request({
            "type": "http",
            "method": "POST",
            "path": "/api/tts",
            "headers": [(b"authorization", f"Bearer {tok}".encode()), (b"x-forwarded-for", b"198.51.100.131")],
            "client": ("127.0.0.1", 12345),
        })

    # Demoted admin must hit 120/min DDoS cap on 121st request
    for _ in range(120):
        check_cached_playback_rate_limit(_req(admin_tok))
    with pytest.raises(HTTPException) as exc:
        check_cached_playback_rate_limit(_req(admin_tok))
    assert exc.value.status_code == 429

    # Revoked admin token also hits cap on fresh IP
    limiter.reset()
    for _ in range(120):
        check_cached_playback_rate_limit(_req(revoked_tok))
    with pytest.raises(HTTPException) as exc2:
        check_cached_playback_rate_limit(_req(revoked_tok))
    assert exc2.value.status_code == 429



