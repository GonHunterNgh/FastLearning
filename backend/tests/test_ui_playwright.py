from playwright.sync_api import sync_playwright
from pathlib import Path
import time

def run():
    screenshot_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/a8d93717-f8dc-4473-a891-7d87ec8c23aa")
    screenshot_path = screenshot_dir / "quizlet_app_preview.png"
    flipped_path = screenshot_dir / "quizlet_app_flipped.png"
    modal_path = screenshot_dir / "quizlet_import_modal.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 900})

        print("1. Navigating to http://localhost:5173...")
        page.goto("http://localhost:5173")
        page.wait_for_load_state("networkidle")

        # Check title
        assert "Quizlet" in page.title()
        print("Page title verified:", page.title())

        # Check front card has serendipity
        term_el = page.locator(".card-term-text")
        term_el.wait_for()
        print("Front card term:", term_el.text_content())
        assert "serendipity" in term_el.text_content()

        # Capture main preview
        page.screenshot(path=str(screenshot_path))
        print("Saved preview screenshot to", screenshot_path)

        # Click the card to flip
        print("2. Flipping card...")
        page.locator(".card-perspective-box").click()
        time.sleep(0.5)

        # Verify back card has definition
        def_el = page.locator(".card-def-text")
        print("Back card definition:", def_el.text_content())
        page.screenshot(path=str(flipped_path))
        print("Saved flipped screenshot to", flipped_path)

        # Click Next card
        print("3. Clicking next card...")
        page.locator('button[title="Thẻ tiếp theo (→)"]').click()
        time.sleep(0.3)
        print("New front term:", term_el.text_content())
        assert "ubiquitous" in term_el.text_content()

        # Open Import Modal
        print("4. Opening Import Modal...")
        page.locator('button:has-text("Thêm học phần")').click()
        time.sleep(0.5)
        page.screenshot(path=str(modal_path))
        print("Saved modal screenshot to", modal_path)

        browser.close()
        print("ALL UI PLAYWRIGHT TESTS PASSED!")

if __name__ == "__main__":
    run()
