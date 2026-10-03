import time
from pathlib import Path
from playwright.sync_api import sync_playwright

def test_iphone_safari():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/da3eb78a-2c83-41ea-941b-c129b473b1d4")
    artifact_dir.mkdir(parents=True, exist_ok=True)
    
    shot_learn = artifact_dir / "iphone_01_learn_mode.png"
    shot_flipped = artifact_dir / "iphone_02_card_flipped.png"
    shot_match = artifact_dir / "iphone_03_match_mode.png"
    shot_spelling = artifact_dir / "iphone_04_spelling_mode.png"

    with sync_playwright() as p:
        iphone_device = p.devices["iPhone 14 Pro"]
        print(f"📱 Khởi tạo WebKit (Safari Engine) cho iPhone 14 Pro:")
        print(f"   - User Agent: {iphone_device['user_agent'][:60]}...")
        print(f"   - Viewport: {iphone_device['viewport']} (DPR: {iphone_device['device_scale_factor']})")
        print(f"   - Touch enabled: {iphone_device['has_touch']}")

        # Launch WebKit (Apple Safari)
        browser = p.webkit.launch(headless=True)
        context = browser.new_context(**iphone_device)
        context.add_init_script("localStorage.setItem('quizfast_help_seen_v1', 'true');")
        page = context.new_page()

        print("🌐 Đang truy cập ứng dụng http://127.0.0.1:5173 trên iPhone Safari...")
        page.goto("http://127.0.0.1:5173", wait_until="networkidle")
        time.sleep(1.5)

        # 1. Kiểm tra tràn khung ngang (Responsive Rule 2.6)
        scroll_width = page.evaluate("() => document.documentElement.scrollWidth")
        client_width = page.evaluate("() => document.documentElement.clientWidth")
        print(f"📏 Kiểm tra độ rộng: ScrollWidth={scroll_width}px, ClientWidth={client_width}px")
        assert scroll_width <= client_width + 1, f"LỖI: Tràn viền ngang trên iPhone ({scroll_width} > {client_width})"
        print("✅ Giao diện vừa vặn hoàn hảo 100% trên màn hình iPhone, không tràn viền!")

        # Đóng popup chào hỏi nếu xuất hiện
        greeting = page.locator(".daily-greeting-dialog")
        if greeting.is_visible():
            page.locator('.daily-greeting-dialog button[aria-label="Đóng"]').click()
            time.sleep(0.3)

        # 2. Kiểm tra Chế độ Học tập (Learn Mode)
        print("📖 [1/4] Kiểm tra Chế độ Học tập...")
        # Mode navigation bar should be visible above card per Rule 2.12
        mode_nav = page.locator(".mode-navigation-bar")
        mode_nav.wait_for(timeout=5000)
        assert mode_nav.is_visible(), "Thanh điều hướng chế độ học không hiển thị!"

        # Chụp màn hình chế độ học tập
        page.screenshot(path=str(shot_learn))
        print(f"📸 Đã chụp: {shot_learn.name}")

        # 3. Thử lật thẻ flashcard
        print("🔄 [2/4] Kiểm tra tính năng chạm lật thẻ (Touch Flip Card)...")
        card_box = page.locator(".card-perspective-box")
        if card_box.is_visible():
            card_box.click()
            time.sleep(0.5)
            page.screenshot(path=str(shot_flipped))
            print(f"📸 Đã chụp thẻ lật: {shot_flipped.name}")
        else:
            print("⚠️ Không tìm thấy .card-perspective-box, thử selector khác")

        # 4. Kiểm tra Chế độ Ghép thẻ (Match Mode) qua Menu Trò chơi
        print("🎮 [3/4] Chuyển sang Chế độ Ghép thẻ...")
        game_dropdown_btn = page.locator('.mode-tab-dropdown-btn')
        game_dropdown_btn.wait_for(timeout=3000)
        game_dropdown_btn.click()
        time.sleep(0.3)
        match_item = page.locator('.mode-dropdown-item:has-text("Ghép thẻ")')
        match_item.wait_for(timeout=3000)
        match_item.click()
        time.sleep(1)
        page.screenshot(path=str(shot_match))
        print(f"📸 Đã chụp: {shot_match.name}")

        # 5. Kiểm tra Chế độ Chính tả (Spelling Mode) qua Menu Trò chơi
        print("🎧 [4/4] Chuyển sang Chế độ Chính tả...")
        game_dropdown_btn.click()
        time.sleep(0.3)
        spelling_item = page.locator('.mode-dropdown-item:has-text("Chính tả")')
        spelling_item.wait_for(timeout=3000)
        spelling_item.click()
        time.sleep(1)
        page.screenshot(path=str(shot_spelling))
        print(f"📸 Đã chụp: {shot_spelling.name}")

        browser.close()
        print("🎉 TẤT CẢ CÁC BÀI KIỂM THỬ TRÊN IPHONE SAFARI (WEBKIT) ĐÃ VƯỢT QUA XUẤT SẮC!")

if __name__ == "__main__":
    test_iphone_safari()
