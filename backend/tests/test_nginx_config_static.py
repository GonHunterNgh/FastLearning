import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
NGINX_CONF_PATH = REPO_ROOT / "deploy" / "nginx" / "quizfast.conf"
SNIPPETS_DIR = REPO_ROOT / "deploy" / "nginx" / "snippets"


def test_nginx_conf_file_exists():
    assert NGINX_CONF_PATH.is_file(), f"Nginx config not found at {NGINX_CONF_PATH}"


def test_nginx_conf_has_port_80_and_acme_challenge():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    # Must listen on 80
    assert "listen 80;" in content or "listen 80 " in content
    # ACME challenge for certbot
    assert "location /.well-known/acme-challenge/" in content
    # 301 redirect must be inside location /, not at server scope (so acme is reachable)
    assert re.search(r"location\s+/\s*\{[^}]*return\s+301\s+https://", content, re.DOTALL)


def test_nginx_conf_has_port_443_ssl():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    assert re.search(r"listen\s+443\s+ssl", content), "Must listen on 443 ssl"
    assert "ssl_certificate" in content, "Must configure ssl_certificate"
    assert "ssl_certificate_key" in content, "Must configure ssl_certificate_key"


def test_nginx_conf_includes_cloudflare_real_ip_snippet():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    assert "cloudflare-real-ip.conf" in content
    # websocket-map.conf contains 'map' directive so it must be placed in /etc/nginx/conf.d/ (http context), NOT included inside server {}
    assert "websocket-map.conf" not in content, "websocket-map contains 'map' and cannot be included inside server {}"


def test_nginx_conf_no_inline_map_in_server():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    # 'map' directive cannot be placed inside server block
    assert not re.search(r"server\s*\{[^}]*map\s+\$", content, re.DOTALL), "map directive cannot be inside server block"


def test_nginx_conf_strips_untrusted_cf_connecting_ip_at_proxy():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    # proxy_set_header CF-Connecting-IP ""; to prevent spoofing
    assert 'proxy_set_header CF-Connecting-IP "";' in content


def test_nginx_conf_internal_audio_cache_and_x_accel():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    assert "location /internal-cache/audio/" in content
    assert "internal;" in content
    assert 'proxy_set_header X-Accel-Support "true";' in content


def test_nginx_conf_internal_audio_cache_sets_default_type_and_hsts():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    m = re.search(r"location\s+/internal-cache/audio/\s*\{([^}]*)\}", content, re.DOTALL)
    assert m, "location /internal-cache/audio/ block must exist"
    block = m.group(1)
    assert "default_type audio/mpeg;" in block
    assert "add_header Content-Type audio/mpeg;" not in block
    assert 'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;' in block
    assert 'add_header Cache-Control "public, max-age=31536000, immutable" always;' in block
    assert 'add_header X-Audio-Accel "hit-nginx-zerocpu" always;' in block


def test_nginx_conf_server_and_proxy_hsts_and_header_deduplication():
    content = NGINX_CONF_PATH.read_text(encoding="utf-8")
    assert content.count('add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;') == 3
    assert "listen 443 ssl http2;" in content
    assert "listen [::]:443 ssl http2;" in content
    assert "http2 on;" not in content
    assert "text/javascript" in content
    assert "application/wasm" in content

    upstream_m = re.search(r"upstream\s+quizfast_backend\s*\{([^}]*)\}", content, re.DOTALL)
    assert upstream_m, "upstream quizfast_backend block must exist"
    assert "server 127.0.0.1:8000;" in upstream_m.group(1)
    assert "keepalive 32;" in upstream_m.group(1)

    assets_m = re.search(r"location\s+/assets/\s*\{([^}]*)\}", content, re.DOTALL)
    assert assets_m, "location /assets/ block must exist"
    assets_block = assets_m.group(1)
    assert "alias /var/www/FastLearning/frontend/dist/assets/;" in assets_block
    assert "gzip_static on;" in assets_block
    assert 'add_header Cache-Control "public, max-age=31536000, immutable";' in assets_block
    assert 'add_header Cache-Control "public, max-age=31536000, immutable" always;' not in assets_block
    assert 'add_header Cross-Origin-Opener-Policy "same-origin" always;' in assets_block
    assert 'add_header Cross-Origin-Embedder-Policy "credentialless" always;' in assets_block
    assert 'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;' in assets_block

    installer_text = (REPO_ROOT / "deploy" / "install-nginx-vps.sh").read_text(encoding="utf-8")
    assert 'FRONTEND_ASSETS_DIR="${REPO_DIR}/frontend/dist/assets"' in installer_text
    assert 's|/var/www/FastLearning/frontend/dist/assets/|${FRONTEND_ASSETS_DIR}/|g' in installer_text

    blocks = re.findall(r"(?m)^    location / \{\n(.*?)^    \}", content, re.DOTALL)
    block = next((candidate for candidate in blocks if "proxy_pass http://quizfast_backend;" in candidate), None)
    assert block is not None, "proxy location / block must exist"
    assert "proxy_hide_header Strict-Transport-Security;" in block
    assert "proxy_hide_header X-Content-Type-Options;" in block
    assert "proxy_hide_header Referrer-Policy;" in block


def test_snippets_files_exist_and_contain_required_directives():
    cf_snippet = SNIPPETS_DIR / "cloudflare-real-ip.conf"
    ws_snippet = SNIPPETS_DIR / "websocket-map.conf"
    assert cf_snippet.is_file(), "cloudflare-real-ip.conf snippet must exist"
    assert ws_snippet.is_file(), "websocket-map.conf snippet must exist"

    cf_text = cf_snippet.read_text(encoding="utf-8")
    assert "real_ip_header CF-Connecting-IP;" in cf_text
    assert "set_real_ip_from" in cf_text
    # Check that at least 10 CIDRs are present
    assert cf_text.count("set_real_ip_from") >= 15

    ws_text = ws_snippet.read_text(encoding="utf-8")
    assert "map $http_upgrade $connection_upgrade" in ws_text
    assert "default upgrade;" in ws_text
    assert "''      '';" in ws_text
