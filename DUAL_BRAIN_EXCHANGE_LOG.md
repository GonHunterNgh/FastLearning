# Fast Dual-Brain Log (Antigravity ↔ OpenCode)
- **Thời gian**: `2026-10-17 22:23:14` (`23.35s`)
- **OpenCode Model**: `opencode/beam-free`
- **Task**: Thiết kế cơ chế rate limit đa tầng cho login API

---

## Kế hoạch và Phân tích từ OpenCode
# Thiết Kế Cơ Chế Rate Limit Đa Tầng cho Login API

> **Vai trò:** OpenCode Senior Architect
> **Phạm vi:** Login endpoint (`POST /api/auth/login` và các biến thể)
> **Mục tiêu:** Chống brute-force, credential stuffing, distributed attack, đồng thời không làm gián đoạn người dùng hợp pháp.
> **Nguyên tắc:** Defense-in-depth, fail-closed cho auth, fail-open có giám sát cho phụ thuộc hạ tầng, surgical & observable.

---

## 1. Phân Tích Yêu Cầu & Bối Cảnh

### 1.1. Mục tiêu bảo mật (Security Goals)
| # | Mục tiêu | Đo lường |
|---|---|---|
| G1 | Chống brute-force mật khẩu đơn tài khoản | ≤ 5 lần sai / 15 phút / tài khoản |
| G2 | Chống credential stuffing phân tán | Phát hiện ≥ 100 IP khác nhau cùng username trong 5 phút |
| G3 | Chống distributed brute-force từ 1 IP range | Per-IP limit + subnet aggregation |
| G4 | Không khóa nhầm người dùng hợp pháp | False-positive lockout < 0.1% |
| G5 | Latency tăng thêm < 10ms p99 | Redis round-trip budget |
| G6 | Audit đầy đủ mọi lần từ chối | Log có hash IP + username + tier + reason |

### 1.2. Giả định hạ tầng
- Backend: FastAPI/Python, có Redis (cluster hoặc sentinel) cho state phân tán.
- Có WAF/CDN ở edge (Cloudflare/AWS WAF) — Tier 0 tận dụng.
- Login API trả JSON, hỗ trợ `Retry-After` header.
- Có hệ thống metric (Prometheus/Grafana) và audit log.

### 1.3. Threat Model (STRIDE rút gọn)
- **Spoofing:** Giả mạo IP qua `X-Forwarded-For` giả → phải trust proxy chain có kiểm soát.
- **Tampering:** Thay đổi username casing để bypass per-account key → normalize username (lowercase + trim).
- **Repudiation:** Không có audit → bắt buộc log mọi decision.
- **DoS:** Flood login để làm cạn Redis/DB → cần Tier IP trước auth DB lookup; circuit breaker.
- **Elevation:** Bypass rate limit bằng cách đổi IP → cần fingerprint + subnet aggregation + global anomaly.

---

## 2. Kiến Trúc Tổng Thể — 6 Tầng (Defense in Depth)

```
┌─────────────────────────────────────────────────────────────┐
│  Internet / Client                                          │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 0 — Edge / WAF (Cloudflare / AWS WAF)                │
│  • IP reputation, geo-block, bot score, ASN filter          │
│  • Challenge (Managed Challenge) cho score thấp             │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 1 — IP-based Rate Limit (Redis, per-IP)              │
│  • Sliding window: 10 req / 60s per IP                      │
│  • Subnet aggregation /24 (IPv4) / /48 (IPv6)              │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 2 — Account-based Rate Limit (Redis, per-username)    │
│  • Token bucket: 5 failures / 15min; success resets counter │
│  • Lockout escalating: 5min → 15min → 1h → 24h              │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 3 — Device / Fingerprint (Redis, composite key)       │
│  • device_id cookie + UA hash + Accept-Language             │
│  • 20 req / 10min per fingerprint                           │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 4 — Global Anomaly / Credential Stuffing Detector     │
│  • Sliding window username diversity per IP range           │
│  • ML-ish heuristic: fail ratio, velocity, geo dispersion   │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 5 — Progressive Friction (CAPTCHA / MFA step-up)      │
│  • Sau N lần fail → yêu cầu CAPTCHA token                  │
│  • Sau lockout → yêu cầu MFA / email OTP                   │
└──────────────┬──────────────────────────────────────────────┘
               ▼
┌─────────────────────────────────────────────────────────────┐
│  TIER 6 — Account Lockout & Cooldown (DB + Redis)           │
│  • Hard lock sau threshold; unlock qua email verification    │
└─────────────────────────────────────────────────────────────┘
```

### Nguyên tắc ordering
1. **Rẻ trước, đắt sau**: IP check (O(1) Redis) trước account check (DB lookup).
2. **Fail-closed cho auth**: Redis down → từ chối login (không bypass).
3. **Fail-open có giám sát cho Tier 0/4 heuristic**: nếu service anomaly down, log + alert, không chặn toàn bộ.
4. **Idempotent decision**: mỗi tier trả về `Decision{allowed, retry_after, tier, reason_code}`; orchestrator dừng ở tier đầu tiên deny.

---

## 3. Thiết Kế Chi Tiết Từng Tầng

### 3.1. Tier 0 — Edge/WAF
- **Config (Cloudflare Rate Limiting Rules):**
  - Rule A: `http.request.uri.path eq "/api/auth/login"` → rate 100 req/10s per IP → challenge.
  - Rule B: Bot Score < 30 → Managed Challenge.
  - Rule C: ASN trong danh sách datacenter (AWS/GCP/Azure IP ranges) → challenge hoặc block (trừ allowlist).
- **Output:** Header `CF-RAY`, `CF-IPCOUNTRY` truyền xuống backend qua trusted proxy.
- **Backend trust:** Chỉ trust `X-Forwarded-For` nếu remote IP ∈ `TRUSTED_PROXY_CIDRS` (env). Parse chain từ phải sang trái, lấy IP đầu tiên không thuộc trusted range.

### 3.2. Tier 1 — IP-based (Sliding Window Log)
- **Thuật toán:** Sliding Window Log (chính xác, chống burst ở biên window).
- **Key:** `rl:ip:{ip}:login` (string → sorted set of timestamps).
- **Params:**
  - `LIMIT_IP = 10`, `WINDOW_IP = 60s`.
  - Subnet: `rl:subnet:{/24 or /48}:{window}` aggregate với limit ×8 (80/60s).
- **Redis ops (pipeline, 1 RTT):**
  ```
  ZREMRANGEBYSCORE key 0 (now - window)
  ZCARD key
  ZADD key now now
  EXPIRE key window+1
  ```
- **Response khi deny:** `429 Too Many Requests`, `Retry-After: <seconds>`, header `X-RateLimit-Tier: 1`.

### 3.3. Tier 2 — Account-based (Token Bucket + Escalating Lockout)
- **Normalize key:** `username_norm = username.strip().lower()` (NFC unicode). Key: `rl:acct:{sha256(username_norm)}:fail`.
- **Token bucket:**
  - Capacity 5, refill 5/900s (1 token per 180s).
  - Mỗi login fail → consume 1 token. Success → reset bucket về full (xóa key).
  - Token = 0 → deny với `retry_after = next_refill_seconds`.
- **Escalating lockout** (lưu `rl:acct:{hash}:lockout_level`):
  | Lần lockout liên tiếp | Thời gian khóa |
  |---|---|
  | 1 | 5 phút |
  | 2 | 15 phút |
  | 3 | 1 giờ |
  | 4+ | 24 giờ (yêu cầu admin unlock / email verify) |
- **Reset lockout level:** sau 24h không có fail → decrement level.
- **Success path:** Xóa fail counter + lockout level (hoặc decrement).

### 3.4. Tier 3 — Device/Fingerprint
- **Fingerprint composition:**
  ```
  fp = sha256(ua_normalized + "|" + accept_lang + "|" + device_id_cookie)
  ```
  - `device_id`: cookie `__did` (HttpOnly, SameSite=Lax, 1 năm). Nếu chưa có → backend set.
  - UA normalize: strip version patch, giữ browser family + OS.
- **Key:** `rl:fp:{fp}:login`, sliding window 20/600s.
- **Mục đích:** Chặn attacker dùng 1 máy/proxy pool nhỏ brute-force nhiều account.

### 3.5. Tier 4 — Global Anomaly / Credential Stuffing
- **Signals (tính trong sliding window 5 phút):**
  - `distinct_usernames_per_ip_subnet` > 10 → flag.
  - `fail_ratio` (fail/total) > 0.7 và total > 50 → flag.
  - `geo_dispersion`: số country khác nhau từ cùng ASN > 3 trong 10 phút → flag.
  - `velocity`: login req/s trên toàn hệ thống tăng > 5× baseline (EWMA) → flag.
- **Action khi flag:**
  - Không block toàn bộ (tránh DoS chính mình) mà nâng friction: ép CAPTCHA cho tất cả request từ subnet đó trong 10 phút.
  - Alert tới on-call (PagerDuty/Slack).
  - Ghi vào `security_events` table.
- **Implementation:** Redis HyperLogLog cho distinct count; Prometheus counter cho velocity; anomaly worker (async) hoặc inline check với sampling 1/10 để giảm cost.

### 3.6. Tier 5 — Progressive Friction (CAPTCHA / MFA)
- **Trigger:** Account fail count ≥ 3 → yêu cầu `captcha_token` trong body.
- **Verify:** Server-side verify với reCAPTCHA v3 / hCaptcha / Turnstile. Score < 0.5 → deny + yêu cầu interactive challenge.
- **MFA step-up:** Sau lockout level ≥ 2 → gửi email OTP, yêu cầu `mfa_code` zusätzlich password.
- **Bypass:** Trusted IP allowlist (office VPN) + valid session cookie → skip CAPTCHA (configurable).

### 3.7. Tier 6 — Account Lockout & Cooldown
- **Hard lock** sau 4+ lockout cycles → `users.locked_until = now + 24h`, `locked_reason = 'brute_force'`.
- **Unlock paths:**
  - Self-service: email verification link (signed JWT, 15min TTL).
  - Admin: dashboard manual unlock + audit.
- **Notification:** Email cho user "Phát hiện đăng nhập bất thường" kèm IP/country/time (không lộ full IP — chỉ /24).

---

## 4. Data Model & Key Schema (Redis)

```
# Tier 1
rl:ip:{ip}:login            ZSET  score=ts  member=ts   TTL 61s
rl:subnet:{cidr}:login      ZSET  ...                            TTL 61s

# Tier 2
rl:acct:{hash}:fail         STRING counter                  TTL 900s (sliding reset)
rl:acct:{hash}:bucket       HASH   tokens, last_refill       TTL 900s
rl:acct:{hash}:lockout      HASH   level, locked_until      TTL 86400s

# Tier 3
rl:fp:{fp}:login            ZSET  ...                            TTL 601s

# Tier 4
rl:anom:subnet:{cidr}:users HLL   (distinct usernames)       TTL 301s
rl:anom:global:velocity     STRING counter                   TTL 60s

# Tier 5/6
captcha:verified:{jti}      STRING "1"                       TTL 300s   (one-time use)
```

**Quy ước:**
- Tất cả key dùng hash (SHA-256 truncated 16 hex) cho username để tránh PII trong Redis memory dump và key injection.
- Prefix `rl:` để dễ scan/purge.
- TTL luôn set để tránh leak memory.

---

## 5. Orchestration Flow (Pseudo-code)

```python
async def login(request, body):
    ip = extract_client_ip(request)          # trusted proxy aware
    username_norm = normalize(body.username)
    acct_hash = sha256(username_norm)[:16]
    fp = compute_fingerprint(request)

    # Tier 0 đã xử lý ở edge; backend chỉ verify header trust
    # Tier 1
    d = await ip_limiter.check(ip)
    if not d.allowed: return deny(429, d)
    d = await subnet_limiter.check(ip_subnet(ip))
    if not d.allowed: return deny(429, d)

    # Tier 3 (cheap, before DB)
    d = await fp_limiter.check(fp)
    if not d.allowed: return deny(429, d)

    # Tier 4 (anomaly) — non-blocking decision, may force captcha
    anomaly = await anomaly_detector.evaluate(ip, username_norm)
    captcha_required = anomaly.force_captcha or await acct_fail_count(acct_hash) >= 3

    if captcha_required:
        if not body.captcha_token or not await verify_captcha(body.captcha_token):
            return deny(400, reason="captcha_required")

    # Tier 2 (account)
    lock = await acct_limiter.get_lockout(acct_hash)
    if lock.locked_until and now() < lock.locked_until:
        return deny(423, retry_after=lock.locked_until - now())

    # --- DB lookup (chỉ đến đây mới chạm DB) ---
    user = await db.get_user(username_norm)
    if user is None or not verify_password(body.password, user.password_hash):
        await acct_limiter.record_failure(acct_hash)
        await anomaly_detector.record_fail(ip, username_norm)
        # audit log (async, non-blocking)
        audit_log("login_fail", ip, username_norm, fp, tier="auth")
        return deny(401, reason="invalid_credentials")

    # Success
    await acct_limiter.record_success(acct_hash)
    await issue_session(user)
    audit_log("login_success", ip, username_norm, fp)
    return 200
```

### Quy tắc quan trọng
- **Không tiết lộ user existence:** trả cùng message cho "user not found" và "wrong password" (constant-time compare).
- **Timing attack mitigation:** password verify luôn chạy (dummy hash nếu user không tồn tại) để tránh timing leak.
- **Audit async:** ghi log qua queue/background task, không block response; nhưng decision point phải sync.

---

## 6. Failover & Resilience

| Tình huống | Hành vi | Lý do |
|---|---|---|
| Redis down | Fail-closed: deny login với 503 + `Retry-After: 30` | Auth không được bypass rate limit |
| Redis latency > 50ms | Circuit breaker: sau 5 fail liên tiếp → fail-closed 10s, alert | Tránh cascade |
| DB down | Trả 503, không retry client-side storm (Retry-After) | Bảo vệ DB |
| CAPTCHA provider down | Fail-open cho captcha verify? **NO** — deny + fallback email OTP | Không weaken security |
| Anomaly worker down | Skip Tier 4, log warning, alert | Tier 1-3 vẫn bảo vệ |

### Circuit Breaker (Redis)
- State machine: `CLOSED → OPEN (after 5 consecutive errors in 10s) → HALF_OPEN (after 30s) → CLOSED (3 success)`.
- Metrics: `redis_circuit_state`, `redis_error_count`.

---

## 7. Observability & Metrics

**Prometheus metrics:**
```
login_attempts_total{result="success|fail|denied", tier="1..6", reason}
login_rate_limit_denied_total{tier, reason_code}
login_latency_seconds{quantile}
redis_operation_duration_seconds
account_lockouts_total{level}
captcha_verifications_total{result}
anomaly_events_total{signal}
```

**Audit log schema (JSON, append-only):**
```json
{
  "ts": "ISO8601",
  "event": "login_fail",
  "ip_hash": "sha256(ip)[:12]",
  "ip_subnet": "x.x.x.0/24",
  "username_hash": "sha256(username)[:12]",
  "fingerprint": "sha256(fp)[:12]",
  "country": "VN",
  "asn": 13335,
  "tier": 2,
  "reason": "account_bucket_empty",
  "retry_after": 180,
  "user_agent_family": "Chrome/120"
}
```
- **PII policy:** Không log plaintext username/IP đầy đủ; chỉ hash + subnet. Tuân thủ GDPR/PDPA.

---

## 8. Kế Hoạch Step-by-Step (Implementation Plan)

### Phase 0 — Bootstrap & Contracts (0.5 ngày)
1. Tạo `AGENTS.md`/ADR entry: quyết định thuật toán, thresholds.
2. Định nghĩa interface `RateLimiter` (Protocol) + `Decision` dataclass.
3. Thêm config env: `RL_IP_LIMIT`, `RL_ACCT_FAIL_LIMIT`, `TRUSTED_PROXY_CIDRS`, `CAPTCHA_SECRET`.
4. Setup Redis client (async, connection pool) + circuit breaker skeleton.

### Phase 1 — Tier 1 + Tier 3 + Infrastructure (1 ngày)
5. Implement `SlidingWindowLimiter` (Redis ZSET) với unit test (mock Redis via fakeredis).
6. Implement IP extraction trusted-proxy-aware.
7. Implement fingerprint computation + device_id cookie setter.
8. Middleware `RateLimitMiddleware` attach vào `/api/auth/login`.
9. Integration test: 11 req → 11th = 429 với Retry-After.

### Phase 2 — Tier 2 Account (1 ngày)
10. Implement `TokenBucketLimiter` (Lua script atomic trên Redis).
11. Implement escalating lockout state machine.
12. Hook record_failure/record_success vào login flow.
13. Test: 5 fail → lockout 5min; success reset; escalation levels.

### Phase 3 — Tier 4 Anomaly (1.5 ngày)
14. Implement distinct-username HLL per subnet.
15. Implement velocity counter + baseline EWMA (Redis).
16. Implement anomaly decision → force_captcha flag.
17. Alert integration (webhook).
18. Load test: simulate credential stuffing 1000 usernames/IP → verify Tier 4 trigger.

### Phase 4 — Tier 5/6 Friction & Lockout (1 ngày)
19. CAPTCHA verify integration (Turnstile).
20. MFA step-up flow (email OTP).
21. Hard lockout + self-service unlock endpoint.
22. Email notification template.

### Phase 5 — Observability & Hardening (0.5 ngày)
23. Prometheus metrics + Grafana dashboard.
24. Audit log pipeline (async writer).
25. Runbook: incident response cho false positive lockout hàng loạt.
26. Chaos test: Redis kill → verify fail-closed; latency injection.

### Phase 6 — Review & Ship (0.5 ngày)
27. Fresh-eyes security review (OWASP ASVS V2/V4).
28. Penetration test checklist: IP spoof, casing bypass, timing, replay captcha token.
29. Conventional commit, push `develop`.

**Tổng:** ~6 ngày-người. Mỗi phase là 1 commit verifiable.

---

## 9. Pre-Mortem — Phân Tích Rủi Ro (Chi Tiết)

> Giả định: 6 tháng sau deploy, hệ thống đã bị sự cố. Phân tích nguyên nhân gốc rễ và biện pháp ngăn ngừa.

### PM-1: False Positive Lockout Hàng Loạt (Severity: Critical)
- **Kịch bản:** Một IP công ty (NAT) có 50 nhân viên đăng nhập cùng lúc → subnet limit Tier 1 chặn → toàn bộ nhân viên bị 429.
- **Root cause:** Subnet aggregation quá chặt; không phân biệt traffic hợp pháp burst.
- **Mitigation:**
  - Allowlist IP công ty (configurable, review quarterly).
  - Dùng per-IP (không subnet) làm primary; subnet chỉ làm anomaly signal, không hard block.
  - Burst allowance: token bucket cho phép burst 20 req ngay lập tức, sau đó refill chậm.
- **Detection:** Alert `login_denied_total{tier=1}` > 100/min → page on-call.

### PM-2: Attacker Bypass qua IPv6 Rotation (Severity: High)
- **Kịch bản:** Attacker có /48 IPv6, rotate /64 → mỗi IP mới, Tier 1 không bắt được.
- **Root cause:** Per-IP limit không aggregate đủ rộng.
- **Mitigation:**
  - IPv6 aggregate /48 (RFC 6177) cho rate limit.
  - Tier 3 fingerprint + Tier 4 anomaly bắt buộc (không skip).
  - CAPTCHA friction tăng dần theo velocity toàn cục.
- **Detection:** Metric `distinct_ip_per_asn` tăng bất thường.

### PM-3: Redis Key Injection via Username (Severity: High)
- **Kịch bản:** Username chứa ký tự đặc biệt (`:`, `*`, `\n`) → key injection / pattern match sai.
- **Root cause:** Không sanitize username trước khi build key.
- **Mitigation:**
  - Key luôn dùng hash (`sha256(username_norm)`), không bao giờ embed raw username.
  - Username validation regex `^[a-zA-Z0-9._-]{3,64}$` trước normalize; reject nếu invalid (trả 400, không count fail để tránh poisoning).
- **Detection:** Unit test với fuzz username.

### PM-4: Timing Attack Leak User Existence (Severity: Medium)
- **Kịch bản:** Attacker đo response time để phân biệt "user not found" vs "wrong password".
- **Root cause:** DB lookup + bcrypt verify chỉ chạy khi user tồn tại.
- **Mitigation:**
  - Luôn chạy `verify_password` với dummy hash nếu user không tồn tại.
  - Thêm jitter 50-150ms vào response (constant-time-ish) — trade-off latency.
- **Detection:** Pen test với statistical timing analysis.

### PM-5: CAPTCHA Token Replay (Severity: Medium)
- **Kịch bản:** Attacker capture token hợp lệ, replay cho nhiều login attempt.
- **Root cause:** Token không one-time / không bind với session.
- **Mitigation:**
  - Token verify với provider → provider trả `success` + `challenge_ts`; backend lưu `captcha:verified:{jti}` one-time (TTL 5min), delete sau use.
  - Bind token với IP + username hash (provider supports hostname binding).
- **Detection:** Metric `captcha_replay_detected`.

### PM-6: Distributed Credential Stuffing Vượt Tier 1 (Severity: High)
- **Kịch bản:** 10,000 IP từ residential proxy, mỗi IP 1 req/phút → Tier 1 không trigger, nhưng cùng target username.
- **Root cause:** Per-IP limit không phát hiện distributed attack cùng target.
- **Mitigation:**
  - Tier 2 per-account bắt buộc (5 fail/15min) → account bị lock bất kể IP.
  - Tier 4 distinct-IP-per-username signal (mới thêm: HLL usernames→IPs reversed) → nếu 1 username bị thử từ >20 IP trong 5 phút → force MFA.
- **Detection:** Alert anomaly.

### PM-7: Redis Memory Exhaustion (Severity: Medium)
- **Kịch bản:** Attacker spam unique usernames → tạo hàng triệu key `rl:acct:*` → Redis OOM.
- **Root cause:** Không cap số key; TTL dài.
- **Mitigation:**
  - TTL ngắn (15min fail counter).
  - Redis `maxmemory-policy: allkeys-lru` cho rate-limit DB riêng (isolated Redis instance).
  - Validate username format trước khi tạo key (reject invalid → no key).
  - Rate limit trên chính việc tạo account key (meta-limit).
- **Detection:** Redis memory usage alert > 80%.

### PM-8: Fail-Open Khi Redis Down Bị Lợi Dụng (Severity: Critical)
- **Kịch bản:** Attacker DDoS Redis để làm nó down → nếu fail-open, rate limit bypass.
- **Root cause:** Config fail-open cho "availability".
- **Mitigation:** **Fail-closed bắt buộc** cho login (auth critical). Availability trade-off chấp nhận được: login tạm thời unavailable > account compromise.
- **Detection:** Synthetic probe login mỗi 30s; alert nếu 503.

### PM-9: Clock Skew giữa Redis Nodes (Severity: Low)
- **Kịch bản:** Multi-region Redis → timestamp skew → sliding window không chính xác.
- **Mitigation:** Dùng `redis.call('TIME')` server-side timestamp trong Lua script, không dùng client clock.
- **Detection:** Unit test với mocked time.

### PM-10: Log Poisoning / PII Leak (Severity: Medium)
- **Kịch bản:** Username chứa PII (email) → audit log lưu plaintext → vi phạm privacy.
- **Mitigation:** Hash username trong audit log; raw chỉ trong encrypted DB với access control; log retention 90 ngày.
- **Detection:** DLP scan log pipeline.

### PM-11: Bypass qua Alternate Endpoint (Severity: High)
- **Kịch bản:** `/api/auth/login`, `/api/v2/login`, `/api/auth/token`, password reset, OAuth callback đều là auth entry → attacker dùng endpoint không bị limit.
- **Mitigation:** Rate limit áp dụng ở **gateway/middleware level** cho tất cả auth-related paths (regex match), không chỉ 1 route. Centralized `AuthRateLimitPolicy`.
- **Detection:** Route audit: grep all auth endpoints in codebase.

### PM-12: Slowloris / Connection Exhaustion (Severity: Medium)
- **Kịch bản:** Mở nhiều connection chậm → uvicorn worker bị chiếm.
- **Mitigation:** Reverse proxy (nginx) với `client_body_timeout`, `keepalive`, connection limit per IP. Uvicorn workers + `--limit-concurrency`.
- **Detection:** Connection count metric.

---

## 10. Tiêu Chí Nghiệm Thu (Acceptance Criteria)

| # | Tiêu chí | Verification |
|---|---|---|
| AC1 | 11 req liên tiếp từ 1 IP trong 60s → req thứ 11 = 429 + Retry-After | Integration test |
| AC2 | 6 fail password cùng account → lockout 5min, req tiếp = 423 | Integration test |
| AC3 | Success reset fail counter | Integration test |
| AC4 | 3 lockout liên tiếp → escalation 5→15→60 phút | State machine test |
| AC5 | Redis down → login trả 503, không bypass | Chaos test |
| AC6 | IP spoof qua X-Forwarded-For giả → bị ignore (dùng real remote IP) | Security test |
| AC7 | Username casing variation → cùng key (normalize) | Unit test |
| AC8 | p99 latency tăng < 10ms (so với baseline) | Load test |
| AC9 | Audit log không chứa plaintext username/IP | DLP scan |
| AC10 | CAPTCHA token replay → deny | Security test |
| AC11 | All auth endpoints covered (route audit) | Static check |
| AC12 | Metrics exposed & dashboard có panel | Manual verify |

---

## 11. Quyết Định Kiến Trúc (ADR Summary)

| ADR | Quyết định | Lý do |
|---|---|---|
| ADR-1 | Sliding Window Log (ZSET) thay vì Fixed Window | Tránh burst ở biên window |
| ADR-2 | Token Bucket cho account (không fixed counter) | Cho phép retry hợp lý, UX tốt hơn |
| ADR-3 | Fail-closed khi Redis down | Auth critical, security > availability |
| ADR-4 | Hash username cho Redis key & audit | Privacy + key injection prevention |
| ADR-5 | Tier ordering: IP → FP → Account → Anomaly | Rẻ trước, đắt sau; tránh DB hit khi IP đã bị block |
| ADR-6 | Redis isolated instance cho rate limit | Memory policy LRU không ảnh hưởng cache chính |
| ADR-7 | Escalating lockout thay vì permanent lock | Giảm false-positive impact, self-service unlock |
| ADR-8 | CAPTCHA provider: Cloudflare Turnstile | Privacy-friendly, free, no friction cho user tốt |

---

## 12. Rủi Ro Còn Lại (Residual Risk)

- Residential proxy distributed attack với fingerprint rotation → phụ thuộc Tier 4 anomaly + MFA. Không có silver bullet; cần ML model sau này.
- Zero-day bypass của CAPTCHA → monitor success rate anomaly.
- Insider với legitimate access → out of scope (cần MFA mandatory cho admin).

---

## 13. Kết Luận

Cơ chế 6 tầng này cung cấp defense-in-depth: Tier 0-1 xử lý volumetric, Tier 2-3 xử lý targeted brute-force, Tier 4 xử lý distributed, Tier 5-6 cung cấp friction & recovery. Fail-closed đảm bảo security không bị bypass khi hạ tầng gặp sự cố. Observability đầy đủ cho detection & response.

**Bước tiếp theo:** Phê duyệt plan → Phase 0 bootstrap → implement theo thứ tự phase, mỗi phase 1 commit verifiable.

---

*— OpenCode Senior Architect · End of analysis —*
