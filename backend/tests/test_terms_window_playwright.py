import time

from playwright.sync_api import sync_playwright


def test_terms_list_window_and_load_more():
    """L11: list 100+ thẻ chỉ render 50 hàng đầu, nút 'Hiển thị thêm' nới window,
    search reset window về 50."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1280, "height": 920})
        context.add_init_script("localStorage.setItem('quizfast_help_seen_v1', 'true');")
        page = context.new_page()
        page.goto("http://127.0.0.1:5173", wait_until="networkidle")

        # Inject 120-card set cho guest. Lưu ý: getSets() (storage.js) chỉ giữ các
        # set có id thuộc DEFAULT_GUEST_SETS khi chưa đăng nhập -> BẮT BUỘC dùng
        # đúng 2 id guest ('set-guest-trial', 'set-guest-fun-daily') và đủ số lượng.
        page.evaluate(
            """() => {
                const cards = Array.from({ length: 120 }, (_, i) => ({
                    id: 'c-win-' + i,
                    term: 'word' + i,
                    definition: 'nghĩa số ' + i,
                    isStarred: false,
                    testStatus: 'untested',
                    srs: { stage: 0, dueDate: '2000-01-01', lastAdvancedDate: null, lastReviewedDate: null, state: 'new' },
                }));
                const sets = [
                    {
                        id: 'set-guest-trial',
                        title: 'Bộ kiểm thử cửa sổ hiển thị',
                        description: '',
                        createdAt: new Date().toISOString(),
                        cards,
                    },
                    {
                        id: 'set-guest-fun-daily',
                        title: 'Bộ phụ (giữ id guest thứ 2)',
                        description: '',
                        createdAt: new Date().toISOString(),
                        cards: [],
                    },
                ];
                localStorage.setItem('quizlet_jenny_sets_v1', JSON.stringify(sets));
                localStorage.setItem('quizlet_jenny_active_set_id_v1', 'set-guest-trial');
                sessionStorage.setItem('quizfast_greeting_dismissed', 'true');
            }"""
        )
        page.reload(wait_until="networkidle")
        page.locator(".term-card-row").first.wait_for(timeout=10000)
        time.sleep(0.5)

        # 1. Chỉ 50 hàng đầu được render
        count = page.locator(".term-card-row").count()
        assert count == 50, f"Kỳ vọng 50 hàng (window), nhận {count}"

        # 2. Nút hiển thị thêm -> +50 hàng
        more_btn = page.locator('button:has-text("Hiển thị thêm")')
        more_btn.wait_for()
        more_btn.click()
        time.sleep(0.3)
        assert page.locator(".term-card-row").count() == 100

        # 3. Search reset window về 50 và lọc đúng
        #    'word1' khớp: word1, word10-19, word100-119 -> 31 thẻ (< 50 nên không có nút thêm)
        page.locator(".terms-search-input").fill("word1")
        time.sleep(0.3)
        matched = page.locator(".term-card-row").count()
        assert matched == 31, f"Kỳ vọng 31 hàng sau search, nhận {matched}"
        assert page.locator('button:has-text("Hiển thị thêm")').count() == 0

        browser.close()


if __name__ == "__main__":
    test_terms_list_window_and_load_more()
