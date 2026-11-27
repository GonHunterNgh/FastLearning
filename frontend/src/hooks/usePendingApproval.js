import { useState, useEffect, useCallback } from 'react';
import { checkApprovalStatus } from '../services/auth.js';
import { toast } from '../services/toast.js';

export function usePendingApproval({ currentUser, currentUserRef }) {
  // Pending user state (for users registered but waiting for admin approval)
  const [pendingUser, setPendingUser] = useState(() => {
    try {
      const raw = sessionStorage.getItem('quizfast_pending_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const [isPendingBannerDismissed, setIsPendingBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('quizfast_pending_banner_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const [isGuestBannerDismissed, setIsGuestBannerDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('quizfast_guest_banner_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const handleRegisterPending = (pendingData) => {
    setPendingUser(pendingData);
    setIsPendingBannerDismissed(false);
    try {
      sessionStorage.removeItem('quizfast_pending_banner_dismissed');
    } catch {}
  };

  const [isCheckingApproval, setIsCheckingApproval] = useState(false);

  const handleCheckPendingApproval = useCallback(async (silent = false) => {
    if (!pendingUser?.username || currentUserRef.current) return;
    if (!silent) setIsCheckingApproval(true);
    try {
      const status = await checkApprovalStatus(pendingUser.username);
      if (status && status.is_approved) {
        sessionStorage.removeItem('quizfast_pending_user');
        sessionStorage.removeItem('quizfast_pending_banner_dismissed');
        const approvedUsername = pendingUser.username;
        setPendingUser(null);
        toast(`🎉 Tài khoản @${approvedUsername} đã được duyệt! Vui lòng đăng nhập để bắt đầu.`, {
          type: 'success',
          key: 'approved-ready',
        });
        window.location.href = `/?auth=login&username=${encodeURIComponent(approvedUsername)}`;
      } else if (!silent) {
        toast('Tài khoản của bạn vẫn đang chờ Quản trị viên phê duyệt.', {
          type: 'info',
          key: 'approval-pending',
        });
      }
    } catch {
      if (!silent) {
        toast('Không thể kiểm tra trạng thái duyệt lúc này. Vui lòng thử lại sau.', {
          type: 'error',
          key: 'approval-err',
        });
      }
    } finally {
      if (!silent) setIsCheckingApproval(false);
    }
  }, [pendingUser, currentUserRef]);

  // Tự động kiểm tra nhẹ khi học viên quay lại tab
  useEffect(() => {
    if (!pendingUser?.username || currentUser) return;
    const onFocus = () => {
      handleCheckPendingApproval(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [pendingUser?.username, currentUser, handleCheckPendingApproval]);

  const handleDismissPendingBanner = () => {
    setIsPendingBannerDismissed(true);
    try {
      sessionStorage.setItem('quizfast_pending_banner_dismissed', 'true');
    } catch {}
  };

  const handleDismissGuestBanner = () => {
    setIsGuestBannerDismissed(true);
    try {
      sessionStorage.setItem('quizfast_guest_banner_dismissed', 'true');
    } catch {}
  };

  return {
    pendingUser,
    setPendingUser,
    isPendingBannerDismissed,
    setIsPendingBannerDismissed,
    isGuestBannerDismissed,
    setIsGuestBannerDismissed,
    isCheckingApproval,
    handleRegisterPending,
    handleCheckPendingApproval,
    handleDismissPendingBanner,
    handleDismissGuestBanner,
  };
}
