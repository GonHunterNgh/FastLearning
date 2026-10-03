import React from 'react';
import { Loader2, CheckCircle2, AlertCircle, Rocket, X, ExternalLink } from 'lucide-react';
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
      {/* 1. Running State: Floating Mini Pill */}
      {isRunning && (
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
                danger: true,
              });
              if (ok) onCancelJob(job.job_id);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 2. Completed State: Celebratory Toast */}
      {isCompleted && (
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
