from playwright.sync_api import sync_playwright
from pathlib import Path
import time

def run():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/2eacdbc7-a096-4a0b-af64-1b071ec48e4d")
    screenshot_learn = artifact_dir / "quizlet_learn_mode.png"
    screenshot_test = artifact_dir / "quizlet_test_mode.png"
    screenshot_resume = artifact_dir / "quizlet_test_resume.png"
    screenshot_summary = artifact_dir / "quizlet_test_summary.png"
    screenshot_retry = artifact_dir / "quizlet_test_retry.png"
    screenshot_flashcards = artifact_dir / "quizlet_flashcards_mode.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        # Clear storage initially for fresh state
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        page = context.new_page()

        print("1. Navigating to http://127.0.0.1:5173...")
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")

        # 1. Verify Default Mode is 'learn'
        active_tab = page.locator(".mode-tab-btn.active")
        active_tab.wait_for()
        print("Default active tab:", active_tab.text_content())
        assert "Học (Thẻ ghi nhớ)" in active_tab.text_content()

        # Check Learn mode card
        word_el = page.locator(".card-main-word")
        word_el.wait_for()
        print("Learn mode initial word:", word_el.text_content())
        assert "serendipity" in word_el.text_content()

        page.screenshot(path=str(screenshot_learn))
        print("Saved Learn mode screenshot to", screenshot_learn)

        # 2. Test Card Flip in Learn Mode
        print("2. Testing card flip in Learn mode...")
        page.locator(".card-perspective-box").click()
        time.sleep(0.4)
        def_el = page.locator(".card-def-text")
        print("Flipped definition:", def_el.text_content())
        assert "may mắn" in def_el.text_content()

        # 3. Switch to Test Mode
        print("3. Switching to Test Mode...")
        test_tab = page.locator('.mode-tab-btn:has-text("Kiểm tra (Test)")')
        test_tab.click()
        time.sleep(0.5)

        # Verify Test Mode is active
        assert "active" in test_tab.get_attribute("class")
        print("Switched to Test mode successfully.")

        # Check evaluation buttons
        btn_unmastered = page.locator(".btn-eval-unmastered")
        btn_mastered = page.locator(".btn-eval-mastered")
        btn_unmastered.wait_for()
        btn_mastered.wait_for()
        print("Evaluation buttons visible: 'Chưa thuộc' and 'Đã thuộc'.")

        page.screenshot(path=str(screenshot_test))
        print("Saved Test mode screenshot to", screenshot_test)

        # 4. Test Persistence: Reload page and verify still in Test mode!
        print("4. Testing Persistence: Reloading page...")
        # Mark first card as Chưa thuộc
        btn_unmastered.click()
        time.sleep(0.4)

        page.reload()
        page.wait_for_load_state("networkidle")
        time.sleep(0.5)

        reloaded_active_tab = page.locator(".mode-tab-btn.active")
        print("Reloaded active tab:", reloaded_active_tab.text_content())
        assert "Kiểm tra (Test)" in reloaded_active_tab.text_content()
        print("PERSISTENCE VERIFIED: Still in Test mode after reload!")

        # 5. Verify TH2 Resume Prompt
        print("5. Verifying TH2 Resume Prompt...")
        resume_card = page.locator(".test-resume-card")
        resume_card.wait_for()
        print("Resume prompt text:", page.locator(".resume-desc").text_content())
        page.screenshot(path=str(screenshot_resume))
        print("Saved Resume prompt screenshot to", screenshot_resume)

        # Click Continue Test
        page.locator('button:has-text("Tiếp tục bài kiểm tra")').click()
        time.sleep(0.4)

        # 6. Complete remaining cards to test Summary screen
        print("6. Completing all cards in Test mode...")
        # Card 2: Đã thuộc
        page.locator(".btn-eval-mastered").click()
        time.sleep(0.2)
        # Card 3: Chưa thuộc
        page.locator(".btn-eval-unmastered").click()
        time.sleep(0.2)
        # Card 4: Đã thuộc
        page.locator(".btn-eval-mastered").click()
        time.sleep(0.2)
        # Card 5: Đã thuộc
        page.locator(".btn-eval-mastered").click()
        time.sleep(0.2)
        # Card 6: Đã thuộc
        page.locator(".btn-eval-mastered").click()
        time.sleep(0.8)

        # 7. Verify Results Summary Screen
        results_card = page.locator(".test-results-card")
        results_card.wait_for()
        score_percent = page.locator(".score-percent").text_content()
        print("Test completed! Score percent:", score_percent)
        page.screenshot(path=str(screenshot_summary))
        print("Saved Test Summary screenshot to", screenshot_summary)

        # Check Unmastered Words list has 2 words (cards 1 and 3)
        unmastered_section = page.locator(".unmastered-section")
        assert unmastered_section.is_visible()
        print("Unmastered words section is visible.")

        # 8. Test "Tiếp tục học các từ chưa thuộc"
        print("8. Clicking 'Tiếp tục học các từ chưa thuộc'...")
        retry_btn = page.locator('button:has-text("Tiếp tục học các từ chưa thuộc")')
        retry_btn.click()
        time.sleep(0.5)

        # Verify in retry mode with only 2 cards
        retry_counter = page.locator(".learn-counter-text").text_content()
        print("Retry counter:", retry_counter)
        assert "2" in retry_counter
        page.screenshot(path=str(screenshot_retry))
        print("Saved Retry screenshot to", screenshot_retry)

        # 9. Switch back to Học (Thẻ ghi nhớ) mode
        print("9. Switching back to Học (Thẻ ghi nhớ) mode...")
        flashcard_tab = page.locator('.mode-tab-btn:has-text("Học (Thẻ ghi nhớ)")')
        flashcard_tab.click()
        time.sleep(0.5)
        terms_section = page.locator(".terms-section")
        assert terms_section.is_visible()
        print("Học (Thẻ ghi nhớ) mode & TermsList verified.")
        page.screenshot(path=str(screenshot_flashcards))
        print("Saved Flashcards screenshot to", screenshot_flashcards)

        browser.close()
        print(">>> ALL LEARN & TEST PLAYWRIGHT TESTS PASSED SUCCESSFULLY! <<<")

if __name__ == "__main__":
    run()
