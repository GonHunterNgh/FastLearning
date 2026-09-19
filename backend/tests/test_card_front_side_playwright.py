import time
from pathlib import Path
from playwright.sync_api import sync_playwright

def test_card_front_side_selection():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/2eacdbc7-a096-4a0b-af64-1b071ec48e4d")
    screenshot_vi_front = artifact_dir / "quizlet_vietnamese_front_mode.png"
    screenshot_settings = artifact_dir / "quizlet_settings_front_side.png"
    screenshot_en_front = artifact_dir / "quizlet_english_front_mode.png"
    screenshot_test_vi = artifact_dir / "quizlet_test_vi_front.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        page = context.new_page()

        print("1. Navigating to http://127.0.0.1:5173...", flush=True)
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")

        # Select academic set for predictable testing
        page.locator(".set-select-btn").select_option("set-default-1")
        time.sleep(0.4)

        # 1. Verify initial default state: English is front
        word_el = page.locator(".card-main-word")
        word_el.wait_for()
        assert "serendipity" in word_el.text_content()
        print("Default front word verified:", word_el.text_content(), flush=True)

        # 2. Verify toggle button has been removed from controls bar
        front_toggle_btns = page.locator('button:has-text("Mặt chính:")')
        assert front_toggle_btns.count() == 0, "Button Mặt chính should not exist on the web page controls bar"
        print("Confirmed: Quick-toggle button is completely removed from the page.", flush=True)

        # 3. Open Settings Modal to set Vietnamese as front face
        print("3. Opening Settings Modal...", flush=True)
        settings_btn = page.locator('button[title*="Cài đặt"]')
        settings_btn.first.click()
        time.sleep(0.5)

        modal_title = page.locator(".modal-title")
        modal_title.wait_for()
        print("Opened modal:", modal_title.text_content(), flush=True)

        # Check section 2 select element
        select_front = page.locator('select').filter(has_text="Thuật ngữ Tiếng Anh trước")
        select_front.wait_for()
        print("Initial select value in settings:", select_front.input_value(), flush=True)

        # Select 'definition' (Vietnamese front) and Save
        print("4. Selecting Vietnamese front in Settings...", flush=True)
        select_front.select_option("definition")
        time.sleep(0.2)

        page.screenshot(path=str(screenshot_settings))
        print("Saved Settings modal screenshot to", screenshot_settings, flush=True)

        save_btn = page.locator('button:has-text("Lưu cài đặt")')
        save_btn.click()
        time.sleep(0.8)

        # 5. Verify Flashcard in Learn mode now shows Vietnamese on front
        front_def = page.locator(".card-front .card-def-text")
        front_def.wait_for()
        print("Vietnamese front definition:", front_def.text_content(), flush=True)
        assert "may mắn" in front_def.text_content()

        badge = page.locator(".card-front .card-badge")
        print("Front badge text:", badge.text_content(), flush=True)
        assert "Định nghĩa" in badge.text_content()

        # Flip to back to verify English term
        page.keyboard.press("Space")
        time.sleep(0.4)
        back_word = page.locator(".card-back .card-main-word")
        back_word.wait_for()
        print("Back face word:", back_word.text_content(), flush=True)
        assert "serendipity" in back_word.text_content()

        page.screenshot(path=str(screenshot_vi_front))
        print("Saved Vietnamese front screenshot to", screenshot_vi_front, flush=True)

        # 6. Verify Test Mode also applies Vietnamese front
        print("6. Switching to Test Mode to verify Vietnamese front applies there too...", flush=True)
        test_tab = page.locator('.mode-tab-btn:has-text("Kiểm tra (Test)")')
        test_tab.click()
        time.sleep(0.5)

        # In test mode, front face should display Vietnamese definition prompt
        test_front_def = page.locator(".card-front .card-def-text")
        test_front_def.wait_for()
        print("Test mode front definition:", test_front_def.text_content(), flush=True)
        assert "may mắn" in test_front_def.text_content()

        test_badge = page.locator(".card-front .card-badge")
        print("Test mode front badge:", test_badge.text_content(), flush=True)
        assert "Định nghĩa cần kiểm tra" in test_badge.text_content()

        page.screenshot(path=str(screenshot_test_vi))
        print("Saved Test mode Vietnamese front screenshot to", screenshot_test_vi, flush=True)

        # Flip card in Test mode: reveals English answer
        page.locator(".card-perspective-box").click()
        time.sleep(0.4)
        test_back_word = page.locator(".card-back .card-main-word")
        test_back_word.wait_for()
        print("Test mode back answer:", test_back_word.text_content(), flush=True)
        assert "serendipity" in test_back_word.text_content()

        # 7. Switch back to Learn mode and reset settings to English front
        print("7. Switching back to Learn mode and resetting to English front...", flush=True)
        learn_tab = page.locator('.mode-tab-btn:has-text("Học (Thẻ ghi nhớ)")')
        learn_tab.click()
        time.sleep(0.5)

        settings_btn.first.click()
        time.sleep(0.5)
        select_front = page.locator('select').filter(has_text="Thuật ngữ Tiếng Anh trước")
        select_front.select_option("term")
        time.sleep(0.2)
        save_btn = page.locator('button:has-text("Lưu cài đặt")')
        save_btn.click()
        time.sleep(0.8)

        reverted_word = page.locator(".card-front .card-main-word")
        reverted_word.wait_for()
        print("Reverted front word in Learn mode:", reverted_word.text_content(), flush=True)
        assert "serendipity" in reverted_word.text_content()

        page.screenshot(path=str(screenshot_en_front))
        print("Saved English front screenshot to", screenshot_en_front, flush=True)

        print("ALL TESTS FOR CARD FRONT SIDE SELECTION PASSED SUCCESSFULLY!", flush=True)

if __name__ == "__main__":
    test_card_front_side_selection()
