import React from 'react';
import { Bell, RefreshCw } from 'lucide-react';

export default function StudentReminderModal({
  student,
  title,
  body,
  isSubmitting,
  onTitleChange,
  onBodyChange,
  onSubmit,
  onClose,
}) {
  if (!student) return null;

  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.7)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1300,
        padding: 16,
      }}
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        className="modal-content"
        style={{
          backgroundColor: 'var(--bg-surface, #1e1e38)',
          borderRadius: 12,
          maxWidth: 520,
          width: '100%',
          border: '1px solid var(--border-color, #2e3856)',
          boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header" style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={18} color="#f59e0b" />
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Gửi Nhắc Nhở: {student.full_name || student.username}
            </h3>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            disabled={isSubmitting}
            style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: 16 }}
          >
            ✕
          </button>
        </div>

        <form onSubmit={onSubmit}>
          <div style={{ padding: 20 }}>
            <div style={{ marginBottom: 14, padding: '10px 14px', borderRadius: 8, background: student.has_push ? 'rgba(16, 185, 129, 0.1)' : 'rgba(234, 179, 8, 0.1)', border: `1px solid ${student.has_push ? '#10b98140' : '#eab30840'}`, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
              <span>{student.has_push ? '📱' : '🔕'}</span>
              <span style={{ color: student.has_push ? '#10b981' : '#eab308' }}>
                {student.has_push
                  ? `Học viên đã bật thông báo (${student.push_devices || 1} thiết bị). Thông báo sẽ xuất hiện ngay trên màn hình!`
                  : 'Học viên chưa bật thông báo đẩy trên trình duyệt. Lời nhắc sẽ sẵn sàng ngay khi học viên kích hoạt lại.'}
              </span>
            </div>

            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Tiêu đề thông báo
              </label>
              <input
                type="text"
                className="form-input"
                style={{ width: '100%' }}
                value={title}
                onChange={(e) => onTitleChange(e.target.value)}
                placeholder="Nhập tiêu đề..."
                required
                disabled={isSubmitting}
              />
            </div>

            <div style={{ marginBottom: 8 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Nội dung lời nhắc
              </label>
              <textarea
                className="form-input"
                style={{ width: '100%', minHeight: 80, resize: 'vertical' }}
                value={body}
                onChange={(e) => onBodyChange(e.target.value)}
                placeholder="Nhập nội dung nhắc nhở..."
                required
                disabled={isSubmitting}
              />
            </div>
          </div>

          <div style={{ padding: '12px 20px', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f59e0b', borderColor: '#f59e0b' }}
            >
              {isSubmitting ? (
                <>
                  <RefreshCw size={14} className="spin-icon" />
                  <span>Đang gửi...</span>
                </>
              ) : (
                <>
                  <Bell size={14} />
                  <span>Gửi nhắc nhở</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
