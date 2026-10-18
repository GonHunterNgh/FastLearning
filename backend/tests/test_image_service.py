import pytest
from pathlib import Path
import sys

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.image_service import search_contextual_images

@pytest.mark.asyncio
async def test_search_contextual_images_returns_valid_https_urls(monkeypatch):
    sample_html = '''
    <div class="imgpt">
        <a class="iusc" m="{&quot;murl&quot;:&quot;https://images.unsplash.com/photo-1543466835-00a7907e9de1?w=800&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;https://images.unsplash.com/photo-1583511655857-d19b40a7a54e?w=800&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;https://images.unsplash.com/photo-1537151608828-ea2b11777ee8?w=800&quot;}"></a>
    </div>
    '''
    class MockResp:
        def read(self):
            return sample_html.encode("utf-8")
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", lambda *args, **kwargs: MockResp())

    images = await search_contextual_images("dog", max_results=3)
    assert isinstance(images, list)
    assert len(images) > 0
    for img_url in images:
        assert isinstance(img_url, str)
        assert img_url.startswith("http://") or img_url.startswith("https://")
        # Security check: Disallow dangerous protocols
        assert not img_url.startswith("javascript:")
        assert not img_url.startswith("data:")

@pytest.mark.asyncio
async def test_search_contextual_images_empty_query():
    images = await search_contextual_images("", max_results=3)
    assert images == []

@pytest.mark.asyncio
async def test_search_contextual_images_blocks_private_ips(monkeypatch):
    sample_html = '''
    <div class="imgpt">
        <a class="iusc" m="{&quot;murl&quot;:&quot;http://127.0.0.1/secret.png&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;https://192.168.1.1/admin.jpg&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;http://10.0.0.5/internal.png&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;http://localhost:8000/leak.jpg&quot;}"></a>
        <a class="iusc" m="{&quot;murl&quot;:&quot;https://cdn.example.com/valid.jpg&quot;}"></a>
    </div>
    '''
    class MockResp:
        def read(self):
            return sample_html.encode("utf-8")
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass

    import urllib.request
    monkeypatch.setattr(urllib.request, "urlopen", lambda *args, **kwargs: MockResp())

    images = await search_contextual_images("query", max_results=5)
    assert images == ["https://cdn.example.com/valid.jpg"]

