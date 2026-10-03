from playwright.sync_api import sync_playwright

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


def _init_learner_session():
    return """
        localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'u1', username: 'learner', full_name: 'Học viên', role: 'learner', is_approved: true }));
        localStorage.setItem('quizfast_token_v1', 'mock_token');
        sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
    """


def test_fetch_user_data_failure_shows_vietnamese_toast():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 900}, service_workers="block")
        context.add_init_script(_init_learner_session())
        page = context.new_page()
        page.route("**/api/sync/data", lambda route: route.abort())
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
        context.add_init_script(_init_learner_session())
        page = context.new_page()
        # HEAD: sync POST đi tới /api/sync/delta (P1 delta protocol) — abort cả 2 endpoint
        page.route("**/api/sync/data", _abort_post)
        page.route("**/api/sync/delta", _abort_post)
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector(".srs-btn-good", timeout=8000)
        page.locator(".srs-btn-good").click()
        page.wait_for_selector('.toast-item:has-text("Đồng bộ đám mây thất bại")', timeout=8000)
        assert page.locator('.toast-action-btn:has-text("Thử lại")').count() >= 1
        browser.close()
