import React from 'react';

/**
 * HydrationGate component
 * 
 * Hiển thị giao diện Skeleton Loader tinh tế trong lúc dữ liệu bộ từ và cấu hình
 * đang được nạp bất đồng bộ từ Storage Adapter (IndexedDB / LocalStorage).
 * Giúp triệt tiêu hoàn toàn hiện tượng chớp trắng (FOUC), chớp bộ từ guest,
 * và ngăn chặn thao tác ghi đè khi app vừa khởi động.
 */
export default function HydrationGate({ isHydrated, children }) {
  if (isHydrated) {
    return <>{children}</>;
  }

  return (
    <div
      className="hydration-gate-container"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Đang nạp dữ liệu QuizFast..."
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-main, #0f111a)',
        color: 'var(--text-primary, #e8ecff)',
        padding: 0,
        margin: 0,
        overflow: 'hidden',
      }}
    >
      {/* Header Skeleton */}
      <header
        style={{
          height: '64px',
          borderBottom: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          background: 'var(--bg-header, rgba(20, 24, 39, 0.8))',
          backdropFilter: 'blur(12px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            className="hydration-shimmer"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
          <div
            className="hydration-shimmer"
            style={{
              width: '110px',
              height: '22px',
              borderRadius: '6px',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            className="hydration-shimmer"
            style={{
              width: '80px',
              height: '32px',
              borderRadius: '20px',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
          <div
            className="hydration-shimmer"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '50%',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
        </div>
      </header>

      {/* Main Skeleton */}
      <main
        style={{
          flex: 1,
          maxWidth: '900px',
          width: '100%',
          margin: '0 auto',
          padding: '28px 16px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '20px',
        }}
      >
        {/* Navigation / Mode Pill Skeleton */}
        <div
          className="hydration-shimmer"
          style={{
            width: '280px',
            height: '42px',
            borderRadius: '24px',
            background: 'var(--bg-card, #1e2238)',
          }}
        />

        {/* Big Card 3D Silhouette */}
        <div
          className="hydration-shimmer"
          style={{
            width: '100%',
            maxWidth: '680px',
            height: '380px',
            borderRadius: '20px',
            background: 'var(--bg-card, #1e2238)',
            border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            gap: '16px',
            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.24)',
          }}
        >
          <div
            className="hydration-shimmer"
            style={{
              width: '180px',
              height: '28px',
              borderRadius: '6px',
              background: 'rgba(255, 255, 255, 0.06)',
            }}
          />
          <div
            className="hydration-shimmer"
            style={{
              width: '120px',
              height: '18px',
              borderRadius: '6px',
              background: 'rgba(255, 255, 255, 0.04)',
            }}
          />
        </div>

        {/* Action Controls Skeleton */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: '16px',
            width: '100%',
            maxWidth: '400px',
            marginTop: '8px',
          }}
        >
          <div
            className="hydration-shimmer"
            style={{
              flex: 1,
              height: '48px',
              borderRadius: '12px',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
          <div
            className="hydration-shimmer"
            style={{
              flex: 1,
              height: '48px',
              borderRadius: '12px',
              background: 'var(--bg-card, #1e2238)',
            }}
          />
        </div>
      </main>

      {/* Shimmer animation keyframe */}
      <style>{`
        @keyframes hydration-pulse {
          0%, 100% { opacity: 0.6; }
          50% { opacity: 0.9; }
        }
        .hydration-shimmer {
          animation: hydration-pulse 1.2s ease-in-out infinite;
        }
      `}</style>
    </div>
  );
}
