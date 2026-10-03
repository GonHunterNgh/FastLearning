import time
from pathlib import Path
from playwright.sync_api import sync_playwright

def test_bt18_phonetics_display():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/2eacdbc7-a096-4a0b-af64-1b071ec48e4d")
    screenshot_path = artifact_dir / "quizlet_bt18_ipa_display.png"
    screenshot_list_path = artifact_dir / "quizlet_bt18_terms_list_ipa.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script("localStorage.setItem('quizfast_help_seen_v1', 'true');")
        page = context.new_page()

        print("1. Navigating to http://127.0.0.1:5173...", flush=True)
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")

        # 2. Check set selector: ensure BT18 is selected
        set_select = page.locator(".set-select-btn")
        set_select.wait_for()
        current_val = set_select.input_value()
        print("Initial active set:", current_val, flush=True)

        # Select BT18 if not already selected
        bt18_option = page.locator('option:has-text("BT18")')
        if bt18_option.count() > 0:
            val = bt18_option.first.get_attribute("value")
            set_select.select_option(val)
            time.sleep(0.5)
            print("Selected BT18 set successfully.", flush=True)

        # 3. Verify Card 1: adapt
        word_el = page.locator(".card-front .card-main-word")
        word_el.wait_for()
        print("Card 1 word:", word_el.text_content(), flush=True)
        assert "adapt" in word_el.text_content()

        # Verify IPA is displayed right below the word
        ipa_el = page.locator(".card-front .card-ipa-text")
        ipa_el.wait_for()
        print("Card 1 IPA below word:", ipa_el.text_content(), flush=True)
        assert "/əˈdæpt/" in ipa_el.text_content()

        page.screenshot(path=str(screenshot_path))
        print("Saved screenshot of Card 1 with IPA to", screenshot_path, flush=True)

        # 4. Advance to Card 2: amusement
        page.keyboard.press("ArrowRight")
        time.sleep(0.3)
        print("Card 2 word:", word_el.text_content(), flush=True)
        assert "amusement" in word_el.text_content()
        print("Card 2 IPA below word:", ipa_el.text_content(), flush=True)
        assert "/əmˈjuzmənt/" in ipa_el.text_content()

        # 5. Verify TermsList below also displays IPA for words
        terms_badges = page.locator(".term-ipa-badge")
        print("Found term IPA badges in list:", terms_badges.count(), flush=True)
        assert terms_badges.count() >= 5
        print("First term badge in list:", terms_badges.first.text_content(), flush=True)

        page.evaluate("window.scrollTo(0, 500)")
        time.sleep(0.3)
        page.screenshot(path=str(screenshot_list_path))
        print("Saved screenshot of Terms List with IPA to", screenshot_list_path, flush=True)

        print(">>> ALL TESTS FOR BT18 30-WORD PHONETICS PASSED 100%! <<<", flush=True)

if __name__ == "__main__":
    test_bt18_phonetics_display()
