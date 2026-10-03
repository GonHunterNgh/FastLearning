import React, { useState } from 'react';
import {
  X,
  Flame,
  Rocket,
  Bell,
  CheckCircle2,
  BookOpen,
  Sparkles,
} from 'lucide-react';
import {
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
} from '../services/notificationService';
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
  streakData = { currentStreak: 0, bestStreak: 0 },
  totalSetsCount = 0,
  onStartSetDue,
}) {
  const [notificationState, setNotificationState] = useState(() => getNotificationPermission());
  const [isRequestingNotif, setIsRequestingNotif] = useState(false);

  useModalGuards(isOpen, onClose);

  if (!isOpen) return null;

  const handleEnableNotification = async () => {
    setIsRequestingNotif(true);
    const granted = await requestNotificationPermission();
    setNotificationState(granted ? 'granted' : 'denied');
    setIsRequestingNotif(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1300 }}>
      <div
        className="modal-dialog daily-greeting-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 540,
          background: 'linear-gradient(180deg, #13123b 0%, #0a092d 100%)',
          border: '1px solid rgba(114, 130, 255, 0.25)',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6), 0 0 40px rgba(66, 85, 255, 0.2)',
          textAlign: 'center',
          overflow: 'hidden',
        }}
      >
        {/* Glow Header Accent */}
        <div
          style={{
            height: 4,
            background: 'linear-gradient(90deg, #ff725b, #ffcd1f, #4255ff, #a855f7)',
            width: '100%',
          }}
        />

        <div style={{ padding: '24px 22px 20px' }}>
          {/* Close button */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -10, marginRight: -10 }}>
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

          {/* Hero Mascot / Badge */}
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, rgba(255, 114, 91, 0.2), rgba(255, 205, 31, 0.2))',
              border: '2px solid rgba(255, 114, 91, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 12px',
              boxShadow: '0 8px 24px rgba(255, 114, 91, 0.25)',
            }}
          >
            <Flame size={32} color="#ff725b" />
          </div>

          {/* Title & Greeting */}
          <div style={{ fontSize: 12, fontWeight: 700, color: '#ffcd1f', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 }}>
            {getTimeGreeting()}
          </div>
          <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 8px 0', letterSpacing: '-0.5px' }}>
            Mục tiêu học tập hôm nay
          </h2>

          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px 0', lineHeight: 1.5 }}>
            {dueSets.length > 0 ? (
              <>
                Hôm nay bạn có{' '}
                <strong style={{ color: '#ff725b' }}>{dueSets.length} học phần</strong> ({totalDueCount} từ vựng cần ôn tập để nhớ lâu hơn) trên toàn bộ {totalSetsCount} học phần.
              </>
            ) : (
              <>Tuyệt vời! Bạn đã hoàn thành toàn bộ từ vựng đến hạn hôm nay.</>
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
                Học phần tới hạn
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#ff725b', marginTop: 2 }}>
                {dueSets.length} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>bộ ({totalDueCount} từ)</span>
              </div>
            </div>

            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600 }}>
                Chuỗi Streak
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: '#ffcd1f', marginTop: 2 }}>
                🔥 {streakData.currentStreak || 0} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>ngày</span>
              </div>
            </div>
          </div>

          {/* Featured Top Set Card */}
          {topDueSet && (
            <div className="daily-featured-set-box">
              <div className="daily-featured-set-header">
                <span className="daily-featured-tag">⚡ BỘ TỪ ƯU TIÊN HỌC NGAY</span>
                {topDueSet.oldestOverdueDays > 0 ? (
                  <span className="daily-overdue-tag">Quá hạn {topDueSet.oldestOverdueDays} ngày</span>
                ) : (
                  <span className="daily-ontime-tag">Đến hạn hôm nay</span>
                )}
              </div>
              <h3 className="daily-featured-title">{topDueSet.title}</h3>
              <div className="daily-featured-meta">
                <span className="daily-featured-badge">{topDueSet.dueCount} từ vựng cần ôn</span>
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
                <span>Bắt đầu ôn ngay: {topDueSet.title} ({topDueSet.dueCount} từ)</span>
              </button>
            </div>
          )}

          {/* List of other due sets */}
          {dueSets.length > 1 && (
            <div className="daily-other-sets-container">
              <div className="daily-other-sets-title">
                Hoặc chọn học các bộ khác tới hạn ({dueSets.length - 1} bộ):
              </div>
              <div className="daily-other-sets-list">
                {dueSets.slice(1).map((s) => (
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
                        {s.oldestOverdueDays > 0 ? `Quá hạn ${s.oldestOverdueDays} ngày` : 'Đến hạn'}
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

          {/* Web Notification prompt */}
          {isNotificationSupported() && notificationState !== 'granted' && (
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
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  padding: 0,
                  fontSize: 12,
                }}
              >
                {isRequestingNotif ? 'Đang cấp quyền...' : 'Bật thông báo'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
