import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  subscribeBatchFillJob,
  getBatchFillJob,
  startBatchFillJob,
  cancelBatchFillJob,
  dismissBatchFillJob,
} from '../services/batchExampleRunner.js';

/**
 * Tính toán tiến độ phần trăm và số lượng đã hoàn thành của batch job.
 */
export function computeJobProgress(job) {
  if (!job || typeof job !== 'object') {
    return { completed: 0, total: 0, percentage: 0 };
  }
  const completed = Number(job.completed) || 0;
  const total = Number(job.total) || 0;
  const percentage = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  return { completed, total, percentage };
}

/**
 * Kiểm tra xác thực ID bộ thẻ chính xác trước mỗi thao tác/patch để chống ghi nhầm set.
 */
export function validateBatchTarget(targetSetId, job) {
  if (!targetSetId || !job) return false;
  return String(job.setId) === String(targetSetId);
}

/**
 * Hook đóng gói giao tiếp với BatchFillRunner (module-level singleton).
 * UI component chỉ đóng vai trò subscriber lắng nghe trạng thái tiến độ và kích hoạt huỷ job.
 */
export function useBatchFillJob(targetSetId) {
  const [job, setJob] = useState(() => getBatchFillJob());

  useEffect(() => {
    return subscribeBatchFillJob((currentJob) => {
      setJob(currentJob);
    });
  }, []);

  const progress = useMemo(() => computeJobProgress(job), [job]);

  const isCurrentTarget = useMemo(() => {
    if (!targetSetId) return true;
    return validateBatchTarget(targetSetId, job);
  }, [targetSetId, job]);

  const startJob = useCallback((params) => {
    return startBatchFillJob(params);
  }, []);

  const cancelJob = useCallback(() => {
    cancelBatchFillJob();
  }, []);

  const dismissJob = useCallback(() => {
    dismissBatchFillJob();
  }, []);

  return {
    job,
    progress,
    isRunning: job?.status === 'running',
    isCurrentTarget,
    startJob,
    cancelJob,
    dismissJob,
  };
}

/**
 * Pill tiến trình tạo ví dụ AI chạy nền:
 * Bề mặt UI theo dõi khi modal đã đóng — ví dụ được điền trực tiếp vào danh sách theo từng đợt ~5 từ.
 */
export function BatchFillPill() {
  const { job, progress, cancelJob, dismissJob } = useBatchFillJob();

  if (!job) return null;

  const boxStyle = {
    position: 'fixed',
    right: 16,
    bottom: 16,
    zIndex: 900,
    width: 300,
    maxWidth: 'calc(100vw - 32px)',
    background: 'var(--bg-primary, #ffffff)',
    border: '1px solid var(--border-color, #e3e6ef)',
    borderRadius: 12,
    boxShadow: '0 8px 28px rgba(15, 23, 42, 0.18)',
    padding: '12px 14px',
  };

  if (job.status === 'running') {
    return React.createElement(
      'div',
      { style: boxStyle },
      React.createElement(
        'div',
        { style: { fontSize: 13, fontWeight: 600, marginBottom: 6 } },
        `✨ Đang điền ví dụ vào "${job.setTitle}"`
      ),
      React.createElement(
        'div',
        {
          style: {
            height: 6,
            borderRadius: 3,
            background: 'rgba(127,127,127,0.18)',
            overflow: 'hidden',
            marginBottom: 6,
          },
        },
        React.createElement('div', {
          style: {
            width: `${progress.percentage}%`,
            height: '100%',
            background: 'var(--accent-blue, #4255ff)',
            transition: 'width 0.3s ease',
          },
        })
      ),
      React.createElement(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        React.createElement(
          'span',
          { style: { fontSize: 12, color: 'var(--text-secondary)' } },
          `${job.completed}/${job.total} từ • đã điền ${job.updatedCount}`
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost',
            style: { color: '#ef4444', padding: '2px 8px', fontSize: 12 },
            onClick: cancelJob,
          },
          'Dừng'
        )
      )
    );
  }

  if (job.status === 'done') {
    return React.createElement(
      'div',
      { style: boxStyle },
      React.createElement(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
        React.createElement(
          'span',
          { style: { fontSize: 13 } },
          `✅ Đã điền ví dụ cho ${job.updatedCount} từ vào "${job.setTitle}"`
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost',
            style: { padding: '2px 8px', fontSize: 12 },
            onClick: dismissJob,
          },
          'Đóng'
        )
      )
    );
  }

  if (job.status === 'error') {
    return React.createElement(
      'div',
      { style: boxStyle },
      React.createElement(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 } },
        React.createElement(
          'span',
          { style: { fontSize: 12.5, color: '#ef4444' } },
          job.error
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost',
            style: { padding: '2px 8px', fontSize: 12 },
            onClick: dismissJob,
          },
          'Đóng'
        )
      )
    );
  }

  return React.createElement(
    'div',
    { style: boxStyle },
    React.createElement(
      'div',
      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
      React.createElement('span', { style: { fontSize: 13 } }, 'Đã dừng tạo ví dụ — phần đã điền vẫn được giữ.'),
      React.createElement(
        'button',
        {
          type: 'button',
          className: 'btn btn-ghost',
          style: { padding: '2px 8px', fontSize: 12 },
          onClick: dismissJob,
        },
        'Đóng'
      )
    )
  );
}
