import React from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';

export default function AdminFeedbacksTab({
  feedbacks,
  feedbackFilter,
  setFeedbackFilter,
  isFeedbacksLoading,
  handleToggleFeedbackStatus,
  handleDeleteFeedback,
}) {
  return (
    <div className="admin-feedbacks-tab">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Lọc trạng thái:</span>
        {[
          { id: 'all', label: 'Tất cả' },
          { id: 'open', label: 'Chưa xử lý' },
          { id: 'resolved', label: 'Đã giải quyết' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`pill-btn ${feedbackFilter === tab.id ? 'active' : ''}`}
            onClick={() => setFeedbackFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {isFeedbacksLoading ? (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
          <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
          <span>Đang tải danh sách báo lỗi...</span>
        </div>
      ) : feedbacks.length === 0 ? (
        <div className="sched-empty-card">
          Chưa có báo lỗi hay góp ý nào trong mục này.
        </div>
      ) : (
        <div className="feedback-cards-grid">
          {feedbacks.map((fb) => (
            <div key={fb.id} className={`admin-feedback-card ${fb.status}`}>
              <div className="feedback-card-top">
                <span className="feedback-type-badge">{fb.feedback_type}</span>
                <span className={`feedback-status-pill ${fb.status}`}>
                  {fb.status === 'resolved' ? '✓ Đã giải quyết' : '⏳ Chưa xử lý'}
                </span>
              </div>

              {(fb.card_term || fb.set_title) && (
                <div className="feedback-context-box">
                  {fb.set_title && <div><strong>Bộ từ:</strong> {fb.set_title}</div>}
                  {fb.card_term && <div><strong>Từ vựng:</strong> {fb.card_term}</div>}
                </div>
              )}

              <div className="feedback-message-text">
                "{fb.message}"
              </div>

              <div className="feedback-card-footer">
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  {fb.created_at ? new Date(fb.created_at).toLocaleString('vi-VN') : ''}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => handleToggleFeedbackStatus(fb)}
                  >
                    {fb.status === 'open' ? 'Đánh dấu xong' : 'Mở lại'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ color: '#ef4444' }}
                    onClick={() => handleDeleteFeedback(fb.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
