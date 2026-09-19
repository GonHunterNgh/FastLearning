import pytest
from pathlib import Path
import sys

# Add backend directory to sys.path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.image_service import search_contextual_images

@pytest.mark.asyncio
async def test_search_contextual_images_returns_valid_https_urls():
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
