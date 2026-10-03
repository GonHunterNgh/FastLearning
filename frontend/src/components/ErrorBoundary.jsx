import React from 'react';

// Modal/AdminWorkspace đều là React.lazy — qua deploy, tab cũ vẫn giữ URL chunk đã hash cũ
// → import reject → React unmount root (màn hình trắng tới khi F5 tay).
// Boundary này bắt lỗi lazy/chunk và tải lại trang để lấy bundle mới.
const RELOAD_COOLDOWN_MS = 10000;
const RELOAD_TS_KEY = 'quizfast_error_boundary_reload_at';
let lastReloadAt = 0;

function tryReload() {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_TS_KEY)) || 0;
  } catch {
    last = 0;
  }
  const now = Date.now();
  // Không reload quá 2 lần trong 10s (chống vòng lặp reload với lỗi không phải do chunk)
  if (now - last < RELOAD_COOLDOWN_MS || now - lastReloadAt < RELOAD_COOLDOWN_MS) return false;
  lastReloadAt = now;
  try {
    sessionStorage.setItem(RELOAD_TS_KEY, String(now));
  } catch {
    // sessionStorage bị chặn → vẫn reload 1 lần, guard module-level giữ chỗ
  }
  window.location.reload();
  return true;
}

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    if (tryReload()) return;
    console.error('ErrorBoundary (không reload thêm):', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
          padding: '32px 16px',
          textAlign: 'center',
          color: 'var(--text-primary, #e8ecff)',
        }}
      >
        <p style={{ margin: 0, fontSize: 15 }}>
          Đã xảy ra lỗi giao diện (có thể do bản cập nhật vừa được tải). Vui lòng tải lại trang để tiếp tục.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Tải lại trang
        </button>
      </div>
    );
  }
}
