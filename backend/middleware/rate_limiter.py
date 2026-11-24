import asyncio
import time
import ipaddress
import os
import threading
from datetime import datetime, timezone, timedelta
from collections import defaultdict
from functools import wraps
from typing import Callable, Dict, List, Optional
from fastapi import Request, HTTPException, status

def resolve_client_ip(request: Request) -> str:
    """
    Trích xuất địa chỉ IP thực của client theo chuẩn Defense in Depth:
    - Chỉ tin các header proxy (X-Real-IP, CF-Connecting-IP, X-Forwarded-For) khi kết nối
      trực tiếp (direct peer) tới từ loopback (127.0.0.1, ::1) hoặc testclient (môi trường test).
    - Khi kết nối trực tiếp từ Internet công cộng hoặc LAN, tuyệt đối KHÔNG tin các header proxy
      do client gửi lên để chống spoofing vượt rate limit hoặc xoay lockout đăng nhập.
    """
    if not request.client or not request.client.host:
        return "unknown"

    direct = request.client.host.strip()
    is_trusted_hop = False

    if direct == "testclient":
        is_trusted_hop = True
    else:
        try:
            ip_obj = ipaddress.ip_address(direct)
            is_trusted_hop = ip_obj.is_loopback
        except ValueError:
            is_trusted_hop = False

    if is_trusted_hop:
        # 1. X-Real-IP từ Nginx reverse proxy (sau module real_ip, Nginx ghi đè $remote_addr)
        real_ip = request.headers.get("x-real-ip")
        if real_ip and real_ip.strip():
            clean_real = real_ip.strip()
            try:
                ipaddress.ip_address(clean_real)
                return clean_real
            except ValueError:
                pass

        # 2. Cloudflare header khi đứng sau Cloudflare proxy (nếu X-Real-IP không có)
        cf_ip = request.headers.get("cf-connecting-ip")
        if cf_ip and cf_ip.strip():
            clean_cf = cf_ip.strip()
            try:
                ipaddress.ip_address(clean_cf)
                return clean_cf
            except ValueError:
                pass

        # 3. X-Forwarded-For: duyệt từ phần tử đầu tiên (client-origin ban đầu)
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            parts = [p.strip() for p in forwarded.split(",") if p.strip()]
            for p in parts:
                try:
                    ipaddress.ip_address(p)
                    return p
                except ValueError:
                    continue

    if direct:
        return direct

    return "unknown"


class SlidingWindowRateLimiter:
    """
    Bộ giới hạn tần suất request (Rate Limiter) sử dụng thuật toán Sliding Window.
    Thuần Python Standard Library, không phụ thuộc Redis hay thư viện ngoài.
    Tự động trích xuất IP client qua header X-Forwarded-For (tương thích Render, Cloudflare)
    hoặc request.client.host.
    """
    def __init__(self):
        self._lock = threading.RLock()
        # Lưu trữ danh sách timestamps các request: { "client_ip:endpoint": [timestamp1, timestamp2, ...] }
        self._requests: Dict[str, List[float]] = defaultdict(list)
        # Lưu window tương ứng theo key để sweep dọn dẹp chính xác theo từng loại window
        self._key_windows: Dict[str, int] = {}
        # Lưu thời điểm gửi email gần nhất theo username để chống spam: { username: timestamp }
        self._email_cooldowns: Dict[str, float] = {}
        self._calls_since_sweep = 0

    def get_client_ip(self, request: Request) -> str:
        """Trích xuất địa chỉ IP thực của client an toàn kể cả khi đứng sau Proxy / Cloudflare / Render."""
        return resolve_client_ip(request)

    def reserve_slots(self, key: str, count: int, max_requests: int, window_seconds: int) -> Optional[List[float]]:
        """
        Kiểm tra và giữ chỗ nguyên tử `count` slot trong cửa sổ trượt `window_seconds`.
        - Trả về danh sách timestamps đã giữ chỗ nếu đủ ngân sách (`len(active) + count <= max_requests`).
        - Trả về None và KHÔNG thay đổi bộ đếm nếu vượt quá phần quota còn lại.
        """
        if count <= 0:
            return []
        with self._lock:
            now = time.time()
            cutoff = now - window_seconds
            existing = self._requests.get(key)
            timestamps = [t for t in existing if t > cutoff] if existing else []
            if len(timestamps) + count > max_requests:
                if existing is not None:
                    if timestamps:
                        self._requests[key] = timestamps
                    else:
                        self._requests.pop(key, None)
                        self._key_windows.pop(key, None)
                return None
            # Tạo timestamps phân biệt nhẹ để release_slots hoàn đúng từng slot đã giữ
            self._key_windows[key] = max(self._key_windows.get(key, 0), window_seconds)
            reserved = [now + (i * 1e-7) for i in range(count)]
            timestamps.extend(reserved)
            self._requests[key] = timestamps
            self._calls_since_sweep += 1
            if self._calls_since_sweep >= 200:
                self._calls_since_sweep = 0
                for k in list(self._requests.keys()):
                    if k == key:
                        continue
                    k_win = self._key_windows.get(k, 3600)
                    sweep_cutoff = now - k_win
                    kept = [t for t in self._requests[k] if t > sweep_cutoff]
                    if kept:
                        self._requests[k] = kept
                    else:
                        del self._requests[k]
                        self._key_windows.pop(k, None)
            return reserved

    def release_slots(self, key: str, tokens: List[float]) -> int:
        """Hoàn trả nguyên tử các slot chưa dispatch (mỗi token chỉ hoàn tối đa 1 lần)."""
        if not tokens:
            return 0
        with self._lock:
            bucket = self._requests.get(key)
            if not bucket:
                return 0
            released = 0
            for t in tokens:
                try:
                    bucket.remove(t)
                    released += 1
                except ValueError:
                    pass
            return released

    def is_rate_limited(self, key: str, max_requests: int, window_seconds: int) -> bool:
        """
        Kiểm tra xem key (IP hoặc IP:endpoint) có vượt quá max_requests trong window_seconds không.
        Trả về True nếu bị chặn (Rate Limited), False nếu hợp lệ.
        """
        return self.reserve_slots(key, 1, max_requests, window_seconds) is None

    def check_email_cooldown(self, username: str, cooldown_seconds: int = 300) -> bool:
        """
        Kiểm tra cooldown gửi email theo username (mặc định 5 phút = 300s).
        Trả về True nếu ĐANG TRONG COOLDOWN (không nên gửi tiếp), False nếu được phép gửi.
        """
        with self._lock:
            now = time.time()
            last_sent = self._email_cooldowns.get(username.lower().strip())
            if last_sent and (now - last_sent < cooldown_seconds):
                return True
            self._email_cooldowns[username.lower().strip()] = now
            return False

    def reset(self):
        """Dùng cho testing: xóa sạch bộ nhớ rate limit."""
        with self._lock:
            self._requests.clear()
            self._key_windows.clear()
            self._email_cooldowns.clear()
            self._calls_since_sweep = 0

# Khởi tạo singleton toàn cục
limiter = SlidingWindowRateLimiter()

def get_authenticated_user_payload(request: Request, allow_extension_token: bool = False) -> Optional[dict]:
    """
    Xác thực token từ request và trả về payload nếu:
    - Token hợp lệ và chưa bị thu hồi (revoke theo JTI trong RAM và DB)
    - User tồn tại trong DB, đã được duyệt (is_approved=True)
    - Token version khớp với DB (tv == (user.token_version or 0))
    Khi allow_extension_token=True (chỉ dùng cho check_tts_rate_limit), cho phép fallback
    sang decode_extension_token() nếu decode_access_token() trả về None.
    Cache kết quả tách riêng theo mode vào request.state để tránh truy vấn lặp hoặc rò rỉ giữa các mode.
    """
    payload_attr = "auth_payload_ext" if allow_extension_token else "auth_payload"
    valid_attr = "is_auth_valid_ext" if allow_extension_token else "is_auth_valid"

    def _cache_result(valid: bool, payload_val: Optional[dict]) -> Optional[dict]:
        if hasattr(request, "state"):
            setattr(request.state, valid_attr, valid)
            setattr(request.state, payload_attr, payload_val)
        return payload_val

    if hasattr(request, "state"):
        if hasattr(request.state, payload_attr):
            return getattr(request.state, payload_attr)
        if hasattr(request.state, valid_attr) and not getattr(request.state, valid_attr):
            return None

    auth_header = request.headers.get("authorization", "")
    if not auth_header.startswith("Bearer "):
        return _cache_result(False, None)
    token = auth_header[7:].strip()
    if not token:
        return _cache_result(False, None)
    try:
        from auth import decode_access_token, decode_extension_token, is_token_revoked
        payload = decode_access_token(token)
        if payload is None and allow_extension_token:
            payload = decode_extension_token(token)
        if not payload or "sub" not in payload:
            return _cache_result(False, None)

        from database import SessionLocal
        from models import User
        db = SessionLocal()
        try:
            if is_token_revoked(token, db=db):
                return _cache_result(False, None)
            uid = int(payload["sub"])
            user = db.query(User).filter(User.id == uid).first()
            valid = bool(user and user.is_approved and payload.get("tv", 0) == (user.token_version or 0))
            if not valid:
                return _cache_result(False, None)
            auth_payload = dict(payload)
            auth_payload["role"] = user.role
            return _cache_result(True, auth_payload)
        finally:
            db.close()
    except Exception:
        return _cache_result(False, None)

def is_authenticated(request: Request) -> bool:
    """
    Kiểm tra xem request có mang theo Bearer Token hợp lệ hay không.
    Kiểm tra token không bị thu hồi, user tồn tại, đã được duyệt và token_version hợp lệ.
    Nếu hợp lệ, trả về True để áp dụng quota người dùng đã đăng nhập.
    """
    return get_authenticated_user_payload(request) is not None

def _enforce_rate_limit(
    request: Request,
    payload: Optional[dict],
    max_requests: int,
    window_seconds: int,
    endpoint_name: str,
    bypass_authenticated: bool,
    key_by_user: bool,
) -> None:
    key_suffix = endpoint_name or request.url.path
    if bypass_authenticated and isinstance(payload, dict):
        user_id = payload.get("sub")
        auth_key = (
            f"auth:user:{user_id}:{key_suffix}"
            if user_id
            else f"auth:{limiter.get_client_ip(request)}:{key_suffix}"
        )
        auth_limit = max(max_requests, 60)
        if limiter.is_rate_limited(auth_key, auth_limit, window_seconds):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
                headers={"Retry-After": str(window_seconds)},
            )
        return

    if key_by_user and isinstance(payload, dict) and payload.get("sub"):
        key = f"user:{payload['sub']}:{key_suffix}"
    else:
        ip = limiter.get_client_ip(request)
        key = f"{ip}:{key_suffix}"

    if limiter.is_rate_limited(key, max_requests, window_seconds):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
            headers={"Retry-After": str(window_seconds)},
        )


def rate_limit(
    max_requests: int,
    window_seconds: int = 60,
    endpoint_name: str = "",
    bypass_authenticated: bool = True,
    key_by_user: bool = False,
):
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
                payload = None
                if bypass_authenticated or key_by_user:
                    payload = await asyncio.to_thread(get_authenticated_user_payload, request)
                _enforce_rate_limit(
                    request, payload, max_requests, window_seconds, endpoint_name, bypass_authenticated, key_by_user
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
                payload = get_authenticated_user_payload(request) if (bypass_authenticated or key_by_user) else None
                _enforce_rate_limit(
                    request, payload, max_requests, window_seconds, endpoint_name, bypass_authenticated, key_by_user
                )

            return func(*args, **kwargs)

        import inspect
        return async_wrapper if inspect.iscoroutinefunction(func) else sync_wrapper
    return decorator


GUEST_TTS_DAILY_CAP = int(os.getenv("GUEST_TTS_DAILY_CAP", "300"))


def get_tts_budget_actor_key(request: Request) -> str:
    """Canonical actor key matching reserve_tts_budget ('user:{id}' or 'guest:{ip}')."""
    payload = get_authenticated_user_payload(request, allow_extension_token=True)
    if isinstance(payload, dict) and payload.get("sub"):
        return f"user:{payload['sub']}"
    return f"guest:{limiter.get_client_ip(request)}"


def reserve_tts_budget(request: Request, count: int = 1) -> Callable[[int], int]:
    """
    Ticket 05: Giữ chỗ nguyên tử `count` cache-miss trong ngân sách TTS dùng chung giữa /api/tts và /api/tts/prefetch.
    - User đã đăng nhập & được duyệt (kể cả extension token): chung ngân sách 45 tạo mới / 60s theo user_id.
    - Khách vãng lai: 300/ngày toàn server + 5/60s theo IP.
    Trả về hàm `refund(unspent_count=1)` có khóa chống hoàn trùng (chỉ hoàn phần chưa dispatch sang Azure).
    """
    if count <= 0:
        return lambda _n=1: 0

    payload = get_authenticated_user_payload(request, allow_extension_token=True)
    if isinstance(payload, dict):
        user_id = payload.get("sub")
        if user_id:
            key = f"user:{user_id}:tts"
            reserved = limiter.reserve_slots(key, count, 45, 60)
            if reserved is None:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Bạn đang học rất nhanh! Vui lòng nghỉ ngơi 30 giây rồi tiếp tục nghe phát âm nhé.",
                    headers={"Retry-After": "30"},
                )
            remaining_tokens = list(reserved)
            refund_lock = threading.Lock()

            def _refund_user(unspent: int = 1) -> int:
                if unspent <= 0:
                    return 0
                with refund_lock:
                    to_release = remaining_tokens[:unspent]
                    del remaining_tokens[:unspent]
                return limiter.release_slots(key, to_release)

            return _refund_user

    # Khách vãng lai (hoặc token không đạt điều kiện - hạ cấp quota khách an toàn):
    vn_tz = timezone(timedelta(hours=7))
    today_vn = datetime.now(vn_tz).date().strftime("%Y-%m-%d")
    daily_key = f"guest:global_tts_daily:{today_vn}"
    daily_reserved = limiter.reserve_slots(daily_key, count, GUEST_TTS_DAILY_CAP, 86400)
    if daily_reserved is None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Hệ thống đã đạt giới hạn phát âm mẫu trong ngày cho khách vãng lai. Vui lòng đăng nhập để nghe tiếp.",
            headers={"Retry-After": "3600"},
        )

    ip = limiter.get_client_ip(request)
    ip_key = f"guest:{ip}:tts"
    ip_reserved = limiter.reserve_slots(ip_key, count, 5, 60)
    if ip_reserved is None:
        limiter.release_slots(daily_key, daily_reserved)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Bạn đã đạt giới hạn phát âm từ mới của khách (5 từ/phút). Vui lòng đăng nhập để nghe 45 từ/phút.",
            headers={"Retry-After": "60"},
        )

    rem_daily = list(daily_reserved)
    rem_ip = list(ip_reserved)
    guest_lock = threading.Lock()

    def _refund_guest(unspent: int = 1) -> int:
        if unspent <= 0:
            return 0
        with guest_lock:
            rel_d = rem_daily[:unspent]
            del rem_daily[:unspent]
            rel_i = rem_ip[:unspent]
            del rem_ip[:unspent]
        limiter.release_slots(daily_key, rel_d)
        return limiter.release_slots(ip_key, rel_i)

    return _refund_guest


def check_tts_rate_limit(request: Request):
    """
    Giới hạn nghe phát âm TTS (chỉ áp dụng cho cache-miss / tạo mới):
    - user đã đăng nhập, hợp lệ và đã duyệt: 45 request / 60s theo user_id (kể cả admin, bỏ miễn trừ để an toàn)
    - khách (không token / token hỏng / logout / chưa duyệt): hạ cấp về quota khách an toàn:
        + global daily cap: 300 request / ngày toàn server theo giờ VN
        + giới hạn theo IP: 5 request / 60s
    """
    reserve_tts_budget(request, count=1)


def check_cached_playback_rate_limit(request: Request):
    """
    Giới hạn phát lại âm thanh ĐÃ CÓ TRONG CACHE (không tốn chi phí Azure):
    - Admin (xác thực DB, chưa bị thu hồi/hạ quyền): miễn trừ
    - Mọi user / khách: 120 request / 60s theo IP để chống DDOS / spam crawler bot
    """
    payload = get_authenticated_user_payload(request)
    if isinstance(payload, dict) and payload.get("role") == "admin":
        return

    ip = limiter.get_client_ip(request)
    if limiter.is_rate_limited(f"cached_playback:{ip}", 120, 60):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Bạn gửi yêu cầu nghe phát âm quá nhanh. Vui lòng thử lại sau giây lát.",
            headers={"Retry-After": "10"},
        )

