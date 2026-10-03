import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen
from auth import create_access_token

BT18_SET_ID = "set-1789037365856"


def test_prefetch_words_must_contain_played_headword():
    """BUG-1: text gửi lên /api/tts/prefetch phải chứa đúng headword mà nút loa phát.
    Nếu prefetch gửi cả câu ví dụ (c.term thô) thì key server lệch -> test này THẤT BẠI."""
    token = create_access_token({"sub": "1", "username": "student", "role": "user"})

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
        print("1. Mở app tại http://127.0.0.1:5173 ...")
        page.goto("http://127.0.0.1:5173")
        page.wait_for_load_state("networkidle")

        set_select = page.locator(".set-select-btn")
        set_select.wait_for()

        # Đưa app về 1 bộ khác trước để lần chọn BT18 là 1 sự kiện change thật
        set_select.select_option("set-default-1")
        time.sleep(0.6)

        print("2. Chọn bộ BT18 và bắt request prefetch...")
        with page.expect_request(
            lambda r: "/api/tts/prefetch" in r.url and r.method == "POST",
            timeout=15000,
        ) as req_info:
            set_select.select_option(BT18_SET_ID)

        body = json.loads(req_info.value.post_data)
        words = body.get("words", [])
        print(f"   prefetch words ({len(words)}): {words[:5]}")
        assert words, "Chọn BT18 phải trigger prefetch"

        headword = page.locator(".card-front .card-main-word").first.text_content().strip()
        print(f"   headword hiển thị: {headword!r}")
        assert headword, "Phải đọc được headword trên mặt thẻ"

        assert headword in words, (
            f"Headword {headword!r} KHÔNG nằm trong prefetch words -> cache key lệch. "
            f"5 từ đầu: {words[:5]}"
        )

        browser.close()
        print(">>> PREFETCH CONTRACT OK: headword có trong prefetch words. <<<")


if __name__ == "__main__":
    test_prefetch_words_must_contain_played_headword()
