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
