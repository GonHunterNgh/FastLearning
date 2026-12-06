import json
from collections.abc import Callable
from typing import Any

MAX_PAYLOAD_BYTES = 2 * 1024 * 1024  # 2MB
ERROR_413_PAYLOAD = json.dumps({"detail": "Kích thước gói tin quá lớn (vượt quá 2MB)."}).encode("utf-8")


class PayloadSizeLimitMiddleware:
    """
    Pure ASGI middleware to enforce bounded body reads (B36).

    1. Early rejection: Checks Content-Length header if present. If > max_bytes, returns 413
       immediately without reading body or invoking downstream endpoint.
    2. Actual byte count: For chunked or misleading headers, counts actual received body bytes
       up to max_bytes without unbounded buffering. If the stream exceeds max_bytes, it stops
       reading and immediately returns 413 without invoking downstream.
    3. Replay: If the full body is within max_bytes, replays the exact buffered chunks to downstream.
    4. Disconnect & Non-HTTP: Non-HTTP scopes pass through directly. Premature client disconnects
       prevent downstream endpoint from seeing partial unsafe data, with no duplicate responses.
    """

    def __init__(self, app, max_bytes: int = MAX_PAYLOAD_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # 1. Early rejection based on Content-Length header
        headers = scope.get("headers", [])
        for name, value in headers:
            if name.lower() == b"content-length":
                try:
                    content_length = int(value.decode("latin1").strip())
                    if content_length > self.max_bytes:
                        await self._send_413(send)
                        return
                except ValueError:
                    pass
                break

        # 2. Count actual body bytes up to max_bytes into a bounded bytearray
        # Memory is bounded by bytes (cap plus at most one over-limit chunk)
        # and message count (single bytearray, no unbounded list of ASGI message dicts).
        body_buffer = bytearray()
        total_bytes = 0
        client_disconnected = False

        while True:
            message = await receive()
            msg_type = message.get("type")

            if msg_type == "http.disconnect":
                client_disconnected = True
                break

            if msg_type == "http.request":
                chunk = message.get("body", b"")
                total_bytes += len(chunk)

                if total_bytes > self.max_bytes:
                    # Exceeded limit: abort buffering, do not call endpoint, return 413 with Connection: close
                    await self._send_413(send)
                    return

                if chunk:
                    body_buffer.extend(chunk)

                if not message.get("more_body", False):
                    break

        if client_disconnected:
            # Client disconnected before full body was received.
            # Do not invoke endpoint with partial unsafe data.
            return

        # 3. Replay bounded original body to downstream with one synthetic message (O(1))
        replayed = False

        async def replay_receive() -> dict[str, Any]:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {
                    "type": "http.request",
                    "body": bytes(body_buffer),
                    "more_body": False,
                }
            return await receive()

        await self.app(scope, replay_receive, send)

    async def _send_413(self, send: Callable) -> None:
        await send({
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(ERROR_413_PAYLOAD)).encode("ascii")),
                (b"connection", b"close"),
            ],
        })
        await send({
            "type": "http.response.body",
            "body": ERROR_413_PAYLOAD,
        })
