import React, { useState, useEffect, useRef } from 'react';
import { X, Flag, Volume2, BookOpen, Bug, MessageSquare, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { submitFeedback, prewarmAudio } from '../services/api';
import { useModalGuards } from '../hooks/useModalGuards';

const FEEDBACK_TYPES = [
  { id: 'pronunciation', label: 'Lỗi phát âm', icon: Volume2, color: '#38bdf8' },
  { id: 'definition', label: 'Sai nghĩa / chính tả', icon: BookOpen, color: '#f59e0b' },
  { id: 'system_error', label: 'Lỗi web / hiển thị', icon: Bug, color: '#ef4444' },
  { id: 'general', label: 'Góp ý khác', icon: MessageSquare, color: '#a78bfa' },
];

export default function FeedbackModal({
  isOpen,
  onClose,
  initialContext = null, // { cardId, cardTerm, setTitle }
}) {
  const [feedbackType, setFeedbackType] = useState('pronunciation');
  const [message, setMessage] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const prevActiveElementRef = useRef(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      submittedRef.current = false;
      if (typeof document !== 'undefined') {
        prevActiveElementRef.current = document.activeElement;
      }
      if (initialContext?.cardTerm) {
        setFeedbackType('pronunciation');
      } else {
        setFeedbackType('general');
      }
      setMessage('');
      setIsPublic(false);
      setSuccessMsg('');
      setErrorMsg('');
    }
  }, [isOpen, initialContext]);

  const handleClose = () => {
    const wasSubmitted = submittedRef.current;
    onClose();
    if (prevActiveElementRef.current && typeof prevActiveElementRef.current.focus === 'function') {
      try {
        prevActiveElementRef.current.focus();
      } catch (_) {}
    }
    try {
      prewarmAudio();
    } catch (_) {}
    if (typeof initialContext?.onClosed === 'function') {
      try {
        initialContext.onClosed({ feedbackType, submitted: wasSubmitted });
      } catch (_) {}
    }
  };

  useModalGuards(isOpen, handleClose);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!message.trim()) {
      setErrorMsg('Vui lòng nhập nội dung mô tả vấn đề bạn gặp phải.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      await submitFeedback({
        feedback_type: feedbackType,
        card_id: initialContext?.cardId || null,
        card_term: initialContext?.cardTerm || null,
        set_title: initialContext?.setTitle || null,
        message: message.trim(),
        is_public: isPublic,
        context_info: {
          url: window.location.href,
          userAgent: navigator.userAgent,
          platform: navigator.platform,
        },
      });

      submittedRef.current = true;
      setSuccessMsg('Cảm ơn bạn! Phản hồi đã được gửi đến Quản trị viên.');
      setTimeout(() => {
        handleClose();
      }, 1200);
    } catch (err) {
      setErrorMsg(err.message || 'Lỗi khi gửi phản hồi. Vui lòng thử lại sau.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={handleClose} style={{ zIndex: 1200 }}>
      <div
        className="modal-dialog feedback-modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '480px' }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="feedback-header-icon">
              <Flag size={18} color="#f59e0b" />
            </div>
            <h3 className="modal-title">Báo lỗi & Góp ý</h3>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={handleClose}
            title="Đóng (Esc)"
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Card Context Preview if opened from a specific card */}
          {initialContext?.cardTerm && (
            <div className="feedback-card-preview">
              <span className="feedback-card-label">Thẻ từ đang báo lỗi:</span>
              <div className="feedback-card-term">
                <strong>{initialContext.cardTerm}</strong>
                {initialContext.setTitle && (
                  <span className="feedback-set-name">· {initialContext.setTitle}</span>
                )}
              </div>
            </div>
          )}

          {/* Feedback Type Selection Pills */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" style={{ fontSize: 13, marginBottom: 8, display: 'block' }}>
              Danh mục vấn đề:
            </label>
            <div className="feedback-pills-grid">
              {FEEDBACK_TYPES.map((t) => {
                const IconComponent = t.icon;
                const isSelected = feedbackType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`feedback-pill-btn ${isSelected ? 'active' : ''}`}
                    onClick={() => setFeedbackType(t.id)}
                  >
                    <IconComponent size={14} color={isSelected ? '#ffffff' : t.color} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Message Textarea */}
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" style={{ fontSize: 13, marginBottom: 6, display: 'block' }}>
              Mô tả chi tiết (*):
            </label>
            <textarea
              className="form-textarea"
              rows={4}
              placeholder={
                feedbackType === 'pronunciation'
                  ? 'Ví dụ: Phát âm bị nuốt âm đuôi, đọc sai trọng âm...'
                  : feedbackType === 'definition'
                  ? 'Ví dụ: Nghĩa tiếng Việt chưa đúng, cần bổ sung ví dụ...'
                  : 'Mô tả cụ thể lỗi bạn gặp hoặc đóng góp của bạn...'
              }
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={isSubmitting || !!successMsg}
              style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical' }}
            />
            {!message.trim() && !successMsg && (
              <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, display: 'block' }}>
                * Vui lòng nhập mô tả chi tiết để có thể gửi phản hồi.
              </span>
            )}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)', cursor: 'pointer', userSelect: 'none' }}>
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              disabled={isSubmitting || !!successMsg}
            />
            <span>Hiển thị công khai trên trang Lỗi &amp; Góp ý cộng đồng (kèm tên hiển thị của bạn)</span>
          </label>

          {/* Alert Messages */}
          {errorMsg && (
            <div className="feedback-alert alert-error">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="feedback-alert alert-success">
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Actions */}
          <div className="modal-footer" style={{ marginTop: 8, padding: 0 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting || !message.trim() || !!successMsg}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 size={16} className="spin-animate" />
                  <span>Đang gửi...</span>
                </>
              ) : (
                <span>Gửi phản hồi</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
