import React from 'react';
import { RefreshCw, Edit3 } from 'lucide-react';

export default function AdminClassesTab({
  availableClasses,
  selectedClass,
  setSelectedClass,
  classProgressData,
  isClassLoading,
  editingUserId,
  setEditingUserId,
  tempClassName,
  setTempClassName,
  handleSaveClass,
}) {
  return (
    <div className="admin-classes-tab">
      {/* 4 Metric Cards */}
      {classProgressData?.summary && (
        <div className="admin-stats-grid">
          <div className="admin-stat-card" title="Học viên đang học thật tế (không tính tài khoản Quản trị viên và tài khoản chờ duyệt)">
            <div className="stat-label">Học viên đang học</div>
            <div className="stat-value">{classProgressData.summary.total_students || 0}</div>
            <div className="stat-sub">
              {selectedClass === 'all' ? 'Toàn trung tâm' : selectedClass}
            </div>
          </div>

          <div className="admin-stat-card">
            <div className="stat-label">Đã học hôm nay</div>
            <div className="stat-value" style={{ color: '#10b981' }}>
              {classProgressData.summary.studied_today || 0}
            </div>
            <div className="stat-sub">Học viên đã học bài</div>
          </div>

          <div className="admin-stat-card">
            <div className="stat-label">Chưa học</div>
            <div className="stat-value" style={{ color: '#f59e0b' }}>
              {classProgressData.summary.pending_study || 0}
            </div>
            <div className="stat-sub">Cần nhắc nhở ôn bài</div>
          </div>

          <div className="admin-stat-card">
            <div className="stat-label">Từ đã làm chủ</div>
            <div className="stat-value" style={{ color: '#6366f1' }}>
              {classProgressData.summary.total_mastered_words || 0}
            </div>
            <div className="stat-sub">Tổng số từ đã thuộc</div>
          </div>
        </div>
      )}

      {/* Class Filter Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 14px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Xem lớp:</span>
        {['all', ...availableClasses].map((cls) => (
          <button
            key={cls}
            type="button"
            className={`pill-btn ${selectedClass === cls ? 'active' : ''}`}
            onClick={() => setSelectedClass(cls)}
          >
            {cls === 'all' ? 'Toàn trung tâm' : cls}
          </button>
        ))}
      </div>

      {/* Students Table */}
      {isClassLoading ? (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
          <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
          <span>Đang tải tiến độ lớp học...</span>
        </div>
      ) : classProgressData && classProgressData.students.length > 0 ? (
        <div className="admin-table-container">
          <table className="admin-custom-table">
            <thead>
              <tr>
                <th>Học viên</th>
                <th>Lớp học</th>
                <th>Chuỗi học (Streak)</th>
                <th>Đã thuộc</th>
                <th>Cần ôn</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {classProgressData.students.map((st) => (
                <tr key={st.id}>
                  <td>
                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                      {st.full_name || st.username}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      @{st.username}
                    </div>
                  </td>
                  <td>
                    {editingUserId === st.id ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <select
                          value={tempClassName}
                          onChange={(e) => setTempClassName(e.target.value)}
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            border: '1px solid var(--border-color)',
                            color: 'var(--text-primary)',
                            borderRadius: 4,
                            fontSize: 12,
                            padding: '2px 28px 2px 6px',
                          }}
                        >
                          {availableClasses.map((cls) => (
                            <option key={cls} value={cls}>{cls}</option>
                          ))}
                          <option value="">(Chưa phân lớp)</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => handleSaveClass(st.id)}
                        >
                          ✓
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setEditingUserId(null)}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <span className="sched-class-badge">
                        {st.class_name || 'Chưa phân lớp'}
                      </span>
                    )}
                  </td>
                  <td>
                    <span style={{ color: '#eab308', fontWeight: 700 }}>
                      🔥 {st.streak || 0} ngày
                    </span>
                  </td>
                  <td style={{ color: '#10b981', fontWeight: 600 }}>{st.mastered_cards || 0} từ</td>
                  <td style={{ color: (st.due_today_count || st.due_cards || 0) > 0 ? '#f59e0b' : 'var(--text-secondary)' }}>
                    {st.due_today_count || st.due_cards || 0} từ
                  </td>
                  <td>
                    {st.has_studied_today || st.is_active_today ? (
                      <span style={{ color: '#10b981', fontSize: 12, fontWeight: 700 }}>
                        ✓ Đã học hôm nay
                      </span>
                    ) : (
                      <span style={{ color: '#939bb4', fontSize: 12 }}>
                        Chưa học
                      </span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        setEditingUserId(st.id);
                        setTempClassName(st.class_name || 'Lớp A');
                      }}
                    >
                      <Edit3 size={13} />
                      <span>Đổi lớp</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sched-empty-card">
          Chưa có học viên nào trong lớp này.
        </div>
      )}
    </div>
  );
}
