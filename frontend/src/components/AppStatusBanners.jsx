import React from 'react';
import { Clock, Sparkles, Rocket, RefreshCw, X } from 'lucide-react';

export default function AppStatusBanners({
  simulatedDate,
  onClearSimulatedDate,
  currentUser,
  pendingUser,
  isPendingBannerDismissed,
  isCheckingApproval,
  onCheckPendingApproval,
  onDismissPendingBanner,
  isGuestBannerDismissed,
  activeMode,
  onDismissGuestBanner,
}) {
  return (
    <>
      {simulatedDate && (
        <div className="simulated-date-banner">
          <Clock size={15} color="#f59e0b" />
          <span>
            Đang thử nghiệm giả lập ngày: <strong>{simulatedDate}</strong>. Lịch học của ngày này đang được áp dụng.
          </span>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={onClearSimulatedDate}
            style={{ marginLeft: 'auto', fontSize: 11, padding: '2px 8px', color: '#f59e0b', borderColor: '#f59e0b' }}
          >
            ✕ Trở về thực tế
          </button>
        </div>
      )}

      {!currentUser && pendingUser && !isPendingBannerDismissed && (
        <div className="pending-approval-banner">
          <div className="pending-banner-inner">
            <div className="pending-banner-icon-box">
              <Sparkles size={20} className="pending-sparkle-icon" />
            </div>
            <div className="pending-banner-text-box">
              <div className="pending-banner-title">
                <span>Tài khoản <strong>{pendingUser.full_name || pendingUser.username}</strong> đang chờ duyệt</span>
                <span className="pending-status-pill">Chờ duyệt</span>
              </div>
              <p className="pending-banner-desc">
                Bạn vẫn có thể học thử các bộ từ có sẵn trong lúc chờ mở khóa tạo bộ từ.
              </p>
            </div>
            <div className="pending-banner-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => onCheckPendingApproval(false)}
                disabled={isCheckingApproval}
                title="Kiểm tra xem tài khoản đã được duyệt chưa"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <RefreshCw size={14} className={isCheckingApproval ? 'spin-icon' : ''} />
                <span>{isCheckingApproval ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</span>
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost pending-dismiss-btn"
                onClick={onDismissPendingBanner}
                title="Đóng thông báo"
                aria-label="Đóng thông báo"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </div>
      )}

      {!currentUser && !pendingUser && !isGuestBannerDismissed && !['learn', 'due', 'match', 'spelling', 'quiz'].includes(activeMode) && (
        <div className="guest-welcome-banner">
          <div className="guest-banner-inner">
            <div className="guest-banner-icon-box">
              <Rocket size={18} className="guest-rocket-icon" />
            </div>
            <div className="guest-banner-text-box">
              <p className="guest-banner-desc" style={{ margin: 0 }}>
                Đang học thử — tiến độ chỉ lưu trên trình duyệt này.
              </p>
            </div>
            <div className="guest-banner-actions" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => { window.location.href = '/?auth=login'; }}
              >
                Đăng nhập
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost guest-dismiss-btn"
                onClick={onDismissGuestBanner}
                title="Đóng thông báo"
                aria-label="Đóng thông báo"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
