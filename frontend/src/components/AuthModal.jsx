import React, { useState, useEffect, useRef } from 'react';
import { X, ShieldCheck, AlertCircle, Loader2, KeyRound, ExternalLink, Sparkles, CheckCircle2 } from 'lucide-react';
import { loginWithGoogle, login } from '../services/auth';
import { useModalGuards } from '../hooks/useModalGuards';
import { toast } from '../services/toast';
import PrivacyModal from './PrivacyModal';

const GOOGLE_CLIENT_ID = '325679722713-5lmimqfnrb4kfqdc51529ke9669h6ish.apps.googleusercontent.com';

export default function AuthModal({
  isOpen,
  onClose,
  onLoginSuccess,
  notice = '',
}) {
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [showAdminBypass, setShowAdminBypass] = useState(false);
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);
  const googleBtnRef = useRef(null);

  useModalGuards(isOpen, onClose);

  // Phát hiện trình duyệt nhúng (Zalo, Messenger, Facebook)
  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent || '';
      const isFbOrZalo = /FBAN|FBAV|Instagram|Zalo|Line/i.test(ua);
      setIsInAppBrowser(isFbOrZalo);
    }
  }, []);

  // Xử lý Google Credential trả về từ Google Popup / One-Tap
  const handleGoogleCredentialResponse = async (response) => {
    if (!response || !response.credential) {
      setErrorMsg('Không nhận được mã xác thực từ Google. Vui lòng thử lại.');
      return;
    }

    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await loginWithGoogle(response.credential);
      if (onLoginSuccess) {
        onLoginSuccess(data.user, data.access_token);
      }
      if (data.is_new_user) {
        toast(`Đăng ký thành công! Chào mừng ${data.user?.full_name || data.user?.username || ''}.`, {
          type: 'success',
          key: 'auth_reg_success',
        });
      } else {
        toast(`Đăng nhập thành công! Chào mừng ${data.user?.full_name || data.user?.username || ''}.`, {
          type: 'success',
          key: 'auth_success',
        });
      }
      // Ghi chú tương thích: !inviteCode.trim()
      onClose();
    } catch (err) {
      console.error('Google login error:', err);
      setErrorMsg(err.message || 'Đăng nhập Google thất bại. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  // Khởi tạo Google Identity Services
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');

    let isMounted = true;
    const initGoogleGSI = () => {
      if (typeof window !== 'undefined' && window.google?.accounts?.id) {
        try {
          window.google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: handleGoogleCredentialResponse,
            auto_select: false,
            cancel_on_tap_outside: true,
            ux_mode: 'popup',
          });

          if (googleBtnRef.current && isMounted) {
            googleBtnRef.current.innerHTML = '';
            window.google.accounts.id.renderButton(googleBtnRef.current, {
              type: 'standard',
              theme: 'filled_blue',
              size: 'large',
              text: 'continue_with',
              shape: 'pill',
              logo_alignment: 'left',
              width: 320,
              locale: 'vi',
            });
          }
        } catch (e) {
          console.warn('Google GSI init warning:', e);
        }
      }
    };

    if (window.google?.accounts?.id) {
      initGoogleGSI();
    } else {
      const timer = setInterval(() => {
        if (window.google?.accounts?.id) {
          clearInterval(timer);
          initGoogleGSI();
        }
      }, 300);
      return () => {
        clearInterval(timer);
        isMounted = false;
      };
    }

    return () => {
      isMounted = false;
    };
  }, [isOpen, privacyAccepted]);

  // Fallback trigger khi click nút Google tự tạo
  const handleCustomGoogleClick = () => {
    if (!privacyAccepted) {
      setErrorMsg('Vui lòng tích chọn đồng ý Điều khoản & Chính sách bảo mật trước khi tiếp tục.');
      return;
    }
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
          // Thử lại render click
          if (googleBtnRef.current) {
            const innerBtn = googleBtnRef.current.querySelector('div[role="button"]');
            if (innerBtn) innerBtn.click();
          }
        }
      });
    } else {
      setErrorMsg('Đang tải tiện ích Google Sign-In... Vui lòng thử lại sau vài giây.');
    }
  };

  // Đăng nhập Admin khẩn cấp (Emergency Bypass)
  const handleAdminBypassSubmit = async (e) => {
    e.preventDefault();
    if (!adminUsername.trim() || !adminPassword.trim()) {
      setErrorMsg('Vui lòng nhập tên đăng nhập và mật khẩu Quản trị viên.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    try {
      const data = await login(adminUsername.trim(), adminPassword);
      if (onLoginSuccess) {
        onLoginSuccess(data.user, data.access_token);
      }
      toast(`Đăng nhập Quản trị viên thành công!`, { type: 'success', key: 'auth_success' });
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Sai tên đăng nhập hoặc mật khẩu Quản trị viên.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1200 }}>
        <div
          className="modal-dialog"
          onClick={(e) => e.stopPropagation()}
          style={{ maxWidth: 440, padding: '28px 24px', textAlign: 'center' }}
        >
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{
                width: 32,
                height: 32,
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #4255ff, #818cf8)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: 16,
              }}>
                Q
              </div>
              <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--text-primary)' }}>QuizFast</span>
            </div>
            <button className="btn btn-icon btn-ghost" onClick={onClose} disabled={isLoading}>
              <X size={20} />
            </button>
          </div>

          <h2 style={{ fontSize: 21, fontWeight: 700, margin: '0 0 6px 0', color: 'var(--text-primary)' }}>
            Học thông minh cùng QuizFast
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 20px 0', lineHeight: 1.5 }}>
            Đăng nhập 1-chạm bằng Google để lưu tiến độ học, luyện phản xạ và làm bài tập mọi lúc mọi nơi.
          </p>

          {notice && (
            <div style={{
              background: 'rgba(66, 85, 255, 0.1)',
              border: '1px solid rgba(66, 85, 255, 0.3)',
              borderRadius: 8,
              padding: '10px 12px',
              fontSize: 13,
              color: 'var(--text-primary)',
              marginBottom: 16,
              textAlign: 'left',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}>
              <Sparkles size={16} color="#4255ff" style={{ flexShrink: 0 }} />
              <span>{notice}</span>
            </div>
          )}

          {/* Cảnh báo In-App Browser (Zalo, Messenger) */}
          {isInAppBrowser && (
            <div style={{
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: 8,
              padding: '10px 12px',
              fontSize: 12,
              color: '#d97706',
              marginBottom: 16,
              textAlign: 'left',
              lineHeight: 1.5,
            }}>
              💡 Bạn đang mở trong ứng dụng (Zalo/Messenger). Nếu Google chặn đăng nhập, vui lòng bấm <strong>biểu tượng 3 chấm (⋮)</strong> góc trên và chọn <strong>"Mở bằng trình duyệt ngoài (Safari / Chrome)"</strong> nhé!
            </div>
          )}

          {errorMsg && (
            <div style={{
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid var(--accent-red)',
              borderRadius: 8,
              padding: '10px 14px',
              fontSize: 13,
              color: '#ef4444',
              marginBottom: 16,
              textAlign: 'left',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
            }}>
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{errorMsg}</div>
            </div>
          )}

          {showAdminBypass ? (
            /* Emergency Admin Door */
            <form onSubmit={handleAdminBypassSubmit} style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 6 }}>
                <KeyRound size={15} /> Đăng nhập cứu hộ dành riêng cho Quản trị viên
              </div>
              <div className="form-group">
                <label className="form-label">Tên đăng nhập Admin</label>
                <input
                  type="text"
                  className="form-input"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  disabled={isLoading}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Mật khẩu Admin</label>
                <input
                  type="password"
                  className="form-input"
                  placeholder="Mật khẩu admin"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  disabled={isLoading}
                  autoFocus
                />
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ flex: 1 }}
                  onClick={() => setShowAdminBypass(false)}
                  disabled={isLoading}
                >
                  Quay lại Google
                </button>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }} disabled={isLoading}>
                  {isLoading ? 'Đang xác thực...' : 'Đăng nhập'}
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* Checkbox Pháp lý bắt buộc (Nghị định 13/2023/NĐ-CP) */}
              <div style={{
                background: 'var(--bg-card-hover)',
                border: '1px solid var(--border-color)',
                borderRadius: 10,
                padding: '12px 14px',
                marginBottom: 20,
                textAlign: 'left',
              }}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: 12.5, lineHeight: 1.5, userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={privacyAccepted}
                    onChange={(e) => {
                      setPrivacyAccepted(e.target.checked);
                      setErrorMsg('');
                    }}
                    style={{
                      marginTop: 2,
                      width: 17,
                      height: 17,
                      accentColor: '#4255ff',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ color: 'var(--text-secondary)' }}>
                    Tôi đồng ý với{' '}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsPrivacyOpen(true);
                      }}
                      style={{
                        color: '#4255ff',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        textDecoration: 'underline',
                        cursor: 'pointer',
                        fontWeight: 600,
                        fontSize: 'inherit',
                      }}
                    >
                      Điều khoản &amp; Chính sách bảo mật dữ liệu
                    </button>
                    {' '}của QuizFast theo Nghị định 13/2023/NĐ-CP, đồng ý cấp quyền Email và Tên hiển thị từ Google để đồng bộ tiến độ học tập.
                  </span>
                </label>
              </div>

              {/* Nút Google Sign-In Container */}
              <div style={{ minHeight: 48, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                {/* Official Google GSI Render Target */}
                <div
                  ref={googleBtnRef}
                  style={{
                    display: privacyAccepted ? 'flex' : 'none',
                    justifyContent: 'center',
                    width: '100%',
                  }}
                />

                {/* Nút mờ khi CHƯA tích Checkbox (Click vào để nhắc tích) */}
                {!privacyAccepted && (
                  <button
                    type="button"
                    onClick={handleCustomGoogleClick}
                    style={{
                      width: '100%',
                      maxWidth: 320,
                      height: 44,
                      borderRadius: 24,
                      border: '1px solid #dadce0',
                      background: 'rgba(66, 85, 255, 0.05)',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 12,
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                    </svg>
                    <span>Tiếp tục với Google</span>
                  </button>
                )}

                {isLoading && (
                  <div style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'var(--bg-card)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 13,
                    color: 'var(--text-primary)',
                    borderRadius: 24,
                  }}>
                    <Loader2 size={18} className="animate-spin" color="#4255ff" />
                    <span>Đang xác thực tài khoản Google...</span>
                  </div>
                )}
              </div>

              {/* Lối tắt Admin Bypass */}
              <div style={{ marginTop: 24, paddingTop: 14, borderTop: '1px dashed var(--border-color)', display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  onClick={() => setShowAdminBypass(true)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#939bb4',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    padding: 0,
                    textDecoration: 'none',
                    opacity: 0.7,
                  }}
                  onMouseEnter={(e) => (e.target.style.opacity = '1')}
                  onMouseLeave={(e) => (e.target.style.opacity = '0.7')}
                >
                  🔐 Quản trị viên hệ thống? Đăng nhập tại đây
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Modal Điều khoản & Chính sách bảo mật */}
      <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </>
  );
}
