import React, { useMemo } from 'react';
import {
  X,
  BarChart3,
  BookOpen,
  CheckCircle2,
  TrendingUp,
  Award,
  Calendar,
  Lock,
  Flame,
  Layers,
  Sparkles,
} from 'lucide-react';
import { getPersonalAnalytics } from '../services/analyticsEngine';
import { useModalGuards } from '../hooks/useModalGuards';

export default function AnalyticsModal({
  isOpen,
  onClose,
  sets = [],
  streakData = null,
  user = null,
}) {
  useModalGuards(isOpen, onClose);

  const analytics = useMemo(() => {
    return getPersonalAnalytics(sets, streakData);
  }, [sets, streakData]);

  if (!isOpen) return null;

  return (
    <div
      className="modal-overlay analytics-overlay"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(10, 9, 45, 0.88)',
        backdropFilter: 'blur(8px)',
        zIndex: 1300,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        className="modal-dialog analytics-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color, #2e3856)',
          borderRadius: 20,
          width: '100%',
          maxWidth: 720,
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: 28,
          boxShadow: '0 20px 60px rgba(0, 0, 0, 0.5)',
          display: 'flex',
          flexDirection: 'column',
          gap: 24,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color, #2e3856)', paddingBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'linear-gradient(135deg, var(--accent-blue), var(--accent-star))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
              }}
            >
              <BarChart3 size={22} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: 'var(--text-primary)' }}>
                Bảng Phân Tích Tiến Độ Cá Nhân
              </h3>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                <span>Học viên: <strong>{user?.full_name || user?.username || 'Học viên'}</strong></span>
                {analytics.streak > 0 && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#ff725b', fontWeight: 700 }}>
                    <Flame size={13} /> {analytics.streak} ngày streak
                  </span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            title="Đóng (Esc)"
          >
            <X size={20} />
          </button>
        </div>

        {/* 4 Top Metric Cards */}
        <div
          className="analytics-metrics-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: 12,
          }}
        >
          {/* Card 1: Tổng số từ */}
          <div
            style={{
              background: 'var(--bg-main, var(--bg-primary))',
              border: '1px solid var(--border-color, #2e3856)',
              borderRadius: 14,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#7282ff' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Tổng từ vựng</span>
              <BookOpen size={16} />
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)' }}>
              {analytics.totalCards}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Trong {sets.length} học phần
            </div>
          </div>

          {/* Card 2: Đã thành thạo (Stage >= 3) */}
          <div
            style={{
              background: 'var(--bg-main, var(--bg-primary))',
              border: '1px solid rgba(35, 194, 137, 0.3)',
              borderRadius: 14,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#23c289' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Đã thành thạo</span>
              <CheckCircle2 size={16} />
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#23c289' }}>
              {analytics.masteredCount}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Cấp độ Stage 3 trở lên
            </div>
          </div>

          {/* Card 3: Đang ghi nhớ (Stage 1-2) */}
          <div
            style={{
              background: 'var(--bg-main, var(--bg-primary))',
              border: '1px solid rgba(66, 85, 255, 0.3)',
              borderRadius: 14,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--accent-blue)' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Đang ghi nhớ</span>
              <TrendingUp size={16} />
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--accent-blue)' }}>
              {analytics.learningCount}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Đã học 1 - 2 lần (Stage 1 - 2)
            </div>
          </div>

          {/* Card 4: Tỷ lệ thành thạo */}
          <div
            style={{
              background: 'var(--bg-main, var(--bg-primary))',
              border: '1px solid rgba(168, 85, 247, 0.3)',
              borderRadius: 14,
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#a855f7' }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Tỷ lệ ghi nhớ</span>
              <Award size={16} />
            </div>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#a855f7' }}>
              {analytics.masteryPercentage}%
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              Tỷ lệ từ nhớ vững (Stage 3+) / Tổng từ
            </div>
          </div>
        </div>

        {/* Chú thích rõ ràng công thức và Stage (A11) */}
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: -6, marginBottom: 14, fontStyle: 'italic', paddingLeft: 4 }}>
          💡 Chú thích: <strong>Stage (Cấp độ nhớ)</strong> từ 0 (Mới) đến 5 (Thành thạo). <strong>Tỷ lệ ghi nhớ</strong> thể hiện phần trăm các từ đã qua ôn luyện vững chắc (đạt Stage 3 trở lên) trên tổng số từ của bộ.
        </div>

        {/* IPU Spaced Repetition Distribution Bar Chart */}
        <div
          style={{
            background: 'var(--bg-main, var(--bg-primary))',
            border: '1px solid var(--border-color, #2e3856)',
            borderRadius: 16,
            padding: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={18} color="var(--accent-blue)" />
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                Tiến Độ Ghi Nhớ & Lịch Ôn Tập
              </h4>
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              6 mức độ ghi nhớ
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {analytics.ipuDistribution.map((item) => {
              const pct = analytics.totalCards > 0
                ? Math.round((item.count / analytics.totalCards) * 100)
                : 0;

              return (
                <div key={item.stage} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)', width: 64 }}>
                        {item.label}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: '1px 6px',
                          borderRadius: 6,
                          background: 'rgba(255, 255, 255, 0.08)',
                          color: item.color,
                          fontWeight: 600,
                        }}
                      >
                        {item.interval}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {item.count} từ
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)', width: 40, textAlign: 'right' }}>
                        {pct}%
                      </span>
                    </div>
                  </div>

                  {/* Horizontal Bar */}
                  <div
                    style={{
                      height: 8,
                      background: 'rgba(255, 255, 255, 0.06)',
                      borderRadius: 4,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: item.color,
                        borderRadius: 4,
                        transition: 'width 0.4s ease',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 30-Day Activity Heatmap Grid */}
        <div
          style={{
            background: 'var(--bg-main, var(--bg-primary))',
            border: '1px solid var(--border-color, #2e3856)',
            borderRadius: 16,
            padding: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calendar size={18} color="#23c289" />
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                Lịch Sử Hoạt Động 30 Ngày Gần Nhất
              </h4>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
              <span>Ít</span>
              <div style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(255, 255, 255, 0.06)' }} />
              <div style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(35, 194, 137, 0.3)' }} />
              <div style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(35, 194, 137, 0.6)' }} />
              <div style={{ width: 10, height: 10, borderRadius: 2, background: '#23c289' }} />
              <span>Nhiều</span>
            </div>
          </div>

          {/* 30 Cells Grid */}
          <div
            className="analytics-heatmap-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(15, 1fr)',
              gap: 8,
              padding: '6px 0',
            }}
          >
            {analytics.activityLast30Days.map((cell) => {
              const bg =
                cell.level === 4
                  ? '#23c289'
                  : cell.level === 3
                  ? 'rgba(35, 194, 137, 0.75)'
                  : cell.level === 2
                  ? 'rgba(35, 194, 137, 0.45)'
                  : cell.level === 1
                  ? 'rgba(35, 194, 137, 0.25)'
                  : 'rgba(255, 255, 255, 0.06)';

              return (
                <div
                  key={cell.date}
                  className="heatmap-cell"
                  style={{
                    aspectRatio: '1',
                    borderRadius: 6,
                    background: bg,
                    border: cell.isToday ? '1.5px solid var(--accent-blue)' : '1px solid transparent',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'default',
                    transition: 'transform 0.15s ease',
                  }}
                  title={`${cell.date}: Đã học ${cell.count} từ vựng${cell.isToday ? ' (Hôm nay)' : ''}`}
                >
                  <span style={{ fontSize: 9, color: cell.level > 2 ? '#1a2a3a' : 'var(--text-secondary)', fontWeight: 700 }}>
                    {cell.dayOfMonth}
                  </span>
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-secondary)', textAlign: 'right' }}>
            Hôm nay: <strong style={{ color: '#23c289' }}>{analytics.activityLast30Days[analytics.activityLast30Days.length - 1]?.count || 0} từ</strong>
          </div>
        </div>

        {/* Privacy Notice Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '12px 16px',
            background: 'rgba(66, 85, 255, 0.08)',
            border: '1px solid rgba(66, 85, 255, 0.2)',
            borderRadius: 12,
            fontSize: 12,
            color: 'var(--text-secondary)',
          }}
        >
          <Lock size={15} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
          <span>
            <strong>Bảo mật cá nhân:</strong> Toàn bộ dữ liệu tiến độ và thống kê ghi nhớ được lưu trữ và tính toán riêng tư cho tài khoản của bạn, không chia sẻ với người dùng khác.
          </span>
        </div>
      </div>
    </div>
  );
}
