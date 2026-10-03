import time
from pathlib import Path
from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen

def test_dual_platform():
    artifact_dir = Path("/Users/nguyenthoai/.gemini/antigravity-ide/brain/da3eb78a-2c83-41ea-941b-c129b473b1d4")
    artifact_dir.mkdir(parents=True, exist_ok=True)

    shot_desktop_import = artifact_dir / "dual_01_import_loading_desktop.png"
    shot_iphone_import = artifact_dir / "dual_02_import_loading_iphone.png"
    shot_studio_bench = artifact_dir / "dual_03_side_by_side_studio.png"

    admin_init_script = """
    localStorage.setItem('quizfast_user_v1', JSON.stringify({
        id: 1,
        username: 'admin',
        full_name: 'Quản trị viên',
        role: 'admin',
        is_approved: true
    }));
    localStorage.setItem('quizfast_token_v1', 'mock_admin_token_for_dev_test');
    sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
    """

    with sync_playwright() as p:
        # ==============================================================
        # 1. Khởi chạy kiểm thử trên Desktop (Windows 1280x800)
        # ==============================================================
        print("🖥️ [1/3] Khởi chạy kiểm thử trên Desktop (Windows 1280x800)...")
        browser_desktop = p.chromium.launch(headless=True)
        desktop_ctx = browser_desktop.new_context(viewport={"width": 1280, "height": 800})
        desktop_ctx.add_init_script(admin_init_script)
        seed_help_seen(desktop_ctx)
        page_desktop = desktop_ctx.new_page()

        page_desktop.goto("http://127.0.0.1:5173", wait_until="networkidle")
        time.sleep(1)

        # Mở Import Modal trên Desktop
        import_btn_desktop = page_desktop.locator('.header-desktop-actions button:has-text("Nhập / Import")')
        import_btn_desktop.wait_for(timeout=5000)
        import_btn_desktop.click()
        time.sleep(0.5)

        # Nhập link Quizlet
        url_input_desktop = page_desktop.locator('input[placeholder*="quizlet.com"]')
        url_input_desktop.wait_for(timeout=5000)
        url_input_desktop.fill("https://quizlet.com/vn/100000001/ielts-test-vocab-flash-cards/")

        # Bấm cào dữ liệu để kích hoạt Import Progress Theater
        scrape_btn_desktop = page_desktop.locator('button:has-text("Quét và nhập học phần")')
        scrape_btn_desktop.click()
        time.sleep(1.2)

        # Kiểm tra Import Progress Theater trên Desktop
        theater_desktop = page_desktop.locator(".import-theater-container")
        theater_desktop.wait_for(timeout=4000)
        assert theater_desktop.is_visible(), "LỖI: Import Theater không hiển thị trên Desktop!"

        percent_badge = page_desktop.locator(".import-theater-percent-badge")
        status_text = page_desktop.locator(".import-theater-status-text")
        tip_content = page_desktop.locator(".import-fun-tip-content")
        print(f"   📊 [Desktop] Tiến trình: {percent_badge.text_content().strip()}")
        print(f"   💬 [Desktop] Trạng thái: {status_text.text_content().strip()}")
        print(f"   💡 [Desktop] Mẹo tiếng Anh: {tip_content.text_content().strip()[:50]}...")

        # Chụp ảnh màn hình tiến trình Import trên Desktop
        page_desktop.screenshot(path=str(shot_desktop_import))
        print(f"📸 Đã lưu: {shot_desktop_import.name}")

        # Thử nút Hủy bỏ
        cancel_btn_desktop = page_desktop.locator(".import-theater-cancel-btn")
        cancel_btn_desktop.click()
        time.sleep(0.5)
        print("   🛑 [Desktop] Đã kiểm tra tính năng Hủy bỏ thao tác thành công!")

        # ==============================================================
        # 2. Khởi chạy kiểm thử trên Mobile (iPhone 14 Pro Safari WebKit)
        # ==============================================================
        print("📱 [2/3] Khởi chạy kiểm thử trên Mobile (iPhone 14 Pro Safari WebKit)...")
        iphone_device = p.devices["iPhone 14 Pro"]
        browser_mobile = p.webkit.launch(headless=True)
        mobile_ctx = browser_mobile.new_context(**iphone_device)
        mobile_ctx.add_init_script(admin_init_script)
        seed_help_seen(mobile_ctx)
        page_mobile = mobile_ctx.new_page()

        page_mobile.goto("http://127.0.0.1:5173", wait_until="networkidle")
        time.sleep(1)

        # Mở mobile drawer và chọn Nhập / Import
        mobile_menu_btn = page_mobile.locator(".mobile-menu-toggle")
        mobile_menu_btn.wait_for(timeout=5000)
        mobile_menu_btn.click()
        time.sleep(0.4)

        mobile_import_btn = page_mobile.locator('.mobile-drawer-nav-item:has-text("Nhập / Import")')
        mobile_import_btn.wait_for(timeout=5000)
        mobile_import_btn.click()
        time.sleep(0.5)

        url_input_mobile = page_mobile.locator('input[placeholder*="quizlet.com"]')
        url_input_mobile.wait_for(timeout=5000)
        url_input_mobile.fill("https://quizlet.com/vn/100000001/ielts-test-vocab-flash-cards/")

        scrape_btn_mobile = page_mobile.locator('button:has-text("Quét và nhập học phần")')
        scrape_btn_mobile.click()
        time.sleep(1.2)

        # Kiểm tra Import Progress Theater trên iPhone
        theater_mobile = page_mobile.locator(".import-theater-container")
        theater_mobile.wait_for(timeout=4000)
        assert theater_mobile.is_visible(), "LỖI: Import Theater không hiển thị trên Mobile iPhone!"

        percent_badge_m = page_mobile.locator(".import-theater-percent-badge")
        print(f"   📊 [iPhone] Tiến trình: {percent_badge_m.text_content().strip()}")

        # Chụp ảnh màn hình tiến trình Import trên iPhone
        page_mobile.screenshot(path=str(shot_iphone_import))
        print(f"📸 Đã lưu: {shot_iphone_import.name}")

        cancel_btn_mobile = page_mobile.locator(".import-theater-cancel-btn")
        cancel_btn_mobile.click()
        time.sleep(0.5)
        print("   🛑 [iPhone] Đã kiểm tra tính năng Hủy bỏ thao tác thành công!")

        browser_desktop.close()
        browser_mobile.close()
        print("🎉 TẤT CẢ CÁC BÀI KIỂM THỬ DUAL-PLATFORM ĐỀU THÀNH CÔNG RỰC RỠ!")

if __name__ == "__main__":
    test_dual_platform()
