import React, { useState } from 'react';
import { X, LogIn, UserPlus, AlertCircle, CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { login, register } from '../services/auth';

export default function AuthModal({
  isOpen,
  onClose,
  onLoginSuccess,
  initialMode = 'login',
  notice = '',
}) {
  const [mode, setMode] = useState(initialMode); // 'login' | 'register'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingNotice, setPendingNotice] = useState('');

  // Sync mode with initialMode whenever modal opens
  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setErrorMsg('');
      setPendingNotice('');
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setPendingNotice('');

    if (!username.trim() || !password.trim()) {
      setErrorMsg('Vui lòng điền đầy đủ tên đăng nhập và mật khẩu.');
      return;
    }

    setIsLoading(true);

    try {
      if (mode === 'login') {
        const data = await login(username.trim(), password);
        if (onLoginSuccess) {
          onLoginSuccess(data.user, data.access_token);
        }
        onClose();
      } else {
        // Register
        const data = await register(username.trim(), password, fullName.trim());
        if (data.is_approved && data.access_token) {
          // First user auto-admin
          if (onLoginSuccess) {
            onLoginSuccess(data.user, data.access_token);
          }
          onClose();
        } else {
          // Normal user pending approval
          setPendingNotice('Đăng ký thành công! Tài khoản của bạn đang chờ Quản trị viên phê duyệt. Vui lòng liên hệ Admin để được kích hoạt tài khoản.');
          setMode('login');
          setPassword('');
        }
      }
    } catch (err) {
      console.error('Auth error:', err);
      setErrorMsg(err.message || 'Đã có lỗi xảy ra. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="modal-header">
          <h2 className="modal-title">
            {mode === 'login' ? 'Đăng nhập QuizFast' : 'Tạo tài khoản mới'}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Tab switch */}
        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab-btn ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setErrorMsg('');
            }}
          >
            <LogIn size={16} />
            <span>Đăng nhập</span>
          </button>
          <button
            type="button"
            className={`modal-tab-btn ${mode === 'register' ? 'active' : ''}`}
            onClick={() => {
              setMode('register');
              setErrorMsg('');
            }}
          >
            <UserPlus size={16} />
            <span>Đăng ký</span>
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body" style={{ gap: 14 }}>
            {notice && (
              <div
                style={{
                  background: 'rgba(66, 85, 255, 0.12)',
                  border: '1px solid rgba(66, 85, 255, 0.35)',
                  color: '#a5b4fc',
                  padding: '12px 14px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  lineHeight: '1.4',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <ShieldAlert size={18} color="#818cf8" style={{ flexShrink: 0 }} />
                <span>{notice}</span>
              </div>
            )}

            {errorMsg && (
              <div
                style={{
                  background: 'rgba(255, 82, 99, 0.15)',
                  border: '1px solid var(--accent-red)',
                  color: '#ff8591',
                  padding: '12px 16px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{errorMsg}</div>
              </div>
            )}

            {pendingNotice && (
              <div
                style={{
                  background: 'rgba(255, 205, 31, 0.15)',
                  border: '1px solid #ffcd1f',
                  color: '#eab308',
                  padding: '12px 16px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{pendingNotice}</div>
              </div>
            )}

            {mode === 'register' && (
              <div className="form-group">
                <label className="form-label">Họ và tên</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Ví dụ: Nguyễn Văn An"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  disabled={isLoading}
                />
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Tên đăng nhập (*)</label>
              <input
                type="text"
                className="form-input"
                placeholder="Ví dụ: thoai_nguyen"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isLoading}
                autoFocus
              />
            </div>

            <div className="form-group">
              <label className="form-label">Mật khẩu (*)</label>
              <input
                type="password"
                className="form-input"
                placeholder="Tối thiểu 6 ký tự"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
              />
            </div>

            {mode === 'register' && (
              <span className="form-hint" style={{ fontSize: 12, lineHeight: 1.5 }}>
                Lưu ý: Để đảm bảo an toàn nội bộ, tài khoản mới đăng ký cần được Quản trị viên phê duyệt trước khi có thể đăng nhập.
              </span>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
              Hủy
            </button>
            <button type="submit" className="btn btn-primary" disabled={isLoading}>
              {isLoading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Đang xử lý...</span>
                </>
              ) : mode === 'login' ? (
                <>
                  <LogIn size={16} />
                  <span>Đăng nhập</span>
                </>
              ) : (
                <>
                  <UserPlus size={16} />
                  <span>Tạo tài khoản</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
