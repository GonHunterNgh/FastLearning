import time
import asyncio
from collections import defaultdict
from functools import wraps
from typing import Callable, Dict, List, Optional
from fastapi import Request, HTTPException, status

class SlidingWindowRateLimiter:
    """
    Bộ giới hạn tần suất request (Rate Limiter) sử dụng thuật toán Sliding Window.
    Thuần Python Standard Library, không phụ thuộc Redis hay thư viện ngoài.
    Tự động trích xuất IP client qua header X-Forwarded-For (tương thích Render, Cloudflare)
    hoặc request.client.host.
    """
    def __init__(self):
        # Lưu trữ danh sách timestamps các request: { "client_ip:endpoint": [timestamp1, timestamp2, ...] }
        self._requests: Dict[str, List[float]] = defaultdict(list)
        # Lưu thời điểm gửi email gần nhất theo username để chống spam: { username: timestamp }
        self._email_cooldowns: Dict[str, float] = {}

    def get_client_ip(self, request: Request) -> str:
        """Trích xuất địa chỉ IP thực của client kể cả khi đứng sau Proxy / Cloudflare / Render."""
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            # X-Forwarded-For có thể là chuỗi 'client_ip, proxy1, proxy2' -> lấy IP đầu tiên
            return forwarded.split(",")[0].strip()
        
        real_ip = request.headers.get("x-real-ip")
        if real_ip:
            return real_ip.strip()
            
        if request.client and request.client.host:
            return request.client.host.strip()
            
        return "127.0.0.1"

    def is_rate_limited(self, key: str, max_requests: int, window_seconds: int) -> bool:
        """
        Kiểm tra xem key (IP hoặc IP:endpoint) có vượt quá max_requests trong window_seconds không.
        Trả về True nếu bị chặn (Rate Limited), False nếu hợp lệ.
        """
        now = time.time()
        cutoff = now - window_seconds
        
        # Lọc bỏ các timestamp đã quá hạn ngoài cửa sổ trượt
        timestamps = [t for t in self._requests[key] if t > cutoff]
        self._requests[key] = timestamps
        
        if len(timestamps) >= max_requests:
            return True
            
        self._requests[key].append(now)
        return False

    def check_email_cooldown(self, username: str, cooldown_seconds: int = 300) -> bool:
        """
        Kiểm tra cooldown gửi email theo username (mặc định 5 phút = 300s).
        Trả về True nếu ĐANG TRONG COOLDOWN (không nên gửi tiếp), False nếu được phép gửi.
        """
        now = time.time()
        last_sent = self._email_cooldowns.get(username.lower().strip())
        if last_sent and (now - last_sent < cooldown_seconds):
            return True
        self._email_cooldowns[username.lower().strip()] = now
        return False

    def reset(self):
        """Dùng cho testing: xóa sạch bộ nhớ rate limit."""
        self._requests.clear()
        self._email_cooldowns.clear()

# Khởi tạo singleton toàn cục
limiter = SlidingWindowRateLimiter()

def is_authenticated(request: Request) -> bool:
    """
    Kiểm tra xem request có mang theo Bearer Token hợp lệ hay không.
    Nếu hợp lệ, trả về True để MIỄN TRỪ (Bypass) Rate Limit.
    """
    auth_header = request.headers.get("authorization", "")
    if not auth_header.startswith("Bearer "):
        return False
    token = auth_header[7:].strip()
    if not token:
        return False
    try:
        from auth import decode_access_token
        payload = decode_access_token(token)
        return bool(payload and "sub" in payload)
    except Exception:
        return False

def rate_limit(max_requests: int, window_seconds: int = 60, endpoint_name: str = "", bypass_authenticated: bool = True):
    """
    Decorator dùng cho FastAPI route endpoints:
    @router.post("/auth/register")
    @rate_limit(max_requests=5, window_seconds=60)
    def register(...):
    """
    def decorator(func: Callable):
        @wraps(func)
        async def async_wrapper(*args, **kwargs):
            request: Optional[Request] = kwargs.get("request")
            if not request:
                for arg in args:
                    if isinstance(arg, Request):
                        request = arg
                        break
            
            if request:
                # 🟢 Nếu là người dùng đã đăng nhập hợp lệ -> Miễn trừ hoàn toàn
                if bypass_authenticated and is_authenticated(request):
                    return await func(*args, **kwargs)

                # 🔴 Nếu là người lạ / chưa đăng nhập -> Áp dụng Rate Limit nghiêm ngặt theo IP
                ip = limiter.get_client_ip(request)
                key = f"{ip}:{endpoint_name or request.url.path}"
                if limiter.is_rate_limited(key, max_requests, window_seconds):
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail="Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
                        headers={"Retry-After": str(window_seconds)},
                    )
            
            return await func(*args, **kwargs)

        @wraps(func)
        def sync_wrapper(*args, **kwargs):
            request: Optional[Request] = kwargs.get("request")
            if not request:
                for arg in args:
                    if isinstance(arg, Request):
                        request = arg
                        break
            
            if request:
                # 🟢 Nếu là người dùng đã đăng nhập hợp lệ -> Miễn trừ hoàn toàn
                if bypass_authenticated and is_authenticated(request):
                    return func(*args, **kwargs)

                # 🔴 Nếu là người lạ / chưa đăng nhập -> Áp dụng Rate Limit nghiêm ngặt theo IP
                ip = limiter.get_client_ip(request)
                key = f"{ip}:{endpoint_name or request.url.path}"
                if limiter.is_rate_limited(key, max_requests, window_seconds):
                    raise HTTPException(
                        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                        detail="Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
                        headers={"Retry-After": str(window_seconds)},
                    )
            
            return func(*args, **kwargs)

        import inspect
        return async_wrapper if inspect.iscoroutinefunction(func) else sync_wrapper
    return decorator
