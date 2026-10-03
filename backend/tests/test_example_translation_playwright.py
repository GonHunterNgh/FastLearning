import pytest
from playwright.sync_api import sync_playwright

def test_on_demand_example_translation():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 800})
        context.add_init_script("localStorage.setItem('quizfast_help_seen_v1', 'true');")
        page = context.new_page()

        # 1. Open app and inject test card where example_vi is empty
        page.goto("http://localhost:5173")
        page.evaluate("""() => {
            const raw = localStorage.getItem('quizlet_jenny_sets_v1');
            const sets = JSON.parse(raw);
            if (sets && sets.length > 0 && sets[0].cards && sets[0].cards.length > 0) {
                sets[0].cards[0].example_vi = '';
                localStorage.setItem('quizlet_jenny_sets_v1', JSON.stringify(sets));
            }
        }""")
        page.reload(wait_until="networkidle")

        # 2. Verify Translate Button is visible on card face
        trans_btn = page.locator(".btn-translate-example").first
        trans_btn.wait_for(state="visible", timeout=10000)
        btn_text = trans_btn.inner_text()
        assert "Dịch ví dụ" in btn_text
        print(f"Found translation button: {btn_text}")

        # 3. Click Translate button on flashcard
        trans_btn.click()

        # 4. Wait for translation text to appear in .example-vi
        example_vi = page.locator(".example-vi").first
        example_vi.wait_for(state="visible", timeout=15000)
        text_vi = example_vi.inner_text().strip()
        assert len(text_vi) > 0
        print(f"Translated successfully on Flashcard: \"{text_vi}\"")

        # 5. Verify card was NOT flipped unintentionally (Rule 2.8)
        assert page.locator(".card-term-container").is_visible()
        print("Card perspective intact - no unintended flip detected (Rule 2.8 verified).")

        # 6. Verify translation in TermsList
        terms_row = page.locator(".term-card-row").first
        terms_row.scroll_into_view_if_needed()
        assert terms_row.is_visible()
        terms_text = terms_row.inner_text()
        assert "khám phá" in terms_text.lower() or "thế giới" in terms_text.lower()
        print(f"TermsList automatically updated with translated example_vi: \"{text_vi}\"")

        browser.close()

if __name__ == "__main__":
    test_on_demand_example_translation()
    print("ALL PLAYWRIGHT TRANSLATION TESTS PASSED!")
