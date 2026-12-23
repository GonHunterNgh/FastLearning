import React, { useState, useEffect, useMemo } from 'react';
import { X, Sparkles, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import {
  startBatchFillJob,
  subscribeBatchFillJob,
  cancelBatchFillJob,
} from '../services/batchExampleRunner.js';
import { getSets } from '../services/storage.js';
import { toast } from '../services/toast.js';

// Tạo ví dụ bằng AI theo kiểu REALTIME: bấm Bắt đầu là job chạy ở tầng
// module (batchExampleRunner) — kết quả của từng đợt ~5 từ được áp dụng
// TRỰC TIẾP vào học phần ngay khi AI trả về (qua onSaveSet), danh sách
// cập nhật tại chỗ, không còn bước "Lưu thay đổi" dồn ở cuối và không
// còn cảm giác tải lại trang. Đóng modal giữa chừng job vẫn chạy nền,
// theo dõi tiếp qua pill tiến trình ở góc màn hình.
export default function BatchFillModal({
  isOpen,
  onClose,
  set,
  onSaveSet,
}) {
  const [job, setJob] = useState(null);

  useEffect(() => subscribeBatchFillJob(setJob), []);

  const missingCards = useMemo(() => {
    if (!set || !Array.isArray(set.cards)) return [];
    return set.cards.filter((c) => !c.example || !String(c.example).trim());
  }, [set]);

  // Ước lượng thời gian: mỗi đợt ~5 từ là một request AI riêng.
  const estimate = useMemo(() => {
    const batches = Math.max(1, Math.ceil(missingCards.length / 10));
    return { low: batches * 5, high: batches * 10 };
  }, [missingCards.length]);

  if (!isOpen || !set) return null;

  const jobHere = job && job.setId === set.id ? job : null;
  const jobElsewhere =
    job && job.setId !== set.id && job.status === 'running' ? job : null;
  const status = jobHere ? jobHere.status : 'idle';
  const percent =
    jobHere && jobHere.total > 0
      ? Math.min(100, Math.round((jobHere.completed / jobHere.total) * 100))
      : 0;

  const handleStart = () => {
    if (missingCards.length === 0) {
      toast('Tất cả các từ trong học phần này đã có câu ví dụ!', { type: 'info', key: 'batch_fill_empty' });
      onClose();
      return;
    }
    startBatchFillJob({
      set,
      applyPatch: (patchedCards, resultsMap) => {
        if (typeof onSaveSet !== 'function') return;
        let latestSet = set;
        try {
          const allSets = getSets();
          const found = allSets.find((s) => s.id === set.id);
          if (found) latestSet = found;
        } catch (_) {}

        if (!latestSet || !Array.isArray(latestSet.cards)) return;

        // Quy tắc xung đột 3 điểm (Muse VETO + plan):
        // 1. Thẻ đã xoá khỏi set -> không hồi sinh.
        // 2. Thẻ user vừa sửa tay -> giữ nguyên của user.
        // 3. Chỉ điền khi trường ví dụ/ipa hiện tại còn rỗng.
        const deltaMap = resultsMap || new Map();
        if (deltaMap.size === 0 && Array.isArray(patchedCards)) {
          for (const c of patchedCards) {
            if (c.example || c.ipa) deltaMap.set(String(c.id), c);
          }
        }

        const mergedCards = latestSet.cards.map((card) => {
          const delta = deltaMap.get(String(card.id));
          if (!delta) return card;
          const hasUserExample = card.example && String(card.example).trim().length > 0;
          return {
            ...card,
            example: hasUserExample ? card.example : (delta.example || card.example || ''),
            example_vi: hasUserExample ? card.example_vi : (delta.example_vi || card.example_vi || ''),
            ipa: card.ipa && String(card.ipa).trim().length > 0 ? card.ipa : (delta.ipa || card.ipa || ''),
          };
        });

        onSaveSet({ ...latestSet, cards: mergedCards });
      },
    });
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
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
                background: 'var(--accent-blue-light)',
                color: 'var(--accent-interactive-text)',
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
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            title="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ padding: '16px 20px' }}>
          {status === 'idle' && (
            <div>
              {jobElsewhere && (
                <div
                  style={{
                    background: 'rgba(245, 158, 11, 0.1)',
                    border: '1px solid rgba(245, 158, 11, 0.3)',
                    borderRadius: 10,
                    padding: '12px 14px',
                    marginBottom: 16,
                    fontSize: 13,
                    lineHeight: 1.5,
                    color: 'var(--text-primary)',
                  }}
                >
                  Đang có tiến trình tạo ví dụ cho học phần <strong>"{jobElsewhere.setTitle}"</strong>.
                  Đợi tiến trình đó xong (hoặc bấm Dừng ở pill tiến trình góc màn hình) rồi mới tạo tiếp cho học phần này được.
                </div>
              )}
              <div
                style={{
                  background: 'var(--accent-blue-light)',
                  border: '1px solid color-mix(in srgb, var(--accent-blue) 26%, transparent)',
                  borderRadius: 10,
                  padding: '12px 14px',
                  marginBottom: 16,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <Sparkles size={18} style={{ color: 'var(--accent-interactive-text)', flexShrink: 0, marginTop: 2 }} />
                <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-primary)' }}>
                  Học phần <strong>"{set.title}"</strong> có{' '}
                  <span style={{ color: 'var(--accent-interactive-text)', fontWeight: 700 }}>{missingCards.length}</span> / {set.cards?.length} từ chưa có câu ví dụ.
                </div>
              </div>

              <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: 16 }}>
                Ví dụ được tạo và <strong>điền trực tiếp vào danh sách ngay khi AI trả về</strong> — từng đợt khoảng 10 từ, không phải chờ xong cả bộ:
                <ul style={{ margin: '8px 0 0 16px', padding: 0 }}>
                  <li>Tạo câu ví dụ tự nhiên (CEFR B1) bám sát đúng <strong>định nghĩa tiếng Việt</strong> đã có.</li>
                  <li>Kèm bản dịch nghĩa tiếng Việt hoàn chỉnh cho câu ví dụ.</li>
                  <li>Tự động bù phiên âm <strong>IPA chuẩn US</strong> nếu từ còn thiếu (miễn phí, 0 token AI).</li>
                  <li>Chỉ tạo cho các từ đang thiếu, giữ nguyên các câu ví dụ đã có.</li>
                  <li>Đóng cửa sổ này giữa chừng cũng không sao — tiến trình chạy nền và hiện ở góc màn hình.</li>
                </ul>
              </div>
            </div>
          )}

          {status === 'running' && jobHere && (
            <div style={{ padding: '12px 0', textAlign: 'center' }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
                <Loader2 size={36} className="spinning" style={{ color: 'var(--accent-blue)' }} />
              </div>

              <h4 style={{ margin: '0 0 8px 0', fontSize: 15, fontWeight: 600 }}>
                Đang tạo câu ví dụ bằng AI...
              </h4>
              <p style={{ margin: '0 0 6px 0', fontSize: 13, color: 'var(--text-primary)' }}>
                ⏱ Thời gian dự kiến: ~{estimate.low}–{estimate.high} giây
              </p>
              <p style={{ margin: '0 0 16px 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Ví dụ đang được điền trực tiếp vào danh sách — đóng cửa sổ này, tiến trình vẫn chạy tiếp.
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
                {jobHere.completed}/{jobHere.total} từ • đã điền {jobHere.updatedCount} ví dụ
              </div>
            </div>
          )}

          {status === 'done' && jobHere && (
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
                    Đã điền trực tiếp ví dụ cho <strong>{jobHere.updatedCount}</strong> từ vựng vào học phần — không cần bấm lưu thêm.
                  </div>
                </div>
              </div>

              {jobHere.failures && jobHere.failures.length > 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 12 }}>
                  Có {jobHere.failures.length} từ không thể tạo ví dụ do giới hạn từ vựng hoặc mạng. Các từ này vẫn được giữ nguyên.
                </div>
              )}
            </div>
          )}

          {status === 'cancelled' && (
            <div style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.6 }}>
              Đã dừng tiến trình. Các ví dụ đã điền trước lúc dừng vẫn được giữ nguyên trong học phần.
            </div>
          )}

          {status === 'error' && jobHere && (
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
                {jobHere.error}
                {jobHere.updatedCount > 0 && (
                  <div style={{ marginTop: 6 }}>
                    ({jobHere.updatedCount} ví dụ đã điền kịp trước đó vẫn được giữ.)
                  </div>
                )}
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
                disabled={!!jobElsewhere}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Sparkles size={14} />
                Bắt đầu tạo ({missingCards.length} từ)
              </button>
            </>
          )}

          {status === 'running' && (
            <>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Chạy nền
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => cancelBatchFillJob()}
                style={{ color: '#ef4444' }}
              >
                Dừng lại
              </button>
            </>
          )}

          {(status === 'done' || status === 'cancelled') && (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng
            </button>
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
