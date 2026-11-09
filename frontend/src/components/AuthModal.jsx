import React, { useState, useEffect, useRef } from 'react';
import { X, AlertCircle, Loader2, Sparkles } from 'lucide-react';
import { loginWithGoogle } from '../services/auth';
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
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [privacyTab, setPrivacyTab] = useState('terms');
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
  }, [isOpen]);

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

          {/* Nút Google Sign-In Container */}
          <div style={{ minHeight: 48, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative', marginBottom: 16 }}>
            {/* Official Google GSI Render Target */}
            <div
              ref={googleBtnRef}
              style={{
                display: 'flex',
                justifyContent: 'center',
                width: '100%',
              }}
            />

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

          {/* Legal consent notice (Clickwrap - Nghị định 13/2023/NĐ-CP) */}
          <div style={{
            fontSize: 12,
            color: 'var(--text-secondary)',
            lineHeight: 1.5,
            textAlign: 'center',
            padding: '0 8px',
          }}>
            Bằng việc tiếp tục với Google, bạn đồng ý với{' '}
            <button
              type="button"
              onClick={() => {
                setPrivacyTab('terms');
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
                display: 'inline',
              }}
            >
              Điều khoản
            </button>
            {' & '}
            <button
              type="button"
              onClick={() => {
                setPrivacyTab('privacy');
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
                display: 'inline',
              }}
            >
              Chính sách bảo mật
            </button>
            {' '}của QuizFast theo Nghị định 13/2023/NĐ-CP, đồng ý cấp quyền Email và Tên hiển thị từ Google để đồng bộ tiến độ học tập.
          </div>
        </div>
      </div>

      {/* Modal Điều khoản & Chính sách bảo mật */}
      <PrivacyModal
        isOpen={isPrivacyOpen}
        onClose={() => setIsPrivacyOpen(false)}
        initialTab={privacyTab}
      />
    </>
  );
}
