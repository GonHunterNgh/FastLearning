import os
import time
from pathlib import Path

from helpers_seed import seed_help_seen
from playwright.sync_api import sync_playwright


def test_mobile_modals_and_typography():
    artifact_dir = Path(__file__).resolve().parent.parent.parent / 'reports' / 'artifacts'
    os.makedirs(artifact_dir, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={"width": 393, "height": 852},
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
        )
        page = context.new_page()

        # Set user login in localStorage so CreateSet and Import modals open without auth prompt
        page.add_init_script("""
            localStorage.setItem('quizfast_user_v1', JSON.stringify({
                id: 'admin-1',
                username: 'admin',
                full_name: 'Quản trị viên',
                role: 'admin',
                status: 'active'
            }));
            localStorage.setItem('quizfast_token_v1', 'mock_token');
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
        """)
        seed_help_seen(page)

        page.goto("http://localhost:5173")
        page.wait_for_load_state("networkidle")
        time.sleep(1)

        # 1. Main screen compact typography check
        screenshot_main = f"{artifact_dir}/mobile_01_learn_compact.png"
        page.screenshot(path=screenshot_main)
        print(f"Captured main screen: {screenshot_main}")

        has_h_scroll = page.evaluate("() => document.documentElement.scrollWidth > document.documentElement.clientWidth")
        print(f"Main screen horizontal overflow: {has_h_scroll} (expected False)")
        assert not has_h_scroll, "Main screen should not have horizontal overflow"

        # 2. Settings Modal
        page.locator(".mobile-menu-toggle").click()
        time.sleep(0.4)
        page.locator(".mobile-drawer-nav-item:has-text('Cài đặt')").click()
        page.wait_for_selector(".settings-modal-dialog", state="visible")
        time.sleep(0.5)

        settings_overflow = page.evaluate("""() => {
            const d = document.querySelector('.settings-modal-dialog');
            return {
                dialogOverflow: d.scrollWidth > d.clientWidth,
                docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
            };
        }""")
        print(f"Settings overflow: {settings_overflow}")
        assert not settings_overflow["docOverflow"], "Doc overflow during Settings"
        assert not settings_overflow["dialogOverflow"], "Settings dialog overflow"

        ai_text = page.locator(".settings-modal-dialog").text_content()
        assert "Trợ lý AI Thông minh" in ai_text
        assert "Mã kết nối AI" in ai_text

        screenshot_settings = f"{artifact_dir}/mobile_02_settings_dialog.png"
        page.screenshot(path=screenshot_settings)
        print(f"Captured settings modal: {screenshot_settings}")

        page.locator(".settings-modal-dialog button[title*='Đóng']").click()
        page.wait_for_selector(".settings-modal-dialog", state="detached")
        time.sleep(0.4)

        # 3. Create Set Modal
        page.locator(".mobile-menu-toggle").click()
        time.sleep(0.4)
        page.locator(".mobile-drawer-nav-item:has-text('Tạo học phần mới')").click()
        page.wait_for_selector(".create-set-modal-dialog", state="visible")
        time.sleep(0.5)

        create_overflow = page.evaluate("""() => {
            const d = document.querySelector('.create-set-modal-dialog');
            const b = document.querySelector('.create-set-modal-body');
            return {
                dialogOverflow: d.scrollWidth > d.clientWidth,
                bodyOverflow: b.scrollWidth > b.clientWidth,
                docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
            };
        }""")
        print(f"CreateSet overflow: {create_overflow}")
        assert not create_overflow["docOverflow"], "Doc overflow during CreateSet"
        assert not create_overflow["dialogOverflow"], "CreateSet dialog overflow"
        assert not create_overflow["bodyOverflow"], "CreateSet body overflow"

        # Check AI notice in CreateSetModal
        create_text = page.locator(".create-set-modal-dialog").text_content()
        assert "Bật tính năng AI tự động" in create_text or "Danh sách thẻ" in create_text

        screenshot_create_set = f"{artifact_dir}/mobile_03_create_set_dialog.png"
        page.screenshot(path=screenshot_create_set)
        print(f"Captured create set modal: {screenshot_create_set}")

        page.locator(".create-set-modal-dialog button[aria-label='Đóng']").click()
        page.wait_for_selector(".create-set-modal-dialog", state="detached")
        time.sleep(0.4)

        # 4. Import Modal (3 external import tabs)
        page.locator(".mobile-menu-toggle").click()
        time.sleep(0.4)
        page.locator(".mobile-drawer-nav-item:has-text('Nhập / Import')").click()
        page.wait_for_selector(".modal-dialog", state="visible")
        time.sleep(0.5)

        import_overflow = page.evaluate("""() => {
            const d = document.querySelector('.modal-dialog');
            return {
                dialogOverflow: d.scrollWidth > d.clientWidth,
                docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
            };
        }""")
        print(f"Import modal overflow: {import_overflow}")
        assert not import_overflow["docOverflow"], "Doc overflow during Import"
        assert not import_overflow["dialogOverflow"], "Import dialog overflow"

        page.locator(".modal-dialog button[title*='Đóng']").first.click()
        page.wait_for_selector(".modal-dialog", state="detached")
        time.sleep(0.4)

        # 5. Dedicated AI Generate Modal from mobile drawer
        page.locator(".mobile-menu-toggle").click()
        time.sleep(0.4)
        page.locator(".mobile-drawer-nav-item:has-text('Tạo học phần bằng AI')").click()
        page.wait_for_selector(".ai-generate-dialog", state="visible")
        time.sleep(0.5)

        ai_overflow = page.evaluate("""() => {
            const d = document.querySelector('.ai-generate-dialog');
            return {
                dialogOverflow: d.scrollWidth > d.clientWidth,
                docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
            };
        }""")
        print(f"AI modal overflow: {ai_overflow}")
        assert not ai_overflow["docOverflow"], "Doc overflow during AI Modal"
        assert not ai_overflow["dialogOverflow"], "AI dialog overflow"

        submit_btn = page.locator("button:has-text('Tự động tạo thẻ bằng AI')")
        assert submit_btn.is_visible()

        screenshot_ai = f"{artifact_dir}/mobile_04_ai_dialog.png"
        page.screenshot(path=screenshot_ai)
        print(f"Captured mobile AI modal: {screenshot_ai}")

        page.locator(".ai-generate-dialog button[title*='Đóng']").first.click()
        page.wait_for_selector(".ai-generate-dialog", state="detached")
        time.sleep(0.4)

        browser.close()
        print(">>> ALL VERIFICATION CHECKS PASSED WITH 0 OVERFLOW! <<<")

if __name__ == "__main__":
    test_mobile_modals_and_typography()
