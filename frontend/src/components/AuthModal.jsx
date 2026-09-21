import React, { useState } from 'react';
import { X, LogIn, UserPlus, AlertCircle, CheckCircle2, Loader2, ShieldAlert, KeyRound, ArrowLeft } from 'lucide-react';
import { login, register, requestForgotPassword } from '../services/auth';

export default function AuthModal({
  isOpen,
  onClose,
  onLoginSuccess,
  initialMode = 'login',
  notice = '',
}) {
  const [mode, setMode] = useState(initialMode); // 'login' | 'register' | 'forgot'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingNotice, setPendingNotice] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Sync mode with initialMode whenever modal opens
  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setErrorMsg('');
      setPendingNotice('');
      setSuccessMsg('');
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setPendingNotice('');
    setSuccessMsg('');

    if (mode === 'forgot') {
      if (!username.trim()) {
        setErrorMsg('Vui lòng nhập tên đăng nhập để gửi yêu cầu cấp lại mật khẩu.');
        return;
      }
      setIsLoading(true);
      try {
        const data = await requestForgotPassword(username.trim());
        setSuccessMsg(data.message || 'Yêu cầu cấp lại mật khẩu đã được gửi tới Quản trị viên!');
      } catch (err) {
        setErrorMsg(err.message || 'Lỗi khi gửi yêu cầu.');
      } finally {
        setIsLoading(false);
      }
      return;
    }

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
            {mode === 'login'
              ? 'Đăng nhập QuizFast'
              : mode === 'register'
              ? 'Tạo tài khoản mới'
              : 'Quên mật khẩu'}
          </h2>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Tab switch - only show when not in forgot mode */}
        {mode !== 'forgot' ? (
          <div className="modal-tabs">
            <button
              type="button"
              className={`modal-tab-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setErrorMsg('');
                setSuccessMsg('');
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
                setSuccessMsg('');
              }}
            >
              <UserPlus size={16} />
              <span>Đăng ký</span>
            </button>
          </div>
        ) : (
          <div style={{ padding: '0 24px 8px 24px' }}>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              style={{
                background: 'none',
                border: 'none',
                color: '#a5b4fc',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '13px',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              <ArrowLeft size={16} />
              <span>Quay lại đăng nhập</span>
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="modal-body" style={{ gap: 14 }}>
            {notice && mode !== 'forgot' && (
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

            {successMsg && (
              <div
                style={{
                  background: 'rgba(34, 197, 94, 0.15)',
                  border: '1px solid #22c55e',
                  color: '#4ade80',
                  padding: '12px 16px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{successMsg}</div>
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

            {mode === 'forgot' && (
              <div
                style={{
                  background: 'rgba(66, 85, 255, 0.1)',
                  border: '1px solid #2e3856',
                  borderRadius: '8px',
                  padding: '12px 14px',
                  fontSize: '13px',
                  color: '#c9d1d9',
                  lineHeight: '1.5',
                }}
              >
                Nhập tên đăng nhập của bạn. Hệ thống sẽ gửi email thông báo tới Quản trị viên để cấp lại mật khẩu cho bạn.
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

            {mode !== 'forgot' && (
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="form-label">Mật khẩu (*)</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setErrorMsg('');
                        setSuccessMsg('');
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#939bb4',
                        fontSize: '12px',
                        cursor: 'pointer',
                        padding: 0,
                        textDecoration: 'underline',
                      }}
                    >
                      Quên mật khẩu?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  className="form-input"
                  placeholder="Tối thiểu 6 ký tự"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isLoading}
                />
              </div>
            )}

            {mode === 'register' && (
              <span className="form-hint" style={{ fontSize: 12, lineHeight: 1.5 }}>
                Lưu ý: Để đảm bảo an toàn nội bộ, tài khoản mới đăng ký cần được Quản trị viên phê duyệt trước khi có thể đăng nhập.
              </span>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
              Đóng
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
              ) : mode === 'register' ? (
                <>
                  <UserPlus size={16} />
                  <span>Tạo tài khoản</span>
                </>
              ) : (
                <>
                  <KeyRound size={16} />
                  <span>Gửi yêu cầu tới Admin</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
