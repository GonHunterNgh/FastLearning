import React from 'react';
import {
  CRASH_GUARD_KEY,
  SAFE_MODE_KEY,
  MODE_BREADCRUMB_KEY,
  isChunkLoadError,
  clearCrashGuard,
  recordCrashAndCheckSafeMode,
  emergencySafeReset,
  emergencyLogout,
  clearCacheAndHardReload,
} from '../services/crashRecovery';

export {
  CRASH_GUARD_KEY,
  SAFE_MODE_KEY,
  MODE_BREADCRUMB_KEY,
  isChunkLoadError,
  clearCrashGuard,
  recordCrashAndCheckSafeMode,
  emergencySafeReset,
  emergencyLogout,
  clearCacheAndHardReload,
};

// Hệ thống Thoát Hiểm Khẩn Cấp (Emergency Recovery System) & Crash Guard
const RELOAD_COOLDOWN_MS = 60000;
const RELOAD_TS_KEY = 'quizfast_error_boundary_reload_at';
const BUILD_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v3';

function sanitizeErrorReport(text) {
  if (!text) return '';
  return String(text)
    // Mask JWT tokens
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED_TOKEN]')
    // Mask share/invite query params
    .replace(/([?&](?:token|share|share_set|invite)=)[^&\s]+/gi, '$1[REDACTED]');
}

async function tryChunkAutoReload() {
  let last = 0;
  let lastVer = '';
  try {
    const raw = sessionStorage.getItem(RELOAD_TS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      last = Number(parsed.ts) || 0;
      lastVer = parsed.version || '';
    }
  } catch {
    last = 0;
  }
  const now = Date.now();
  if (lastVer === BUILD_VERSION && now - last < RELOAD_COOLDOWN_MS) {
    return false;
  }
  try {
    sessionStorage.setItem(RELOAD_TS_KEY, JSON.stringify({ ts: now, version: BUILD_VERSION }));
  } catch {}
  await clearCacheAndHardReload();
  return true;
}

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      componentStack: '',
      copied: false,
      isReloading: false,
    };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    const mode = this.props.activeMode || 'root';
    const setId = this.props.activeSetId || 'none';

    this.setState({
      error,
      componentStack: errorInfo?.componentStack || '',
    });

    // Ghi nhận vào Crash Guard (nếu >= 2 lần trong 60s sẽ tự bật cờ Safe Mode Library-only)
    recordCrashAndCheckSafeMode(error, mode, setId);

    // Chỉ tự động hard-reload 1 lần nếu đúng là lỗi tải chunk sau khi deploy
    if (isChunkLoadError(error)) {
      tryChunkAutoReload();
      return;
    }

    console.error('ErrorBoundary caught error:', error, errorInfo);
  }

  handleSafeReturn = () => {
    if (typeof this.props.onSafeRecovery === 'function') {
      emergencySafeReset({ navigate: false });
      this.setState({ hasError: false, error: null, componentStack: '' });
      this.props.onSafeRecovery();
      return;
    }
    emergencySafeReset({ navigate: true });
  };

  handleHardReloadClick = async () => {
    this.setState({ isReloading: true });
    await clearCacheAndHardReload();
  };

  handleCopyDiagnostic = () => {
    let breadcrumb = '';
    try {
      breadcrumb = localStorage.getItem(MODE_BREADCRUMB_KEY) || '';
    } catch {}
    const rawReport = [
      `Error: ${this.state.error?.name || 'Unknown'}: ${this.state.error?.message || ''}`,
      `Time: ${new Date().toISOString()}`,
      `Breadcrumb: ${breadcrumb}`,
      `Stack: ${(this.state.error?.stack || '').slice(0, 600)}`,
      `Component: ${(this.state.componentStack || '').slice(0, 400)}`,
    ].join('\n');

    const safeReport = sanitizeErrorReport(rawReport);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(safeReport);
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 2500);
      }
    } catch {}
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    const isStudyScoped = this.props.variant === 'study';
    const errName = this.state.error?.name || 'RenderError';
    const errMsg = sanitizeErrorReport(this.state.error?.message || 'Lỗi không xác định khi hiển thị giao diện.');

    return (
      <div
        role="alert"
        data-testid={isStudyScoped ? 'study-error-boundary' : 'root-error-boundary'}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          padding: isStudyScoped ? '32px 20px' : '48px 20px',
          margin: isStudyScoped ? '16px auto' : '40px auto',
          maxWidth: 520,
          background: 'var(--bg-card, #ffffff)',
          border: '1px solid var(--border-color, rgba(148, 163, 184, 0.25))',
          borderRadius: 16,
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.08)',
          textAlign: 'center',
          color: 'var(--text-primary, #1e293b)',
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: '50%',
            background: 'rgba(239, 68, 68, 0.12)',
            color: '#ef4444',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 24,
            fontWeight: 700,
          }}
        >
          !
        </div>

        <div>
          <h3 style={{ margin: '0 0 8px 0', fontSize: 18, fontWeight: 700 }}>
            {isStudyScoped
              ? 'Không thể tải chế độ học này'
              : 'Đã xảy ra lỗi giao diện'}
          </h3>
          <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary, #64748b)', lineHeight: 1.5 }}>
            Hệ thống đã tự động bảo vệ toàn bộ từ vựng và tiến trình học tập của bạn. Hãy chọn một trong các tùy chọn bên dưới để tiếp tục:
          </p>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            justifyContent: 'center',
            width: '100%',
            marginTop: 4,
          }}
        >
          {/* Nút 1: Về trang chủ an toàn (Chính, mặc định) */}
          <button
            type="button"
            className="btn btn-primary"
            data-testid="error-btn-safe-home"
            onClick={this.handleSafeReturn}
            style={{
              padding: '10px 18px',
              fontSize: 14,
              fontWeight: 600,
              borderRadius: 10,
              cursor: 'pointer',
            }}
          >
            🏠 Về trang chủ an toàn
          </button>

          {/* Nút 2: Tải lại sạch (Xóa cache bản cập nhật) */}
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="error-btn-hard-reload"
            onClick={this.handleHardReloadClick}
            disabled={this.state.isReloading}
            style={{
              padding: '10px 16px',
              fontSize: 14,
              fontWeight: 600,
              borderRadius: 10,
              cursor: 'pointer',
            }}
          >
            {this.state.isReloading ? 'Đang làm mới...' : '🔄 Tải lại trang (Xóa cache)'}
          </button>

          {/* Nút 3: Đăng xuất tài khoản */}
          <button
            type="button"
            className="btn btn-outline"
            data-testid="error-btn-logout"
            onClick={emergencyLogout}
            style={{
              padding: '10px 16px',
              fontSize: 14,
              fontWeight: 600,
              borderRadius: 10,
              color: '#ef4444',
              borderColor: 'rgba(239, 68, 68, 0.35)',
              background: 'transparent',
              cursor: 'pointer',
            }}
          >
            🚪 Đăng xuất
          </button>
        </div>

        <details
          style={{
            width: '100%',
            textAlign: 'left',
            fontSize: 12,
            color: 'var(--text-secondary, #64748b)',
            background: 'var(--bg-secondary, rgba(148, 163, 184, 0.08))',
            padding: '10px 12px',
            borderRadius: 8,
            marginTop: 4,
          }}
        >
          <summary style={{ cursor: 'pointer', fontWeight: 600, userSelect: 'none' }}>
            Chi tiết kỹ thuật ({errName})
          </summary>
          <div style={{ marginTop: 8, wordBreak: 'break-word', fontFamily: 'monospace', fontSize: 11 }}>
            <div style={{ marginBottom: 6 }}>{errMsg}</div>
            <button
              type="button"
              onClick={this.handleCopyDiagnostic}
              style={{
                padding: '4px 10px',
                fontSize: 11,
                borderRadius: 6,
                border: '1px solid var(--border-color, #cbd5e1)',
                background: 'var(--bg-card, #ffffff)',
                color: 'var(--text-primary, #1e293b)',
                cursor: 'pointer',
              }}
            >
              {this.state.copied ? '✓ Đã sao chép mã lỗi' : '📋 Sao chép mã lỗi'}
            </button>
          </div>
        </details>
      </div>
    );
  }
}
