import time
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

def test_mobile_folder_and_modes():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/da3eb78a-2c83-41ea-941b-c129b473b1d4")
    artifact_dir.mkdir(parents=True, exist_ok=True)

    shot_modes = artifact_dir / "mobile_mode_buttons_above_card.png"
    shot_match = artifact_dir / "mobile_mode_match_active.png"
    shot_folder_empty = artifact_dir / "mobile_folder_empty_state_clean.png"
    shot_folder_footer = artifact_dir / "mobile_folder_footer_xong_visible.png"

    with sync_playwright() as p:
        iphone = p.devices["iPhone 14 Pro"]
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(**iphone)
        page = context.new_page()

        print("1. Inject auth session and navigate to app...")
        page.goto("http://127.0.0.1:5173", wait_until="commit")
        page.evaluate("""() => {
            localStorage.setItem('quizfast_user_v1', JSON.stringify({
                id: 'test_learner',
                username: 'learner',
                full_name: 'Học viên Test',
                email: 'learner@example.com',
                role: 'user',
                status: 'active'
            }));
            localStorage.setItem('quizfast_token_v1', 'mock_token_123');
            
            // Seed a test folder with 0 sets to test the empty state
            const folders = [
                { id: 'folder_ielts', name: 'Ielts', color: '#ff725b', setIds: [] }
            ];
            localStorage.setItem('quizlet_folders_v1', JSON.stringify(folders));
        }""")
        page.reload(wait_until="networkidle")
        time.sleep(1)

        print("2. Verify 3 mode buttons above the flashcard on iPhone...")
        mode_nav = page.locator(".mode-navigation-bar")
        mode_nav.wait_for(state="visible", timeout=5000)
        assert mode_nav.is_visible(), "Thanh 3 chế độ .mode-navigation-bar phải hiển thị trên mobile!"

        tab_learn = page.locator(".mode-tab-btn:has-text('Học tập')")
        tab_match = page.locator(".mode-tab-btn:has-text('Ghép thẻ')")
        tab_spelling = page.locator(".mode-tab-btn:has-text('Chính tả')")
        
        assert tab_learn.is_visible(), "Nút Học tập phải hiển thị"
        assert tab_match.is_visible(), "Nút Ghép thẻ phải hiển thị"
        assert tab_spelling.is_visible(), "Nút Chính tả phải hiển thị"

        # Check mobile-bottom-nav is NOT visible
        mobile_bottom_nav = page.locator(".mobile-bottom-nav")
        assert not mobile_bottom_nav.is_visible(), "Mobile bottom nav phải ẩn hoàn toàn!"

        page.screenshot(path=str(shot_modes))
        print(f"📸 Captured: {shot_modes.name}")

        print("3. Test clicking 'Ghép thẻ' mode button...")
        tab_match.click()
        time.sleep(0.5)
        page.screenshot(path=str(shot_match))
        print(f"📸 Captured: {shot_match.name}")

        # Switch back to learn mode
        tab_learn.click()
        time.sleep(0.5)

        print("4. Open FolderModal via mobile drawer and inspect empty state buttons...")
        # Open mobile drawer
        menu_toggle = page.locator(".mobile-menu-toggle")
        menu_toggle.wait_for(state="visible", timeout=5000)
        menu_toggle.click()
        time.sleep(0.5)

        # Click Thư mục học phần in drawer
        folder_drawer_item = page.locator(".mobile-drawer-nav-item:has-text('Thư mục học phần')")
        folder_drawer_item.wait_for(state="visible", timeout=5000)
        folder_drawer_item.click()
        time.sleep(0.8)

        modal = page.locator(".folder-modal-dialog")
        modal.wait_for(state="visible", timeout=5000)
        assert modal.is_visible(), "FolderModal phải mở thành công!"

        # Select the 'Ielts' folder which has 0 sets
        ielts_folder_item = page.locator(".folder-modal-left div:has-text('Ielts')").first
        ielts_folder_item.click()
        time.sleep(0.5)

        # Check empty state buttons
        empty_box = page.locator(".folder-empty-action-btns")
        empty_box.wait_for(state="visible", timeout=5000)
        assert empty_box.is_visible(), "Khu vực nút empty state phải hiển thị!"

        btn_add_existing = empty_box.locator(".folder-empty-btn:has-text('Thêm học phần từ bộ đã có')")
        btn_create_new = empty_box.locator(".folder-empty-btn:has-text('Tạo mới')")

        assert btn_add_existing.is_visible()
        assert btn_create_new.is_visible()

        # Check that button text does not break awkwardly (no white-space wrap)
        white_space_add = btn_add_existing.evaluate("el => window.getComputedStyle(el).whiteSpace")
        white_space_create = btn_create_new.evaluate("el => window.getComputedStyle(el).whiteSpace")
        print(f"Text whiteSpace property: {white_space_add}, {white_space_create}")
        assert white_space_add == "nowrap"
        assert white_space_create == "nowrap"

        empty_box.scroll_into_view_if_needed()
        time.sleep(0.3)
        page.screenshot(path=str(shot_folder_empty))
        print(f"📸 Captured: {shot_folder_empty.name}")

        print("5. Verify modal footer 'Xong' button is 100% visible and not obstructed...")
        footer = page.locator(".folder-modal-footer")
        assert footer.is_visible()
        btn_done = footer.locator("button:has-text('Xong')")
        assert btn_done.is_visible()

        # Check bounding box of 'Xong' button to ensure it's inside viewport
        viewport_height = page.viewport_size["height"]
        bbox = btn_done.bounding_box()
        print(f"Viewport height: {viewport_height}, Xong button bottom: {bbox['y'] + bbox['height']}")
        assert bbox['y'] + bbox['height'] <= viewport_height, "Nút 'Xong' phải nằm hoàn toàn trong màn hình và không bị che!"

        page.screenshot(path=str(shot_folder_footer))
        print(f"📸 Captured: {shot_folder_footer.name}")

        print("6. Click 'Xong' to close modal...")
        btn_done.click()
        time.sleep(0.5)
        assert not modal.is_visible()

        browser.close()
        print("🎉 ALL MOBILE FOLDER AND MODES VERIFICATIONS PASSED!")

if __name__ == "__main__":
    test_mobile_folder_and_modes()
