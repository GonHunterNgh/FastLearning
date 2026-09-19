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
        assert "Học" in active_tab.text_content() or "Kiểm tra" in active_tab.text_content()

        # Switch to Learn mode if in test mode
        if "Kiểm tra" in active_tab.text_content():
            page.locator('.mode-tab-btn:has-text("Học")').click()
            time.sleep(0.3)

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

        # 3. Switch to Test Mode
        test_tab = page.locator('.mode-tab-btn:has-text("Kiểm tra")')
        test_tab.click()
        time.sleep(0.4)
        assert "active" in test_tab.get_attribute("class")

        # If resume prompt is visible, click continue
        if page.locator("button:has-text('Tiếp tục bài kiểm tra')").is_visible():
            page.locator("button:has-text('Tiếp tục bài kiểm tra')").click()
            time.sleep(0.3)

        # Check evaluation buttons
        btn_unmastered = page.locator(".btn-eval-unmastered")
        btn_mastered = page.locator(".btn-eval-mastered")
        btn_unmastered.wait_for()
        btn_mastered.wait_for()
        assert btn_unmastered.is_visible()
        assert btn_mastered.is_visible()
        page.screenshot(path=str(screenshot_test))

        browser.close()

if __name__ == "__main__":
    test_ui_playwright_e2e()
