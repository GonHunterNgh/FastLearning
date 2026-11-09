import pytest
from starlette.requests import Request
from routes.auth_routes import get_client_ip


def _mock_request(headers=None, client_host=None):
    raw_headers = []
    if headers:
        for k, v in headers.items():
            raw_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/auth/login",
        "headers": raw_headers,
    }
    if client_host is not None:
        scope["client"] = (client_host, 12345)
    return Request(scope)


def test_x_real_ip_highest_precedence_over_untrusted_cf():
    req = _mock_request(
        headers={
            "CF-Connecting-IP": "103.21.244.2",
            "X-Real-IP": "198.51.100.10",
            "X-Forwarded-For": "203.0.113.195, 198.51.100.10",
        },
        client_host="127.0.0.1",
    )
    assert get_client_ip(req) == "198.51.100.10"


def test_cf_connecting_ip_when_x_real_ip_absent():
    req = _mock_request(
        headers={
            "CF-Connecting-IP": "103.21.244.2",
            "X-Forwarded-For": "203.0.113.195, 198.51.100.10",
        },
        client_host="127.0.0.1",
    )
    assert get_client_ip(req) == "103.21.244.2"


def test_x_forwarded_for_first_valid_ip():
    req = _mock_request(
        headers={
            "X-Forwarded-For": "  203.0.113.195 , 198.51.100.10  ",
        },
        client_host="127.0.0.1",
    )
    assert get_client_ip(req) == "203.0.113.195"


def test_x_forwarded_for_skips_invalid_ips():
    req = _mock_request(
        headers={
            "X-Forwarded-For": "spoofed_injection, 192.0.2.45, 198.51.100.10",
        },
        client_host="127.0.0.1",
    )
    assert get_client_ip(req) == "192.0.2.45"


def test_cf_connecting_ip_skips_invalid_value():
    req = _mock_request(
        headers={
            "CF-Connecting-IP": "malicious_string_not_ip",
            "X-Real-IP": "198.51.100.10",
        },
        client_host="127.0.0.1",
    )
    assert get_client_ip(req) == "198.51.100.10"


def test_fallback_to_client_host():
    req = _mock_request(headers={}, client_host="192.168.1.50")
    assert get_client_ip(req) == "192.168.1.50"


def test_fallback_to_unknown_when_no_client():
    req = _mock_request(headers={}, client_host=None)
    assert get_client_ip(req) == "unknown"


def test_no_client_fails_closed_even_with_headers():
    req = _mock_request(headers={"X-Real-IP": "1.2.3.4", "CF-Connecting-IP": "5.6.7.8"}, client_host=None)
    assert get_client_ip(req) == "unknown"


def test_untrusted_direct_peer_cannot_spoof_x_real_ip():
    # Direct public connection trying to spoof X-Real-IP to bypass rate limit
    req = _mock_request(
        headers={"X-Real-IP": "1.1.1.1", "CF-Connecting-IP": "2.2.2.2"},
        client_host="203.0.113.50",
    )
    assert get_client_ip(req) == "203.0.113.50"


def test_untrusted_direct_peer_cannot_spoof_cf_connecting_ip():
    req = _mock_request(
        headers={"CF-Connecting-IP": "8.8.8.8"},
        client_host="198.51.100.99",
    )
    assert get_client_ip(req) == "198.51.100.99"


def test_trusted_testclient_honors_x_real_ip():
    req = _mock_request(
        headers={"X-Real-IP": "198.51.100.10"},
        client_host="testclient",
    )
    assert get_client_ip(req) == "198.51.100.10"


def test_trusted_ipv6_loopback_honors_x_real_ip():
    req = _mock_request(
        headers={"X-Real-IP": "198.51.100.10"},
        client_host="::1",
    )
    assert get_client_ip(req) == "198.51.100.10"

