from playwright.sync_api import sync_playwright
from pathlib import Path
import time

def test_ui_playwright_e2e():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/2eacdbc7-a096-4a0b-af64-1b071ec48e4d")
    screenshot_learn = artifact_dir / "quizlet_learn_mode.png"
    screenshot_test = artifact_dir / "quizlet_test_mode.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        page = context.new_page()

        page.goto("http://127.0.0.1:5173", wait_until="networkidle")

        # 1. Verify Mode navigation tab exists
        active_tab = page.locator(".mode-tab-btn.active")
        active_tab.wait_for()
        assert "Học tập" in active_tab.text_content()

        # Check Learn mode card
        word_el = page.locator(".card-main-word")
        word_el.wait_for()
        assert len(word_el.text_content().strip()) > 0
        page.screenshot(path=str(screenshot_learn))

        # 2. Test Card Flip in Learn Mode
        page.locator(".card-perspective-box").click()
        time.sleep(0.3)
        def_el = page.locator(".card-def-text")
        def_el.wait_for()
        assert len(def_el.text_content().strip()) > 0

        # 3. Check evaluation buttons in Learn Mode
        btn_unmastered = page.locator(".srs-btn-again")
        btn_mastered = page.locator(".srs-btn-good")
        btn_unmastered.wait_for()
        btn_mastered.wait_for()
        assert btn_unmastered.is_visible()
        assert btn_mastered.is_visible()
        page.screenshot(path=str(screenshot_test))

        # 4. Switch to Match Mode via Game Dropdown
        page.locator('.mode-tab-dropdown-btn').click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Ghép thẻ")').click()
        time.sleep(0.4)
        active_game_tab = page.locator('.mode-tab-dropdown-btn.active')
        assert "Ghép thẻ" in active_game_tab.text_content()

        browser.close()

if __name__ == "__main__":
    test_ui_playwright_e2e()
