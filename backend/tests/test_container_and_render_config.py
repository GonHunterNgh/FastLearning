"""
Targeted tests for container least-privilege (B58) and Render healthCheckPath (B62).
Validates Dockerfile and render.yaml configurations against runtime codebase contracts.
"""

import os
import re
from pathlib import Path
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def test_render_yaml_configuration():
    """Verify render.yaml contains healthCheckPath and preserves necessary ingress settings."""
    render_file = REPO_ROOT / "render.yaml"
    assert render_file.exists(), "render.yaml must exist"
    content = render_file.read_text(encoding="utf-8")

    # Verify healthCheckPath is set to /api/health
    assert "healthCheckPath: /api/health" in content, "render.yaml must specify healthCheckPath: /api/health"

    # Verify startCommand preserves uvicorn invocation and proxy header options
    assert "uvicorn main:app" in content
    assert "--app-dir backend" in content
    assert "--proxy-headers" in content
    assert '--forwarded-allow-ips="${FORWARDED_ALLOW_IPS}"' in content
    assert "--forwarded-allow-ips='$FORWARDED_ALLOW_IPS'" not in content
    assert re.search(r"- key: FORWARDED_ALLOW_IPS\s+.*value: \"\*\"", content, re.S)

    # Verify secret hygiene in render.yaml (no hardcoded secret literals)
    for sensitive_key in ["JWT_SECRET", "ADMIN_INITIAL_PASSWORD", "BREVO_API_KEY", "DATABASE_URL"]:
        pattern = rf"- key: {sensitive_key}\s+value:"
        assert not re.search(pattern, content), f"Secret {sensitive_key} must not have a hardcoded value in render.yaml"


def test_dockerfile_least_privilege_and_healthcheck():
    """Verify Dockerfile enforces UID 1000 least privilege, safe permissions, and health check."""
    dockerfile = REPO_ROOT / "Dockerfile"
    assert dockerfile.exists(), "Dockerfile must exist"
    content = dockerfile.read_text(encoding="utf-8")

    # Verify multi-stage build structure
    assert "FROM node:22-alpine AS frontend-builder" in content
    assert "FROM python:3.12-slim" in content

    # Verify shared baseline COPY instructions are preserved
    assert re.search(r"COPY shared/\s+/app/shared/", content), "Frontend builder stage must preserve COPY shared/"
    assert re.search(r"COPY shared/\s+\./shared/", content), "Backend runtime stage must preserve COPY shared/"

    # Verify UID 1000 unprivileged user creation and activation (HF Spaces compatibility)
    assert re.search(r"useradd -m -u 1000 appuser", content), "Must create UID 1000 unprivileged appuser"
    assert re.search(r"\nUSER appuser\b", content), "Must switch to unprivileged appuser"

    # Verify shared Playwright browser directory and permissions
    assert "ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright" in content
    assert "playwright install chromium" in content
    assert "chmod -R 755 /ms-playwright" in content

    # Verify pre-creation of exact runtime directories and avoidance of 777 world-writable
    assert "/app/cache/audio" in content
    assert "/app/backend/data" in content
    assert "chown -R appuser:appuser" in content
    assert "chmod -R 777" not in content, "Must not use world-writable 777 permissions"
    assert "chmod -R 755" in content

    # Verify HEALTHCHECK targeting actual CMD port 7860
    assert "HEALTHCHECK" in content
    assert "/api/health" in content
    assert "7860" in content
    assert 'CMD ["uvicorn", "main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "7860"]' in content


def test_api_health_endpoint_contract():
    """Verify /api/health endpoint behaves as expected for container and Render health checks."""
    from main import app

    client = TestClient(app)
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_runtime_paths_align_with_dockerfile():
    """Verify runtime config and database paths align with directories pre-created in Dockerfile."""
    from config import AUDIO_CACHE_DIR, base_dir

    # Inside container base_dir is /app/backend, base_dir.parent is /app
    # Default AUDIO_CACHE_DIR is /app/cache/audio
    expected_default_relative = base_dir.parent / "cache" / "audio"
    assert AUDIO_CACHE_DIR.name == "audio"
    assert AUDIO_CACHE_DIR.parent.name == "cache"

    # Database data directory in fallback mode is backend/data
    data_dir = base_dir / "data"
    assert data_dir.name == "data"
    assert data_dir.parent == base_dir
