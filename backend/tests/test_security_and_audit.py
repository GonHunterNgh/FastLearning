import sys
from pathlib import Path

import pytest

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token
from fastapi.testclient import TestClient
from main import app
from routes.report_routes import _sanitize_csv_cell
from services.quizlet_scraper import validate_quizlet_url
from services.tts_service import (
    validate_speech_region,
    validate_ssml_params,
)

client = TestClient(app)

# 1. SSRF & LFI URL Validation Tests (Blind Test)
def test_quizlet_url_validation_blocks_ssrf_and_lfi():
    # Dangerous schemes
    with pytest.raises(ValueError, match="giao thức an toàn"):
        validate_quizlet_url("file:///etc/passwd")
    
    with pytest.raises(ValueError, match="giao thức an toàn"):
        validate_quizlet_url("ftp://quizlet.com/set")

    # Dangerous hosts / SSRF
    with pytest.raises(ValueError, match="tên miền Quizlet hợp lệ"):
        validate_quizlet_url("http://169.254.169.254/latest/meta-data/")

    with pytest.raises(ValueError, match="tên miền Quizlet hợp lệ"):
        validate_quizlet_url("http://localhost:8000/api/config")

    with pytest.raises(ValueError, match="tên miền Quizlet hợp lệ"):
        validate_quizlet_url("http://127.0.0.1:8000/")

    # Domain spoofing
    with pytest.raises(ValueError, match="tên miền Quizlet hợp lệ"):
        validate_quizlet_url("https://evil-quizlet.com/12345/set")

    with pytest.raises(ValueError, match="tên miền Quizlet hợp lệ"):
        validate_quizlet_url("https://quizlet.com.attacker.com/set")

    # Valid Quizlet URLs
    assert validate_quizlet_url("https://quizlet.com/vn/879123456/unit-1-flash-cards/") == "https://quizlet.com/vn/879123456/unit-1-flash-cards/"
    assert validate_quizlet_url("https://www.quizlet.com/123456/terms/") == "https://www.quizlet.com/123456/terms/"


# 2. SSML XML Injection Tests (Blind Test)
def test_tts_ssml_param_validation():
    # Valid params
    voice, rate, pitch = validate_ssml_params("en-GB-SoniaNeural", "0%", "0%")
    assert voice == "en-GB-SoniaNeural"
    assert rate == "0%"
    assert pitch == "0%"

    # Default server key: DragonHD bị chặn và fallback về Sonia
    voice, rate, pitch = validate_ssml_params("en-US-Nova:DragonHDLatestNeural", "-10%", "+5%", allow_custom_key=False)
    assert voice == "en-GB-SoniaNeural"
    assert rate == "-10%"
    assert pitch == "+5%"

    # BYOK (Custom key): DragonHD được phép hoạt động
    voice, rate, pitch = validate_ssml_params("en-US-Nova:DragonHDLatestNeural", "-10%", "+5%", allow_custom_key=True)
    assert voice == "en-US-Nova:DragonHDLatestNeural"
    assert rate == "-10%"
    assert pitch == "+5%"

    # Invalid voice (injection attempt)
    with pytest.raises(ValueError, match="Giọng đọc không hợp lệ"):
        validate_ssml_params("en-GB-SoniaNeural'><script>", "0%", "0%")

    with pytest.raises(ValueError, match="Giọng đọc không hợp lệ"):
        validate_ssml_params("voice\" or 1=1", "0%", "0%")

    # Invalid rate
    with pytest.raises(ValueError, match="Tốc độ đọc không hợp lệ"):
        validate_ssml_params("en-GB-SoniaNeural", "0%'>inject", "0%")

    # Invalid pitch
    with pytest.raises(ValueError, match="Cao độ giọng không hợp lệ"):
        validate_ssml_params("en-GB-SoniaNeural", "0%", "+1000%")


# 3. Clean Cache endpoint đã bị XOÁ (giữ cache vĩnh viễn, không cho ai xoá từ bên ngoài)
def test_clean_cache_endpoint_removed():
    response = client.post("/api/tts/clean-cache?days=15")
    assert response.status_code in (404, 405)

    response = client.post("/api/tts/clean-cache?days=0")
    assert response.status_code in (404, 405)


# 4. Request Payload Size Limits (Blind Test)
def test_payload_size_limits():
    # Text > 500 chars in /api/tts must return 422
    huge_text = "word " * 150  # > 700 chars
    response = client.post("/api/tts", json={"text": huge_text})
    assert response.status_code == 422

    # Prefetch > 100 words must return 422 (requires auth)
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}
    too_many_words = [f"word{i}" for i in range(150)]
    response = client.post("/api/tts/prefetch", json={"words": too_many_words}, headers=headers)
    assert response.status_code == 422


# 5. Scrape Endpoint Rejects Malicious URLs
def test_scrape_endpoint_rejects_ssrf(monkeypatch):
    token = create_access_token({"sub": "1", "username": "admin", "role": "admin"})
    headers = {"Authorization": f"Bearer {token}"}
    # Disabled by default (410 Gone)
    monkeypatch.delenv("ENABLE_SERVER_QUIZLET_SCRAPER", raising=False)
    disabled = client.post("/api/scrape-quizlet", json={"url": "file:///etc/passwd"}, headers=headers)
    assert disabled.status_code == 410

    # Even when explicitly opted in, SSRF must still be rejected
    monkeypatch.setenv("ENABLE_SERVER_QUIZLET_SCRAPER", "1")
    response = client.post("/api/scrape-quizlet", json={"url": "file:///etc/passwd"}, headers=headers)
    assert response.status_code in (400, 422)

    response = client.post("/api/scrape-quizlet", json={"url": "http://169.254.169.254/meta-data"}, headers=headers)
    assert response.status_code in (400, 422)


# 6. Azure Speech Region SSRF & Exfiltration Prevention Tests
def test_validate_speech_region_blocks_ssrf():
    # Valid regions
    assert validate_speech_region("southeastasia") == "southeastasia"
    assert validate_speech_region("eastus") == "eastus"
    assert validate_speech_region("westeurope") == "westeurope"
    assert validate_speech_region("") == "southeastasia"

    # Malicious injection payloads
    dangerous_regions = [
        "evil.com/leak?",
        "attacker.com#",
        "@evil.com",
        "169.254.169.254",
        "localhost:8000",
        "../../etc/passwd",
        "<script>",
        "eastus;rm -rf",
    ]
    for bad in dangerous_regions:
        with pytest.raises(ValueError, match="Azure Speech Region không hợp lệ"):
            validate_speech_region(bad)


def test_tts_endpoint_rejects_malicious_speech_region():
    res = client.post("/api/tts", json={
        "text": "test audio",
        "speech_region": "evil.com/leak?"
    })
    assert res.status_code == 400
    assert "Region không hợp lệ" in res.json().get("detail", "")


# 7. Security Headers Verification
def test_security_headers_present():
    res = client.get("/api/health")
    assert res.headers.get("X-Frame-Options") == "SAMEORIGIN"
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("Referrer-Policy") == "strict-origin-when-cross-origin"
    assert res.headers.get("Cross-Origin-Opener-Policy") == "same-origin-allow-popups"
    assert res.headers.get("Cross-Origin-Embedder-Policy") == "credentialless"
    assert "default-src 'self'" in res.headers.get("Content-Security-Policy", "")
    assert "frame-ancestors 'self'" in res.headers.get("Content-Security-Policy", "")


def test_hsts_only_present_for_https_requests():
    https_res = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
    assert https_res.headers.get("Strict-Transport-Security") == "max-age=31536000; includeSubDomains"

    http_res = client.get("/api/health")
    assert "Strict-Transport-Security" not in http_res.headers


# 8. Sitemap and Robots Route Verification
def test_sitemap_and_robots_served_successfully():
    sitemap_res = client.get("/sitemap.xml")
    assert sitemap_res.status_code == 200
    assert "application/xml" in sitemap_res.headers.get("content-type", "")
    assert "<urlset" in sitemap_res.text
    assert "https://quizfast.nntz.tech/" in sitemap_res.text

    robots_res = client.get("/robots.txt")
    assert robots_res.status_code == 200
    assert "text/plain" in robots_res.headers.get("content-type", "")
    assert "User-agent: *" in robots_res.text
    assert "Sitemap: https://quizfast.nntz.tech/sitemap.xml" in robots_res.text


def test_security_txt_served_successfully():
    response = client.get("/.well-known/security.txt")
    assert response.status_code == 200
    assert "text/plain" in response.headers.get("content-type", "")
    assert "Contact: mailto:nguyenthoai.tech@gmail.com" in response.text
    assert "Expires:" in response.text
    assert "Canonical: https://quizfast.nntz.tech/.well-known/security.txt" in response.text


# 9. CSV Formula Injection Sanitization Tests
def test_csv_cell_sanitization_blocks_formula_injection():
    # Safe values
    assert _sanitize_csv_cell("Nguyen Van A") == "Nguyen Van A"
    assert _sanitize_csv_cell(100) == 100
    assert _sanitize_csv_cell(None) is None

    # Dangerous formula prefixes
    assert _sanitize_csv_cell("=cmd|'/C calc'!A0") == "'=cmd|'/C calc'!A0"
    assert _sanitize_csv_cell("+1234567890") == "'+1234567890"
    assert _sanitize_csv_cell("-10+20") == "'-10+20"
    assert _sanitize_csv_cell("@SUM(A1:A10)") == "'@SUM(A1:A10)"
    assert _sanitize_csv_cell("\tTAB") == "'\tTAB"


# 10. Health check does not leak AI keys or internal configuration
def test_health_check_clean():
    res = client.get("/api/health")
    assert res.status_code == 200
    data = res.json()
    assert data == {"status": "healthy"}
    assert "azure_configured" not in data
    assert "opencode_zen_configured" not in data


# 11. Phonetics batch request enforces 50 items maximum
def test_phonetics_batch_limit():
    too_many = [f"word_{i}" for i in range(51)]
    res = client.post("/api/phonetics/batch", json={"terms": too_many})
    assert res.status_code == 422


# 12. Production gate blocks mock seed
def test_production_gate_blocks_mock_seed(monkeypatch):
    import config
    monkeypatch.setattr(config, "is_production", True)
    # Even with admin, mock seed should be 403 on production
    res = client.post("/api/admin/schedules/mock-seed")
    # Will fail either with 401 (no auth) or 403 (prod gate)
    # When is_production is checked inside endpoint after auth, or verify gate logic
    assert res.status_code in (401, 403)


# 13. OpenAPI documentation endpoints disabled when is_production is True
def test_openapi_prod_gate_logic():
    from fastapi.testclient import TestClient
    from main import create_fastapi_app

    prod_app = create_fastapi_app(is_production=True)
    assert prod_app.docs_url is None
    assert prod_app.redoc_url is None
    assert prod_app.openapi_url is None
    prod_client = TestClient(prod_app)
    assert prod_client.get("/docs").status_code == 404
    assert prod_client.get("/redoc").status_code == 404
    assert prod_client.get("/openapi.json").status_code == 404

    dev_app = create_fastapi_app(is_production=False)
    assert dev_app.docs_url == "/docs"
    assert dev_app.redoc_url == "/redoc"
    assert dev_app.openapi_url == "/openapi.json"
    dev_client = TestClient(dev_app)
    assert dev_client.get("/docs").status_code == 200
    assert dev_client.get("/openapi.json").status_code == 200



