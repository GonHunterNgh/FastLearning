import json
import time

from helpers_seed import seed_help_seen
from playwright.sync_api import sync_playwright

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

        # prefetchCardsNow được quan sát qua request /api/tts/prefetch
        # (counter prod prefetchNowCalls/lastPrefetchNowWords đã bị ponytail xoá)
        def wait_more_prefetch(before, msg):
            deadline = time.time() + 5
            while len(prefetch_requests) <= before and time.time() < deadline:
                time.sleep(0.1)
            assert len(prefetch_requests) > before, msg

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

        # 2c. ĐỔI GIỌNG ĐỘC (voice nằm trong cache key: md5(voice:rate:text)) để
        #     các từ của deck Learn không còn bị dedup ở api.js:280-286. Không đổi
        #     giọng thì Quiz/Match vẫn dùng từ đã prefetch lúc load -> không có
        #     request mới nào để quan sát (cách test_prefetch_playwright.py làm).
        n_before_voice = len(prefetch_requests)
        page.evaluate(
            "() => window.__audioPrefetchManager.onVoiceChange('en-US-ChristopherNeural', 0)"
        )
        wait_more_prefetch(
            n_before_voice,
            "Đổi giọng đọc phải phát sinh request /api/tts/prefetch (3 từ trial)",
        )
        assert state()["activeVoice"] == "en-US-ChristopherNeural", state()

        # 3. Vào Luyện thi: effect câu hỏi gọi prefetchCardsNow ngay khi vào
        calls_before_quiz = len(prefetch_requests)
        page.locator(".mode-tab-dropdown-btn").click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Luyện thi")').click()
        page.locator(".quiz-question-box").wait_for()
        wait_more_prefetch(calls_before_quiz, "Vào Luyện thi phải phát sinh request /api/tts/prefetch")

        # 4. Trả lời + sang câu tiếp: prefetchCardsNow gọi lại với câu kế
        calls_before_next = len(prefetch_requests)
        page.locator(".quiz-option-btn").first.click()
        time.sleep(0.3)
        page.locator('button:has-text("Câu tiếp theo")').click()
        wait_more_prefetch(calls_before_next, "Sang câu kế phải phát sinh request /api/tts/prefetch mới")

        # 5. Ghép thẻ: bấm Bắt đầu -> prefetch đúng thẻ vòng đấu
        page.locator(".mode-tab-dropdown-btn").click()
        time.sleep(0.3)
        page.locator('.mode-dropdown-item:has-text("Ghép thẻ")').click()
        page.locator(".match-start-btn").wait_for()
        calls_before_match = len(prefetch_requests)
        page.locator(".match-start-btn").click()
        wait_more_prefetch(calls_before_match, "Bắt đầu Ghép thẻ phải phát sinh request /api/tts/prefetch mới")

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
