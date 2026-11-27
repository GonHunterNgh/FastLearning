from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen

BASE_URL = "http://127.0.0.1:5173"


def _inject_element(page):
    page.evaluate("""() => {
        for (const cls of ['animate-spin', 'spin-icon', 'spin']) {
            const el = document.createElement('i');
            el.id = 'probe-' + cls;
            el.className = cls;
            document.body.appendChild(el);
        }
    }""")


def test_spinners_css_animate():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        page = context.new_page()
        page.goto(BASE_URL, wait_until="networkidle")
        _inject_element(page)
        for cls in ["animate-spin", "spin-icon", "spin"]:
            name = page.evaluate(f"getComputedStyle(document.getElementById('probe-{cls}')).animationName")
            assert name == "spin", f".{cls} phải có animation-name 'spin', nhận được '{name}'"
        browser.close()


def test_spinners_disabled_under_reduced_motion():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block", reduced_motion="reduce")
        page = context.new_page()
        page.goto(BASE_URL, wait_until="networkidle")
        _inject_element(page)
        for cls in ["animate-spin", "spin-icon", "spin"]:
            name = page.evaluate(f"getComputedStyle(document.getElementById('probe-{cls}')).animationName")
            assert name == "none", f".{cls} phải tắt animation ở reduced-motion, nhận được '{name}'"
        browser.close()


def _init_learner_session(context):
    context.add_init_script("""
        localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner', full_name: 'Học viên', role: 'learner', is_approved: true }));
        localStorage.setItem('quizfast_token_v1', 'mock_token');
        sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
    """)
    seed_help_seen(context)


def test_fetch_user_data_failure_shows_vietnamese_toast():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        _init_learner_session(context)
        page = context.new_page()
        page.route("**/api/sync/data", lambda route: route.fulfill(status=500, content_type="application/json", body="{}"))
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector('.toast-stack .toast-item:has-text("Không tải được dữ liệu")', timeout=8000)
        assert page.locator(".toast-stack").get_attribute("aria-live") == "polite"
        browser.close()


def test_sync_failure_shows_retry_toast():
    def _abort_post(route):
        if route.request.method == "POST":
            route.abort()
        else:
            route.continue_()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        _init_learner_session(context)
        page = context.new_page()
        # HEAD: sync POST đi tới /api/sync/delta (P1 delta protocol) — abort cả 2 endpoint
        page.route("**/api/sync/data", _abort_post)
        page.route("**/api/sync/delta", _abort_post)
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector(".srs-round-btn.btn-good", timeout=8000)
        page.locator(".srs-round-btn.btn-good").click()
        page.wait_for_selector('.toast-item:has-text("Đồng bộ đám mây thất bại")', timeout=8000)
        assert page.locator('.toast-action-btn:has-text("Thử lại")').count() >= 1
        browser.close()


def _seed_custom_set():
    # Profile mới chỉ có bộ mẫu của khách (nhánh "Ẩn học phần mẫu") — seed 1 bộ của riêng học viên
    # để kiểm thử đúng nhánh "Xóa vĩnh viễn" với nút danger.
    return """
        localStorage.setItem('quizlet_jenny_sets_v1', JSON.stringify([{
            id: 'set-custom-ielts',
            title: 'Từ vựng IELTS',
            description: '',
            createdAt: '2026-10-01T00:00:00.000Z',
            cards: [{ id: 'c1', term: 'abandon', definition: 'từ bỏ', isStarred: false, testStatus: 'untested' }]
        }]));
        localStorage.setItem('quizlet_jenny_active_set_id_v1', 'set-custom-ielts');
    """


def test_delete_set_uses_in_app_confirm_dialog():
    native_dialogs = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        _init_learner_session(context)
        context.add_init_script(_seed_custom_set())
        page = context.new_page()
        page.on("dialog", lambda d: (native_dialogs.append(d.type), d.dismiss()))
        page.goto(BASE_URL, wait_until="networkidle")

        sets_before = page.evaluate("JSON.parse(localStorage.getItem('quizlet_jenny_sets_v1') || '[]').length")
        page.click('button[title="Xóa vĩnh viễn học phần này"]')
        page.wait_for_selector(".confirm-dialog", timeout=5000)
        assert "Xóa" in page.locator(".confirm-dialog").text_content()

        # 1. Hủy -> không xóa gì
        page.locator(".confirm-dialog .btn-ghost").click()
        page.wait_for_selector(".confirm-dialog", state="detached")
        sets_cancel = page.evaluate("JSON.parse(localStorage.getItem('quizlet_jenny_sets_v1') || '[]').length")
        assert sets_cancel == sets_before

        # 2. Xác nhận -> mất 1 set
        page.click('button[title="Xóa vĩnh viễn học phần này"]')
        page.wait_for_selector(".confirm-dialog", timeout=5000)
        page.locator(".confirm-dialog-confirm").click()
        page.wait_for_selector(".confirm-dialog", state="detached")
        sets_after = page.evaluate("JSON.parse(localStorage.getItem('quizlet_jenny_sets_v1') || '[]').length")
        assert sets_after == sets_before - 1

        assert native_dialogs == [], f"Vẫn còn dialog native: {native_dialogs}"
        browser.close()


def test_first_run_help_modal_and_header_help_button():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        context.add_init_script("""
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
        """)
        page = context.new_page()
        page.goto(BASE_URL, wait_until="networkidle")

        # 1. Lần đầu (chưa có localStorage key) -> help tự mở
        page.wait_for_selector(".modal-dialog >> text=Trợ giúp nhanh", timeout=6000)
        page.locator(".modal-footer .btn-primary", has_text="Đã hiểu").click()
        page.wait_for_selector(".modal-dialog", state="detached")

        # 2. Reload -> không tự mở nữa
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(800)
        assert page.locator("text=Trợ giúp nhanh").count() == 0

        # 3. Nút ? ở header mở lại được
        page.locator('button[title="Trợ giúp & Hướng dẫn"]').click()
        page.wait_for_selector(".modal-dialog >> text=Trợ giúp nhanh", timeout=5000)

        # 4. Nội dung SRS + Ôn hôm nay có mặt (L16)
        content = page.locator(".modal-dialog").text_content()
        assert "Ôn hôm nay" in content
        assert "SRS" in content or "giãn cách" in content
        assert "1 → 2 → 4 → 7 → 14 → 28" in content
        browser.close()


def test_esc_closes_import_modal_and_locks_body_scroll():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        _init_learner_session(context)
        page = context.new_page()
        page.goto(BASE_URL, wait_until="networkidle")

        assert page.evaluate("document.body.style.overflow") == ""

        page.locator(".header-create-btn").click()
        page.locator('.create-dropdown-item:has-text("Nhập từ Quizlet / Sheet")').click()
        page.wait_for_selector(".modal-dialog", timeout=5000)

        assert page.evaluate("document.body.style.overflow") == "hidden", "modal mở phải lock body scroll"

        page.keyboard.press("Escape")
        page.wait_for_selector(".modal-dialog", state="detached", timeout=5000)

        assert page.evaluate("document.body.style.overflow") == "", "modal đóng phải unlock body scroll"
        browser.close()


if __name__ == "__main__":
    test_spinners_css_animate()
    test_spinners_disabled_under_reduced_motion()
    test_fetch_user_data_failure_shows_vietnamese_toast()
    test_sync_failure_shows_retry_toast()
    test_delete_set_uses_in_app_confirm_dialog()
    test_first_run_help_modal_and_header_help_button()
    test_esc_closes_import_modal_and_locks_body_scroll()
