import React from 'react';
import {
  Plus,
  Sparkles,
  Trash2,
  RefreshCw,
  Clock,
  CalendarDays,
} from 'lucide-react';

export default function AdminSchedulesTab({
  schedules,
  scheduleClassFilter,
  setScheduleClassFilter,
  isSchedulesLoading,
  isAddScheduleOpen,
  setIsAddScheduleOpen,
  newScheduleSetId,
  setNewScheduleSetId,
  newScheduleClass,
  setNewScheduleClass,
  newScheduleDate,
  setNewScheduleDate,
  newScheduleNote,
  setNewScheduleNote,
  isSubmittingSchedule,
  allAvailableSets,
  availableClasses,
  simulatedDate,
  currentDateEffective,
  getTodayISO,
  getOffsetDateISO,
  onSetSimulatedDate,
  loadSchedules,
  handleCreateSchedule,
  handleDeleteSchedule,
  handleSeedMockSchedules,
  handleClearAllSchedules,
}) {
  return (
    <div className="admin-sched-tab-content">
      {/* Quick Action Top Bar */}
      <div className="admin-sched-action-bar">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setIsAddScheduleOpen(!isAddScheduleOpen)}
          >
            <Plus size={16} />
            <span>{isAddScheduleOpen ? 'Đóng form đăng bài' : '➕ Đăng bài tập mới'}</span>
          </button>

          {import.meta.env.DEV && (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-mock-seed"
                onClick={handleSeedMockSchedules}
                title="Sinh ngay 7 ngày lịch học mẫu (Hôm qua, Hôm nay, Ngày mai) để kiểm thử tức thì"
              >
                <Sparkles size={16} color="#eab308" />
                <span>🎲 Tạo lịch mẫu 7 ngày</span>
              </button>

              {schedules.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={handleClearAllSchedules}
                  style={{ color: '#ef4444' }}
                  title="Xóa toàn bộ lịch học"
                >
                  <Trash2 size={16} />
                  <span>Xóa sạch lịch</span>
                </button>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={loadSchedules}
          disabled={isSchedulesLoading}
        >
          <RefreshCw size={15} className={isSchedulesLoading ? 'spin-icon' : ''} />
          <span>Làm mới</span>
        </button>
      </div>

      {/* Time-Travel Tester Card (Chỉ khả dụng trong môi trường Development) */}
      {import.meta.env.DEV && (
        <div className="time-travel-card">
          <div className="time-travel-title">
            <Clock size={16} color="#f59e0b" />
            <span>🕒 Bộ Công Cụ Giả Lập Ngày (Time-Travel Tester)</span>
          </div>
          <p className="time-travel-desc">
            Mô phỏng ngày bất kỳ để kiểm tra xem bài học nào sẽ được <strong>tự động raise lên đầu trang và kích hoạt học ngay</strong> cho học viên!
          </p>
          <div className="time-travel-btn-row">
            <button
              type="button"
              className={`btn-time-travel ${!simulatedDate || simulatedDate === getTodayISO() ? 'active' : ''}`}
              onClick={() => onSetSimulatedDate && onSetSimulatedDate('')}
            >
              Hôm nay (Thực tế: {getTodayISO()})
            </button>
            <button
              type="button"
              className={`btn-time-travel ${simulatedDate === getOffsetDateISO(-1) ? 'active' : ''}`}
              onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(-1))}
            >
              Hôm qua (-1d)
            </button>
            <button
              type="button"
              className={`btn-time-travel ${simulatedDate === getOffsetDateISO(1) ? 'active' : ''}`}
              onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(1))}
            >
              Ngày mai (+1d)
            </button>
            <button
              type="button"
              className={`btn-time-travel ${simulatedDate === getOffsetDateISO(2) ? 'active' : ''}`}
              onClick={() => onSetSimulatedDate && onSetSimulatedDate(getOffsetDateISO(2))}
            >
              Ngày kia (+2d)
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Chọn ngày:</span>
              <input
                type="date"
                value={currentDateEffective}
                onChange={(e) => onSetSimulatedDate && onSetSimulatedDate(e.target.value)}
                style={{
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                  borderRadius: 6,
                  padding: '4px 8px',
                  fontSize: 12,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Create Form */}
      {isAddScheduleOpen && (
        <form onSubmit={handleCreateSchedule} className="admin-sched-form">
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 14px', color: 'var(--text-primary)' }}>
            Phân Bổ Lịch Học Cho Lớp
          </h3>

          <div className="sched-form-grid">
            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Chọn Bộ Từ Vựng *
              </label>
              <select
                value={newScheduleSetId}
                onChange={(e) => setNewScheduleSetId(e.target.value)}
                required
                className="sched-form-select"
              >
                <option value="">-- Chọn một bộ từ --</option>
                {allAvailableSets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({s.cards ? s.cards.length : 0} từ)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Lớp Áp Dụng *
              </label>
              <select
                value={newScheduleClass}
                onChange={(e) => setNewScheduleClass(e.target.value)}
                className="sched-form-select"
              >
                <option value="all">Toàn trung tâm (Tất cả lớp)</option>
                {availableClasses.map((cls) => (
                  <option key={cls} value={cls}>{cls}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                Ngày Học (YYYY-MM-DD) *
              </label>
              <input
                type="date"
                value={newScheduleDate}
                onChange={(e) => setNewScheduleDate(e.target.value)}
                required
                className="sched-form-input"
              />
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            <label style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Ghi Chú / Lời Dặn Của Giáo Viên (Tùy chọn)
            </label>
            <input
              type="text"
              placeholder="Ví dụ: ⭐ BÀI HỌC HÔM NAY: Nắm vững 18 từ vựng giao tiếp quan trọng..."
              value={newScheduleNote}
              onChange={(e) => setNewScheduleNote(e.target.value)}
              className="sched-form-input"
            />
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmittingSchedule}
            >
              {isSubmittingSchedule ? 'Đang phân bổ...' : '✓ Xác nhận Phân Bổ Lịch Học'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIsAddScheduleOpen(false)}
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {/* Class Filter Pills */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 14px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>Lọc theo lớp:</span>
        {['all', ...availableClasses].map((cls) => (
          <button
            key={cls}
            type="button"
            className={`pill-btn ${scheduleClassFilter === cls ? 'active' : ''}`}
            onClick={() => setScheduleClassFilter(cls)}
          >
            {cls === 'all' ? 'Tất cả lớp' : cls}
          </button>
        ))}
      </div>

      {/* Schedules Timeline List */}
      {isSchedulesLoading ? (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-secondary)' }}>
          <RefreshCw size={24} className="spin-icon" style={{ margin: '0 auto 8px', display: 'block' }} />
          <span>Đang tải lịch học...</span>
        </div>
      ) : schedules.length === 0 ? (
        <div className="sched-empty-card">
          <CalendarDays size={40} color="#939bb4" style={{ margin: '0 auto 12px', display: 'block', opacity: 0.5 }} />
          <h4 style={{ margin: '0 0 6px', color: 'var(--text-primary)' }}>Chưa có lịch học nào</h4>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Hãy bấm <strong>"➕ Đăng bài tập mới"</strong> hoặc <strong>"🎲 Tạo lịch mẫu 7 ngày"</strong> để kiểm thử tức thì!
          </p>
        </div>
      ) : (
        <div className="sched-cards-list">
          {schedules.map((sc) => {
            const isToday = sc.scheduled_date === currentDateEffective;
            const isPast = sc.scheduled_date < currentDateEffective;

            return (
              <div
                key={sc.id}
                className={`schedule-item-card ${isToday ? 'is-today' : ''} ${isPast ? 'is-past' : ''}`}
              >
                <div className="sched-card-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="sched-date-label">{sc.scheduled_date}</span>
                    {isToday && (
                      <span className="sched-today-pill">🔥 HÔM NAY (RAISE LÊN)</span>
                    )}
                    {isPast && (
                      <span className="sched-past-pill">Đã qua</span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="sched-delete-btn"
                    onClick={() => handleDeleteSchedule(sc.id, sc.set_title)}
                    title="Xóa lịch học này"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="sched-card-body">
                  <div className="sched-set-title-row">
                    <span className="sched-set-title">{sc.set_title}</span>
                    <span className="sched-class-badge">
                      {sc.class_name === 'all' ? 'Toàn trung tâm' : sc.class_name}
                    </span>
                  </div>

                  {sc.note && (
                    <div className="sched-note-text">
                      📝 {sc.note}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
