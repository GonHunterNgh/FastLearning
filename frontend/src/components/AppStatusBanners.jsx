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
              <Sparkles size={22} className="pending-sparkle-icon" />
            </div>
            <div className="pending-banner-text-box">
              <div className="pending-banner-title">
                <span>🎉 Chào mừng <strong>{pendingUser.full_name || pendingUser.username}</strong>! Tài khoản đang chờ Quản trị viên kích hoạt</span>
                <span className="pending-status-pill">Chờ duyệt</span>
              </div>
              <p className="pending-banner-desc">
                Để bảo vệ chất lượng dữ liệu, quyền tạo bộ từ &amp; AI sẽ tự động mở khóa sau khi Admin duyệt. Trong lúc chờ, bạn có thể <strong>học và luyện tập tự do toàn bộ các bộ từ mẫu bên dưới</strong> với âm thanh chuẩn native!
              </p>
            </div>
            <div className="pending-banner-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => onCheckPendingApproval(false)}
                disabled={isCheckingApproval}
                title="Kiểm tra xem giáo viên đã duyệt tài khoản của bạn chưa"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <RefreshCw size={14} className={isCheckingApproval ? 'spin-icon' : ''} />
                <span>{isCheckingApproval ? 'Đang kiểm tra...' : '🔄 Kiểm tra trạng thái duyệt'}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary pending-action-explore-btn"
                onClick={() => {
                  const el = document.querySelector('.flashcard-section') || document.querySelector('.mode-navigation');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                Học thử ngay →
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost pending-dismiss-btn"
                onClick={onDismissPendingBanner}
                title="Đóng thông báo"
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
              <Rocket size={20} className="guest-rocket-icon" />
            </div>
            <div className="guest-banner-text-box">
              <div className="guest-banner-title">
                <span>Chế độ Trải nghiệm Khách</span>
                <span className="guest-free-pill">Miễn phí 100%</span>
              </div>
              <p className="guest-banner-desc">
                Bạn đang trải nghiệm các bộ từ vựng mẫu với âm thanh chuẩn native và mini-game.
              </p>
            </div>
            <div className="guest-banner-actions">
              <button
                type="button"
                className="btn btn-icon btn-ghost guest-dismiss-btn"
                onClick={onDismissGuestBanner}
                title="Đóng thông báo"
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
