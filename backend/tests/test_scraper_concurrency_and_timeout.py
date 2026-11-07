import pytest
import asyncio
from unittest.mock import AsyncMock, patch, MagicMock
from services import quizlet_scraper
from services.quizlet_scraper import _fetch_html_playwright, _get_playwright_semaphore

@pytest.mark.asyncio
async def test_playwright_semaphore_serialization():
    """Verify BN1: Semaphore(1) serializes concurrent calls so max 1 Chromium per worker runs."""
    active_executions = 0
    max_simultaneous = 0

    mock_browser = AsyncMock()
    mock_context = AsyncMock()
    mock_page = AsyncMock()
    mock_context.new_page.return_value = mock_page

    async def simulated_fetch(*args, **kwargs):
        nonlocal active_executions, max_simultaneous
        active_executions += 1
        max_simultaneous = max(max_simultaneous, active_executions)
        await asyncio.sleep(0.05)
        active_executions -= 1
        return None

    mock_page.goto.side_effect = simulated_fetch
    mock_page.content = AsyncMock(return_value="<html><body>Mock Content</body></html>")

    mock_p = AsyncMock()
    mock_p.chromium.launch.return_value = mock_browser
    mock_browser.new_context.return_value = mock_context

    mock_pw_context = AsyncMock()
    mock_pw_context.__aenter__.return_value = mock_p
    mock_pw_context.__aexit__.return_value = None

    with patch("services.quizlet_scraper.validate_quizlet_url", return_value="https://quizlet.com/123/test"):
        with patch("playwright.async_api.async_playwright", return_value=mock_pw_context):
            res1, res2 = await asyncio.gather(
                _fetch_html_playwright("https://quizlet.com/123/test"),
                _fetch_html_playwright("https://quizlet.com/123/test"),
            )
            assert "Mock Content" in res1
            assert "Mock Content" in res2
            # Because Semaphore(1) protects execution, max_simultaneous MUST be exactly 1!
            assert max_simultaneous == 1

@pytest.mark.asyncio
async def test_playwright_timeout_and_zombie_cleanup():
    """Verify BN2: Timeout cleanup calls browser.close() and context.close() even on TimeoutError."""
    mock_browser = AsyncMock()
    mock_context = AsyncMock()
    mock_page = AsyncMock()
    mock_context.new_page.return_value = mock_page

    async def slow_goto(*args, **kwargs):
        # Simulate hang longer than timeout
        await asyncio.sleep(1.0)
        return None

    mock_page.goto.side_effect = slow_goto

    mock_p = AsyncMock()
    mock_p.chromium.launch.return_value = mock_browser
    mock_browser.new_context.return_value = mock_context

    mock_pw_context = AsyncMock()
    mock_pw_context.__aenter__.return_value = mock_p
    mock_pw_context.__aexit__.return_value = None

    with patch("services.quizlet_scraper.validate_quizlet_url", return_value="https://quizlet.com/123/test"):
        with patch("playwright.async_api.async_playwright", return_value=mock_pw_context):
            with pytest.raises(asyncio.TimeoutError):
                await _fetch_html_playwright("https://quizlet.com/123/test", timeout=0.05)

            # Assert browser and context cleanup was invoked (no zombie process!)
            assert mock_browser.close.called
            assert mock_context.close.called

@pytest.mark.asyncio
async def test_playwright_disabled_flag():
    """Verify DISABLE_PLAYWRIGHT flag rejects early on low-memory hosts."""
    with patch("services.quizlet_scraper.DISABLE_PLAYWRIGHT", True):
        with pytest.raises(RuntimeError, match="DISABLE_PLAYWRIGHT=1"):
            await _fetch_html_playwright("https://quizlet.com/123/test")
