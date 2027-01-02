import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Plus, PlusCircle, Sparkles, Settings, Folder, Sun, Moon, LogIn, LogOut, Shield, GraduationCap, User, Menu, X, Flame, Bell, Rocket, ArrowRight, MessageSquare, Calendar, Clock, ChevronDown, BarChart3, HelpCircle, Check, CheckCheck, Search, BookOpen, PanelLeftClose, PanelLeft, Puzzle, MoreVertical } from 'lucide-react';

export default function Header({
  sets = [],
  activeSetId,
  hideSetSelector = false,
  isStudyActive = false,
  onSelectSet,
  onOpenCreateSet,
  onOpenCreateVocab,
  onOpenImport,
  onOpenSettings,
  onOpenHelp,
  folders = [],
  activeFolderId = null,
  onOpenFolders,
  theme = 'light',
  onToggleTheme,
  user = null,
  pendingUsersCount = 0,
  streakCount = 0,
  streakInfo = null,
  dueSets = [],
  topDueSet = null,
  totalDueCount = 0,
  todaySchedules = [],
  simulatedDate = '',
  onSetSimulatedDate,
  onStartSetDue,
  onStartGlobalDue,
  onOpenDailyDueModal,
  onOpenAuth,
  onOpenAdmin,
  adminViewMode = 'dashboard',
  onToggleAdminViewMode,
  onLogout,
  onOpenFeedback,
  onOpenAnalytics,
  onOpenCommandPalette,
  onOpenLibrary = () => {},
  onToggleSidebar = null,
  isSidebarCollapsed = false,
}) {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isCreateMenuOpen, setIsCreateMenuOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isDesktopDevice, setIsDesktopDevice] = useState(() => {
    try {
      return window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
    } catch (_) {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px) and (pointer: fine)');
    const update = () => {
      try {
        setIsDesktopDevice(mq.matches);
      } catch (_) {}
    };
    if (mq.addEventListener) {
      mq.addEventListener('change', update);
    } else if (mq.addListener) {
      mq.addListener(update);
    }
    window.addEventListener('resize', update);
    return () => {
      if (mq.removeEventListener) {
        mq.removeEventListener('change', update);
      } else if (mq.removeListener) {
        mq.removeListener(update);
      }
      window.removeEventListener('resize', update);
    };
  }, []);
  const [isSetSelectorOpen, setIsSetSelectorOpen] = useState(false);
  const [setSearchQuery, setSetSearchQuery] = useState('');
  const notifRef = useRef(null);
  const createMenuRef = useRef(null);
  const accountMenuRef = useRef(null);
  const setSelectorRef = useRef(null);

  // Quản lý trạng thái đã đọc/bỏ qua thông báo trong ngày (chống dồn ứ thông báo dày đặc)
  const currentDateStr = simulatedDate || new Date().toISOString().slice(0, 10);
  const [readNotifIds, setReadNotifIds] = useState(() => {
    try {
      const stored = localStorage.getItem(`quizfast_read_notifs_${currentDateStr}`);
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });

  const saveReadNotifs = (newSet) => {
    setReadNotifIds(newSet);
    try {
      localStorage.setItem(`quizfast_read_notifs_${currentDateStr}`, JSON.stringify([...newSet]));
    } catch (e) {
      console.warn('Failed to save read notifs:', e);
    }
  };

  const handleMarkAllRead = (e) => {
    if (e) e.stopPropagation();
    const allIds = new Set(readNotifIds);
    dueSets.forEach((s) => allIds.add(`due-${s.id}`));
    todaySchedules.forEach((sc) => allIds.add(`sched-${sc.id}`));
    saveReadNotifs(allIds);
  };

  const handleDismissNotif = (idKey, e) => {
    if (e) e.stopPropagation();
    const next = new Set(readNotifIds);
    next.add(idKey);
    saveReadNotifs(next);
  };

  const unreadDueSets = dueSets.filter((s) => !readNotifIds.has(`due-${s.id}`));
  const unreadSchedules = todaySchedules.filter((sc) => !readNotifIds.has(`sched-${sc.id}`));
  const unreadCount = unreadDueSets.length + unreadSchedules.length;
  const activeTopDueSet = unreadDueSets[0] || null;

  const unreadReviewDueCount = unreadDueSets.reduce((sum, s) => sum + (s.reviewDueCount || 0), 0);
  const unreadNewDueCount = unreadDueSets.reduce((sum, s) => sum + (s.newCount || Math.max(0, (s.dueCount || 0) - (s.reviewDueCount || 0))), 0);
  const unreadTotalDueCount = totalDueCount || (unreadReviewDueCount + unreadNewDueCount) || unreadDueSets.reduce((sum, s) => sum + (s.dueCount || 0), 0);

  const globalDueButtonLabel = React.useMemo(() => {
    if (unreadReviewDueCount > 0 && unreadNewDueCount > 0) {
      return `Học hôm nay: ${unreadReviewDueCount} từ cần ôn • ${unreadNewDueCount} từ mới`;
    }
    if (unreadReviewDueCount > 0) {
      return `Ôn tập hôm nay (${unreadReviewDueCount} từ cần ôn)`;
    }
    if (unreadNewDueCount > 0) {
      return `Học từ mới hôm nay (${unreadNewDueCount} từ mới)`;
    }
    return `Bắt đầu học hôm nay (${unreadTotalDueCount} từ)`;
  }, [unreadReviewDueCount, unreadNewDueCount, unreadTotalDueCount]);

  const activeFolder = folders.find((f) => f.id === activeFolderId);
  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0];

  // Dropdown bộ chỉ liệt kê bộ trong thư mục đang lọc (phòng App truyền thừa list).
  const folderSets = React.useMemo(() => {
    if (!activeFolder) return sets;
    const ids = new Set(activeFolder.setIds || []);
    return sets.filter((s) => ids.has(s.id));
  }, [sets, activeFolder]);

  const dropdownFilteredSets = React.useMemo(() => {
    if (!setSearchQuery.trim()) return folderSets;
    const q = setSearchQuery.toLowerCase().trim();
    return folderSets.filter((s) => s.title && s.title.toLowerCase().includes(q));
  }, [folderSets, setSearchQuery]);

  // Close popovers when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setIsNotifOpen(false);
      }
      if (createMenuRef.current && !createMenuRef.current.contains(e.target)) {
        setIsCreateMenuOpen(false);
      }
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target)) {
        setIsAccountMenuOpen(false);
      }
      if (setSelectorRef.current && !setSelectorRef.current.contains(e.target)) {
        setIsSetSelectorOpen(false);
      }
    }
    if (isNotifOpen || isCreateMenuOpen || isAccountMenuOpen || isSetSelectorOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isNotifOpen, isCreateMenuOpen, isAccountMenuOpen, isSetSelectorOpen]);

  // Escape key closes open dropdowns & mobile drawer
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setIsSetSelectorOpen(false);
        setIsNotifOpen(false);
        setIsCreateMenuOpen(false);
        setIsAccountMenuOpen(false);
        setIsDrawerOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Tự động đóng mobile drawer nếu màn hình được phóng to ra desktop (>768px)
  useEffect(() => {
    function handleResize() {
      if (typeof window !== 'undefined' && window.innerWidth > 768 && isDrawerOpen) {
        setIsDrawerOpen(false);
      }
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isDrawerOpen]);


  const effectiveStreakCount = streakInfo?.currentStreak ?? streakCount ?? 0;
  const dailyGoalCount = streakInfo?.dailyCount ?? 0;
  const dailyGoalTarget = Math.max(1, streakInfo?.dailyGoal ?? 20);
  const goalProgressPct = Math.max(
    0,
    Math.min(100, streakInfo?.goalProgress ?? Math.round((dailyGoalCount / dailyGoalTarget) * 100))
  );
  const freezesAvailable = streakInfo?.freezesAvailable ?? 0;
  const isGoalDoneToday = Boolean(streakInfo?.isDoneToday || goalProgressPct >= 100);
  const isMacPlatform =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  const ringRadius = 7;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - goalProgressPct / 100);

  return (
    <header className={`app-header ${isStudyActive ? 'study-active-mobile' : ''}`}>
      <div className="header-container">
        <div className="header-left">
          <div className="header-brand-cluster">
            {onToggleSidebar && (
              <button
                type="button"
                className={`header-sidebar-toggle ${isSidebarCollapsed ? 'is-collapsed' : ''}`}
                onClick={(e) => onToggleSidebar(e)}
                title={isSidebarCollapsed ? 'Mở thanh điều hướng' : 'Thu gọn thanh điều hướng'}
                aria-label={isSidebarCollapsed ? 'Mở thanh điều hướng' : 'Thu gọn thanh điều hướng'}
                aria-controls="quizlet-sidebar"
                aria-expanded={!isSidebarCollapsed}
              >
                {isSidebarCollapsed ? <PanelLeft size={17} strokeWidth={1.9} /> : <PanelLeftClose size={17} strokeWidth={1.9} />}
              </button>
            )}

            <div className="logo-brand" onClick={onOpenLibrary} style={{ cursor: 'pointer' }}>
              <span>QuizFast</span>
            </div>
          </div>

          <div
            className="set-selector-wrap"
            ref={setSelectorRef}
            style={{
              display: hideSetSelector ? 'none' : 'flex',
              alignItems: 'center',
              gap: 6,
              position: 'relative',
            }}
          >
            <button
              type="button"
              className={`set-select-btn ${isSetSelectorOpen ? 'active' : ''}`}
              onClick={() => {
                setIsSetSelectorOpen((prev) => !prev);
                setSetSearchQuery('');
              }}
              title={activeSet?.title || 'Chọn bộ từ'}
              aria-haspopup="listbox"
              aria-expanded={isSetSelectorOpen}
            >
              <span className="set-select-label">
                {folderSets.length === 0 ? '(Thư mục trống)' : activeSet?.title || 'Chọn bộ từ'}
              </span>
              <ChevronDown
                size={14}
                style={{
                  transform: isSetSelectorOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 0.2s ease',
                  flexShrink: 0,
                  color: 'var(--text-secondary)',
                  marginLeft: 'auto',
                }}
              />
            </button>

            {isSetSelectorOpen && (
              <div className="set-select-dropdown" role="listbox">
                <div className="set-dropdown-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <BookOpen size={14} color="var(--accent-blue)" />
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>
                      Danh sách bộ từ ({folderSets.length})
                    </span>
                  </div>
                  {activeFolder && (
                    <span
                      style={{
                        fontSize: 11,
                        background: 'var(--accent-blue-light)',
                        color: activeFolder.color || '#7282ff',
                        padding: '1px 6px',
                        borderRadius: 6,
                        fontWeight: 600,
                      }}
                    >
                      {activeFolder.name}
                    </span>
                  )}
                </div>

                {folderSets.length > 5 && (
                  <div className="set-dropdown-search-wrap">
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <Search size={13} color="#939bb4" style={{ position: 'absolute', left: 8 }} />
                      <input
                        type="text"
                        className="set-dropdown-search-input"
                        placeholder="Tìm kiếm bộ từ..."
                        value={setSearchQuery}
                        onChange={(e) => setSetSearchQuery(e.target.value)}
                        autoFocus
                        style={{ paddingLeft: 26 }}
                      />
                    </div>
                  </div>
                )}

                <div className="set-dropdown-list">
                  {folderSets.length === 0 ? (
                    <div style={{ padding: '16px 12px', textAlign: 'center' }}>
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                        Thư mục này chưa có bộ từ nào.
                      </p>
                    </div>
                  ) : dropdownFilteredSets.length === 0 ? (
                    <div style={{ padding: '12px', textAlign: 'center', fontSize: 12, color: 'var(--text-secondary)' }}>
                      Không tìm thấy bộ từ phù hợp
                    </div>
                  ) : (
                    dropdownFilteredSets.map((s) => {
                      const isActive = s.id === activeSetId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          className={`set-dropdown-item ${isActive ? 'active' : ''}`}
                          onClick={() => {
                            onSelectSet(s.id);
                            setIsSetSelectorOpen(false);
                          }}
                          role="option"
                          aria-selected={isActive}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                            {isActive ? (
                              <Check size={14} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
                            ) : (
                              <div style={{ width: 14, flexShrink: 0 }} />
                            )}
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontSize: 13,
                                  fontWeight: isActive ? 700 : 500,
                                  color: isActive ? 'var(--accent-blue)' : 'var(--text-primary)',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                {s.title}
                              </div>
                              {s.isScheduledToday && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    fontWeight: 700,
                                    color: '#f59e0b',
                                    background: 'rgba(245, 158, 11, 0.12)',
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                    display: 'inline-block',
                                    marginTop: 2,
                                  }}
                                >
                                  ⭐ Lịch hôm nay
                                </span>
                              )}
                            </div>
                          </div>

                          <span
                            style={{
                              fontSize: 11,
                              color: 'var(--text-secondary)',
                              background: 'var(--bg-primary)',
                              padding: '2px 6px',
                              borderRadius: 8,
                              flexShrink: 0,
                              marginLeft: 6,
                            }}
                          >
                            {s.cards?.length || 0} thẻ
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="header-right">
          {/* Desktop Actions (Hidden on screens <= 768px via CSS) */}
          <div className="header-desktop-actions">
            {/* Compact Command Palette Trigger */}
            {onOpenCommandPalette && (
              <button
                type="button"
                className="header-cmd-trigger"
                onClick={onOpenCommandPalette}
                title={`Tìm nhanh bộ từ, từ điển & lệnh (${isMacPlatform ? '⌘K' : 'Ctrl+K'} hoặc /)`}
                aria-label="Mở bảng lệnh và tìm kiếm nhanh"
              >
                <Search size={14} className="header-cmd-icon" aria-hidden="true" />
                <span className="header-cmd-placeholder">Tìm nhanh...</span>
                <kbd className="header-cmd-kbd">{isMacPlatform ? '⌘K' : 'Ctrl K'}</kbd>
              </button>
            )}

            {/* Unified Create / Import Dropdown */}
            <div className="header-create-wrapper" ref={createMenuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                data-tour="create-set"
                className="btn btn-primary header-create-btn"
                onClick={() => {
                  setIsCreateMenuOpen((prev) => !prev);
                  setIsAccountMenuOpen(false);
                  setIsNotifOpen(false);
                }}
                title="Tạo hoặc nhập bộ từ mới"
                aria-label="Tạo hoặc nhập bộ từ mới"
                aria-expanded={isCreateMenuOpen}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 36, padding: '0 14px', width: 'auto', minWidth: 'unset' }}
              >
                <Plus size={18} className="header-create-icon" aria-hidden="true" />
                <span className="header-create-label" style={{ fontSize: 13, fontWeight: 600 }}>Tạo</span>
              </button>

              {isCreateMenuOpen && (
                <div className="header-create-dropdown" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="create-dropdown-item"
                    onClick={() => {
                      setIsCreateMenuOpen(false);
                      onOpenCreateSet();
                    }}
                  >
                    <div className="create-dropdown-icon" style={{ background: 'var(--accent-blue-light)', color: 'var(--accent-blue)' }}>
                      <PlusCircle size={18} />
                    </div>
                    <div className="create-dropdown-text">
                      <div className="create-dropdown-title">
                        <span>Tạo bộ từ</span>
                        <span className="kbd">Alt+N</span>
                      </div>
                      <div className="create-dropdown-desc">Tự nhập từ và nghĩa</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    className="create-dropdown-item"
                    onClick={() => {
                      setIsCreateMenuOpen(false);
                      if (onOpenCreateVocab) onOpenCreateVocab();
                    }}
                  >
                    <div className="create-dropdown-icon" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981' }}>
                      <Sparkles size={18} />
                    </div>
                    <div className="create-dropdown-text">
                      <div className="create-dropdown-title">
                        <span>Tạo bộ từ bằng AI</span>
                      </div>
                      <div className="create-dropdown-desc">Gợi ý từ theo chủ đề &amp; trình độ</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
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
                        <span className="kbd">Alt+I</span>
                      </div>
                      <div className="create-dropdown-desc">Link Quizlet, Google Sheets hoặc văn bản</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Notification Bell Button & Popover (Logged-in users only) */}
            {user && (
              <div className="header-notif-wrapper" ref={notifRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`btn btn-icon header-notif-btn ${unreadCount > 0 ? 'has-due' : ''}`}
                  onClick={() => {
                    setIsNotifOpen((prev) => !prev);
                    setIsDrawerOpen(false);
                  }}
                  title={unreadCount > 0 ? `${unreadCount} thông báo học tập hôm nay` : 'Không có thông báo mới'}
                  aria-label="Thông báo bộ từ tới hạn"
                  aria-expanded={isNotifOpen}
                  style={{ position: 'relative' }}
                >
                  <Bell size={18} color={unreadCount > 0 ? '#ff725b' : 'var(--text-secondary)'} />
                  {unreadCount > 0 && (
                    <span className="header-notif-badge">{unreadCount}</span>
                  )}
                </button>

                {isNotifOpen && (
                  <div className="header-notif-dropdown">
                    <div className="notif-dropdown-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Bell size={16} color="#ff725b" />
                        <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>Nhiệm vụ & ôn tập hôm nay</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="notif-count-tag">{unreadCount} mục</span>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs notif-mark-all-btn"
                            onClick={handleMarkAllRead}
                            title="Đánh dấu tất cả đã đọc"
                            style={{ fontSize: 11, padding: '2px 8px', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <CheckCheck size={13} />
                            <span>Đã đọc</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="notif-dropdown-body">
                      {/* 1. SCHEDULED SETS SECTION (Raised prominently) */}
                      {unreadSchedules.length > 0 && (
                        <div className="notif-scheduled-section">
                          <div className="notif-scheduled-header">
                            <Calendar size={13} color="#f59e0b" />
                            <span>BÀI HỌC THEO LỊCH HÔM NAY ({unreadSchedules.length})</span>
                          </div>
                          {unreadSchedules.map((sc) => (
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
                              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm notif-top-action-btn"
                                  style={{ flex: 1 }}
                                  onClick={() => {
                                    setIsNotifOpen(false);
                                    setIsDrawerOpen(false);
                                    if (onSelectSet) onSelectSet(sc.set_id);
                                  }}
                                >
                                  <Rocket size={13} />
                                  <span>Vào học bộ từ này ngay</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={(e) => handleDismissNotif(`sched-${sc.id}`, e)}
                                  title="Đánh dấu đã đọc"
                                  style={{ padding: '6px 8px', color: 'var(--text-secondary)' }}
                                >
                                  <Check size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {unreadCount === 0 ? (
                        <div className="notif-empty-state">
                          <span>🎉 Tuyệt vời! Bạn không có lịch học hay bài tập cần giải quyết nào hôm nay.</span>
                        </div>
                      ) : (
                        <>
                          {unreadDueSets.length > 1 && onStartGlobalDue && (
                            <div style={{ marginBottom: 10 }}>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm notif-top-action-btn"
                                style={{
                                  width: '100%',
                                  justifyContent: 'center',
                                  background: 'var(--accent-blue)',
                                  fontWeight: 700,
                                  padding: '9px 12px',
                                }}
                                onClick={() => {
                                  setIsNotifOpen(false);
                                  setIsDrawerOpen(false);
                                  onStartGlobalDue();
                                }}
                              >
                                <span>{globalDueButtonLabel}</span>
                              </button>
                            </div>
                          )}

                          {/* Top priority due set */}
                          {activeTopDueSet && (
                            <div className="notif-top-set-item">
                              <div className="notif-top-badge">
                                <span>Ưu tiên ôn tập</span>
                                {activeTopDueSet.oldestOverdueDays > 0 && (
                                  <span className="overdue-chip">Trễ {activeTopDueSet.oldestOverdueDays} ngày</span>
                                )}
                              </div>
                              <div className="notif-set-title">{activeTopDueSet.title}</div>
                              <div className="notif-set-meta">
                                <span className="notif-due-badge">
                                  {activeTopDueSet.reviewDueCount > 0
                                    ? `${activeTopDueSet.reviewDueCount} từ cần ôn`
                                    : `${activeTopDueSet.dueCount} từ mới sẵn sàng học`}
                                </span>
                                <span className="notif-total-badge">
                                  {activeTopDueSet.dueCount === activeTopDueSet.totalCards
                                    ? `(toàn bộ ${activeTopDueSet.totalCards} từ)`
                                    : `/ ${activeTopDueSet.totalCards} từ trong bộ`}
                                </span>
                              </div>
                              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm notif-top-action-btn"
                                  style={{ flex: 1 }}
                                  onClick={() => {
                                    setIsNotifOpen(false);
                                    setIsDrawerOpen(false);
                                    if (onStartSetDue) onStartSetDue(activeTopDueSet.id);
                                  }}
                                >
                                  <Rocket size={14} />
                                  <span>Học ngay</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={(e) => handleDismissNotif(`due-${activeTopDueSet.id}`, e)}
                                  title="Đánh dấu đã đọc"
                                  style={{ padding: '6px 8px', color: 'var(--text-secondary)' }}
                                >
                                  <Check size={14} />
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Other due sets */}
                          {unreadDueSets.length > 1 && (
                            <div className="notif-other-section">
                              <div className="notif-other-label">Các bộ từ khác ({unreadDueSets.length - 1}):</div>
                              <div className="notif-other-list">
                                {unreadDueSets.slice(1).map((s) => (
                                  <div
                                    key={s.id}
                                    className="notif-set-item"
                                    onClick={() => {
                                      setIsNotifOpen(false);
                                      setIsDrawerOpen(false);
                                      if (onStartSetDue) onStartSetDue(s.id);
                                    }}
                                  >
                                    <div style={{ minWidth: 0, flex: 1 }}>
                                      <div className="notif-sub-title">{s.title}</div>
                                      <div className="notif-sub-meta">
                                        <span className="notif-due-pill">
                                          {s.reviewDueCount > 0 ? `${s.reviewDueCount} từ đến hạn ôn` : `${s.dueCount} từ mới`}
                                        </span>
                                      </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                      <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        onClick={(e) => handleDismissNotif(`due-${s.id}`, e)}
                                        title="Đánh dấu đã đọc"
                                        style={{ padding: 4, color: 'var(--text-secondary)' }}
                                      >
                                        <Check size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="btn btn-ghost btn-sm"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setIsNotifOpen(false);
                                          setIsDrawerOpen(false);
                                          if (onStartSetDue) onStartSetDue(s.id);
                                        }}
                                        title={`Học ${s.title}`}
                                        style={{ padding: 4 }}
                                      >
                                        <ArrowRight size={14} />
                                      </button>
                                    </div>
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

            {/* Compact Daily Goal Ring & Streak Pill (Desktop - Logged-in users only) */}
            {user && (
              <button
                type="button"
                className={`header-streak-badge header-goal-pill ${isGoalDoneToday ? 'is-goal-done' : ''}`}
                onClick={() => {
                  if (onOpenAnalytics) onOpenAnalytics();
                  else if (onOpenDailyDueModal) onOpenDailyDueModal();
                }}
                title={`Mở thống kê học tập • Streak ${effectiveStreakCount} ngày • Hôm nay ${dailyGoalCount}/${dailyGoalTarget} thẻ (${goalProgressPct}%)`}
                aria-label={`Mở thống kê học tập: Streak ${effectiveStreakCount} ngày, mục tiêu hôm nay ${dailyGoalCount}/${dailyGoalTarget} thẻ`}
              >
                <svg
                  className="header-goal-ring"
                  width="18"
                  height="18"
                  viewBox="0 0 18 18"
                  aria-hidden="true"
                >
                  <circle
                    className="header-goal-ring-track"
                    cx="9"
                    cy="9"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2.2"
                  />
                  <circle
                    className="header-goal-ring-fill"
                    cx="9"
                    cy="9"
                    r={ringRadius}
                    fill="none"
                    strokeWidth="2.2"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringDashOffset}
                    strokeLinecap="round"
                    transform="rotate(-90 9 9)"
                  />
                </svg>
                <Flame size={14} className="header-streak-flame" aria-hidden="true" />
                <span className="header-streak-count">
                  {streakInfo && typeof streakInfo.currentStreak === 'number' ? `${streakInfo.currentStreak} ngày` : `${streakCount || 0} ngày`}
                </span>
                <span className="header-goal-fraction">{dailyGoalCount}/{dailyGoalTarget}</span>
              </button>
            )}

            {/* Account Menu (Logged-in) OR Guest Actions + Overflow Menu (Far Right) */}
            {user ? (
              <div className="header-account-wrapper" ref={accountMenuRef}>
                <button
                  type="button"
                  data-tour="header-account-menu"
                  className={`header-account-trigger ${user.role === 'admin' ? 'is-admin' : ''} ${isAccountMenuOpen ? 'is-open' : ''}`}
                  onClick={() => {
                    setIsAccountMenuOpen((prev) => !prev);
                    setIsCreateMenuOpen(false);
                    setIsNotifOpen(false);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={isAccountMenuOpen}
                  aria-label="Menu tài khoản, cài đặt và trợ giúp"
                  title="Tài khoản, cài đặt & trợ giúp"
                >
                  {user.role === 'admin' && adminViewMode === 'dashboard' ? (
                    <Shield size={15} color="#10b981" aria-hidden="true" />
                  ) : (
                    <User size={15} color="var(--accent-blue)" aria-hidden="true" />
                  )}
                  <span className="header-account-name">{user.full_name || user.username}</span>
                  {pendingUsersCount > 0 && user.role === 'admin' && (
                    <span className="header-account-pending-badge">{pendingUsersCount}</span>
                  )}
                  <ChevronDown size={13} aria-hidden="true" className="header-account-chevron" />
                </button>

                {isAccountMenuOpen && (
                  <div className="header-account-dropdown" role="menu">
                    {user.role === 'admin' && onToggleAdminViewMode && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="header-account-item"
                          onClick={() => {
                            setIsAccountMenuOpen(false);
                            onToggleAdminViewMode(adminViewMode === 'dashboard' ? 'student' : 'dashboard');
                          }}
                        >
                          {adminViewMode === 'dashboard' ? <GraduationCap size={15} /> : <Shield size={15} color="#10b981" />}
                          <span>{adminViewMode === 'dashboard' ? 'Xem giao diện học viên' : 'Quản trị'}</span>
                          {pendingUsersCount > 0 && adminViewMode !== 'dashboard' && (
                            <span className="header-account-pending-badge">{pendingUsersCount}</span>
                          )}
                        </button>
                        <div className="header-account-divider" role="separator" />
                      </>
                    )}

                    {onOpenAnalytics && (
                      <button
                        type="button"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          onOpenAnalytics();
                        }}
                      >
                        <BarChart3 size={15} />
                        <span>Thống kê học tập</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      className="header-account-item"
                      onClick={() => {
                        onToggleTheme();
                      }}
                    >
                      {theme === 'dark' ? <Sun size={15} color="#ffcd1f" /> : <Moon size={15} />}
                      <span>Giao diện: {theme === 'dark' ? 'Tối' : 'Sáng'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="header-account-item"
                      onClick={() => {
                        setIsAccountMenuOpen(false);
                        onOpenSettings();
                      }}
                    >
                      <Settings size={15} />
                      <span>Cài đặt</span>
                    </button>

                    {isDesktopDevice && (
                      <a
                        href="/extension/"
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => setIsAccountMenuOpen(false)}
                      >
                        <Puzzle size={15} />
                        <span>Tiện ích trình duyệt</span>
                      </a>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      className="header-account-item"
                      onClick={() => {
                        setIsAccountMenuOpen(false);
                        onOpenHelp();
                      }}
                    >
                      <HelpCircle size={15} />
                      <span>Trợ giúp &amp; Phím tắt</span>
                    </button>

                    {typeof onOpenFeedback === 'function' && (
                      <button
                        type="button"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          onOpenFeedback();
                        }}
                      >
                        <MessageSquare size={15} />
                        <span>Lỗi &amp; Góp ý</span>
                      </button>
                    )}

                    <div className="header-account-divider" role="separator" />

                    <button
                      type="button"
                      role="menuitem"
                      className="header-account-item is-danger"
                      onClick={() => {
                        setIsAccountMenuOpen(false);
                        onLogout();
                      }}
                    >
                      <LogOut size={15} />
                      <span>Đăng xuất</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 4 }}>
                <a
                  href="/"
                  className="btn btn-ghost btn-sm"
                  title="Giới thiệu QuizFast"
                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, textDecoration: 'none', color: 'var(--text-secondary)' }}
                >
                  <span>Giới thiệu</span>
                </a>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => { window.location.href = '/?auth=login'; }}
                  style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                >
                  <LogIn size={15} />
                  <span>Đăng nhập</span>
                </button>
                <div className="header-account-wrapper" ref={accountMenuRef}>
                  <button
                    type="button"
                    data-tour="header-account-menu"
                    className={`btn btn-icon btn-ghost header-guest-menu-btn ${isAccountMenuOpen ? 'is-open' : ''}`}
                    onClick={() => {
                      setIsAccountMenuOpen((prev) => !prev);
                      setIsCreateMenuOpen(false);
                    }}
                    aria-haspopup="menu"
                    aria-expanded={isAccountMenuOpen}
                    aria-label="Menu cài đặt và trợ giúp"
                    title="Cài đặt, giao diện & trợ giúp"
                  >
                    <MoreVertical size={18} />
                  </button>
                  {isAccountMenuOpen && (
                    <div className="header-account-dropdown" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => {
                          onToggleTheme();
                        }}
                      >
                        {theme === 'dark' ? <Sun size={15} color="#ffcd1f" /> : <Moon size={15} />}
                        <span>Giao diện: {theme === 'dark' ? 'Tối' : 'Sáng'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          onOpenSettings();
                        }}
                      >
                        <Settings size={15} />
                        <span>Cài đặt</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="header-account-item"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          onOpenHelp();
                        }}
                      >
                        <HelpCircle size={15} />
                        <span>Trợ giúp &amp; Phím tắt</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Mobile Compact Streak / Daily Goal Mini Pill (Visible only on screens <= 768px) */}
          {user && (
            <button
              type="button"
              className={`header-mobile-streak-pill ${isGoalDoneToday ? 'is-goal-done' : ''}`}
              onClick={() => {
                if (onOpenAnalytics) onOpenAnalytics();
                else if (onOpenDailyDueModal) onOpenDailyDueModal();
              }}
              title={`Chuỗi ${effectiveStreakCount} ngày • Mục tiêu hôm nay ${dailyGoalCount}/${dailyGoalTarget} thẻ (${goalProgressPct}%)`}
              aria-label={`Chuỗi ${effectiveStreakCount} ngày, mục tiêu hôm nay ${dailyGoalCount}/${dailyGoalTarget} thẻ`}
            >
              <Flame size={14} className="header-streak-flame" aria-hidden="true" />
              <span className="header-mobile-streak-count">{effectiveStreakCount}</span>
              <span className="header-mobile-streak-sep" aria-hidden="true">•</span>
              <span className="header-mobile-goal-fraction">{dailyGoalCount}/{dailyGoalTarget}</span>
            </button>
          )}

          {/* Mobile Quick Search / Command Palette Button (Visible only on screens <= 768px) */}
          {onOpenCommandPalette && (
            <button
              type="button"
              className="btn btn-icon header-mobile-cmd-btn"
              onClick={onOpenCommandPalette}
              aria-label="Mở bảng lệnh và tìm kiếm nhanh"
              title="Tìm nhanh (⌘K /)"
            >
              <Search size={19} />
            </button>
          )}

          {/* Mobile Menu Toggle Button (Visible only on screens <= 768px via CSS) */}
          <button
            type="button"
            data-tour="header-account-menu"
            className="btn btn-icon mobile-menu-toggle"
            onClick={() => setIsDrawerOpen(true)}
            aria-label="Mở menu điều hướng"
            aria-haspopup="dialog"
            aria-expanded={isDrawerOpen}
            aria-controls="mobile-nav-drawer"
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
          <div
            id="mobile-nav-drawer"
            className="mobile-drawer-content"
            role="dialog"
            aria-modal="true"
            aria-label="Menu điều hướng di động"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mobile-drawer-header">
          <div className="logo-brand" onClick={onOpenLibrary} style={{ cursor: 'pointer' }}>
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
                    className="btn btn-ghost mobile-drawer-logout-btn"
                    onClick={() => {
                      setIsDrawerOpen(false);
                      onLogout();
                    }}
                    style={{ color: 'var(--accent-red)', padding: '10px 12px', minHeight: 44, width: '100%', justifyContent: 'flex-start', fontSize: 13.5, gap: 6, marginTop: 8 }}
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
                    window.location.href = '/?auth=login';
                  }}
                >
                  <LogIn size={16} />
                  <span>Đăng nhập</span>
                </button>
              )}
            </div>

            {/* Mobile Navigation List */}
            <div className="mobile-drawer-nav-list">
              {onOpenCommandPalette && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    onOpenCommandPalette();
                  }}
                >
                  <Search size={18} color="var(--accent-blue)" />
                  <span>Tìm nhanh</span>
                  <span className="drawer-badge drawer-kbd-hint touch-hide-kbd">{isMacPlatform ? '⌘K' : 'Ctrl+K'}</span>
                </button>
              )}

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenFolders();
                }}
              >
                <Folder size={18} color="var(--accent-blue)" />
                <span>Thư mục</span>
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
                <span>Tạo bộ từ mới</span>
              </button>

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  if (onOpenCreateVocab) onOpenCreateVocab();
                }}
              >
                <Sparkles size={18} color="#10b981" />
                <span>Tạo bộ từ bằng AI</span>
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

              <div className="mobile-drawer-section-label">Thêm</div>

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
                      <span>Quản trị</span>
                      {pendingUsersCount > 0 && (
                        <span className="drawer-badge badge-warning">{pendingUsersCount} chờ duyệt</span>
                      )}
                    </>
                  )}
                </button>
              )}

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
                  <span>Thống kê học tập</span>
                </button>
              )}

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  onToggleTheme();
                }}
              >
                {theme === 'dark' ? <Sun size={18} color="#ffcd1f" /> : <Moon size={18} color="var(--accent-blue)" />}
                <span>Giao diện: {theme === 'dark' ? 'Tối' : 'Sáng'}</span>
              </button>

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={18} color="#939bb4" />
                <span>Cài đặt</span>
              </button>

              <button
                type="button"
                className="mobile-drawer-nav-item"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenHelp();
                }}
              >
                <HelpCircle size={18} color="var(--accent-blue)" />
                <span>Trợ giúp &amp; Phím tắt</span>
              </button>

              {typeof onOpenFeedback === 'function' && (
                <button
                  type="button"
                  className="mobile-drawer-nav-item"
                  onClick={() => {
                    setIsDrawerOpen(false);
                    onOpenFeedback();
                  }}
                >
                  <MessageSquare size={18} color="var(--accent-blue)" />
                  <span>Lỗi &amp; Góp ý</span>
                </button>
              )}

              {!user && (
                <a
                  href="/"
                  className="mobile-drawer-nav-item"
                  style={{ textDecoration: 'none' }}
                  onClick={() => setIsDrawerOpen(false)}
                >
                  <Rocket size={18} color="var(--accent-blue)" />
                  <span>Giới thiệu QuizFast</span>
                </a>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </header>
  );
}


