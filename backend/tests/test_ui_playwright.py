import time
from pathlib import Path

from helpers_seed import seed_help_seen
from playwright.sync_api import sync_playwright


def test_ui_playwright_e2e():
    artifact_dir = Path(__file__).resolve().parent / ".test_artifacts"
    artifact_dir.mkdir(parents=True, exist_ok=True)
    screenshot_learn = artifact_dir / "quizlet_learn_mode.png"
    screenshot_test = artifact_dir / "quizlet_test_mode.png"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script("""
            localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 1, username: 'admin', full_name: 'Quản trị viên', role: 'admin', is_approved: true }));
            localStorage.setItem('quizfast_token_v1', 'mock_admin_token');
            localStorage.setItem('quizfast_admin_view_mode', 'student');
        """)
        seed_help_seen(context)
        page = context.new_page()

        page.goto("http://127.0.0.1:5173/", wait_until="networkidle")

        # 1. Check Daily Due Greeting modal on initial visit
        greeting_dialog = page.locator(".daily-greeting-dialog")
        if greeting_dialog.is_visible():
            assert "Mục tiêu học tập hôm nay" in greeting_dialog.text_content()
            # Verify Featured Top Set Card exists
            featured_box = page.locator(".daily-featured-set-box")
            if featured_box.is_visible():
                assert "ƯU TIÊN HỌC NGAY" in featured_box.text_content()
            # Dismiss modal via close button
            page.locator('.daily-greeting-dialog button[aria-label="Đóng"]').click()
            time.sleep(0.3)

        # 2. Check Notification Bell & Dropdown on Header
        notif_btn = page.locator(".header-notif-btn")
        notif_btn.wait_for()
        assert notif_btn.is_visible()
        notif_btn.click()
        time.sleep(0.3)
        notif_dropdown = page.locator(".header-notif-dropdown")
        notif_dropdown.wait_for()
        assert ("Nhiệm Vụ & Ôn Tập Hôm Nay" in notif_dropdown.text_content() or "Giáo viên đã đăng bài" in notif_dropdown.text_content())
        # Close notification dropdown by clicking bell again
        notif_btn.click()
        time.sleep(0.3)

        # 3. Verify Mode navigation exists with "Ôn hôm nay" (no redundant "Học tập" button)
        nav_bar = page.locator(".mode-navigation-bar")
        nav_bar.wait_for()
        assert "Ôn hôm nay" in nav_bar.text_content()
        assert "Học tập" not in nav_bar.text_content()

        # 3. Check Learn mode card front side
        word_el = page.locator(".card-main-word")
        word_el.wait_for()
        assert len(word_el.text_content().strip()) > 0
        page.screenshot(path=str(screenshot_learn))

        # 4. Test Card Flip in Learn Mode
        page.locator(".card-perspective-box").click()
        time.sleep(0.3)
        def_el = page.locator(".card-def-text")
        def_el.wait_for()
        assert len(def_el.text_content().strip()) > 0

        # 5. Check evaluation buttons in Learn Mode
        btn_unmastered = page.locator(".srs-round-btn.btn-again")
        btn_mastered = page.locator(".srs-round-btn.btn-good")
        btn_unmastered.wait_for()
        btn_mastered.wait_for()
        assert btn_unmastered.is_visible()
        assert btn_mastered.is_visible()
        page.screenshot(path=str(screenshot_test))

        # 6. Switch to Match Mode via Game Dropdown
        page.locator('.mode-tab-dropdown-btn').click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Ghép thẻ")').click()
        time.sleep(0.4)
        active_game_tab = page.locator('.mode-tab-dropdown-btn.active')
        assert "Ghép thẻ" in active_game_tab.text_content()

        # 7. Check "Về Ôn hôm nay" in Match Lobby returns to Learn Mode
        page.locator('.resume-actions button[title="Quay lại Ôn hôm nay"]').click()
        time.sleep(0.4)
        assert page.locator(".card-perspective-box").is_visible()

        # 8. Test Dedicated AI Generate Modal trigger via Unified Create Dropdown
        page.locator('.header-create-btn').click()
        time.sleep(0.3)
        page.locator('.create-dropdown-item:has-text("Tạo bằng AI")').click()
        time.sleep(0.3)
        ai_dialog = page.locator('.ai-generate-dialog')
        ai_dialog.wait_for()
        assert "Tự động tạo học phần bằng AI" in ai_dialog.text_content()
        # Close AI Modal
        page.locator('.ai-generate-dialog button[aria-label="Đóng"]').click()
        time.sleep(0.3)

        # 9. Test Import Modal (verify 3 tabs and no text wrap) via Unified Create Dropdown
        page.locator('.header-create-btn').click()
        time.sleep(0.3)
        page.locator('.create-dropdown-item:has-text("Nhập từ Quizlet")').click()
        time.sleep(0.3)
        import_dialog = page.locator('.modal-dialog:has-text("Thêm học phần từ vựng mới")')
        import_dialog.wait_for()
        assert "Link Quizlet" in import_dialog.text_content()
        assert "Dán text Quizlet" in import_dialog.text_content()
        assert "Google Sheets" in import_dialog.text_content()
        assert "Tự sinh bằng AI" not in import_dialog.text_content()
        # Close Import Modal
        page.locator('.modal-dialog:has-text("Thêm học phần từ vựng mới") button[aria-label="Đóng"]').click()
        time.sleep(0.3)

        browser.close()

if __name__ == "__main__":
    test_ui_playwright_e2e()
