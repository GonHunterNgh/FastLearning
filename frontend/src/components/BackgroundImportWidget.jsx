import React from 'react';
import { Loader2, CheckCircle2, AlertCircle, Rocket, X } from 'lucide-react';
import { useConfirm } from './ConfirmProvider';

export default function BackgroundImportWidget({
  job,
  onOpenModal,
  onCancelJob,
  onDismissToast,
  onLearnNow,
}) {
  const { confirmDialog } = useConfirm();

  if (!job) return null;

  const isRunning = job.status === 'queued' || job.status === 'processing';
  const isCompleted = job.status === 'completed';
  const isFailed = job.status === 'failed';

  if (!isRunning && !isCompleted && !isFailed) return null;

  return (
    <div className="bg-import-container">
      {/* 1A. Running State: Batch Import Floating Card */}
      {isRunning && job.isBatch && (
        <div
          className="bg-import-pill bg-import-pill-batch"
          onClick={onOpenModal}
          title="Bấm để xem chi tiết tiến trình hàng đợi"
          style={{
            minWidth: 280,
            maxWidth: 360,
            padding: '12px 14px',
            borderRadius: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="bg-import-spinner" style={{ width: 28, height: 28 }}>
                <Loader2 size={15} className="spin-animate" />
              </div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                Đang nhập Quizlet ({job.current}/{job.total})
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  color: '#4255ff',
                  background: 'rgba(66, 85, 255, 0.15)',
                  padding: '2px 7px',
                  borderRadius: 8,
                }}
              >
                {job.percent || 0}%
              </span>
              <button
                type="button"
                className="bg-import-close-btn"
                title="Hủy tiến trình nhập hàng loạt"
                onClick={async (e) => {
                  e.stopPropagation();
                  const ok = await confirmDialog({
                    title: 'Hủy tiến trình nhập',
                    message: 'Bạn có chắc muốn dừng tiến trình nhập hàng loạt không? Các bộ từ đã tải xong vẫn được giữ lại.',
                    confirmLabel: 'Dừng nhập',
                    cancelLabel: 'Tiếp tục',
                  });
                  if (ok) onCancelJob();
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Progress bar with % fill */}
          <div
            style={{
              width: '100%',
              height: 6,
              background: 'rgba(255, 255, 255, 0.12)',
              borderRadius: 6,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${Math.min(100, Math.max(5, job.percent || 0))}%`,
                height: '100%',
                background: 'linear-gradient(90deg, #4255ff 0%, #10b981 100%)',
                borderRadius: 6,
                transition: 'width 0.3s ease',
              }}
            />
          </div>

          {/* Subtext with currently active set title */}
          <div
            style={{
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <span style={{ color: '#10b981' }}>⚡ Đang xử lý:</span>
            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{job.activeTitle}</span>
          </div>

          {job.completedSets && job.completedSets.length > 0 && (
            <div style={{ fontSize: 10.5, color: '#10b981', display: 'flex', alignItems: 'center', gap: 4 }}>
              <CheckCircle2 size={12} />
              <span>Đã hoàn thành {job.completedSets.length}/{job.total} bộ từ</span>
            </div>
          )}
        </div>
      )}

      {/* 1B. Running State: Single Job Mini Pill */}
      {isRunning && !job.isBatch && (
        <div className="bg-import-pill" onClick={onOpenModal} title="Bấm để xem chi tiết tiến trình hàng đợi">
          <div className="bg-import-spinner">
            <Loader2 size={16} className="spin-animate" />
          </div>
          <div className="bg-import-info">
            <div className="bg-import-title">
              {job.status === 'processing' ? '⚡ Đang tải bộ từ từ Quizlet...' : `⏳ Hàng đợi: Vị trí #${job.position || 1}`}
            </div>
            <div className="bg-import-sub">
              Dự kiến: ~{job.eta_seconds || 8}s • {job.progress_msg || 'Đang xử lý'}
            </div>
          </div>
          <button
            type="button"
            className="bg-import-close-btn"
            title="Hủy tiến trình này"
            onClick={async (e) => {
              e.stopPropagation();
              const ok = await confirmDialog({
                title: 'Hủy tiến trình nhập',
                message: 'Bạn có chắc muốn hủy tiến trình nhập này không?',
                confirmLabel: 'Hủy tiến trình',
                cancelLabel: 'Tiếp tục',
              });
              if (ok) onCancelJob(job.job_id);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 2A. Completed State: Batch Celebratory Toast */}
      {isCompleted && job.isBatch && (
        <div className="bg-import-toast toast-success animate-slide-up">
          <div className="toast-icon">
            <CheckCircle2 size={24} color="#10b981" />
          </div>
          <div className="toast-body">
            <div className="toast-title">🎉 Đã tải xong hàng loạt Quizlet!</div>
            <div className="toast-set-name">
              Đã thêm thành công <strong>{job.completedSets?.length || job.total}</strong> bộ từ vào tài khoản.
            </div>
            {job.completedSets && job.completedSets.length > 0 && (
              <div
                style={{
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  marginTop: 6,
                  maxHeight: 70,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                {job.completedSets.map((s, idx) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ color: '#10b981' }}>✓</span>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{s.title}</span>
                    <span>({s.count} từ)</span>
                  </div>
                ))}
              </div>
            )}
            {job.failedSets && job.failedSets.length > 0 && (
              <div
                style={{
                  fontSize: 11.5,
                  color: '#f87171',
                  marginTop: 8,
                  padding: '6px 8px',
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  borderRadius: 6,
                  maxHeight: 85,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <AlertCircle size={13} color="#ef4444" />
                  <span>{job.failedSets.length} bộ gặp lỗi:</span>
                </div>
                {job.failedSets.map((f, idx) => (
                  <div key={idx} style={{ fontSize: 11, paddingLeft: 6 }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>• {f.title}: </span>
                    <span style={{ color: '#f87171' }}>{f.error}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="toast-actions" style={{ marginTop: 10 }}>
              {job.lastSetId && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onLearnNow(job.lastSetId)}
                >
                  <Rocket size={14} /> 🚀 Học ngay
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onDismissToast}
              >
                Đóng
              </button>
            </div>
          </div>
          <button
            type="button"
            className="toast-close-corner"
            onClick={onDismissToast}
            title="Đóng thông báo"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* 2B. Completed State: Single Celebratory Toast */}
      {isCompleted && !job.isBatch && (
        <div className="bg-import-toast toast-success animate-slide-up">
          <div className="toast-icon">
            <CheckCircle2 size={24} color="#10b981" />
          </div>
          <div className="toast-body">
            <div className="toast-title">🎉 Đã tải xong bộ từ!</div>
            <div className="toast-set-name">
              <strong>{job.result?.title}</strong> ({job.result?.count} từ vựng)
            </div>
            <div className="toast-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onLearnNow(job.newSetId || job.result?.quizlet_id)}
              >
                <Rocket size={14} /> 🚀 Học ngay
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onDismissToast}
              >
                Đóng
              </button>
            </div>
          </div>
          <button
            type="button"
            className="toast-close-corner"
            onClick={onDismissToast}
            title="Đóng thông báo"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* 3. Failed State: Error Toast */}
      {isFailed && (
        <div className="bg-import-toast toast-error animate-slide-up">
          <div className="toast-icon">
            <AlertCircle size={24} color="#ef4444" />
          </div>
          <div className="toast-body">
            <div className="toast-title">❌ Nhập Quizlet thất bại</div>
            <div className="toast-set-name text-danger">
              {job.error || 'Không thể tải bộ từ từ đường link này.'}
            </div>
            {job.failedSets && job.failedSets.length > 0 && (
              <div
                style={{
                  fontSize: 11.5,
                  color: '#f87171',
                  marginTop: 6,
                  maxHeight: 90,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                {job.failedSets.map((f, idx) => (
                  <div key={idx} style={{ fontSize: 11, paddingLeft: 4 }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>• {f.title}: </span>
                    <span style={{ color: '#f87171' }}>{f.error}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="toast-actions" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={onOpenModal}
              >
                Thử lại
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onDismissToast}
              >
                Bỏ qua
              </button>
            </div>
          </div>
          <button
            type="button"
            className="toast-close-corner"
            onClick={onDismissToast}
            title="Đóng thông báo"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
