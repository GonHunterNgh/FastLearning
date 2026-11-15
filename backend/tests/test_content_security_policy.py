import base64
import hashlib

from services.content_security_policy import build_content_security_policy


def sha(source):
    return "'sha256-" + base64.b64encode(hashlib.sha256(source.encode()).digest()).decode() + "'"


def test_policy_allows_only_hashes_of_shipped_scripts_and_handlers(tmp_path):
    page = tmp_path / 'index.html'
    page.write_text('<script>window.booted = true;</script><button onclick="selectItem(&quot;one&quot;)">Go</button>')
    policy = build_content_security_policy([page])
    script_policy = next(part for part in policy.split(';') if part.strip().startswith('script-src '))
    assert sha('window.booted = true;') in script_policy
    assert sha('selectItem("one")') in script_policy
    assert "'unsafe-inline'" not in script_policy
    assert "'unsafe-eval'" not in script_policy
    assert sha('window.injected = true;') not in script_policy
    assert "'unsafe-hashes'" in script_policy


def test_policy_preserves_google_worker_wasm_and_audio_requirements(tmp_path):
    page = tmp_path / 'index.html'
    page.write_text('<script type="module" src="/assets/app.js"></script>')
    policy = build_content_security_policy([page])
    assert "'wasm-unsafe-eval'" in policy
    assert "worker-src 'self' blob:" in policy
    assert 'frame-src https://accounts.google.com' in policy
    assert "media-src 'self' https: blob: data:" in policy
    assert "object-src 'none'" in policy
    assert "base-uri 'self'" in policy
    assert "form-action 'self'" in policy


def test_data_scripts_and_external_fallback_text_are_not_whitelisted(tmp_path):
    page = tmp_path / 'index.html'
    page.write_text('<script type="application/ld+json">{"value": 1}</script><script src="/app.js">ignored()</script>')
    policy = build_content_security_policy([page])
    assert sha('{"value": 1}') not in policy
    assert sha('ignored()') not in policy


def test_empty_document_has_no_inline_allowlist():
    policy = build_content_security_policy([])
    assert 'sha256-' not in policy
    assert "'unsafe-hashes'" not in policy
