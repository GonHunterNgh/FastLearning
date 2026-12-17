import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from auth import create_access_token
from helpers_seed import seed_help_seen
from playwright.sync_api import sync_playwright

SONIA = "en-GB-SoniaNeural"
CHRISTOPHER = "en-US-ChristopherNeural"


def test_failed_prefetch_is_retried_on_next_voice_change():
    """BUG-4: nếu lần prefetch đầu fail thì các key không được nằm lại trong
    prefetchedCacheKeys, nếu không lần prefetch cùng giọng sau đó sẽ bị bỏ qua im lặng."""
    token = create_access_token({"sub": "1", "username": "student", "role": "user"})
    prefetch_requests = []
    state = {"aborted_first": False}

    def should_abort(route):
        if not state["aborted_first"]:
            state["aborted_first"] = True
            route.abort()
        else:
            route.continue_()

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
        page.route("**/api/tts/prefetch", should_abort)

        def capture(req):
            if req.method == "POST" and "/api/tts/prefetch" in req.url:
                try:
                    prefetch_requests.append(json.loads(req.post_data))
                except Exception:
                    pass

        page.on("request", capture)

        print("1. Load app (prefetch đầu tiên sẽ bị abort)...")
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")
        time.sleep(1.5)
        assert state["aborted_first"], "Phải có ít nhất 1 request prefetch bị abort"
        print(f"   requests sau bước 1: {len(prefetch_requests)}")

        print("2. Đổi giọng sang Christopher (prefetch 3 từ, lần này thành công)...")
        page.locator('button[title*="Cài đặt"]').first.click()
        time.sleep(0.5)
        voice_select = page.locator("select.form-input").first
        voice_select.wait_for()
        voice_select.select_option(CHRISTOPHER)
        time.sleep(0.3)
        page.locator('.modal-footer button:has-text("Lưu")').click()
        time.sleep(1.5)

        print("3. Đổi ngược lại Sonia -> PHẢI gửi lại prefetch cho giọng Sonia...")
        page.locator('button[title*="Cài đặt"]').first.click()
        time.sleep(0.5)
        voice_select = page.locator("select.form-input").first
        voice_select.wait_for()
        voice_select.select_option(SONIA)
        time.sleep(0.3)
        page.locator('.modal-footer button:has-text("Lưu")').click()
        time.sleep(1.5)

        voices = [r.get("voice") for r in prefetch_requests]
        print(f"   voice theo thứ tự: {voices}")
        assert len(prefetch_requests) >= 3, (
            f"Phải có >= 3 request prefetch (abort, Christopher, Sonia lại) — "
            f"có {len(prefetch_requests)}: {voices}"
        )
        assert voices[0] == SONIA, f"Request đầu phải là Sonia, got {voices[0]}"
        assert voices[1] == CHRISTOPHER, f"Request thứ 2 phải là Christopher, got {voices[1]}"
        assert voices[2] == SONIA, (
            "Request thứ 3 phải quay lại Sonia — nếu thiếu nghĩa là key của lần "
            "abort trước vẫn nằm trong prefetchedCacheKeys (BUG-4)"
        )

        browser.close()
        print(">>> FAILED PREFETCH IS RETRIED: OK <<<")


if __name__ == "__main__":
    test_failed_prefetch_is_retried_on_next_voice_change()
