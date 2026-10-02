import os

# Mật khẩu admin ổn định cho toàn bộ test (các test login admin/123456789 phụ thuộc vào đây)
os.environ.setdefault("ADMIN_INITIAL_PASSWORD", "123456789")

import pytest
from middleware.rate_limiter import limiter

@pytest.fixture(autouse=True)
def reset_rate_limiter_each_test():
    limiter.reset()
    yield
    limiter.reset()
