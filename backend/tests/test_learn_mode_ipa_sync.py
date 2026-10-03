import os
import pytest
from playwright.sync_api import sync_playwright

ARTIFACT_DIR = "/Users/nguyenthoai/.gemini/antigravity-ide/brain/da3eb78a-2c83-41ea-941b-c129b473b1d4"

def test_learn_mode_ipa_sync_between_terms_list_and_study_frame():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900})
        context.add_init_script("localStorage.setItem('quizfast_help_seen_v1', 'true');")
        page = context.new_page()

        # Navigate to web app
        page.goto("http://localhost:5173", wait_until="networkidle")

        # Seed test set with an empty IPA card into localStorage with correct keys
        page.evaluate("""() => {
            localStorage.clear();
            localStorage.setItem('quizfast_help_seen_v1', 'true');
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
            const testSet = {
                id: 'test-ielts-2',
                title: 'ielts 2',
                description: 'Bộ từ test IELTS 2',
                cards: [
                    {
                        id: 'card-test-1',
                        term: 'extraordinary',
                        definition: 'phi thường đặc biệt',
                        example: 'An extraordinary achievement.',
                        example_vi: 'Một thành tựu phi thường.',
                        ipa: '',
                        isStarred: false
                    }
                ]
            };
            localStorage.setItem('quizlet_jenny_sets_v1', JSON.stringify([testSet]));
            localStorage.setItem('quizlet_jenny_active_set_id_v1', 'test-ielts-2');
        }""")

        page.reload(wait_until="networkidle")

        # 1. Verify we are in Learn Mode on 'ielts 2'
        page.wait_for_selector("h1:has-text('ielts 2')")
        page.wait_for_selector(".card-main-word:has-text('extraordinary')")

        # Top study card frame
        study_card_front = page.locator(".card-face.card-front")
        assert study_card_front.locator(".card-ipa-text").count() == 0, "Top card should not have IPA initially"
        assert study_card_front.locator(".btn-create-ipa").is_visible(), "Top card should have 'Tạo phiên âm IPA' button"

        # Bottom terms list
        bottom_row = page.locator(".term-card-row:has-text('extraordinary')")
        assert bottom_row.is_visible()
        btn_create_bottom = bottom_row.locator(".btn-create-ipa-small")
        assert btn_create_bottom.is_visible(), "Bottom row should have '+ Tạo IPA' button"

        os.makedirs(ARTIFACT_DIR, exist_ok=True)
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "ipa_sync_before.png"))

        # 2. Click '+ Tạo IPA' in bottom terms list ("ở dưới")
        btn_create_bottom.click()

        # Wait for bottom row to show IPA
        bottom_row.locator(".term-ipa-badge").wait_for(timeout=6000)
        ipa_in_bottom = bottom_row.locator(".term-ipa-badge").inner_text()
        assert len(ipa_in_bottom) > 0, "Bottom row should have non-empty IPA badge"
        print(f"Bottom row got IPA: {ipa_in_bottom}")

        # 3. CRITICAL ASSERTION: The top study card frame MUST ALSO have the IPA text!
        # This will FAIL currently because LearnMode does not sync reviewQueue/currentCard with set.cards!
        study_card_front.locator(".card-ipa-text").wait_for(timeout=3000)
        ipa_in_top = study_card_front.locator(".card-ipa-text").inner_text()
        assert len(ipa_in_top) > 0, "Top study card frame MUST display the IPA"
        assert study_card_front.locator(".btn-create-ipa").count() == 0, "Top card 'Tạo phiên âm IPA' button must disappear"

        page.screenshot(path=os.path.join(ARTIFACT_DIR, "ipa_sync_after.png"))
        print(f"SUCCESS: IPA synchronized to top card: {ipa_in_top}")

        browser.close()
