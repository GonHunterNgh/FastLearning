/**
 * formatUserFacingError — Converts technical/backend errors into concise,
 * actionable Vietnamese messages for learners without leaking internal details
 * (env vars, stack traces, raw HTTP/fetch errors).
 */
const TECHNICAL_LEAK_RE =
  /\b(SPEECH_KEY|TypeError|ReferenceError|SyntaxError|Failed to fetch|NetworkError|Load failed|ECONNREFUSED|AbortError|undefined is not|Cannot read propert|JSON\.parse|stack|Traceback|SQLAlchemy|500 Internal|502 Bad Gateway|503 Service|504 Gateway)\b/i;

export function formatUserFacingError(
  errOrMessage,
  fallback = 'Đã có lỗi xảy ra. Vui lòng thử lại sau.'
) {
  const status =
    typeof errOrMessage === 'object' && errOrMessage !== null
      ? Number(errOrMessage.status || errOrMessage.statusCode || 0)
      : 0;
  const raw =
    typeof errOrMessage === 'string'
      ? errOrMessage.trim()
      : String(errOrMessage?.message || errOrMessage?.detail || '').trim();

  if (status === 401 || /phiên đăng nhập|hết hạn|unauthorized|invalid token/i.test(raw)) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }
  if (status === 403 && /chờ duyệt|pending|approval/i.test(raw)) {
    return 'Tài khoản đang chờ duyệt nên tính năng này tạm khóa.';
  }
  if (status === 429 || /quá nhiều yêu cầu|rate limit|quota/i.test(raw)) {
    return 'Bạn thao tác hơi nhanh hoặc đã đạt giới hạn lượt. Vui lòng chờ một lát rồi thử lại.';
  }
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    /Failed to fetch|NetworkError|Load failed|ERR_INTERNET|mất kết nối|offline/i.test(raw)
  ) {
    return 'Không có kết nối mạng. Kiểm tra mạng rồi thử lại.';
  }
  if (status === 400 || status === 422) {
    if (raw && !TECHNICAL_LEAK_RE.test(raw) && raw.length <= 180) {
      return raw;
    }
    return 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại thông tin vừa nhập.';
  }
  if (!raw || TECHNICAL_LEAK_RE.test(raw) || /^HTTP\s*\d{3}\b/i.test(raw)) {
    return fallback;
  }
  return raw;
}
