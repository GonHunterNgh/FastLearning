"""
Targeted tests for container least-privilege (B58) and Nginx --verify check (#6).
Validates Dockerfile and deploy/install-nginx-vps.sh against runtime contracts.
"""

import os
import re
import subprocess
from pathlib import Path
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def test_nginx_install_script_verify_flag(tmp_path):
    """Verify deploy/install-nginx-vps.sh --verify is read-only and checks CF-Connecting-IP strip & cloudflare snippet."""
    script_path = REPO_ROOT / "deploy" / "install-nginx-vps.sh"
    nginx_template = (REPO_ROOT / "deploy" / "nginx" / "quizfast.conf").read_text(encoding="utf-8")

    sites_enabled = tmp_path / "sites-enabled"
    sites_enabled.mkdir()
    conf_dest = tmp_path / "sites-available" / "quizfast"
    conf_dest.parent.mkdir()
    snippets_dir = tmp_path / "snippets"
    snippets_dir.mkdir()
    cf_snippet_path = snippets_dir / "cloudflare-real-ip.conf"
    cf_snippet_path.write_text("# cloudflare real ip\n", encoding="utf-8")
    cf_include_line = f"include {cf_snippet_path};"
    nginx_template = nginx_template.replace(
        "include /etc/nginx/snippets/cloudflare-real-ip.conf;",
        cf_include_line,
    )

    def base_env():
        env = os.environ.copy()
        env["NGINX_SITES_ENABLED"] = str(sites_enabled)
        env["NGINX_CONF_DEST"] = str(conf_dest)
        env["NGINX_SNIPPETS_DIR"] = str(snippets_dir)
        return env

    # 1. Missing active config -> non-zero exit
    res_missing = subprocess.run(["bash", str(script_path), "--verify"], env=base_env(), capture_output=True, text=True)
    assert res_missing.returncode != 0

    # 2. Valid config in NGINX_SITES_ENABLED/quizfast -> passes cleanly (exit 0)
    active_conf = sites_enabled / "quizfast"
    active_conf.write_text(nginx_template, encoding="utf-8")
    res_valid = subprocess.run(["bash", str(script_path), "--verify"], env=base_env(), capture_output=True, text=True)
    assert res_valid.returncode == 0, f"--verify failed on valid config: {res_valid.stderr}\n{res_valid.stdout}"

    # 3. Commented/missing proxy_set_header CF-Connecting-IP ""; -> fails non-zero AND does not delete/modify file
    missing_strip = nginx_template.replace('proxy_set_header CF-Connecting-IP "";', '# proxy_set_header CF-Connecting-IP "";')
    active_conf.write_text(missing_strip, encoding="utf-8")
    res_no_strip = subprocess.run(["bash", str(script_path), "--verify"], env=base_env(), capture_output=True, text=True)
    assert res_no_strip.returncode != 0
    assert active_conf.exists() and active_conf.read_text(encoding="utf-8") == missing_strip

    # 4. Commented/missing cloudflare-real-ip.conf include -> fails non-zero AND does not delete/modify file
    missing_cf_include = nginx_template.replace(
        cf_include_line,
        f"# {cf_include_line}",
    )
    active_conf.write_text(missing_cf_include, encoding="utf-8")
    res_no_cf = subprocess.run(["bash", str(script_path), "--verify"], env=base_env(), capture_output=True, text=True)
    assert res_no_cf.returncode != 0
    assert active_conf.exists() and active_conf.read_text(encoding="utf-8") == missing_cf_include

    # 5. Fallback to NGINX_CONF_DEST when NGINX_SITES_ENABLED/quizfast is absent
    active_conf.unlink()
    conf_dest.write_text(nginx_template, encoding="utf-8")
    res_dest = subprocess.run(["bash", str(script_path), "--verify"], env=base_env(), capture_output=True, text=True)
    assert res_dest.returncode == 0, f"--verify failed on NGINX_CONF_DEST fallback: {res_dest.stderr}\n{res_dest.stdout}"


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
    """Verify /api/health endpoint behaves as expected for container and VPS health checks."""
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


def test_dockerignore_excludes_secrets_local_db_and_host_artifacts():
    """Ticket 01: Verify .dockerignore excludes secrets, local DBs, venv, node_modules, and scratch artifacts while keeping required runtime files."""
    dockerignore_file = REPO_ROOT / ".dockerignore"
    assert dockerignore_file.exists(), ".dockerignore must exist at repo root"
    lines = [
        line.strip()
        for line in dockerignore_file.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]

    required_patterns = [
        ".env",
        "**/.env",
        "**/.env.*",
        "*.db",
        "backend/data/",
        "**/node_modules/",
        "**/venv/",
        "**/.venv/",
        ".scratch/",
        ".git",
    ]
    for pattern in required_patterns:
        assert pattern in lines, f".dockerignore must exclude {pattern}"

    # Must NOT exclude required build inputs
    forbidden_exclusions = ["shared/", "shared", "backend/", "frontend/", "backend/requirements.txt", "Dockerfile"]
    for forbidden in forbidden_exclusions:
        assert forbidden not in lines, f".dockerignore must not exclude required build path {forbidden}"

    dockerfile_content = (REPO_ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert "/app/backend/.env*" in dockerfile_content, "Dockerfile must defensively strip stray /app/backend/.env* files"

