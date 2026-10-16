from pathlib import Path
import os
import pytest
from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen

ARTIFACT_DIR = Path(__file__).resolve().parent.parent.parent / 'reports' / 'artifacts'

def test_no_example_set_and_full_card_edit_flow():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 950})
        context.add_init_script("""
            localStorage.clear();
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
        """)
        seed_help_seen(context)
        page = context.new_page()

        # Handle dialog confirm automatically for delete testing
        page.on("dialog", lambda dialog: dialog.accept())

        page.goto("http://localhost:5173", wait_until="networkidle")

        # 1. Switch to the newly added local set: "IELTS Core (Chưa có ví dụ - Thực hành Edit)"
        page.wait_for_selector(".set-select-btn")
        select_elem = page.locator(".set-select-btn")
        
        # Verify the set option exists in dropdown
        option = select_elem.locator("option:has-text('Chưa có ví dụ')")
        assert option.count() > 0, "Practice set without examples must exist in dropdown"
        val = option.first.get_attribute("value")
        select_elem.select_option(value=val)
        page.wait_for_timeout(400)

        # Verify set title loaded
        page.wait_for_selector("h1:has-text('Chưa có ví dụ')")
        print("Loaded set without examples successfully!")

        # Screenshot before editing
        os.makedirs(ARTIFACT_DIR, exist_ok=True)
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "edit_flow_01_set_no_examples.png"))

        # 2. Check first card: 'elaborate (v)' has no example initially
        first_row = page.locator(".term-card-row:has-text('elaborate')")
        assert first_row.is_visible()
        # Should show '+ Thêm câu ví dụ' button
        assert first_row.locator("button:has-text('Thêm câu ví dụ')").is_visible()

        # 3. Test Full Edit: Click edit button on 'elaborate'
        first_row.locator("button[title*='Chỉnh sửa']").click()
        page.wait_for_selector("form:has-text('Chỉnh sửa thẻ từ vựng')")

        # Change word: 'elaborate' -> 'elaborate'
        word_input = page.locator("input[placeholder*='elaborate, abandon']")
        assert word_input.is_visible()

        # Change POS: Click '(adj)' pill
        pos_adj_btn = page.locator("button:has-text('(adj)')")
        pos_adj_btn.click()

        # Enter Example & Translation
        ex_input = page.locator("input[placeholder*='refused to elaborate']")
        ex_input.fill("She made an elaborate plan for the project.")
        
        ex_vi_input = page.locator("input[placeholder*='từ chối giải thích']")
        ex_vi_input.fill("Cô ấy đã lập một kế hoạch hết sức tỉ mỉ và công phu.")

        # Screenshot during editing
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "edit_flow_02_editing_card.png"))

        # Submit Save
        page.click("button:has-text('Lưu thay đổi')")
        page.wait_for_timeout(400)

        # 4. Verify in TermsList:
        updated_row = page.locator(".term-card-row:has-text('elaborate')")
        # Should now have (adj) badge
        assert updated_row.locator(".pos-tag:has-text('adj')").is_visible(), "POS should be updated to (adj)"
        # Should now have the new example text
        assert updated_row.locator("text=She made an elaborate plan for the project.").is_visible()
        print("TermsList updated with new POS (adj) and new example!")

        # 5. Verify in top LearnMode card frame:
        top_card = page.locator(".card-face.card-front")
        assert top_card.locator(".pos-tag:has-text('adj')").is_visible(), "Top card POS should be (adj)"
        assert top_card.locator("text=She made an elaborate plan for the project.").is_visible(), "Top card example should display"

        # Screenshot after saving edit
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "edit_flow_03_card_updated.png"))

        # 6. Test Card Deletion:
        # Count initial rows
        initial_count = page.locator(".term-card-row").count()
        # Find last card and click delete
        last_row = page.locator(".term-card-row").last
        last_term_text = last_row.locator(".term-word-title").inner_text()
        print(f"Deleting card: {last_term_text}")

        last_row.locator("button[title*='Xóa từ']").click()
        page.wait_for_timeout(500)

        # Verify count decreased by 1
        new_count = page.locator(".term-card-row").count()
        assert new_count == initial_count - 1, f"Card count should decrease from {initial_count} to {initial_count - 1}"
        print(f"Successfully deleted card! Cards remaining: {new_count}")

        # Screenshot after deletion
        page.screenshot(path=os.path.join(ARTIFACT_DIR, "edit_flow_04_card_deleted.png"))

        browser.close()
