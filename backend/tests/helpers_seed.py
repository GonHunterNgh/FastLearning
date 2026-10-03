"""Seed localStorage flag dùng chung cho các e2e Playwright (thay cho copy-paste inline)."""

HELP_SEEN_JS = "localStorage.setItem('quizfast_help_seen_v1', 'true')"


def seed_help_seen(target):
    """Cắm cờ 'đã xem hướng dẫn' bằng init script (chạy trước mọi script của trang).
    target: BrowserContext hoặc Page."""
    target.add_init_script(HELP_SEEN_JS)


def seed_help_seen_now(page):
    """Set cờ ngay tại chỗ — dùng SAU khi test đã gọi localStorage.clear()."""
    page.evaluate(HELP_SEEN_JS)
