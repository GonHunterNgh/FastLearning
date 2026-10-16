from pathlib import Path
import os
import pytest
from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen

ARTIFACT_DIR = Path(__file__).resolve().parent.parent.parent / 'reports' / 'artifacts'

def test_ipa_import_checkbox_and_on_demand_creation():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 800})
        context.add_init_script("""
            localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 1, username: 'admin', full_name: 'Quản trị viên', role: 'admin', is_approved: true }));
            localStorage.setItem('quizfast_token_v1', 'mock_admin_token');
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
        """)
        seed_help_seen(context)
        page = context.new_page()

        # Navigate to web app
        page.goto("http://127.0.0.1:5173/", wait_until="networkidle")

        # 1. Open Import Modal
        page.locator('button:has-text("Nhập / Import"), button:has-text("Thêm học phần")').first.click()
        page.wait_for_selector(".modal-dialog")

        # Switch to "Dán text Quizlet" tab
        page.click("button:has-text('Dán text Quizlet')")
        page.wait_for_timeout(300)

        # Verify checkbox exists and is checked by default
        checkbox = page.locator("#chk-auto-ipa-text")
        assert checkbox.is_visible()
        assert checkbox.is_checked()

        # Capture screenshot of Import Modal with checkbox
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_import_ipa_checkbox.png"))

        # Enter custom set: Title and 2 words without IPA
        page.fill("input[placeholder*='3000 Từ vựng Oxford']", "Bộ từ Test Tùy Chọn IPA")
        textarea = page.locator("textarea[placeholder*='Ví dụ định dạng Quizlet']")
        textarea.fill("resilience\tkhả năng phục hồi\nmeticulous\ttỉ mỉ kỹ lưỡng")

        # Uncheck auto-generate IPA checkbox to import without IPA
        checkbox.uncheck()
        assert not checkbox.is_checked()

        # Click Create Set
        page.click("button:has-text('Tạo học phần')")
        page.wait_for_selector(".modal-dialog", state="detached")

        # 2. Verify Learn Mode (FlashcardViewer)
        # Should show title and card 1 ("resilience")
        page.wait_for_selector("h1:has-text('Bộ từ Test Tùy Chọn IPA')")
        page.wait_for_selector(".card-main-word:has-text('resilience')")

        # Verify that card does NOT have .card-ipa-text yet, but HAS .btn-create-ipa
        assert page.locator(".card-ipa-text").count() == 0
        create_ipa_btn = page.locator(".btn-create-ipa:has-text('Tạo phiên âm IPA')")
        assert create_ipa_btn.is_visible()

        # Capture screenshot showing .btn-create-ipa on Flashcard
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_card_btn_create_ipa.png"))

        # Click .btn-create-ipa to generate IPA on-demand
        create_ipa_btn.dispatch_event('click')

        # Wait for .card-ipa-text to appear and contain IPA for resilience (/rɪˈzɪljəns/)
        page.wait_for_selector(".card-ipa-text")
        ipa_text = page.locator(".card-ipa-text").inner_text()
        assert "zɪl" in ipa_text or "rɪ" in ipa_text
        print(f"Generated IPA for resilience: {ipa_text}")

        # Capture screenshot showing generated IPA on Flashcard
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_card_ipa_generated.png"))

        # 3. Switch to Test Mode if available
        test_mode_btn = page.locator(".mode-tab-btn:has-text('Kiểm tra')")
        if test_mode_btn.count() > 0 and test_mode_btn.is_visible():
            test_mode_btn.click()
            page.wait_for_selector(".study-mode-container")
            page.wait_for_timeout(500)
            page.screenshot(path=os.path.join(ARTIFACT_DIR, "debug_test_mode_entered.png"))

            # Check what card is active or what is shown
            print("DOM content in test mode:", page.locator(".study-mode-container").inner_text())

            # In Test mode card 1 ("resilience") or whatever is shown
            if page.locator("button:has-text('Tiếp tục bài kiểm tra')").is_visible():
                page.click("button:has-text('Tiếp tục bài kiểm tra')")
                page.wait_for_timeout(500)

            # Look for create IPA button or mark mastered
            if page.locator(".btn-create-ipa:has-text('Tạo phiên âm IPA')").is_visible():
                print("Found .btn-create-ipa on active card in Test Mode!")
                page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_test_mode_btn_create_ipa.png"))
                page.locator(".btn-create-ipa:has-text('Tạo phiên âm IPA')").dispatch_event('click')
                page.wait_for_selector(".card-ipa-text")
                print("Generated IPA in Test Mode:", page.locator(".card-ipa-text").inner_text())
                page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_test_mode_ipa_generated.png"))

            # Evaluate card as mastered
            if page.locator(".btn-eval-mastered").is_visible():
                page.click(".btn-eval-mastered")
                page.wait_for_timeout(500)

            # Now on next card
            if page.locator(".btn-create-ipa:has-text('Tạo phiên âm IPA')").is_visible():
                print("Found .btn-create-ipa on second card in Test Mode!")
                page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_test_mode_btn_create_ipa.png"))
                page.locator(".btn-create-ipa:has-text('Tạo phiên âm IPA')").dispatch_event('click')
                page.wait_for_selector(".card-ipa-text")
                print("Generated IPA on second card in Test Mode:", page.locator(".card-ipa-text").inner_text())
                page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_test_mode_ipa_generated.png"))

            # Mark as unmastered to see summary screen
            if page.locator(".btn-eval-unmastered").is_visible():
                page.click(".btn-eval-unmastered")
                page.wait_for_selector(".test-results-card")
                page.screenshot(path=os.path.join(ARTIFACT_DIR, "quizlet_test_results_with_ipa.png"))
                print("Test mode completed successfully!")

        browser.close()
