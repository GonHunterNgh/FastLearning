import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Zap, Plus, PlusCircle, Settings, Folder, Sun, Moon, LogIn, LogOut, Shield, GraduationCap, User, Menu, X, Sparkles, Flame, Bell, Rocket, ArrowRight, MessageSquare, Calendar, Clock, ChevronDown, BarChart3, HelpCircle } from 'lucide-react';

export default function Header({
  sets = [],
  activeSetId,
  onSelectSet,
  onOpenCreateSet,
  onOpenAiGenerate,
  onOpenImport,
  onOpenSettings,
  onOpenHelp = null,
  folders = [],
  activeFolderId = null,
  onOpenFolders,
  onClearFolderFilter,
  theme = 'dark',
  onToggleTheme,
  user = null,
  pendingUsersCount = 0,
  streakCount = 0,
  dueSets = [],
  topDueSet = null,
  todaySchedules = [],
  simulatedDate = '',
  onSetSimulatedDate,
  onStartSetDue,
  onOpenDailyDueModal,
  onOpenAuth,
  onOpenAdmin,
  adminViewMode = 'dashboard',
  onToggleAdminViewMode,
  onLogout,
  onOpenFeedback,
  onOpenAnalytics,
}) {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isCreateMenuOpen, setIsCreateMenuOpen] = useState(false);
  const notifRef = useRef(null);
  const createMenuRef = useRef(null);

  const activeFolder = folders.find((f) => f.id === activeFolderId);
  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0];

  // Close popovers when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setIsNotifOpen(false);
      }
      if (createMenuRef.current && !createMenuRef.current.contains(e.target)) {
        setIsCreateMenuOpen(false);
      }
    }
    if (isNotifOpen || isCreateMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isNotifOpen, isCreateMenuOpen]);


  return (
    <header className="app-header">
      <div className="header-container">
        <div className="header-left">
          <div className="logo-brand">
            <div className="logo-icon">
              <Zap size={20} fill="#ffffff" />
            </div>
            <span>QuizFast</span>
          </div>

          <div className="set-selector-wrap" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {activeFolder && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11,
                  fontWeight: 700,
                  color: activeFolder.color || '#7282ff',
                  background: 'rgba(66, 85, 255, 0.12)',
                  padding: '4px 8px',
                  borderRadius: 6,
                  border: `1px solid ${activeFolder.color || 'rgba(66, 85, 255, 0.3)'}`,
                  whiteSpace: 'nowrap',
                }}
                title={`Đang lọc theo thư mục: ${activeFolder.name}`}
              >
                <Folder size={12} color={activeFolder.color || '#7282ff'} />
                <span style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {activeFolder.name}
                </span>
              </div>
            )}
            <select
              className="set-select-btn"
              value={activeSetId || ''}
              onChange={(e) => onSelectSet(e.target.value)}
            >
              {sets.length === 0 ? (
                <option value="" disabled>
                  (Thư mục trống)
                </option>
              ) : (
                sets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.isScheduledToday ? `⭐ [Lịch hôm nay] ${s.title}` : s.title}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        <div className="header-right">
          {/* Desktop Actions (Hidden on screens <= 768px via CSS) */}
          <div className="header-desktop-actions">
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onOpenFolders}
                title="Quản lý thư mục học phần"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  borderTopRightRadius: activeFolder ? 0 : undefined,
                  borderBottomRightRadius: activeFolder ? 0 : undefined,
                }}
              >
                <Folder size={17} color={activeFolder ? (activeFolder.color || '#4255ff') : '#939bb4'} />
                <span>{activeFolder ? activeFolder.name : 'Thư mục'}</span>
                {activeFolder && (
                  <span style={{ fontSize: 10, background: 'rgba(66, 85, 255, 0.25)', color: '#7282ff', padding: '1px 6px', borderRadius: 8, fontWeight: 700 }}>
                    {sets.length}
                  </span>
                )}
              </button>
              {activeFolder && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onClearFolderFilter) onClearFolderFilter();
                  }}
                  title="Xem tất cả bộ từ"
                  style={{
                    padding: '0 8px',
                    borderLeft: 'none',
                    borderTopLeftRadius: 0,
                    borderBottomLeftRadius: 0,
                    color: '#ff725b',
                    height: 38,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Unified Create / Import Dropdown */}
            <div className="header-create-wrapper" ref={createMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn btn-primary header-create-btn"
                onClick={() => setIsCreateMenuOpen((prev) => !prev)}
                title="Tạo hoặc nhập bộ từ mới"
                aria-label="Tạo hoặc nhập bộ từ mới"
                aria-expanded={isCreateMenuOpen}
                style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 10px', height: 38, minWidth: 42, justifyContent: 'center' }}
              >
                <Plus size={19} />
                <ChevronDown size={13} style={{ opacity: 0.8, transform: isCreateMenuOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
              </button>

              {isCreateMenuOpen && (
                <div className="header-create-dropdown">
                  <button
                    type="button"
                    className="create-dropdown-item"
                    onClick={() => {
                      setIsCreateMenuOpen(false);
                      onOpenCreateSet();
                    }}
                  >
                    <div className="create-dropdown-icon" style={{ background: 'rgba(66, 85, 255, 0.15)', color: '#4255ff' }}>
                      <PlusCircle size={18} />
                    </div>
                    <div className="create-dropdown-text">
                      <div className="create-dropdown-title">
                        <span>Tạo bộ từ</span>
                        <span className="kbd">N</span>
                      </div>
                      <div className="create-dropdown-desc">Tự nhập từ và nghĩa</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    className="create-dropdown-item"
                    onClick={() => {
                      setIsCreateMenuOpen(false);
                      onOpenAiGenerate();
                    }}
                  >
                    <div className="create-dropdown-icon" style={{ background: 'rgba(168, 85, 247, 0.15)', color: '#a855f7' }}>
                      <Sparkles size={18} />
                    </div>
                    <div className="create-dropdown-text">
                      <div className="create-dropdown-title">
                        <span>Tạo bằng AI</span>
                        <span className="kbd" style={{ background: 'rgba(168, 85, 247, 0.2)', color: '#c084fc' }}>A</span>
                      </div>
                      <div className="create-dropdown-desc">Tự động gợi ý từ & ví dụ theo chủ đề</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    className="create-dropdown-item"
                    onClick={() => {
                      setIsCreateMenuOpen(false);
                      onOpenImport();
                    }}
                  >
                    <div className="create-dropdown-icon" style={{ background: 'rgba(6, 182, 212, 0.15)', color: '#06b6d4' }}>
                      <Plus size={18} />
                    </div>
                    <div className="create-dropdown-text">
                      <div className="create-dropdown-title">
                        <span>Nhập từ Quizlet / Sheet</span>
                        <span className="kbd">I</span>
                      </div>
                      <div className="create-dropdown-desc">Lấy từ link Quizlet, Google Sheets hoặc văn bản</div>
                    </div>
                  </button>
                </div>
              )}
            </div>


            {/* Admin Management / View Switcher Button */}
            {user && user.role === 'admin' && (
              adminViewMode === 'dashboard' ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-switch-view"
                  onClick={() => onToggleAdminViewMode && onToggleAdminViewMode('student')}
                  title="Chuyển sang trải nghiệm giao diện như một học viên"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    borderColor: '#7282ff',
                    color: '#7282ff',
                    background: 'rgba(66, 85, 255, 0.12)',
                    fontWeight: 600,
                  }}
                >
                  <GraduationCap size={16} color="#7282ff" />
                  <span>Xem như Học viên</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-admin-shield"
                  onClick={() => (onToggleAdminViewMode ? onToggleAdminViewMode('dashboard') : (onOpenAdmin && onOpenAdmin()))}
                  title="Quay lại không gian quản trị Hệ Thống"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    borderColor: '#10b981',
                    color: '#10b981',
                    background: 'rgba(16, 185, 129, 0.12)',
                    fontWeight: 700,
                    position: 'relative',
                  }}
                >
                  <Shield size={16} color="#10b981" />
                  <span>Quản trị Hệ Thống</span>
                  {pendingUsersCount > 0 && (
                    <span
                      style={{
                        background: '#eab308',
                        color: '#000000',
                        fontSize: 10,
                        fontWeight: 800,
                        padding: '1px 5px',
                        borderRadius: 8,
                      }}
                    >
                      {pendingUsersCount}
                    </span>
                  )}
                </button>
              )
            )}

            {/* User Profile or Login Button */}
            {user ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    background: 'rgba(255, 255, 255, 0.06)',
                    borderRadius: 8,
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                  }}
                  title={`Đang đăng nhập: ${user.full_name || user.username} (${user.role === 'admin' ? 'Quản trị viên' : 'Học viên'})`}
                >
                  <User size={15} color="var(--accent-blue)" />
                  <span>{user.full_name || user.username}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={onLogout}
                  title="Đăng xuất"
                  style={{ padding: 6 }}
                >
                  <LogOut size={17} />
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <a
                  href="/landing-quizfast-public.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-ghost btn-sm"
                  title="Xem trang giới thiệu tính năng & phương pháp học QuizFast"
                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, textDecoration: 'none', color: 'var(--text-secondary)' }}
                >
                  <Rocket size={15} color="var(--accent-blue)" />
                  <span>Giới thiệu</span>
                </a>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onOpenAuth}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <LogIn size={15} />
                  <span>Đăng nhập</span>
                </button>
              </div>
            )}

            {/* Notification Bell Button & Popover (Logged-in users only) */}
            {user && (
              <div className="header-notif-wrapper" ref={notifRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`btn btn-icon header-notif-btn ${(dueSets.length > 0 || todaySchedules.length > 0) ? 'has-due' : ''}`}
                  onClick={() => setIsNotifOpen((prev) => !prev)}
                  title={(dueSets.length > 0 || todaySchedules.length > 0) ? `${dueSets.length + todaySchedules.length} thông báo học tập hôm nay` : 'Không có thông báo'}
                  aria-label="Thông báo học phần tới hạn"
                  aria-expanded={isNotifOpen}
                  style={{ position: 'relative' }}
                >
                  <Bell size={18} color={(dueSets.length > 0 || todaySchedules.length > 0) ? '#ff725b' : 'var(--text-secondary)'} />
                  {(dueSets.length > 0 || todaySchedules.length > 0) && (
                    <span className="header-notif-badge">{dueSets.length + todaySchedules.length}</span>
                  )}
                </button>

                {isNotifOpen && (
                  <div className="header-notif-dropdown">
                    <div className="notif-dropdown-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Bell size={16} color="#ff725b" />
                        <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>Nhiệm Vụ & Ôn Tập Hôm Nay</span>
                      </div>
                      <span className="notif-count-tag">{dueSets.length + todaySchedules.length} mục</span>
                    </div>

                    <div className="notif-dropdown-body">
                      {/* 1. SCHEDULED SETS SECTION (Raised prominently) */}
                      {todaySchedules.length > 0 && (
                        <div className="notif-scheduled-section">
                          <div className="notif-scheduled-header">
                            <Calendar size={13} color="#f59e0b" />
                            <span>BÀI HỌC THEO LỊCH HÔM NAY ({todaySchedules.length})</span>
                          </div>
                          {todaySchedules.map((sc) => (
                            <div key={sc.id} className="notif-scheduled-card">
                              <div className="notif-sched-badge-row">
                                <span className="notif-sched-class-pill">
                                  {sc.class_name === 'all' ? 'Toàn trung tâm' : sc.class_name}
                                </span>
                                <span className="notif-sched-tag">📢 Bài tập mới từ giáo viên</span>
                              </div>
                              <div className="notif-sched-title" style={{ fontSize: 13, fontWeight: 700 }}>
                                Giáo viên đã đăng bài: <strong style={{ color: 'var(--accent-blue-light, #7282ff)' }}>{sc.set_title}</strong>
                              </div>
                              <div className="notif-sched-note" style={{ color: 'var(--text-secondary)', fontSize: 12, margin: '4px 0 8px' }}>
                                {sc.note ? `📝 "${sc.note}"` : 'Hãy vào học và luyện tập bộ từ này ngay hôm nay nhé!'}
                              </div>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm notif-top-action-btn"
                                onClick={() => {
                                  setIsNotifOpen(false);
                                  if (onSelectSet) onSelectSet(sc.set_id);
                                }}
                              >
                                <Rocket size={13} />
                                <span>Vào học bộ từ này ngay</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {dueSets.length === 0 && todaySchedules.length === 0 ? (
                        <div className="notif-empty-state">
                          <span>🎉 Tuyệt vời! Bạn không có lịch học hay bài tập quá hạn nào hôm nay.</span>
                        </div>
                      ) : (
                        <>
                          {/* Top priority due set */}
                          {topDueSet && (
                            <div className="notif-top-set-item">
                              <div className="notif-top-badge">
                                <span>⚡ Ưu tiên ôn tập</span>
                                {topDueSet.oldestOverdueDays > 0 && (
                                  <span className="overdue-chip">Trễ {topDueSet.oldestOverdueDays} ngày</span>
                                )}
                              </div>
                              <div className="notif-set-title">{topDueSet.title}</div>
                              <div className="notif-set-meta">
                                <span className="notif-due-badge">{topDueSet.dueCount} từ cần ôn</span>
                                <span className="notif-total-badge">/ {topDueSet.totalCards} từ</span>
                              </div>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm notif-top-action-btn"
                                onClick={() => {
                                  setIsNotifOpen(false);
                                  if (onStartSetDue) onStartSetDue(topDueSet.id);
                                }}
                              >
                                <Rocket size={14} />
                                <span>Học ngay</span>
                              </button>
                            </div>
                          )}

                          {/* Other due sets */}
                          {dueSets.length > 1 && (
                            <div className="notif-other-section">
                              <div className="notif-other-label">Các bộ từ khác ({dueSets.length - 1}):</div>
                              <div className="notif-other-list">
                                {dueSets.slice(1).map((s) => (
                                  <div
                                    key={s.id}
                                    className="notif-set-item"
                                    onClick={() => {
                                      setIsNotifOpen(false);
                                      if (onStartSetDue) onStartSetDue(s.id);
                                    }}
                                  >
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                      <div className="notif-sub-title">{s.title}</div>
                                      <div className="notif-sub-meta">
                                        <span className="notif-due-pill">{s.dueCount} từ đến hạn</span>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setIsNotifOpen(false);
                                        if (onStartSetDue) onStartSetDue(s.id);
                                      }}
                                      title={`Học ${s.title}`}
                                    >
                                      <ArrowRight size={14} />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Time-Travel Indicator Chip (Admin or dev test only) */}
            {user && simulatedDate && (
              <div
                className="header-simulated-date-chip"
                title={`Đang trong chế độ kiểm thử ngày: ${simulatedDate}. Nhấp để trở về ngày thực tế.`}
                onClick={() => {
                  if (onSetSimulatedDate) onSetSimulatedDate('');
                }}
              >
                <Clock size={13} color="#f59e0b" />
                <span>Test: {simulatedDate}</span>
                <X size={12} />
              </div>
            )}

            {/* Streak Badge (Desktop - Logged-in users only) */}
            {user && (
              <div
                className="header-streak-badge"
                title={`Chuỗi học tập liên tiếp: ${streakCount || 0} ngày`}
              >
                <Flame size={14} color="#ff725b" />
                <span>{streakCount || 0}</span>
              </div>
            )}


            {/* Utility Quick Actions Group */}
            <div className="header-utility-group">
              {/* Theme Toggle Button */}
              <button
                type="button"
                className="btn btn-icon btn-theme-toggle"
                onClick={onToggleTheme}
                title={theme === 'dark' ? 'Chuyển sang giao diện Sáng (Light Mode)' : 'Chuyển sang giao diện Tối (Dark Mode)'}
                aria-label="Chuyển đổi giao diện Sáng / Tối"
              >
                {theme === 'dark' ? <Sun size={18} color="#ffcd1f" /> : <Moon size={18} color="#4255ff" />}
              </button>

              {/* Feedback / Bug Report Button (Logged-in users only) */}
              {user && (
                <button
                  type="button"
                  className="btn btn-icon btn-ghost header-feedback-btn"
                  onClick={onOpenFeedback}
                  title="Báo lỗi hoặc đóng góp ý kiến"
                  aria-label="Báo lỗi & Góp ý"
                >
                  <MessageSquare size={18} />
                </button>
              )}

              {/* Analytics Progress Button */}
              {onOpenAnalytics && (
                <button
                  type="button"
                  className="btn btn-icon btn-ghost header-analytics-btn"
                  onClick={onOpenAnalytics}
                  title="Xem Bảng phân tích tiến độ &amp; chu kỳ ghi nhớ"
                  aria-label="Phân tích tiến độ"
                >
                  <BarChart3 size={18} color="var(--accent-blue)" />
                </button>
              )}

              {/* Settings Button */}
              <button
                className="btn btn-icon"
                onClick={onOpenSettings}
                title="Cài đặt API Key & Tùy chọn"
                aria-label="Cài đặt"
              >
                <Settings size={18} />
              </button>

              {/* Help / Onboarding Button */}
              {onOpenHelp && (
                <button
                  type="button"
                  className="btn btn-icon btn-ghost header-help-btn"
                  onClick={onOpenHelp}
                  title="Trợ giúp & Hướng dẫn"
                  aria-label="Trợ giúp & Hướng dẫn"
                >
                  <HelpCircle size={18} />
                </button>
              )}
            </div>
          </div>


          {/* Mobile Admin Mode Quick Switcher */}
          {user && user.role === 'admin' && (
            <button
              type="button"
              className="btn btn-icon btn-admin-shield"
              onClick={() => onToggleAdminViewMode && onToggleAdminViewMode(adminViewMode === 'dashboard' ? 'student' : 'dashboard')}
              title={adminViewMode === 'dashboard' ? 'Xem như Học viên' : 'Quay lại Quản trị Hệ Thống'}
              style={{ marginRight: 4, color: adminViewMode === 'dashboard' ? '#7282ff' : '#10b981' }}
            >
              {adminViewMode === 'dashboard' ? <GraduationCap size={19} /> : <Shield size={19} />}
            </button>
          )}

          {/* Mobile Menu Toggle Button (Visible only on screens <= 768px via CSS) */}
          <button
            type="button"
            className="btn btn-icon mobile-menu-toggle"
            onClick={() => setIsDrawerOpen(true)}
            aria-label="Mở menu điều hướng"
            style={{ position: 'relative' }}
          >
            <Menu size={22} />
            {pendingUsersCount > 0 && user?.role === 'admin' && (
              <span className="mobile-menu-badge">{pendingUsersCount}</span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile Slide-Out Drawer Portaled to document.body */}
      {isDrawerOpen && typeof document !== 'undefined' && createPortal(
        <div className="mobile-drawer-overlay" onClick={() => setIsDrawerOpen(false)}>
          <div className="mobile-drawer-content" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-header">
              <div className="logo-brand">
                <div className="logo-icon">
                  <Zap size={18} fill="#ffffff" />
                </div>
                <span>QuizFast</span>
              </div>
              <button className="btn btn-icon btn-ghost" onClick={() => setIsDrawerOpen(false)} aria-label="Đóng menu">
                <X size={20} />
              </button>
            </div>

            {/* User Profile Card in Drawer */}
            <div className="mobile-drawer-user-section">
              {user ? (
                <div className="mobile-drawer-user-card">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="mobile-drawer-avatar">
                      <User size={18} color="#ffffff" />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                      <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-primary)', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                        {user.full_name || user.username}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        @{user.username} • {user.role === 'admin' ? '👑 Admin' : 'Học viên'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      setIsDrawerOpen(false);
                      onLogout();
                    }}
                    style={{ color: 'var(--accent-red)', padding: '6px 10px', fontSize: 13, gap: 4, marginTop: 8 }}
                  >
                    <LogOut size={15} />
                    <span>Đăng xuất</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%', justifyContent: 'center', padding: '12px', fontSize: 14 }}
                  onClick={() => {
                    setIsDrawerOpen(false);
                    onOpenAuth();
                  }}
                >
                  <LogIn size={16} />
                  <span>Đăng nhập / Đăng ký</span>
                </button>
              )}
            </div>

            {/* Mobile Navigation List */}
            <div className="mobile-drawer-nav-list">
              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenFolders();
                }}
              >
                <Folder size={18} color="#4255ff" />
                <span>Thư mục học phần</span>
                {activeFolder && <span className="drawer-badge">{activeFolder.name}</span>}
              </button>

              {user && dueSets.length > 0 && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    if (onOpenDailyDueModal) {
                      onOpenDailyDueModal();
                    } else {
                      setIsNotifOpen(true);
                    }
                  }}
                >
                  <Bell size={18} color="#ff725b" />
                  <span>Bộ từ cần ôn hôm nay</span>
                  <span className="drawer-badge badge-warning" style={{ background: 'rgba(255, 114, 91, 0.2)', color: '#ff725b' }}>
                    {dueSets.length} bộ
                  </span>
                </button>
              )}

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenCreateSet();
                }}
              >
                <PlusCircle size={18} color="#22c55e" />
                <span>Tạo học phần mới</span>
              </button>

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenAiGenerate();
                }}
              >
                <Sparkles size={18} color="#a855f7" />
                <span>Tạo học phần bằng AI</span>
              </button>

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenImport();
                }}
              >
                <Plus size={18} color="#06b6d4" />
                <span>Nhập từ Quizlet / Sheet</span>
              </button>

              {user && user.role === 'admin' && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    if (onToggleAdminViewMode) {
                      onToggleAdminViewMode(adminViewMode === 'dashboard' ? 'student' : 'dashboard');
                    } else if (onOpenAdmin) {
                      onOpenAdmin();
                    }
                  }}
                >
                  {adminViewMode === 'dashboard' ? (
                    <>
                      <GraduationCap size={18} color="#7282ff" />
                      <span>Xem giao diện học viên</span>
                    </>
                  ) : (
                    <>
                      <Shield size={18} color="#10b981" />
                      <span>Quay lại Dashboard Quản trị</span>
                      {pendingUsersCount > 0 && (
                        <span className="drawer-badge badge-warning">{pendingUsersCount} chờ duyệt</span>
                      )}
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  onToggleTheme();
                }}
              >
                {theme === 'dark' ? <Sun size={18} color="#ffcd1f" /> : <Moon size={18} color="#4255ff" />}
                <span>Giao diện: {theme === 'dark' ? 'Tối (Dark Mode)' : 'Sáng (Light Mode)'}</span>
              </button>

              {onOpenAnalytics && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    onOpenAnalytics();
                  }}
                >
                  <BarChart3 size={18} color="#a855f7" />
                  <span>Tiến độ &amp; Thống kê cá nhân</span>
                </button>
              )}

              {onOpenHelp && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    onOpenHelp();
                  }}
                >
                  <HelpCircle size={18} color="#4255ff" />
                  <span>Trợ giúp &amp; Hướng dẫn</span>
                </button>
              )}

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={18} color="#939bb4" />
                <span>Cài đặt & API Key</span>
              </button>

              <a
                href="/landing-quizfast-public.html"
                target="_blank"
                rel="noopener noreferrer"
                className="mobile-drawer-nav-item"
                style={{ textDecoration: 'none' }}
                onClick={() => setIsDrawerOpen(false)}
              >
                <Rocket size={18} color="var(--accent-blue)" />
                <span>Trang giới thiệu tính năng</span>
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}
    </header>
  );
}


