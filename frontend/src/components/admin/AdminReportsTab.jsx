import React from 'react';
import {
  Search,
  BellRing,
  RefreshCw,
  Download,
  BookOpen,
  Trophy,
  GraduationCap,
  Activity,
  Users,
  Bell,
} from 'lucide-react';

export default function AdminReportsTab({
  availableClasses,
  reportData,
  isReportsLoading,
  reportPeriod,
  setReportPeriod,
  reportDate,
  setReportDate,
  reportMonth,
  setReportMonth,
  reportYear,
  setReportYear,
  reportClassFilter,
  setReportClassFilter,
  reportSearch,
  setReportSearch,
  reportSortBy,
  setReportSortBy,
  reportSortOrder,
  setReportSortOrder,
  loadReports,
  handleExportCsv,
  handleOpenBroadcastModal,
  handleOpenStudentReminder,
  setSelectedStudentProfile,
}) {
  return (
    <div className="admin-reports-tab">
      {/* Control & Filter Bar */}
      <div className="report-filters-bar">
        <div className="filter-row filter-row-primary">
          {/* Period Pills */}
          <div className="filter-group">
            <span className="filter-label">Chu kỳ:</span>
            <div className="filter-period-pills">
              {[
                { id: 'today', label: 'Hôm nay' },
                { id: 'week', label: 'Tuần này' },
                { id: 'month', label: 'Tháng này' },
                { id: 'year', label: 'Năm nay' },
                { id: 'all', label: 'Toàn thời gian' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`pill-btn ${reportPeriod === p.id ? 'active' : ''}`}
                  onClick={() => setReportPeriod(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Date/Month/Year Picker */}
          {reportPeriod === 'today' && (
            <div className="filter-group">
              <span className="filter-label">Ngày:</span>
              <input
                type="date"
                className="form-input report-date-picker"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
              />
            </div>
          )}
          {reportPeriod === 'month' && (
            <div className="filter-group">
              <span className="filter-label">Tháng:</span>
              <input
                type="month"
                className="form-input report-date-picker"
                value={reportMonth}
                onChange={(e) => setReportMonth(e.target.value)}
              />
            </div>
          )}
          {reportPeriod === 'year' && (
            <div className="filter-group">
              <span className="filter-label">Năm:</span>
              <select
                className="form-input report-select-picker"
                value={reportYear}
                onChange={(e) => setReportYear(e.target.value)}
              >
                {['2024', '2025', '2026', '2027'].map((yr) => (
                  <option key={yr} value={yr}>Năm {yr}</option>
                ))}
              </select>
            </div>
          )}

          {/* Class Filter */}
          <div className="filter-group">
            <span className="filter-label">Lớp:</span>
            <div className="filter-period-pills">
              {['all', ...availableClasses].map((cls) => (
                <button
                  key={cls}
                  type="button"
                  className={`pill-btn ${reportClassFilter === cls ? 'active' : ''}`}
                  onClick={() => setReportClassFilter(cls)}
                >
                  {cls === 'all' ? 'Toàn trung tâm' : cls}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="filter-row filter-row-secondary">
          {/* Search */}
          <div className="filter-search-box">
            <Search size={15} color="var(--text-secondary)" />
            <input
              type="text"
              className="report-search-input"
              placeholder="Tìm theo tên học viên, @username..."
              value={reportSearch}
              onChange={(e) => setReportSearch(e.target.value)}
            />
            {reportSearch && (
              <button
                type="button"
                className="btn-clear-search"
                onClick={() => setReportSearch('')}
              >
                ✕
              </button>
            )}
          </div>

          {/* Sort By */}
          <div className="filter-sort-group">
            <span className="filter-label">Sắp xếp:</span>
            <select
              className="form-input report-sort-select"
              value={reportSortBy}
              onChange={(e) => setReportSortBy(e.target.value)}
            >
              <option value="cards_studied">📚 Từ học nhiều nhất</option>
              <option value="mastered">🏆 Đã thuộc nhiều nhất</option>
              <option value="sets_count">📦 Bộ từ nhiều nhất</option>
              <option value="tts_count">🔊 Lượt nghe TTS</option>
              <option value="ai_count">✨ Lượt gọi AI</option>
              <option value="streak">🔥 Streak cao nhất</option>
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sort-order"
              onClick={() => setReportSortOrder(reportSortOrder === 'desc' ? 'asc' : 'desc')}
              title={reportSortOrder === 'desc' ? 'Đang giảm dần (cao xuống thấp)' : 'Đang tăng dần (thấp lên cao)'}
            >
              {reportSortOrder === 'desc' ? '↓ Giảm dần' : '↑ Tăng dần'}
            </button>
          </div>

          {/* Action Buttons */}
          <div className="filter-actions-right">
            <button
              type="button"
              className="btn btn-secondary btn-broadcast-remind"
              onClick={handleOpenBroadcastModal}
              title="Gửi thông báo đẩy nhắc học đến toàn bộ học viên"
              style={{ color: '#f59e0b', borderColor: '#f59e0b40', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <BellRing size={15} />
              <span>Nhắc học toàn bộ</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadReports}
              disabled={isReportsLoading}
            >
              <RefreshCw size={15} className={isReportsLoading ? 'spin-icon' : ''} />
              <span>Làm mới</span>
            </button>

            <button
              type="button"
              className="btn btn-primary btn-export-csv"
              onClick={handleExportCsv}
              title="Tải báo cáo dữ liệu định dạng CSV / Excel"
            >
              <Download size={15} />
              <span>Xuất CSV / Excel</span>
            </button>
          </div>
        </div>
      </div>

      {isReportsLoading && !reportData ? (
        <div style={{ textAlign: 'center', padding: '50px 0', color: 'var(--text-secondary)' }}>
          <RefreshCw size={28} className="spin-icon" style={{ margin: '0 auto 10px', display: 'block' }} />
          <span>Đang tổng hợp báo cáo tiến độ học tập...</span>
        </div>
      ) : !reportData ? (
        <div className="sched-empty-card">
          Chưa có dữ liệu báo cáo nào. Vui lòng bấm "Làm mới".
        </div>
      ) : (
        <>
          {/* 4 Executive Summary Cards */}
          <div className="report-summary-grid">
            <div className="report-metric-card">
              <div className="metric-card-header">
                <span className="metric-title">TỔNG TỪ ĐÃ HỌC</span>
                <BookOpen size={20} color="#4255ff" />
              </div>
              <div className="metric-value" style={{ color: '#4255ff' }}>
                {reportData.summary?.total_cards_studied || 0}
              </div>
              <div className="metric-sub">
                Đã thuộc {reportData.summary?.total_mastered || 0} từ (SRS Stage 3+)
              </div>
            </div>

            <div className="report-metric-card">
              <div className="metric-card-header">
                <span className="metric-title">HỌC VIÊN CHĂM CHỈ NHẤT</span>
                <Trophy size={20} color="#f59e0b" />
              </div>
              <div className="metric-value" style={{ color: '#f59e0b', fontSize: 18, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                {reportData.summary?.top_learner ? (reportData.summary.top_learner.full_name || reportData.summary.top_learner.username) : 'Chưa có'}
              </div>
              <div className="metric-sub">
                {reportData.summary?.top_learner ? (
                  <>Đã học {reportData.summary.top_learner.cards_studied} từ • 🔥 {reportData.summary.top_learner.streak} ngày streak</>
                ) : (
                  'Chưa có dữ liệu học tập'
                )}
              </div>
            </div>

            <div className="report-metric-card">
              <div className="metric-card-header">
                <span className="metric-title">BỘ TỪ & HỌC VIÊN</span>
                <GraduationCap size={20} color="#10b981" />
              </div>
              <div className="metric-value" style={{ color: '#10b981' }}>
                {reportData.summary?.total_sets || 0} bộ
              </div>
              <div className="metric-sub" title="Tổng số tài khoản học viên và quản trị viên được lưu trữ trong hệ thống">
                {reportData.summary?.total_students || 0} tài khoản trên hệ thống
              </div>
            </div>

            <div className="report-metric-card">
              <div className="metric-card-header">
                <span className="metric-title">TÀI NGUYÊN TIÊU THỤ</span>
                <Activity size={20} color="#a855f7" />
              </div>
              <div className="metric-value" style={{ color: '#a855f7', fontSize: 20 }}>
                {reportData.summary?.total_tts || 0} TTS • {reportData.summary?.total_ai || 0} AI
              </div>
              <div className="metric-sub">
                Lưu trữ DB: {reportData.summary?.total_storage_kb || 0} KB
              </div>
            </div>
          </div>

          {/* Leaderboard Podium Top 3 */}
          {reportData.leaderboard && reportData.leaderboard.length > 0 && (
            <div style={{ marginBottom: 28 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <Trophy size={20} color="#f59e0b" />
                <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>
                  Bảng Vinh Danh Top Học Viên Xuất Sắc
                </h3>
              </div>

              <div className="admin-leaderboard-grid">
                {reportData.leaderboard.map((student, idx) => {
                  const rankStyles = [
                    { medal: '🥇', label: 'Quán quân', colorClass: 'podium-gold' },
                    { medal: '🥈', label: 'Á quân', colorClass: 'podium-silver' },
                    { medal: '🥉', label: 'Quý quân', colorClass: 'podium-bronze' },
                  ][idx] || { medal: `#${idx + 1}`, label: `Top ${idx + 1}`, colorClass: '' };

                  return (
                    <div
                      key={student.id}
                      className={`leaderboard-podium-card ${rankStyles.colorClass}`}
                      onClick={() => setSelectedStudentProfile(student)}
                      title="Bấm để xem hồ sơ chi tiết"
                    >
                      <div className="podium-card-top">
                        <span className="podium-rank-badge">
                          {rankStyles.medal} {rankStyles.label}
                        </span>
                        <span className="sched-class-badge">{student.class_name || 'Lớp A'}</span>
                      </div>

                      <div className="podium-user-name" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span>{student.full_name}</span>
                        {student.role === 'admin' && (
                          <span style={{ background: '#7c3aed', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                            Admin
                          </span>
                        )}
                      </div>
                      <div className="podium-user-handle">
                        @{student.username}
                      </div>

                      <div className="podium-score-box">
                        <div className="podium-score-number">
                          {student.cards_studied}
                        </div>
                        <div className="podium-score-label">từ vựng đã học</div>
                      </div>

                      <div className="podium-stats-row">
                        <span>🔥 {student.streak} ngày</span>
                        <span>✓ {student.mastered} thuộc</span>
                        <span>🎯 {student.retention_rate}% nhớ</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Full Students Data Table */}
          <div style={{ marginBottom: 24 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={18} color="#4255ff" />
                <span>Chi Tiết Toàn Bộ Người Dùng ({reportData.students?.length || 0})</span>
              </h3>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Chu kỳ: {reportData.summary?.start_date || 'Toàn bộ'} {reportData.summary?.end_date ? `→ ${reportData.summary.end_date}` : ''}
              </span>
            </div>

            {reportData.students && reportData.students.length > 0 ? (
              <div className="admin-table-container">
                <table className="admin-custom-table">
                  <thead>
                    <tr>
                      <th style={{ width: 60, textAlign: 'center' }}>Hạng</th>
                      <th>Người dùng</th>
                      <th>Từ đã học</th>
                      <th>Đã thuộc (SRS)</th>
                      <th>Bộ từ</th>
                      <th>Chuỗi học</th>
                      <th>Tài nguyên web</th>
                      <th>Tình trạng</th>
                      <th style={{ textAlign: 'center' }}>Hồ sơ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportData.students.map((st) => (
                      <tr key={st.id}>
                        <td style={{ textAlign: 'center' }}>
                          <span className={`rank-pill ${st.rank === 1 ? 'rank-gold' : st.rank === 2 ? 'rank-silver' : st.rank === 3 ? 'rank-bronze' : ''}`}>
                            {st.rank === 1 ? '🥇 1' : st.rank === 2 ? '🥈 2' : st.rank === 3 ? '🥉 3' : `#${st.rank}`}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>{st.full_name}</span>
                            {st.role === 'admin' && (
                              <span style={{ background: '#7c3aed', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                                Admin
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>@{st.username}</span>
                            <span className="sched-class-badge" style={{ fontSize: 10, padding: '1px 6px' }}>
                              {st.class_name}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700, color: 'var(--accent-blue)' }}>
                            {st.cards_studied} từ
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {st.reviews_count} lượt ôn
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, color: '#10b981' }}>
                            {st.mastered} từ
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            🎯 {st.retention_rate}% nhớ
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>
                            {st.sets_count} bộ
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                            {st.total_cards} từ vựng
                          </div>
                        </td>
                        <td>
                          <span style={{ color: '#eab308', fontWeight: 700 }}>
                            🔥 {st.streak} ngày
                          </span>
                        </td>
                        <td>
                          <div className="resource-badges-wrap">
                            <span className="resource-badge tts" title={`${st.tts_characters} ký tự âm thanh`}>
                              🔊 {st.tts_count} ({st.tts_characters} kt)
                            </span>
                            <span className="resource-badge ai" title="Số lượt sinh định nghĩa/ví dụ AI">
                              ✨ {st.ai_count}
                            </span>
                            <span className="resource-badge db" title="Dung lượng bộ từ trên DB">
                              💾 {st.storage_kb} KB
                            </span>
                          </div>
                        </td>
                        <td>
                          <span className={`status-pill ${st.status}`}>
                            {st.status === 'active'
                              ? '🟢 Tích cực'
                              : st.status === 'warning'
                              ? '⚠️ Cảnh báo (>3d)'
                              : '🚨 Nguy cơ (>7d)'}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => setSelectedStudentProfile(st)}
                              title="Xem hồ sơ học tập và các bộ từ"
                              style={{ padding: '4px 8px', fontSize: 11 }}
                            >
                              <span>Chi tiết</span>
                            </button>
                            {st.role !== 'admin' && (
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                onClick={() => handleOpenStudentReminder(st)}
                                title={st.has_push ? `Gửi thông báo nhắc học đến ${st.full_name || st.username} (Đã bật thông báo 📱)` : `Gửi thông báo nhắc học đến ${st.full_name || st.username} (Chưa bật thông báo)`}
                                style={{ padding: '4px 8px', fontSize: 11, color: '#f59e0b', borderColor: '#f59e0b40', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <Bell size={12} />
                                <span>Nhắc học</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="sched-empty-card">
                Không tìm thấy học viên nào phù hợp với bộ lọc hiện tại.
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
