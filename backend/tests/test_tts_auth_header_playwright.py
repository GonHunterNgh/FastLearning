import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen
from auth import create_access_token

BT18_SET_ID = "set-1789037365856"


def test_tts_requests_carry_authorization_header():
    """BUG-2: mọi request /api/tts phải mang Bearer token, nếu không người đã
    đăng nhập vẫn bị rate limit 10 req/phút như người lạ -> 429 hiện lỗi âm thanh."""
    token = create_access_token({"sub": "1", "username": "student", "role": "user"})
    tts_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script(
            """
            sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
            localStorage.setItem('quizfast_user_v1', JSON.stringify({
                id: '1', username: 'student', full_name: 'Học viên', role: 'user'
            }));
            """
        )
        seed_help_seen(context)
        context.add_init_script(f"localStorage.setItem('quizfast_token_v1', '{token}');")

        page = context.new_page()

        def capture(req):
            if req.method == "POST" and req.url.rstrip("/").endswith("/api/tts"):
                tts_requests.append(req)

        page.on("request", capture)

        print("1. Mở app và chọn bộ BT18...")
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")
        page.locator(".set-select-btn").wait_for()
        page.locator(".set-select-btn").select_option("set-default-1")
        time.sleep(0.4)
        page.locator(".set-select-btn").select_option(BT18_SET_ID)
        time.sleep(1.5)

        print("2. Bấm nút loa mặt trước...")
        page.locator(".card-front button.btn-audio").first.click()
        time.sleep(1.5)

        assert tts_requests, "Phải có ít nhất 1 request POST /api/tts (từ prefetch head-3 hoặc từ nút loa)"
        for req in tts_requests:
            auth = req.headers.get("authorization", "")
            assert auth.startswith("Bearer "), (
                f"Request /api/tts thiếu Authorization: {dict(req.headers)}"
            )

        browser.close()
        print(f">>> OK: {len(tts_requests)} request /api/tts đều có Authorization. <<<")


if __name__ == "__main__":
    test_tts_requests_carry_authorization_header()
