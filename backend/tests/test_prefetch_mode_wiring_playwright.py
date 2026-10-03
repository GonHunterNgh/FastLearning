import json
import time

from playwright.sync_api import sync_playwright
from helpers_seed import seed_help_seen

# Deck "Các từ vừa học gần nhất" seed sẵn để đổi deck trong phiên.
# KHÁC deck Learn (6 từ) nên cardCount đổi được -> chứng minh re-prefetch, không vacuous.
RECENT_LEARNED_CARDS = [
    {
        "id": "rc-1",
        "term": "harmony (n)",
        "definition": "sự hòa hợp",
        "example": "They lived in harmony with nature.",
        "isStarred": False,
        "testStatus": "untested",
    },
    {
        "id": "rc-2",
        "term": "patience (n)",
        "definition": "sự kiên nhẫn",
        "example": "Learning a language takes patience.",
        "isStarred": False,
        "testStatus": "untested",
    },
]


def test_prefetch_wired_for_spelling_quiz_match():
    """L9: Match/Spelling/Quiz phải nạp deck của chính nó vào audioPrefetchManager
    và trượt cửa sổ / prefetch theo từng câu. Đọc state qua hook DEV
    window.__audioPrefetchManager (main.jsx)."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script(
            "sessionStorage.setItem('quizfast_greeting_dismissed', 'true');"
            "localStorage.setItem('quizlet_recent_learned_cards_v1', "
            + json.dumps(json.dumps(RECENT_LEARNED_CARDS))
            + ");"
        )
        seed_help_seen(context)
        page = context.new_page()
        prefetch_requests = []
        page.on(
            "request",
            lambda r: prefetch_requests.append(r.url) if "/api/tts/prefetch" in r.url else None,
        )
        page.goto("http://127.0.0.1:5173", wait_until="networkidle")
        time.sleep(1.0)

        def state():
            return page.evaluate("() => window.__audioPrefetchManager.getState()")

        # 0. Learn là điểm nền
        learn_count = state()["cardCount"]
        assert learn_count > 0

        # 1. Vào Chính tả: manager nhận deck của chế độ (setCards)
        page.locator(".mode-tab-dropdown-btn").click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Chính tả")').click()
        page.locator(".spelling-input").wait_for()
        time.sleep(0.5)
        st = state()
        assert st["cardCount"] == learn_count, st
        assert st["currentIndex"] == 0, st

        # 2. Gõ ĐÚNG từ đầu tiên (guest demo: "explore (v)" -> "explore")
        #    -> currentIndex trượt lên 1 => onCardChange được nối
        page.locator(".spelling-input").fill("explore")
        page.locator(".spelling-input").press("Enter")
        page.wait_for_function(
            "() => window.__audioPrefetchManager.getState().currentIndex === 1",
            timeout=10000,
        )

        # 2b. ĐỔI DECK trong phiên Chính tả (rủi ro P1: deck change -> re-prefetch)
        #     Switch sang "Các từ vừa học gần nhất" -> manager PHẢI nạp deck mới
        #     (cardCount đổi) và currentIndex reset về 0.
        st = state()
        assert st["cardCount"] == learn_count, st
        assert st["currentIndex"] == 1, st
        n_prefetch_before = len(prefetch_requests)
        page.locator("#spelling-active-deck-select").select_option("recent")
        page.wait_for_function(
            "n => window.__audioPrefetchManager.getState().cardCount === n",
            arg=len(RECENT_LEARNED_CARDS),
            timeout=5000,
        )
        deadline = time.time() + 5
        while len(prefetch_requests) <= n_prefetch_before and time.time() < deadline:
            time.sleep(0.1)
        assert len(prefetch_requests) > n_prefetch_before, (
            "Đổi deck phải phát sinh request /api/tts/prefetch mới (re-prefetch)"
        )
        st = state()
        assert st["cardCount"] != learn_count, st
        assert st["cardCount"] == len(RECENT_LEARNED_CARDS), st
        assert st["currentIndex"] == 0, st

        # 3. Vào Luyện thi: effect câu hỏi gọi prefetchCardsNow ngay khi vào
        calls_before_quiz = state()["prefetchNowCalls"]
        page.locator(".mode-tab-dropdown-btn").click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Luyện thi")').click()
        page.locator(".quiz-question-box").wait_for()
        page.wait_for_function(
            "n => window.__audioPrefetchManager.getState().prefetchNowCalls > n",
            arg=calls_before_quiz,
            timeout=5000,
        )

        # 4. Trả lời + sang câu tiếp: prefetchCardsNow gọi lại với câu kế
        calls_before_next = state()["prefetchNowCalls"]
        page.locator(".quiz-option-btn").first.click()
        time.sleep(0.3)
        page.locator('button:has-text("Câu tiếp theo")').click()
        page.wait_for_function(
            "n => window.__audioPrefetchManager.getState().prefetchNowCalls > n",
            arg=calls_before_next,
            timeout=5000,
        )

        # 5. Ghép thẻ: bấm Bắt đầu -> prefetch đúng thẻ vòng đấu
        page.locator(".mode-tab-dropdown-btn").click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Ghép thẻ")').click()
        page.locator(".match-start-btn").wait_for()
        calls_before_match = state()["prefetchNowCalls"]
        page.locator(".match-start-btn").click()
        page.wait_for_function(
            "n => window.__audioPrefetchManager.getState().prefetchNowCalls > n",
            arg=calls_before_match,
            timeout=5000,
        )

        # 6. Quay lại Học tập: App priming lại deck Learn (guard theo activeMode).
        #    Guard KHÔNG vacuous: ngay trước đó manager vẫn đang giữ deck Chính tả
        #    "vừa học" (2 từ) — khác hẳn deck Learn (learn_count) — nên assert
        #    cardCount == learn_count sau quay về chứng minh re-prime thật sự.
        st_in_game = state()
        assert st_in_game["cardCount"] != learn_count, st_in_game
        page.locator('button[title="Quay lại Ôn hôm nay"]').click()
        time.sleep(1.0)
        st = state()
        assert st["cardCount"] == learn_count, st
        assert st["currentIndex"] == 0, st

        browser.close()


if __name__ == "__main__":
    test_prefetch_wired_for_spelling_quiz_match()
