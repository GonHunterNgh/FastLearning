import base64
import hashlib
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path


class _ScriptAllowlist(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.scripts = set()
        self.handlers = set()
        self._script = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        for name, value in attrs:
            if name.startswith('on') and value:
                self.handlers.add(value)
        if tag == 'script' and 'src' not in attributes:
            script_type = attributes.get('type', '').lower()
            if script_type in ('', 'module', 'text/javascript', 'application/javascript'):
                self._script = []

    def handle_data(self, data):
        if self._script is not None:
            self._script.append(data)

    def handle_endtag(self, tag):
        if tag == 'script' and self._script is not None:
            script = ''.join(self._script)
            if script.strip():
                self.scripts.add(script)
            self._script = None


def build_content_security_policy(paths):
    scripts = set()
    handlers = set()
    for path in paths:
        parser = _ScriptAllowlist()
        parser.feed(Path(path).read_text(encoding='utf-8'))
        scripts.update(parser.scripts)
        handlers.update(parser.handlers)
    hashes = sorted(
        "'sha256-" + base64.b64encode(hashlib.sha256(code.encode()).digest()).decode() + "'"
        for code in scripts | handlers
    )
    script_sources = ["'self'", "'wasm-unsafe-eval'", 'https://accounts.google.com/gsi/client', 'https://accounts.google.com/gsi/']
    if handlers:
        script_sources.append("'unsafe-hashes'")
    script_sources.extend(hashes)
    return '; '.join([
        "default-src 'self'",
        'script-src ' + ' '.join(script_sources),
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: https: blob:",
        "media-src 'self' https: blob: data:",
        "connect-src 'self' https: wss:",
        "worker-src 'self' blob:",
        'frame-src https://accounts.google.com',
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
    ]) + ';'


@lru_cache(maxsize=1)
def get_content_security_policy():
    # Only hash shipped HTML; never whitelist scripts found in response/user content.
    frontend = Path(__file__).resolve().parents[2] / 'frontend'
    dist = frontend / 'dist'
    pages = [dist / 'index.html', dist / 'landing-quizfast-public.html', dist / 'extension/pair/index.html']
    if not (dist / 'index.html').is_file():
        pages = [frontend / 'index.html', frontend / 'public/landing-quizfast-public.html', frontend / 'public/extension/pair/index.html']
    return build_content_security_policy([page for page in pages if page.is_file()])
