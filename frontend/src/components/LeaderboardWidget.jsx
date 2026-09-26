import React, { useState, useEffect } from 'react';
import {
  Trophy,
  Flame,
  X,
  Medal,
  ChevronRight,
  Sparkles,
  Users,
  RefreshCw,
} from 'lucide-react';

export default function LeaderboardWidget({
  currentUser,
  streakData = { currentStreak: 0 },
  isOpenMobile,
  onCloseMobile,
}) {
  const [leaderboard, setLeaderboard] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);

  const fetchLeaderboard = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/leaderboard');
      if (res.ok) {
        const data = await res.json();
        if (data.leaderboard && data.leaderboard.length > 0) {
          setLeaderboard(data.leaderboard);
          return;
        }
      }
    } catch (err) {
      console.warn('Could not fetch server leaderboard, using fallback local list:', err);
    } finally {
      setIsLoading(false);
    }

    // Fallback seed learners if backend empty or offline
    const myStreak = streakData.currentStreak || 1;
    const fallback = [
      { id: 'u1', username: 'minh_ielts', full_name: 'Minh Hoàng', streak: 18, totalCards: 420, masteredCards: 310, xp: 4850, rank: 1 },
      { id: 'u2', username: 'lan_anh', full_name: 'Lan Anh (TOEIC 900)', streak: 14, totalCards: 380, masteredCards: 260, xp: 4100, rank: 2 },
      { id: 'u3', username: 'tuan_kiet', full_name: 'Tuấn Kiệt', streak: 11, totalCards: 310, masteredCards: 195, xp: 3200, rank: 3 },
      {
        id: currentUser?.id || 'current',
        username: currentUser?.username || 'Bạn',
        full_name: currentUser?.full_name || 'Học viên (Bạn)',
        streak: myStreak,
        totalCards: 150,
        masteredCards: 90,
        xp: myStreak * 50 + 900,
        rank: 4,
        isMe: true,
      },
      { id: 'u4', username: 'thao_tran', full_name: 'Thảo Trần', streak: 7, totalCards: 240, masteredCards: 140, xp: 2600, rank: 5 },
      { id: 'u5', username: 'duc_anh', full_name: 'Đức Anh', streak: 5, totalCards: 180, masteredCards: 110, xp: 2150, rank: 6 },
    ];
    setLeaderboard(fallback);
  };

  useEffect(() => {
    fetchLeaderboard();
  }, [currentUser?.id, streakData.currentStreak]);

  const renderRankBadge = (rank) => {
    if (rank === 1) return <span title="Hạng 1" style={{ fontSize: 16 }}>🥇</span>;
    if (rank === 2) return <span title="Hạng 2" style={{ fontSize: 16 }}>🥈</span>;
    if (rank === 3) return <span title="Hạng 3" style={{ fontSize: 16 }}>🥉</span>;
    return (
      <span
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: 'var(--text-secondary)',
          width: 20,
          textAlign: 'center',
          display: 'inline-block',
        }}
      >
        #{rank}
      </span>
    );
  };

  const renderContent = () => (
    <div className="leaderboard-inner-content">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 14px',
          borderBottom: '1px solid var(--border-color)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 26,
              height: 26,
              borderRadius: 6,
              background: 'linear-gradient(135deg, rgba(255, 205, 31, 0.2), rgba(255, 114, 91, 0.2))',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Trophy size={15} color="#ffcd1f" />
          </div>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
            Bảng Xếp Hạng Tuần
          </span>
        </div>

        <button
          type="button"
          onClick={fetchLeaderboard}
          className="btn btn-icon btn-ghost"
          style={{ width: 24, height: 24, padding: 0 }}
          title="Làm mới"
        >
          <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} color="var(--text-secondary)" />
        </button>
      </div>

      <div
        className="leaderboard-list"
        style={{
          maxHeight: 340,
          overflowY: 'auto',
          padding: '6px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {leaderboard.map((item) => {
          const isCurrentUser =
            item.isMe ||
            (currentUser && (item.id === currentUser.id || item.username === currentUser.username));

          return (
            <div
              key={item.id || item.username}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '7px 8px',
                borderRadius: 'var(--radius-sm)',
                background: isCurrentUser
                  ? 'rgba(66, 85, 255, 0.18)'
                  : 'rgba(255, 255, 255, 0.02)',
                border: isCurrentUser
                  ? '1px solid rgba(66, 85, 255, 0.4)'
                  : '1px solid transparent',
                transition: 'all 0.15s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <div style={{ flexShrink: 0, width: 20, textAlign: 'center' }}>
                  {renderRankBadge(item.rank)}
                </div>

                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: isCurrentUser
                      ? 'linear-gradient(135deg, #4255ff, #8b5cf6)'
                      : 'var(--bg-card)',
                    border: '1px solid var(--border-color)',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 700,
                    fontSize: 11,
                    flexShrink: 0,
                  }}
                >
                  {(item.full_name || item.username || 'U').charAt(0).toUpperCase()}
                </div>

                <div style={{ minWidth: 0, overflow: 'hidden' }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: isCurrentUser ? 700 : 600,
                      color: isCurrentUser ? 'var(--accent-blue-hover)' : 'var(--text-primary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {item.full_name || item.username}
                    {isCurrentUser && (
                      <span
                        style={{
                          marginLeft: 4,
                          fontSize: 9,
                          background: 'var(--accent-blue)',
                          color: '#fff',
                          padding: '1px 4px',
                          borderRadius: 4,
                          fontWeight: 700,
                        }}
                      >
                        BẠN
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-secondary)', display: 'flex', gap: 6 }}>
                    <span>🔥 {item.streak || 1} ngày</span>
                    <span>•</span>
                    <span>{item.masteredCards || 0} thẻ thuộc</span>
                  </div>
                </div>
              </div>

              <div style={{ flexShrink: 0, textAlign: 'right', marginLeft: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#ffcd1f' }}>
                  {item.xp || 0} <span style={{ fontSize: 9, fontWeight: 500 }}>XP</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Widget (Sticky in right viewport corner or container) */}
      <aside
        className={`desktop-leaderboard-widget ${isCollapsed ? 'collapsed' : ''}`}
        aria-label="Bảng xếp hạng"
      >
        <button
          type="button"
          className="desktop-leaderboard-toggle-btn"
          onClick={() => setIsCollapsed((prev) => !prev)}
          title={isCollapsed ? 'Mở bảng xếp hạng' : 'Thu gọn'}
        >
          <Trophy size={14} color="#ffcd1f" />
          <span>{isCollapsed ? 'BXH' : 'Bảng xếp hạng'}</span>
        </button>

        {!isCollapsed && renderContent()}
      </aside>

      {/* Mobile Drawer (Bottom Sheet) */}
      {isOpenMobile && (
        <div className="mobile-drawer-overlay" onClick={onCloseMobile} style={{ zIndex: 1250 }}>
          <div
            className="mobile-bottom-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--bg-secondary)',
              borderTop: '1px solid var(--border-color)',
              borderTopLeftRadius: 18,
              borderTopRightRadius: 18,
              maxHeight: '75vh',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                width: 36,
                height: 4,
                background: 'var(--border-color)',
                borderRadius: 2,
                margin: '10px auto 4px',
              }}
            />
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 18px',
                borderBottom: '1px solid var(--border-color)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Trophy size={18} color="#ffcd1f" />
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Bảng Xếp Hạng Học Tập
                </h3>
              </div>
              <button className="btn btn-icon btn-ghost" onClick={onCloseMobile} aria-label="Đóng">
                <X size={18} />
              </button>
            </div>

            <div style={{ overflowY: 'auto', padding: '12px' }}>
              {renderContent()}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
