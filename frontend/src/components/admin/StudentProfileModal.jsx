import React from 'react';
import { GraduationCap, BookOpen } from 'lucide-react';

export default function StudentProfileModal({ student, studentSets = [], onClose }) {
  if (!student) return null;

  return (
    <div className="admin-profile-modal-overlay" onClick={onClose}>
      <div className="admin-profile-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="admin-shield-icon-circle" style={{ width: 40, height: 40 }}>
              <GraduationCap size={22} color="#4255ff" />
            </div>
            <div>
              <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                {student.full_name}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>@{student.username}</span>
                <span className="sched-class-badge">{student.class_name}</span>
                <span className={`status-pill ${student.status}`} style={{ fontSize: 11, padding: '2px 8px' }}>
                  {student.status === 'active' ? '🟢 Tích cực' : student.status === 'warning' ? '⚠️ Cảnh báo (>3d)' : '🚨 Nguy cơ (>7d)'}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            style={{ fontSize: 18, padding: '4px 10px' }}
          >
            ✕
          </button>
        </div>

        <div className="modal-body" style={{ padding: '20px 24px', maxHeight: '70vh', overflowY: 'auto' }}>
          {/* Metrics Grid */}
          <div className="report-summary-grid" style={{ marginBottom: 20 }}>
            <div className="report-metric-card" style={{ padding: 12 }}>
              <div className="metric-title" style={{ fontSize: 11 }}>TỪ ĐÃ HỌC KỲ NÀY</div>
              <div className="metric-value" style={{ fontSize: 20, color: '#4255ff' }}>
                {student.cards_studied}
              </div>
              <div className="metric-sub">{student.reviews_count} lượt review</div>
            </div>

            <div className="report-metric-card" style={{ padding: 12 }}>
              <div className="metric-title" style={{ fontSize: 11 }}>ĐÃ THUỘC (SRS)</div>
              <div className="metric-value" style={{ fontSize: 20, color: '#10b981' }}>
                {student.mastered} / {student.total_cards}
              </div>
              <div className="metric-sub">Tỷ lệ nhớ: {student.retention_rate}%</div>
            </div>

            <div className="report-metric-card" style={{ padding: 12 }}>
              <div className="metric-title" style={{ fontSize: 11 }}>CHUỖI NGÀY HỌC</div>
              <div className="metric-value" style={{ fontSize: 20, color: '#eab308' }}>
                🔥 {student.streak} ngày
              </div>
              <div className="metric-sub">
                Hoạt động gần nhất: {student.last_active || 'Chưa ghi nhận'}
              </div>
            </div>

            <div className="report-metric-card" style={{ padding: 12 }}>
              <div className="metric-title" style={{ fontSize: 11 }}>TÀI NGUYÊN TIÊU THỤ</div>
              <div className="metric-value" style={{ fontSize: 15, color: '#a855f7', marginTop: 4 }}>
                {student.tts_count} TTS • {student.ai_count} AI
              </div>
              <div className="metric-sub">
                {student.tts_characters} ký tự âm thanh • {student.storage_kb} KB DB
              </div>
            </div>
          </div>

          {/* Student's Study Sets */}
          <div>
            <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <BookOpen size={16} color="#4255ff" />
              <span>Các Bộ Từ Vựng Của Học Viên ({studentSets.length})</span>
            </h3>

            {studentSets.length === 0 ? (
              <div className="sched-empty-card">
                Học viên này chưa tạo bộ từ vựng cá nhân nào (hoặc đang học bài qua các bộ từ chung của trung tâm).
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {studentSets.map((s) => (
                  <div key={s.id} className="schedule-item-card" style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)' }}>
                        {s.title}
                      </div>
                      <span className="sched-class-badge">
                        {s.cards ? s.cards.length : 0} từ
                      </span>
                    </div>
                    {s.description && (
                      <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '0 0 8px' }}>
                        {s.description}
                      </p>
                    )}
                    {s.cards && s.cards.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                        {s.cards.slice(0, 8).map((c, idx) => (
                          <span
                            key={c.id || idx}
                            style={{
                              fontSize: 11,
                              background: 'rgba(255,255,255,0.06)',
                              border: '1px solid var(--border-color)',
                              padding: '2px 8px',
                              borderRadius: 4,
                              color: 'var(--text-primary)',
                            }}
                          >
                            <strong>{c.term}</strong>: {c.definition}
                          </span>
                        ))}
                        {s.cards.length > 8 && (
                          <span style={{ fontSize: 11, color: 'var(--text-secondary)', alignSelf: 'center' }}>
                            +{s.cards.length - 8} từ khác...
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ padding: '14px 24px', display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
