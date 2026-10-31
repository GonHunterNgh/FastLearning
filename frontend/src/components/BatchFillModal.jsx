import React, { useState, useRef, useMemo, useEffect } from 'react';
import { X, Sparkles, Loader2, CheckCircle2, AlertTriangle, RotateCcw } from 'lucide-react';
import { runBatchFillExamples } from '../services/batchExampleRunner.js';
import { toast } from '../services/toast.js';

export default function BatchFillModal({
  isOpen,
  onClose,
  set,
  onSaveSet,
}) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'running' | 'done' | 'error'
  const [progress, setProgress] = useState({ completed: 0, total: 0, currentChunk: 0, totalChunks: 0 });
  const [result, setResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const abortControllerRef = useRef(null);
  const runStartRef = useRef(null);

  const missingCards = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) return [];
    return set.cards.filter((c) => !c.example || !String(c.example).trim());
  }, [set]);

  // Ước lượng thời gian hoàn thành: backend tự chia ~15 từ/đợt gọi AI,
  // mỗi đợt ~10-18s (kèm nghỉ nhịp giữa các đợt). Chỉ là ước lượng để user
  // biết trước phải chờ bao lâu — con số thật phụ thuộc tốc độ AI lúc đó.
  const estimate = useMemo(() => {
    const batches = Math.max(1, Math.ceil(missingCards.length / 15));
    return { batches, low: batches * 10, high: batches * 18 };
  }, [missingCards.length]);

  // Đồng hồ đếm thời gian đã chờ trong lúc chạy
  useEffect(() => {
    if (status !== 'running') return undefined;
    runStartRef.current = Date.now();
    setElapsedSec(0);
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - runStartRef.current) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [status]);

  if (!isOpen || !set) return null;

  const handleStart = async () => {
    if (missingCards.length === 0) {
      toast('Tất cả các từ trong học phần này đã có câu ví dụ!', { type: 'info', key: 'batch_fill_empty' });
      onClose();
      return;
    }

    setStatus('running');
    setProgress({ completed: 0, total: missingCards.length, currentChunk: 1, totalChunks: Math.ceil(missingCards.length / 15) });
    setErrorMessage('');
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const res = await runBatchFillExamples(set.cards, {
        signal: controller.signal,
        onProgress: (completed, total, currentChunk, totalChunks) => {
          setProgress({ completed, total, currentChunk, totalChunks });
        },
      });

      // Fail toàn bộ (VD upstream AI quá tải/rate limit): báo lỗi trung thực thay vì
      // hiện màn hình xanh "Hoàn tất / Đã tạo thành công ví dụ cho 0 từ" như trước.
      if (res.updatedCount === 0 && res.failures && res.failures.length > 0) {
        setStatus('error');
        setErrorMessage(
          `AI đang quá tải nên chưa tạo được ví dụ nào cho ${res.failures.length} từ. Đợi khoảng 30 giây rồi bấm Thử lại nhé — các từ đã có ví dụ không bị ảnh hưởng.`
        );
        return;
      }

      setResult(res);
      setStatus('done');
      if (res.updatedCount > 0) {
        toast(`Đã tạo thành công ví dụ cho ${res.updatedCount} từ!`, { type: 'success', key: 'batch_fill_done' });
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        setStatus('idle');
        toast('Đã dừng tiến trình tạo ví dụ.', { type: 'info', key: 'batch_fill_abort' });
      } else {
        setStatus('error');
        setErrorMessage(err.message || 'Lỗi không xác định khi tạo ví dụ.');
      }
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleCancelRun = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handleApply = () => {
    if (result && result.patchedCards && onSaveSet) {
      onSaveSet({
        ...set,
        cards: result.patchedCards,
      });
      toast(`Đã lưu ${result.updatedCount} câu ví dụ mới vào học phần!`, { type: 'success', key: 'batch_fill_saved' });
    }
    onClose();
  };

  const handleDiscard = () => {
    toast('Đã bỏ qua các thay đổi ví dụ mới.', { type: 'info', key: 'batch_fill_discard' });
    onClose();
  };

  const percent = progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;

  return (
    <div className="modal-overlay" onClick={status === 'running' ? undefined : onClose}>
      <div
        className="modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 520, width: '92%' }}
      >
        <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: 'rgba(66, 85, 255, 0.12)',
                color: 'var(--accent-blue)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={18} />
            </div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
              Tạo ví dụ tự động bằng AI
            </h3>
          </div>
          {status !== 'running' && (
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={onClose}
              title="Đóng"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <div className="modal-body" style={{ padding: '16px 20px' }}>
          {status === 'idle' && (
            <div>
              <div
                style={{
                  background: 'rgba(245, 158, 11, 0.1)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  borderRadius: 10,
                  padding: '12px 14px',
                  marginBottom: 16,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <AlertTriangle size={18} style={{ color: '#f59e0b', flexShrink: 0, marginTop: 2 }} />
                <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-primary)' }}>
                  Học phần <strong>"{set.title}"</strong> có{' '}
                  <span style={{ color: '#f59e0b', fontWeight: 700 }}>{missingCards.length}</span> / {set.cards?.length} từ chưa có câu ví dụ.
                </div>
              </div>

              <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 16 }}>
                Hệ thống sẽ gom các từ bị khuyết và tạo câu ví dụ trong một lượt xử lý:
                <ul style={{ margin: '8px 0 0 16px', padding: 0 }}>
                  <li>Tạo câu ví dụ tự nhiên (CEFR B1) bám sát đúng <strong>định nghĩa tiếng Việt</strong> đã có.</li>
                  <li>Kèm bản dịch nghĩa tiếng Việt hoàn chỉnh cho câu ví dụ.</li>
                  <li>Tự động bù phiên âm <strong>IPA chuẩn US</strong> nếu từ còn thiếu (miễn phí, 0 token AI).</li>
                  <li>Tiết kiệm tối đa lượt gọi AI nhờ xử lý gom cụm (15 từ/lượt).</li>
                </ul>
                <div
                  style={{
                    marginTop: 12,
                    background: 'rgba(66, 85, 255, 0.08)',
                    border: '1px solid rgba(66, 85, 255, 0.25)',
                    borderRadius: 8,
                    padding: '10px 12px',
                    fontSize: 13,
                    color: 'var(--text-primary)',
                  }}
                >
                  ⏱ <strong>Thời gian dự kiến: ~{estimate.low}–{estimate.high} giây</strong> cho{' '}
                  {missingCards.length} từ. Bạn chỉ cần bấm tạo <strong>1 lần</strong> — hệ thống tự
                  chia {estimate.batches} đợt, tự nghỉ nhịp và tự thử lại khi AI quá tải, không cần
                  bấm lại giữa chừng.
                </div>
              </div>
            </div>
          )}

          {status === 'running' && (
            <div style={{ padding: '12px 0', textAlign: 'center' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
                <Loader2 size={36} className="spinning" style={{ color: 'var(--accent-blue)' }} />
              </div>

              <h4 style={{ margin: '0 0 8px 0', fontSize: 15, fontWeight: 600 }}>
                Đang tạo câu ví dụ bằng AI...
              </h4>
              <p style={{ margin: '0 0 6px 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                Đang xử lý {progress.total} từ — hệ thống tự chia đợt ở phía máy chủ
              </p>
              <p style={{ margin: '0 0 16px 0', fontSize: 13, color: 'var(--text-primary)' }}>
                ⏱ Đã chờ <strong>{elapsedSec}s</strong> · dự kiến ~{estimate.low}–{estimate.high}s.
                Cứ để yên nhé, không cần bấm lại.
              </p>

              <div
                style={{
                  width: '100%',
                  height: 8,
                  borderRadius: 4,
                  background: 'var(--bg-secondary, rgba(255,255,255,0.08))',
                  overflow: 'hidden',
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    width: `${percent}%`,
                    height: '100%',
                    background: 'var(--accent-blue)',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {percent > 0 ? `${percent}% hoàn thành` : 'Đang chờ AI trả kết quả…'}
              </div>
            </div>
          )}

          {status === 'done' && (
            <div>
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  borderRadius: 10,
                  padding: '14px',
                  marginBottom: 16,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <CheckCircle2 size={24} style={{ color: '#10b981', flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#10b981' }}>
                    Hoàn tất tạo ví dụ!
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-primary)', marginTop: 2 }}>
                    Đã tạo thành công ví dụ cho <strong>{result?.updatedCount || 0}</strong> từ vựng.
                  </div>
                </div>
              </div>

              {result?.failures && result.failures.length > 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
                  Có {result.failures.length} từ không thể tạo ví dụ do giới hạn từ vựng hoặc mạng. Các từ này vẫn được giữ nguyên.
                </div>
              )}
            </div>
          )}

          {status === 'error' && (
            <div
              style={{
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: 10,
                padding: '12px 14px',
                marginBottom: 16,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
              }}
            >
              <AlertTriangle size={18} style={{ color: '#ef4444', flexShrink: 0, marginTop: 2 }} />
              <div style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                {errorMessage}
              </div>
            </div>
          )}
        </div>

        <div
          className="modal-footer"
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 20px',
            borderTop: '1px solid var(--border-color)',
          }}
        >
          {status === 'idle' && (
            <>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Hủy
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleStart}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Sparkles size={14} />
                Bắt đầu tạo ({missingCards.length} từ)
              </button>
            </>
          )}

          {status === 'running' && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleCancelRun}
              style={{ color: '#ef4444' }}
            >
              Dừng lại
            </button>
          )}

          {status === 'done' && (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={handleDiscard}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <X size={14} />
                Không lưu
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
              >
                Lưu thay đổi
              </button>
            </>
          )}

          {status === 'error' && (
            <>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Đóng
              </button>
              <button type="button" className="btn btn-primary" onClick={handleStart}>
                Thử lại
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
