import React, { useState } from 'react';
import { X, LogIn, UserPlus, AlertCircle, CheckCircle2, Loader2, ShieldAlert, KeyRound, ArrowLeft, Clock, Sparkles } from 'lucide-react';
import { login, register, requestForgotPassword } from '../services/auth';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';

export default function AuthModal({
  isOpen,
  onClose,
  onLoginSuccess,
  onRegisterPending,
  initialMode = 'login',
  notice = '',
}) {
  const [mode, setMode] = useState(initialMode); // 'login' | 'register' | 'forgot' | 'pending_notice'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [inviteCode, setInviteCode] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('invite') || sessionStorage.getItem('quizfast_invite_code') || '';
    } catch {
      return '';
    }
  });
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingNotice, setPendingNotice] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isPendingSuccess, setIsPendingSuccess] = useState(false);
  const [registeredPendingUser, setRegisteredPendingUser] = useState(null);

  // Sync mode with initialMode whenever modal opens
  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setErrorMsg('');
      setPendingNotice('');
      setSuccessMsg('');
      setIsPendingSuccess(false);
    }
  }, [isOpen, initialMode]);

  useModalGuards(isOpen, onClose);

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

    const cleanUser = username.trim();
    if (!cleanUser || !password.trim()) {
      setErrorMsg('Vui lòng điền đầy đủ tên đăng nhập và mật khẩu.');
      return;
    }

    if (mode === 'register') {
      if (cleanUser.length < 3) {
        setErrorMsg('Tên đăng nhập phải có từ 3 ký tự trở lên.');
        return;
      }
      if (/\s/.test(cleanUser)) {
        setErrorMsg('Tên đăng nhập viết liền không dấu, không chứa khoảng trắng (Ví dụ: thoai_nguyen).');
        return;
      }
      if (!/^[a-zA-Z0-9_.-]+$/.test(cleanUser)) {
        setErrorMsg('Tên đăng nhập chỉ được chứa chữ cái tiếng Anh, số, dấu chấm (.) và gạch dưới (_).');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Mật khẩu phải có từ 6 ký tự trở lên.');
        return;
      }
    }

    setIsLoading(true);

    try {
      if (mode === 'login') {
        const data = await login(username.trim(), password);
        if (onLoginSuccess) {
          onLoginSuccess(data.user, data.access_token);
        }
        toast(`Đăng nhập thành công! Chào mừng ${data.user?.full_name || data.user?.username || ''}.`, { type: 'success', key: 'auth_success' });
        onClose();
      } else {
        // Register
        const data = await register(username.trim(), password, fullName.trim(), inviteCode.trim());
        if (data.is_approved && data.access_token) {
          // Auto-approved (first user or valid invite code)
          if (onLoginSuccess) {
            onLoginSuccess(data.user, data.access_token);
          }
          toast(`Đăng ký thành công! Chào mừng ${data.user?.full_name || data.user?.username || ''}.`, { type: 'success', key: 'auth_success' });
          onClose();
        } else {
          // Normal user pending approval
          const pendingInfo = {
            username: data.user?.username || username.trim(),
            full_name: data.user?.full_name || fullName.trim() || username.trim(),
            is_pending: true,
            registeredAt: new Date().toISOString(),
          };
          try {
            sessionStorage.setItem('quizfast_pending_user', JSON.stringify(pendingInfo));
          } catch {}
          if (onRegisterPending) {
            onRegisterPending(pendingInfo);
          }
          setRegisteredPendingUser(pendingInfo);
          setIsPendingSuccess(true);
        }
      }
    } catch (err) {
      console.error('Auth error:', err);
      const isPendingErr = err.message && err.message.toLowerCase().includes('chờ quản trị viên phê duyệt');
      if (isPendingErr) {
        const pendingInfo = {
          username: username.trim(),
          full_name: username.trim(),
          is_pending: true,
        };
        try {
          sessionStorage.setItem('quizfast_pending_user', JSON.stringify(pendingInfo));
        } catch {}
        if (onRegisterPending) {
          onRegisterPending(pendingInfo);
        }
        setMode('pending_notice');
      } else {
        setErrorMsg(err.message || 'Đã có lỗi xảy ra. Vui lòng thử lại.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  if (isPendingSuccess) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460, textAlign: 'center', padding: '32px 24px' }}>
          <div style={{
            width: 64,
            height: 64,
            borderRadius: '50%',
            background: 'rgba(16, 185, 129, 0.15)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px auto',
          }}>
            <CheckCircle2 size={34} color="#10b981" />
          </div>
          <h2 style={{ fontSize: 21, fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>
            Đăng ký thành công!
          </h2>
          <p style={{ fontSize: 14, color: 'var(--text-secondary)', margin: '0 0 16px 0', lineHeight: 1.5 }}>
            Chào mừng <strong>{registeredPendingUser?.full_name || registeredPendingUser?.username}</strong> gia nhập QuizFast!
          </p>

          <div style={{
            background: 'var(--bg-card-hover)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            padding: '16px',
            marginBottom: '20px',
            textAlign: 'left',
            fontSize: '13px',
            lineHeight: 1.6,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#f59e0b', marginBottom: 6 }}>
              <Clock size={16} />
              <span>Trạng thái: Đang chờ Quản trị viên kích hoạt</span>
            </div>
            <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
              Tài khoản của bạn đã được ghi nhận. Để đảm bảo an toàn nội dung, quyền tự tạo học phần riêng &amp; Trợ lý AI sẽ tự động mở khóa ngay khi Admin phê duyệt.
            </p>
            <p style={{ margin: '10px 0 0 0', color: 'var(--text-primary)', fontWeight: 600 }}>
              ✨ Trong lúc chờ, bạn có thể <u>tự do học và trải nghiệm toàn bộ các bộ từ mẫu có sẵn</u> với phát âm chuẩn native và mini-game!
            </p>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', padding: '11px', fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
            onClick={() => {
              setIsPendingSuccess(false);
              onClose();
            }}
          >
            <span>Bắt đầu học thử bộ từ mẫu ngay 🚀</span>
          </button>
        </div>
      </div>
    );
  }

  if (mode === 'pending_notice') {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460, textAlign: 'center', padding: '30px 24px' }}>
          <div style={{
            width: 60,
            height: 60,
            borderRadius: '50%',
            background: 'rgba(245, 158, 11, 0.15)',
            border: '1px solid rgba(245, 158, 11, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px auto',
          }}>
            <Clock size={30} color="#f59e0b" />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>
            Tài khoản đang chờ phê duyệt
          </h2>
          <div style={{
            background: 'var(--bg-card-hover)',
            border: '1px solid var(--border-color)',
            borderRadius: '12px',
            padding: '16px',
            margin: '16px 0 20px 0',
            textAlign: 'left',
            fontSize: '13px',
            lineHeight: 1.6,
            color: 'var(--text-secondary)',
          }}>
            {notice || 'Tài khoản của bạn đã được ghi nhận và đang chờ Ban Quản trị phê duyệt để mở khóa quyền tự tạo bộ từ riêng và Trợ lý AI.'}
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--border-color)', color: 'var(--text-primary)', fontWeight: 600 }}>
              💡 Bạn vẫn có thể học và làm bài tập không giới hạn với các bộ từ vựng mẫu có sẵn bên dưới!
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%', padding: '11px', fontSize: 14, fontWeight: 600 }}
            onClick={onClose}
          >
            Đã hiểu, quay lại học từ vựng
          </button>
        </div>
      </div>
    );
  }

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
                setPendingNotice('');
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
                setPendingNotice('');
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
                autoComplete="username"
                placeholder={mode === 'register' ? "Ví dụ: thoai_nguyen (tối thiểu 3 ký tự, không dấu)" : "Tên đăng nhập"}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={isLoading}
                autoFocus={typeof window !== 'undefined' && window.innerWidth > 768}
              />
              {mode === 'register' && (
                <div style={{ fontSize: '11px', color: '#939bb4', marginTop: '4px' }}>
                  Viết liền không dấu, không chứa khoảng trắng (tối thiểu 3 ký tự).
                </div>
              )}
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
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  placeholder="Tối thiểu 6 ký tự"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isLoading}
                />
              </div>
            )}

            {mode === 'register' && (
              <div className="form-group">
                <label className="form-label">Mã mời (nếu có)</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Dán mã mời để kích hoạt ngay"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  disabled={isLoading}
                />
                {inviteCode.trim() && (
                  <span className="form-hint" style={{ fontSize: 12, lineHeight: 1.5 }}>
                    ✨ Nếu mã mời hợp lệ, tài khoản sẽ được duyệt tự động ngay lập tức!
                  </span>
                )}
              </div>
            )}

            {mode === 'register' && !inviteCode.trim() && (
              <span className="form-hint" style={{ fontSize: 12, lineHeight: 1.5 }}>
                Lưu ý: Nếu không có mã mời, tài khoản mới cần được Quản trị viên phê duyệt trước khi có thể đăng nhập.
              </span>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isLoading}>
              Đóng
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isLoading || (mode === 'forgot' && !!successMsg)}
            >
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
