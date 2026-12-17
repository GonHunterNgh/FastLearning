import React, { useState } from 'react';
import {
  X,
  Rocket,
  Bell,
  CheckCircle2,
  BookOpen,
  Sparkles,
  Zap,
  Flame,
  Shield,
} from 'lucide-react';
import {
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
} from '../services/notificationService';
import { isMobileDevice, requestAndSubscribePush } from '../services/pushNotification';
import { useModalGuards } from '../hooks/useModalGuards';

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng! ☀️';
  if (hour < 18) return 'Chào buổi chiều! 🌤️';
  return 'Chào buổi tối! 🌙';
}

export default function DailyDueGreetingModal({
  isOpen,
  onClose,
  dueSets = [],
  topDueSet = null,
  totalDueCount = 0,
  dailyNewLimit = 20,
  introducedToday = 0,
  streakData = { currentStreak: 0, bestStreak: 0 },
  totalSetsCount = 0,
  onStartSetDue,
  onStartGlobalDue,
  onStartMicroSprint,
  onStartWeakWords,
  weakCardsCount = 0,
}) {
  const [notificationState, setNotificationState] = useState(() => getNotificationPermission());
  const [isRequestingNotif, setIsRequestingNotif] = useState(false);
  const [showAllOtherSets, setShowAllOtherSets] = useState(false);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  const otherDueSets = dueSets.slice(1);
  const visibleOtherSets = showAllOtherSets ? otherDueSets : otherDueSets.slice(0, 3);

  // Số từ đã được App lọc sẵn theo hạn mức từ mới của tài khoản, nên hiển thị đúng thực tế.
  const totalReviewDueCount = dueSets.reduce((sum, s) => sum + (s.reviewDueCount || 0), 0);
  const totalNewDueCount = dueSets.reduce((sum, s) => sum + (s.newCount || 0), 0);
  const quotaRemaining = Math.max(0, (Number(dailyNewLimit) || 0) - (Number(introducedToday) || 0));

  const dueBreakdownLabel = [
    totalReviewDueCount > 0 ? `${totalReviewDueCount} từ cần ôn` : null,
    totalNewDueCount > 0 ? `${totalNewDueCount} từ mới` : null,
  ].filter(Boolean).join(' • ') || `${totalDueCount} từ`;

  const globalDueCtaLabel = totalReviewDueCount > 0 && totalNewDueCount > 0
    ? `Học hôm nay: ${totalReviewDueCount} từ cần ôn • ${totalNewDueCount} từ mới`
    : totalReviewDueCount > 0
      ? `Ôn tập hôm nay (${totalReviewDueCount} từ cần ôn)`
      : totalNewDueCount > 0
        ? `Học từ mới hôm nay (${totalNewDueCount} từ mới)`
        : `Bắt đầu học hôm nay (${totalDueCount} từ)`;

  const handleEnableNotification = async () => {
    setIsRequestingNotif(true);
    try {
      await requestAndSubscribePush();
      setNotificationState('granted');
    } catch {
      const granted = await requestNotificationPermission();
      setNotificationState(granted ? 'granted' : 'denied');
    } finally {
      setIsRequestingNotif(false);
    }
  };

  const showMicroSprint = Boolean(onStartMicroSprint && totalDueCount >= 5);
  const microSprintCount = Math.min(10, totalDueCount || 10);
  const showWeakWords = Boolean(onStartWeakWords && weakCardsCount > 0);
  const freezesAvailable = Number(streakData?.freezesAvailable) || 0;
  const freezeUsedToday = Boolean(streakData?.freezeUsedToday);

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1300 }}>
      <div
        className="modal-dialog daily-greeting-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-greeting-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 520,
          width: '94%',
          maxHeight: 'min(88dvh, 660px)',
          display: 'flex',
          flexDirection: 'column',
          textAlign: 'center',
          overflow: 'hidden',
          borderRadius: 20,
        }}
      >
        <div style={{ padding: '16px 18px 18px', overflowY: 'auto', WebkitOverflowScrolling: 'touch', flex: 1 }}>
          {/* Close button */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -4, marginRight: -4, marginBottom: 4 }}>
            <button
              className="btn btn-icon btn-ghost"
              onClick={onClose}
              title="Đóng (Esc)"
              aria-label="Đóng"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X size={18} />
            </button>
          </div>

          {/* Title & Greeting */}
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-star)', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
            {getTimeGreeting()}
          </div>
          <h2 id="daily-greeting-title" style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 6px 0', letterSpacing: '-0.5px' }}>
            Mục tiêu học tập hôm nay
          </h2>

          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px 0', lineHeight: 1.5 }}>
            {dueSets.length > 0 ? (
              <>
                Hôm nay bạn có{' '}
                <strong>{dueSets.length} học phần</strong> ({dueBreakdownLabel}). Học từng chút một là được — từ mới sẽ chia dần vào các ngày sau.
                {Number(dailyNewLimit) > 0 && (
                  <> Hạn mức từ mới còn <strong>{quotaRemaining}/{dailyNewLimit}</strong>.</>
                )}
              </>
            ) : (
              <>Hôm nay không còn từ cần ôn và chưa có từ mới nào được phân bổ trong hạn mức. Bạn vẫn có thể mở bất kỳ học phần nào để học tự do.</>
            )}
          </p>

          {/* Stats Bar (Due Sets Count + Streak) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 12,
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-md)',
              padding: '10px 14px',
              marginBottom: 18,
            }}
          >
            <div style={{ textAlign: 'center', borderRight: '1px solid var(--border-color)' }}>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                Học phần hôm nay
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', marginTop: 2 }}>
                {dueSets.length} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>bộ sẵn sàng</span>
              </div>
            </div>

            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                Chuỗi Streak
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--accent-star)', marginTop: 2 }}>
                {(streakData.currentStreak || 0) > 0 ? (<>🔥 {streakData.currentStreak} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>ngày</span></>) : (<span style={{ fontSize: 13, fontWeight: 700 }}>Bắt đầu hôm nay 🌱</span>)}
              </div>
              {(freezesAvailable > 0 || freezeUsedToday) && (
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Shield size={11} color="#38bdf8" />
                  <span>{freezeUsedToday ? 'Đã bảo vệ streak hôm nay' : `${freezesAvailable} khiên bảo vệ`}</span>
                </div>
              )}
            </div>
          </div>

          {/* Quick-Start Smart Actions: 2-Min Micro-Sprint & Weak Words */}
          {(showMicroSprint || showWeakWords) && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 8,
                marginBottom: 14,
              }}
            >
              {showMicroSprint && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{
                    flex: '1 1 200px',
                    minHeight: 44,
                    padding: '10px 14px',
                    fontSize: 13,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                    borderColor: 'var(--accent-blue)',
                    color: 'var(--text-primary)',
                  }}
                  onClick={() => {
                    onClose();
                    onStartMicroSprint();
                  }}
                >
                  <Zap size={15} color="var(--accent-star)" />
                  <span>⚡ Ôn nhanh 2 phút ({microSprintCount} từ)</span>
                </button>
              )}

              {showWeakWords && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{
                    flex: '1 1 200px',
                    minHeight: 44,
                    padding: '10px 14px',
                    fontSize: 13,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                    color: 'var(--text-primary)',
                  }}
                  onClick={() => {
                    onClose();
                    onStartWeakWords();
                  }}
                >
                  <Flame size={15} color="#f59e0b" />
                  <span>🔥 Ôn từ hay quên ({weakCardsCount})</span>
                </button>
              )}
            </div>
          )}

          {/* Global Due Deck CTA when multiple sets have due cards */}
          {dueSets.length > 1 && onStartGlobalDue && (
            <div style={{ marginBottom: 14 }}>
              <button
                type="button"
                className="btn btn-primary daily-featured-btn"
                style={{
                  width: '100%',
                  
                  padding: '13px 16px',
                  fontSize: 14,
                  fontWeight: 700,
                }}
                onClick={() => {
                  onClose();
                  onStartGlobalDue();
                }}
              >
                <span>{globalDueCtaLabel}</span>
              </button>
            </div>
          )}

          {/* Featured Top Set Card */}
          {topDueSet && (
            <div className="daily-featured-set-box">
              <div className="daily-featured-set-header">
                <span className="daily-featured-tag">BỘ TỪ ƯU TIÊN HỌC NGAY</span>
                {topDueSet.oldestOverdueDays > 0 ? (
                  <span className="daily-overdue-tag">Đang chờ ôn</span>
                ) : (
                  <span className="daily-ontime-tag">Đến hạn hôm nay</span>
                )}
              </div>
              <h3 className="daily-featured-title">{topDueSet.title}</h3>
              <div className="daily-featured-meta">
                <span className="daily-featured-badge">
                  {topDueSet.reviewDueCount > 0
                    ? `${topDueSet.reviewDueCount} từ cần ôn${topDueSet.newCount > 0 ? ` • ${topDueSet.newCount} từ mới` : ''}`
                    : `${topDueSet.newCount || topDueSet.dueCount} từ mới cần học`}
                </span>
                <span className="daily-featured-total">Tổng bộ: {topDueSet.totalCards} từ</span>
              </div>

              <button
                type="button"
                className="btn btn-primary daily-featured-btn"
                onClick={() => {
                  onClose();
                  if (onStartSetDue) onStartSetDue(topDueSet.id);
                }}
              >
                <Rocket size={17} />
                <span>Bắt đầu học ngay ({topDueSet.dueCount} từ)</span>
              </button>
            </div>
          )}

          {/* List of other due sets */}
          {otherDueSets.length > 0 && (
            <div className="daily-other-sets-container">
              <div className="daily-other-sets-title">
                Hoặc chọn học các bộ khác tới hạn ({otherDueSets.length} bộ):
              </div>
              <div className={`daily-other-sets-list${showAllOtherSets ? ' daily-other-sets-list--expanded' : ''}`}>
                {visibleOtherSets.map((s) => (
                  <div
                    key={s.id}
                    className="daily-other-set-item"
                    onClick={() => {
                      onClose();
                      if (onStartSetDue) onStartSetDue(s.id);
                    }}
                    title={`Học ngay ${s.title}`}
                  >
                    <div style={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
                      <div className="daily-other-set-name">{s.title}</div>
                      <div className="daily-other-set-meta">
                        {s.oldestOverdueDays > 0 ? 'Đang chờ ôn' : 'Đến hạn hôm nay'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="daily-other-set-badge">{s.dueCount} từ</span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '4px 8px', fontSize: 11 }}
                      >
                        Học
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {otherDueSets.length > 3 && (
                <button
                  type="button"
                  className="btn btn-ghost daily-other-sets-toggle"
                  onClick={() => setShowAllOtherSets((prev) => !prev)}
                  style={{
                    width: '100%',
                    marginTop: 8,
                    padding: '8px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    minHeight: 40,
                  }}
                >
                  {showAllOtherSets ? 'Thu gọn danh sách' : `Xem thêm ${otherDueSets.length - 3} bộ khác`}
                </button>
              )}
            </div>
          )}

          {dueSets.length === 0 && (
            <div style={{ margin: '14px 0' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onClose}
                style={{ width: '100%', padding: '12px', fontSize: 14, fontWeight: 700 }}
              >
                <Sparkles size={16} />
                <span>Duyệt học các bộ từ</span>
              </button>
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              style={{
                width: '100%',
                padding: '8px',
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              Để sau, tôi muốn tự chọn học phần
            </button>
          </div>

          {/* Web Notification prompt — chỉ mobile mới nhắc được mỗi ngày
             (desktop: nút này chỉ xin quyền Notification cục bộ, không có
             lịch nhắc nào chạy nền nên ẩn đi cho đỡ rối). */}
          {isNotificationSupported() && isMobileDevice() && notificationState !== 'granted' && (
            <div
              style={{
                marginTop: 18,
                paddingTop: 14,
                borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <Bell size={13} color="#7282ff" />
              <span>Nhận thông báo nhắc học mỗi ngày:</span>
              <button
                type="button"
                onClick={handleEnableNotification}
                disabled={isRequestingNotif}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#7282ff',
                  fontWeight: 700,
                  cursor: 'pointer',
                  padding: 0,
                  textDecoration: 'underline',
                  fontSize: 12,
                }}
              >
                {isRequestingNotif ? 'Đang bật...' : 'Bật thông báo'}
              </button>
            </div>
          )}

          {isNotificationSupported() && isMobileDevice() && notificationState === 'granted' && (
            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid rgba(255, 255, 255, 0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                fontSize: 11,
                color: '#23c289',
              }}
            >
              <CheckCircle2 size={13} />
              <span>Đã bật thông báo nhắc học tập trên trình duyệt</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
