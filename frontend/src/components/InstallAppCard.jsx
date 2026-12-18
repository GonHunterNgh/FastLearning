import React, { useState, useEffect } from 'react';
import { Download, X, Share, PlusSquare, Copy, Check, Sparkles } from 'lucide-react';
import {
  shouldShowInstallPrompt,
  promptInstall,
  dismissInstallPrompt,
  markAppAsInstalled,
  recordInstallPromptImpression,
  detectInAppBrowser,
  subscribeInstallState,
} from '../services/installPrompt.js';
import { isIOSDevice } from '../services/pushNotification.js';
import { toast } from '../services/toast.js';

/**
 * InstallAppCard
 * Thẻ nổi ở đáy màn hình kêu gọi cài đặt ứng dụng PWA trên smartphone,
 * hỗ trợ mở native install prompt trên Android, Bottom Sheet 3 bước trên iOS Safari,
 * và cảnh báo In-App Browser (Zalo, Facebook, TikTok...).
 */
export default function InstallAppCard({
  userId = null,
  onClose,
  onInstalled,
  forceShow = false,
  platformOverride = null,
}) {
  const [isVisible, setIsVisible] = useState(forceShow);
  const [showGuideSheet, setShowGuideSheet] = useState(false);
  const [guideType, setGuideType] = useState('ios'); // 'ios' | 'android' | 'inapp'
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (forceShow) {
      setIsVisible(true);
      return;
    }
    const updateVisibility = () => {
      const show = shouldShowInstallPrompt(userId);
      setIsVisible(show);
      if (show) {
        recordInstallPromptImpression(userId);
      }
    };
    updateVisibility();
    const unsubscribe = subscribeInstallState(updateVisibility);
    return () => unsubscribe();
  }, [userId, forceShow]);

  // Xử lý phím Escape để đóng modal hướng dẫn hoặc đóng card
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showGuideSheet) {
          setShowGuideSheet(false);
        } else if (isVisible) {
          handleDismiss();
        }
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [showGuideSheet, isVisible]);

  if (!isVisible && !showGuideSheet) {
    return null;
  }

  // Đóng thẻ: lưu cooldown 14 ngày (hoặc 90 ngày nếu quá 3 lần)
  const handleDismiss = () => {
    dismissInstallPrompt(userId);
    setIsVisible(false);
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  // Người dùng bấm nút "Cài đặt"
  const handleInstallClick = async () => {
    const isInApp = platformOverride === 'inapp' || detectInAppBrowser();
    if (isInApp) {
      setGuideType('inapp');
      setShowGuideSheet(true);
      return;
    }

    const isIOS = platformOverride === 'ios' || isIOSDevice();
    if (isIOS) {
      setGuideType('ios');
      setShowGuideSheet(true);
      return;
    }

    // Android / Desktop: Gọi prompt cài đặt hệ thống
    try {
      const res = await promptInstall(userId);
      if (res?.outcome === 'accepted') {
        setIsVisible(false);
        if (typeof onInstalled === 'function') {
          onInstalled();
        }
      } else if (res?.outcome === 'manual_guide') {
        // Trình duyệt không cung cấp trước beforeinstallprompt -> mở sheet hướng dẫn cài đặt thủ công
        setGuideType('android');
        setShowGuideSheet(true);
      }
    } catch (err) {
      console.warn('Install prompt error:', err);
      setGuideType('android');
      setShowGuideSheet(true);
    }
  };

  // Người dùng xác nhận "Tôi đã có app rồi" (iOS) -> ẩn 180 ngày
  const handleAlreadyInstalled = () => {
    markAppAsInstalled(userId);
    setShowGuideSheet(false);
    setIsVisible(false);
    toast('Đã ghi nhận! Thẻ cài đặt sẽ được ẩn.', { type: 'info' });
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  // Sao chép liên kết cho trình duyệt In-App (Zalo, FB...)
  const handleCopyLink = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    let success = false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        success = true;
      }
    } catch (e) {
      console.warn('Clipboard writeText failed:', e);
    }

    if (!success && typeof document !== 'undefined') {
      try {
        const input = document.createElement('input');
        input.value = url;
        document.body.appendChild(input);
        input.select();
        success = document.execCommand('copy');
        document.body.removeChild(input);
      } catch {}
    }

    setCopied(true);
    toast('Đã sao chép liên kết!', { type: 'success' });
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <>
      {/* 1. Thẻ nổi ở đáy màn hình (Floating Bottom Card) */}
      {isVisible && (
        <aside
          className="install-app-card-wrapper fixed bottom-4 sm:bottom-6 left-4 right-4 max-w-md mx-auto z-40"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
          role="region"
          aria-label="Cài đặt QuizFast"
        >
          <div
            className="install-app-card relative flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl shadow-2xl border border-white/10"
            style={{
              background: 'rgba(15, 23, 42, 0.94)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.55), 0 0 20px rgba(66, 85, 255, 0.2)',
              borderRadius: 16,
            }}
          >
            {/* App Icon 44x44 hoặc 48x48 */}
            <div className="install-app-icon-wrap flex-shrink-0" style={{ width: 44, height: 44 }}>
              <img
                src="/icon-192.png"
                alt="QuizFast"
                width="44"
                height="44"
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl object-cover shadow-md"
                style={{ width: 44, height: 44, borderRadius: 12, display: 'block' }}
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                  const fallback = e.currentTarget.parentElement?.querySelector('.install-app-icon-fallback');
                  if (fallback) fallback.style.display = 'flex';
                }}
              />
              <div
                className="install-app-icon-fallback w-11 h-11 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center text-white"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: 'linear-gradient(135deg, #4255ff 0%, #7c3aed 100%)',
                  display: 'none',
                }}
              >
                <Sparkles size={22} />
              </div>
            </div>

            {/* Cột thông tin */}
            <div className="install-app-info flex-1 min-w-0 pr-1 text-left">
              <div className="install-app-title font-bold text-white text-sm sm:text-base leading-tight">
                Cài ứng dụng QuizFast
              </div>
              <div className="install-app-desc text-xs text-gray-300 line-clamp-1 mt-0.5" style={{ color: '#cbd5e1' }}>
                Học mượt hơn, hỗ trợ phát âm offline
              </div>
            </div>

            {/* Nút hành động */}
            <div className="install-app-actions flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                className="install-app-btn-primary btn-install-app bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs sm:text-sm px-3.5 py-2 rounded-xl shadow-md transition-all active:scale-95 flex items-center gap-1.5"
                style={{
                  background: 'linear-gradient(135deg, #4255ff 0%, #5b46f6 100%)',
                  color: '#ffffff',
                  fontWeight: 600,
                  border: 'none',
                  borderRadius: 12,
                  minHeight: 42,
                  padding: '10px 14px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  boxShadow: '0 4px 14px rgba(66, 85, 255, 0.4)',
                }}
                onClick={handleInstallClick}
                aria-label="Cài đặt QuizFast ngay"
              >
                <Download size={15} />
                <span>Cài đặt</span>
              </button>
              <button
                type="button"
                className="install-app-btn-close text-gray-400 hover:text-white p-1.5 rounded-lg transition-colors"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  minWidth: 42,
                  minHeight: 42,
                  width: 42,
                  height: 42,
                  padding: 0,
                  borderRadius: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onClick={handleDismiss}
                aria-label="Đóng thông báo cài đặt"
                title="Đóng (ẩn 14 ngày)"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* 2. Bottom Sheet / Modal hướng dẫn (iOS Safari & In-App Webview) */}
      {showGuideSheet && (
        <div
          className="install-app-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10050,
            background: 'rgba(0, 0, 0, 0.65)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}
          onClick={() => setShowGuideSheet(false)}
          role="presentation"
        >
          <div
            className="install-app-sheet animate-sheet-slide-up w-full max-w-lg bg-[#0f172a] border-t border-white/10 rounded-t-3xl p-5 shadow-2xl text-white relative"
            style={{
              width: '100%',
              maxWidth: 520,
              maxHeight: '90dvh',
              overflowY: 'auto',
              background: '#0f172a',
              borderTop: '1px solid rgba(255, 255, 255, 0.15)',
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: '20px 20px',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)',
              boxShadow: '0 -10px 40px rgba(0, 0, 0, 0.6)',
              color: '#ffffff',
              position: 'relative',
            }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={
              guideType === 'inapp'
                ? 'Mở bằng trình duyệt để cài đặt'
                : guideType === 'android'
                ? 'Hướng dẫn cài đặt QuizFast trên Android'
                : 'Hướng dẫn thêm QuizFast vào Màn hình chính'
            }
          >
            {/* Thanh gạt trang trí ở đỉnh sheet */}
            <div
              className="w-12 h-1.5 bg-white/20 rounded-full mx-auto mb-4"
              style={{
                width: 48,
                height: 5,
                backgroundColor: 'rgba(255, 255, 255, 0.25)',
                borderRadius: 9999,
                margin: '0 auto 16px auto',
              }}
            />

            {/* Header Sheet */}
            <div
              className="flex items-center justify-between mb-4"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <img
                  src="/icon-192.png"
                  alt="QuizFast"
                  width="36"
                  height="36"
                  style={{ width: 36, height: 36, borderRadius: 10, display: 'block' }}
                />
                <div>
                  <h3
                    style={{
                      fontSize: 16,
                      fontWeight: 700,
                      color: '#ffffff',
                      margin: 0,
                      lineHeight: 1.3,
                    }}
                  >
                    {guideType === 'inapp' ? 'Mở bằng trình duyệt để cài đặt' : 'Cài đặt QuizFast'}
                  </h3>
                  <p
                    style={{
                      fontSize: 12,
                      color: '#94a3b8',
                      margin: 0,
                      marginTop: 2,
                    }}
                  >
                    {guideType === 'inapp'
                      ? 'Trình duyệt ứng dụng không hỗ trợ PWA'
                      : 'Thêm vào Màn hình chính để học mượt mà'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="install-sheet-close text-gray-400 hover:text-white p-1 rounded-lg"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  minWidth: 42,
                  minHeight: 42,
                  width: 42,
                  height: 42,
                  padding: 0,
                  borderRadius: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                onClick={() => setShowGuideSheet(false)}
                aria-label="Đóng hướng dẫn"
              >
                <X size={20} />
              </button>
            </div>

            {/* Trường hợp A: iOS Safari hoặc Android cần hướng dẫn thủ công */}
            {guideType === 'ios' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
                  {/* Bước 1 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      1
                    </span>
                    <div>
                      Bấm nút <strong>Chia sẻ</strong> (icon <Share size={14} style={{ display: 'inline', verticalAlign: -2, margin: '0 2px', color: '#60a5fa' }} /> <code>⎋</code>) ở thanh công cụ Safari
                    </div>
                  </div>

                  {/* Bước 2 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      2
                    </span>
                    <div>
                      Cuộn xuống và chọn <strong>"Thêm vào Màn hình chính"</strong> (icon <PlusSquare size={14} style={{ display: 'inline', verticalAlign: -2, margin: '0 2px', color: '#60a5fa' }} /> <code>⊞</code>)
                    </div>
                  </div>

                  {/* Bước 3 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      3
                    </span>
                    <div>
                      Bấm <strong>"Thêm"</strong> ở góc trên bên phải để hoàn tất
                    </div>
                  </div>
                </div>

                {/* Các nút hành động cho iOS */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-already-installed"
                    style={{
                      width: '100%',
                      padding: '11px 16px',
                      borderRadius: 12,
                      background: 'rgba(255, 255, 255, 0.1)',
                      color: '#f1f5f9',
                      fontWeight: 600,
                      fontSize: 13,
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      cursor: 'pointer',
                      transition: 'background 0.2s',
                    }}
                    onClick={handleAlreadyInstalled}
                  >
                    Tôi đã có app rồi
                  </button>
                  <button
                    type="button"
                    style={{
                      width: '100%',
                      padding: '8px 16px',
                      background: 'transparent',
                      border: 'none',
                      color: '#94a3b8',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                    onClick={() => setShowGuideSheet(false)}
                  >
                    Để sau
                  </button>
                </div>
              </>
            )}

            {/* Trường hợp B: Android cài thủ công qua menu trình duyệt */}
            {guideType === 'android' && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
                  {/* Bước 1 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      1
                    </span>
                    <div>
                      Bấm vào biểu tượng menu <strong>3 chấm</strong> (<code>⋮</code>) ở góc trên bên phải trình duyệt
                    </div>
                  </div>

                  {/* Bước 2 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      2
                    </span>
                    <div>
                      Chọn <strong>"Cài đặt ứng dụng"</strong> (hoặc <strong>"Thêm vào Màn hình chính"</strong>)
                    </div>
                  </div>

                  {/* Bước 3 */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      fontSize: 13,
                      color: '#e2e8f0',
                      lineHeight: 1.45,
                    }}
                  >
                    <span
                      style={{
                        flexShrink: 0,
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: '#4255ff',
                        color: '#ffffff',
                        fontSize: 12,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      3
                    </span>
                    <div>
                      Bấm <strong>"Cài đặt"</strong> trong hộp thoại xác nhận để hoàn tất
                    </div>
                  </div>
                </div>

                {/* Các nút hành động cho Android */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-already-installed"
                    style={{
                      width: '100%',
                      padding: '11px 16px',
                      borderRadius: 12,
                      background: 'rgba(255, 255, 255, 0.1)',
                      color: '#f1f5f9',
                      fontWeight: 600,
                      fontSize: 13,
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      cursor: 'pointer',
                      transition: 'background 0.2s',
                    }}
                    onClick={handleAlreadyInstalled}
                  >
                    Tôi đã có app rồi
                  </button>
                  <button
                    type="button"
                    style={{
                      width: '100%',
                      padding: '8px 16px',
                      background: 'transparent',
                      border: 'none',
                      color: '#94a3b8',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                    onClick={() => setShowGuideSheet(false)}
                  >
                    Để sau
                  </button>
                </div>
              </>
            )}

            {/* Trường hợp C: Trình duyệt In-App (Zalo / Facebook / TikTok / Messenger) */}
            {guideType === 'inapp' && (
              <>
                <div style={{ marginBottom: 20 }}>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'rgba(245, 158, 11, 0.12)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      color: '#fbbf24',
                      fontSize: 13,
                      lineHeight: 1.5,
                      marginBottom: 14,
                    }}
                  >
                    ⚠️ Trình duyệt trong ứng dụng không hỗ trợ cài đặt app. Vui lòng mở bằng Safari (iOS) hoặc Chrome (Android) để cài đặt.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13, color: '#e2e8f0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: 'rgba(255, 255, 255, 0.15)',
                          color: '#ffffff',
                          fontWeight: 700,
                          fontSize: 11,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        1
                      </span>
                      <span>Bấm biểu tượng <strong>menu 3 chấm (⋮ hoặc •••)</strong> ở góc trên màn hình</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: 'rgba(255, 255, 255, 0.15)',
                          color: '#ffffff',
                          fontWeight: 700,
                          fontSize: 11,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        2
                      </span>
                      <span>Chọn <strong>"Mở bằng trình duyệt"</strong> (Safari hoặc Chrome)</span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-copy-link"
                    style={{
                      width: '100%',
                      padding: '11px 16px',
                      borderRadius: 12,
                      background: 'linear-gradient(135deg, #4255ff 0%, #5b46f6 100%)',
                      color: '#ffffff',
                      fontWeight: 600,
                      fontSize: 13,
                      border: 'none',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      boxShadow: '0 4px 14px rgba(66, 85, 255, 0.4)',
                    }}
                    onClick={handleCopyLink}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    <span>{copied ? 'Đã sao chép liên kết!' : 'Sao chép liên kết'}</span>
                  </button>
                  <button
                    type="button"
                    style={{
                      width: '100%',
                      padding: '8px 16px',
                      background: 'transparent',
                      border: 'none',
                      color: '#94a3b8',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                    onClick={() => setShowGuideSheet(false)}
                  >
                    Đóng
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
