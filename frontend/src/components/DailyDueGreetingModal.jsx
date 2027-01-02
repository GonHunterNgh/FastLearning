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
  const [showOtherSetsPicker, setShowOtherSetsPicker] = useState(false);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  // Số từ đã được App lọc sẵn theo hạn mức từ mới của tài khoản, nên hiển thị đúng thực tế.
  const totalReviewDueCount = dueSets.reduce((sum, s) => sum + (s.reviewDueCount || 0), 0);
  const totalNewDueCount = dueSets.reduce((sum, s) => sum + (s.newCount || 0), 0);
  const effectiveDueTotal = totalReviewDueCount + totalNewDueCount;
  const hasDueWork = dueSets.length > 0 && (effectiveDueTotal > 0 || totalDueCount > 0);
  const quotaRemaining = Math.max(0, (Number(dailyNewLimit) || 0) - (Number(introducedToday) || 0));

  const dueBreakdownLabel = [
    totalReviewDueCount > 0 ? `${totalReviewDueCount} cần ôn` : null,
    totalNewDueCount > 0 ? `${totalNewDueCount} từ mới` : null,
  ].filter(Boolean).join(' · ') || `${totalDueCount} từ`;

  const globalDueCtaLabel = totalReviewDueCount > 0 && totalNewDueCount > 0
    ? `Học hôm nay · ${totalReviewDueCount} cần ôn, ${totalNewDueCount} từ mới`
    : totalReviewDueCount > 0
      ? `Ôn hôm nay · ${totalReviewDueCount} từ`
      : totalNewDueCount > 0
        ? `Học từ mới · ${totalNewDueCount} từ`
        : `Học hôm nay · ${totalDueCount} từ`;

  const handlePrimaryStudy = () => {
    onClose();
    if (dueSets.length > 1 && onStartGlobalDue) {
      onStartGlobalDue();
    } else if (topDueSet && onStartSetDue) {
      onStartSetDue(topDueSet.id);
    } else if (onStartGlobalDue) {
      onStartGlobalDue();
    }
  };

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
          <h2 id="daily-greeting-title" style={{ fontSize: 20, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 8px 0', letterSpacing: '-0.4px' }}>
            {hasDueWork ? 'Mục tiêu hôm nay' : 'Hôm nay đã xong'}
          </h2>

          {/* Compact 1-line summary (keeps Streak + separated counts) */}
          <div
            style={{
              display: 'inline-flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px 10px',
              padding: '8px 14px',
              marginBottom: 18,
              borderRadius: 999,
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              fontSize: 13,
              color: 'var(--text-secondary)',
            }}
          >
            {hasDueWork ? (
              <>
                <strong style={{ color: 'var(--text-primary)' }}>{dueBreakdownLabel}</strong>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700, color: 'var(--text-primary)' }}>
              <Flame size={14} color="#ff725b" aria-hidden="true" />
              {(streakData.currentStreak || 0) > 0
                ? `Streak ${streakData.currentStreak} ngày`
                : 'Bắt đầu Streak hôm nay'}
            </span>
            {hasDueWork && Number(dailyNewLimit) > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>Còn {quotaRemaining}/{dailyNewLimit} từ mới</span>
              </>
            )}
            {(freezesAvailable > 0 || freezeUsedToday) && (
              <>
                <span aria-hidden="true">·</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <Shield size={12} color="#38bdf8" aria-hidden="true" />
                  {freezeUsedToday ? 'Đã bảo vệ Streak' : `${freezesAvailable} khiên`}
                </span>
              </>
            )}
          </div>

          {hasDueWork ? (
            <>
              {/* Single Primary CTA */}
              <div style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className="btn btn-primary daily-featured-btn"
                  style={{
                    width: '100%',
                    padding: '13px 16px',
                    fontSize: 14,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                  onClick={handlePrimaryStudy}
                >
                  <Rocket size={16} aria-hidden="true" />
                  <span>{globalDueCtaLabel}</span>
                </button>
              </div>

              {/* Secondary Quick Actions (max 2 concise buttons) */}
              {(showMicroSprint || showWeakWords) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  {showMicroSprint && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{
                        flex: '1 1 180px',
                        minHeight: 42,
                        padding: '9px 12px',
                        fontSize: 13,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        whiteSpace: 'nowrap',
                      }}
                      onClick={() => {
                        onClose();
                        onStartMicroSprint();
                      }}
                    >
                      <Zap size={14} color="var(--accent-star)" aria-hidden="true" />
                      <span>Ôn nhanh · {microSprintCount} từ</span>
                    </button>
                  )}

                  {showWeakWords && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{
                        flex: '1 1 180px',
                        minHeight: 42,
                        padding: '9px 12px',
                        fontSize: 13,
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        whiteSpace: 'nowrap',
                      }}
                      onClick={() => {
                        onClose();
                        onStartWeakWords();
                      }}
                    >
                      <Flame size={14} color="#f59e0b" aria-hidden="true" />
                      <span>Từ hay quên ({weakCardsCount})</span>
                    </button>
                  )}
                </div>
              )}

              {/* Collapsible Set Picker (height-bounded with isolated scroll for mobile safety) */}
              {dueSets.length > 0 && (
                <div className="daily-other-sets-container" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    aria-expanded={showOtherSetsPicker}
                    onClick={() => setShowOtherSetsPicker((prev) => !prev)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                      minHeight: 40,
                    }}
                  >
                    {showOtherSetsPicker
                      ? 'Ẩn danh sách bộ từ ▲'
                      : `Chọn bộ từ cụ thể (${dueSets.length} bộ) ▾`}
                  </button>

                  {showOtherSetsPicker && (
                    <div
                      className="daily-other-sets-list"
                      style={{
                        maxHeight: 200,
                        overflowY: 'auto',
                        overscrollBehavior: 'contain',
                        marginTop: 6,
                        paddingRight: 2,
                      }}
                    >
                      {dueSets.map((s) => (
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
                              {s.reviewDueCount > 0
                                ? `${s.reviewDueCount} cần ôn${s.newCount > 0 ? ` · ${s.newCount} từ mới` : ''}`
                                : `${s.newCount || s.dueCount} từ mới`}
                            </div>
                          </div>
                          <span className="daily-other-set-badge">{s.dueCount} từ</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div style={{ margin: '8px 0 12px' }}>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 14px', lineHeight: 1.5 }}>
                Không còn từ cần ôn hôm nay. Bạn có thể mở bất kỳ bộ từ nào để học tự do.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onClose}
                style={{ width: '100%', padding: '12px', fontSize: 14, fontWeight: 700 }}
              >
                <BookOpen size={16} aria-hidden="true" />
                <span>Xem kho từ</span>
              </button>
            </div>
          )}

          {hasDueWork && (
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={onClose}
                style={{
                  width: '100%',
                  padding: '8px',
                  fontSize: 12.5,
                  color: 'var(--text-secondary)',
                }}
              >
                Để sau
              </button>
            </div>
          )}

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
