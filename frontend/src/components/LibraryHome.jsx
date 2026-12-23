import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  Folder, BookOpen, Play, Plus, PlusCircle, FolderPlus,
  Search, Pencil, Trash2, Check, X, Sparkles, Download,
  Home, Bell, Layers, Gamepad2, ChevronRight, ChevronLeft, MoreVertical, MessageSquarePlus,
} from 'lucide-react';
import { useConfirm } from './ConfirmProvider';
import { getSRSStats, getTodayDateString } from '../services/srsEngine';
import { exportFolderToCSV, triggerBrowserDownload } from '../services/exportFolderEngine';
import { getSpellingProgress } from '../services/storage';
import DeleteFolderModal from './DeleteFolderModal.jsx';
import BatchFillModal from './BatchFillModal.jsx';
import { toast } from '../services/toast';

export default function LibraryHome({
  folders = [], sets = [], activeSetId,
  activeFolderId, onOpenSet, onOpenFolder,
  onClearFolderFilter, onToggleSetInFolder,
  onCreateFolder, onRenameFolder, onDeleteFolder, onMoveSets,
  onDeleteSet, onRenameSet, onCreateSet, onOpenCreateVocab, onOpenImport,
  onUpdateSet, onOpenNotifications, onOpenFeedback, currentUser,
  isSidebarCollapsed = false,
  dueCardsCount = 0,
  weakCardsCount = 0,
  onStartMicroSprint,
  onStartWeakWords,
}) {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editingSetId, setEditingSetId] = useState(null);
  const [editSetTitle, setEditSetTitle] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);
  const [batchFillTargetSet, setBatchFillTargetSet] = useState(null);
  const [query, setQuery] = useState('');
  const [mainSearchQuery, setMainSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'due' | 'unlearned'
  const [sidebarTab, setSidebarTab] = useState('home'); // 'home' | 'library'
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [isCreateMenuOpen, setIsCreateMenuOpen] = useState(false);
  const createMenuRef = useRef(null);
  const folderInputRef = useRef(null);
  const carouselRef = useRef(null);
  const { confirmDialog } = useConfirm();
  const todayStr = useMemo(() => getTodayDateString(), []);

  useEffect(() => {
    function handleClickOutside(e) {
      if (createMenuRef.current && !createMenuRef.current.contains(e.target)) {
        setIsCreateMenuOpen(false);
      }
    }
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setIsCreateMenuOpen(false);
      }
    }
    if (isCreateMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        document.removeEventListener('touchstart', handleClickOutside);
        window.removeEventListener('keydown', handleKeyDown);
      };
    }
  }, [isCreateMenuOpen]);

  const activeFolder = activeFolderId ? (folders.find((f) => f.id === activeFolderId) || folders[0] || null) : null;

  useEffect(() => {
    setShowPicker(false);
    setQuery('');
    setEditingId(null);
    setEditingSetId(null);
  }, [activeFolderId]);

  const visibleSets = useMemo(() => {
    if (!activeFolder) return sets;
    const ids = new Set(activeFolder.setIds || []);
    return sets.filter((s) => ids.has(s.id));
  }, [sets, activeFolder]);

  // Compute SRS & session progress stats across ALL sets for the "Học tiếp" carousel and "Gần đây" list
  const setStatsMap = useMemo(() => {
    const map = new Map();
    for (const s of sets) {
      const cards = Array.isArray(s.cards) ? s.cards : [];
      const totalCards = cards.length;
      const stats = getSRSStats(cards, todayStr);

      let sortedCount = Math.max(0, totalCards - (stats.stage0Count || 0));
      let hasSavedSession = false;
      try {
        if (typeof localStorage !== 'undefined') {
          const rawSession = localStorage.getItem(`quizlet_study_session_${s.id}`);
          if (rawSession) {
            const parsed = JSON.parse(rawSession);
            if (Array.isArray(parsed?.learnedCardIds) && parsed.learnedCardIds.length > 0) {
              sortedCount = Math.max(sortedCount, Math.min(totalCards, parsed.learnedCardIds.length));
              hasSavedSession = true;
            } else if (typeof parsed?.reviewedCount === 'number' && parsed.reviewedCount > 0) {
              sortedCount = Math.max(sortedCount, Math.min(totalCards, parsed.reviewedCount));
              hasSavedSession = true;
            }
          }
        }
        const spellingProg = getSpellingProgress(s.id);
        if (spellingProg && typeof spellingProg.currentIndex === 'number' && spellingProg.currentIndex > 0) {
          sortedCount = Math.max(sortedCount, Math.min(totalCards, spellingProg.currentIndex));
          hasSavedSession = true;
        }
      } catch {}

      // Fix status filter:
      // 'due' (Cần ôn hôm nay): Chỉ lấy các bộ có từ đã học đến hạn ôn tập thật sự
      const isDue = Boolean((stats.reviewDueCount || 0) > 0 || ((stats.dueCount || 0) > 0 && sortedCount > 0));
      // 'unlearned' (Chưa học): Chỉ lấy các bộ từ hoàn toàn chưa học (sortedCount === 0)
      const isUnlearned = totalCards > 0 && (sortedCount === 0 || stats.stage0Count === totalCards);

      map.set(s.id, {
        dueCount: stats.dueCount || 0,
        reviewDueCount: stats.reviewDueCount || 0,
        newDueCount: stats.newDueCount || 0,
        stage0Count: stats.stage0Count || 0,
        isDue,
        isUnlearned,
        sortedCount,
        totalCards,
        hasSavedSession,
      });
    }
    return map;
  }, [sets, todayStr]);

  // "Học tiếp" (Continue Studying) carousel sets: prioritize activeSet, sets with saved session, or sets in activeFolder
  const continueSets = useMemo(() => {
    const baseList = visibleSets.length > 0 ? visibleSets : sets;
    if (baseList.length === 0) return [];
    const scored = baseList.map((s, idx) => {
      const st = setStatsMap.get(s.id);
      let score = 0;
      if (s.id === activeSetId) score += 1000;
      if (st?.hasSavedSession) score += 500;
      if ((st?.sortedCount || 0) > 0 && (st?.sortedCount || 0) < (st?.totalCards || 0)) score += 300;
      if (st?.isDue) score += 100;
      return { set: s, score: score - idx };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 6).map((item) => item.set);
  }, [visibleSets, sets, activeSetId, setStatsMap]);

  const filteredMainSets = useMemo(() => {
    const q = mainSearchQuery.trim().toLowerCase();
    const sourceList = q ? sets : visibleSets;
    return sourceList.filter((s) => {
      if (q) {
        const titleMatch = s.title && s.title.toLowerCase().includes(q);
        const descMatch = s.description && s.description.toLowerCase().includes(q);
        if (!titleMatch && !descMatch) return false;
      }
      const st = setStatsMap.get(s.id);
      if (statusFilter === 'due') return Boolean(st?.isDue);
      if (statusFilter === 'unlearned') return Boolean(st?.isUnlearned);
      return true;
    });
  }, [visibleSets, sets, mainSearchQuery, statusFilter, setStatsMap]);

  const folderCount = (f) => {
    const ids = new Set(f.setIds || []);
    return sets.filter((s) => ids.has(s.id)).length;
  };

  const pickerSets = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sets;
    return sets.filter((s) => s.title && s.title.toLowerCase().includes(q));
  }, [sets, query]);

  const activeSet = sets.find((s) => s.id === activeSetId) || sets[0] || null;
  const authorDisplay = currentUser?.full_name || currentUser?.username || 'QuizFast';

  const submitCreate = (e) => {
    if (e) e.preventDefault();
    if (!newName.trim() || !onCreateFolder) return;
    onCreateFolder(newName.trim());
    setNewName('');
    setIsCreating(false);
  };

  const submitRename = (e) => {
    if (e) e.preventDefault();
    if (!editName.trim() || !onRenameFolder || !editingId) return;
    onRenameFolder(editingId, editName.trim());
    setEditingId(null);
  };

  const submitRenameSet = (e) => {
    if (e) e.preventDefault();
    if (!editSetTitle.trim() || !onRenameSet || !editingSetId) return;
    onRenameSet(editingSetId, editSetTitle.trim());
    setEditingSetId(null);
  };

  const handleDeleteFolder = (f) => {
    setDeleteFolderTarget(f);
  };

  const handleExportFolder = (folderToExport = activeFolder) => {
    if (!folderToExport) return;
    const csv = exportFolderToCSV(folderToExport, sets);
    const safeName = (folderToExport.name || 'folder').replace(/[^a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF]/g, '_');
    triggerBrowserDownload(`${safeName}_folder.csv`, csv, 'text/csv;charset=utf-8');
    toast(`Đã xuất thư mục "${folderToExport.name}" ra CSV thành công!`, { type: 'success' });
  };

  const handleCarouselScroll = () => {
    if (!carouselRef.current || !continueSets.length) return;
    const el = carouselRef.current;
    const scrollLeft = el.scrollLeft;
    const card = el.firstElementChild;
    if (!card) return;
    const cardWidth = card.offsetWidth + 16;
    const nextIdx = Math.min(continueSets.length - 1, Math.max(0, Math.round(scrollLeft / cardWidth)));
    if (nextIdx !== carouselIndex) {
      setCarouselIndex(nextIdx);
    }
  };

  const scrollCarousel = (dir) => {
    if (!continueSets.length) return;
    const nextIdx = Math.max(0, Math.min(continueSets.length - 1, carouselIndex + dir));
    setCarouselIndex(nextIdx);
    if (carouselRef.current) {
      const cardEl = carouselRef.current.children[nextIdx];
      if (cardEl && typeof cardEl.scrollIntoView === 'function') {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
      }
    }
  };

  return (
    <div className={"lib-home quizlet-dashboard-layout" + (isSidebarCollapsed ? " sidebar-collapsed" : "")}>
      {/* Left Sidebar Navigation (Desktop only) */}
      {!isSidebarCollapsed && (
        <aside id="quizlet-sidebar" className="quizlet-sidebar" aria-label="Thư mục học tập">
          {/* Thư mục của bạn — Thao tác trực tiếp tại Sidebar */}
          <div className="quizlet-sidebar-group">
            <div className="quizlet-sidebar-heading" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>Thư mục của bạn</span>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => setIsCreating((v) => !v)}
                title="Tạo thư mục mới"
                style={{ padding: '2px 6px', fontSize: 11 }}
              >
                <Plus size={13} />
              </button>
            </div>

            {/* Form tạo thư mục mới ngay tại Sidebar */}
            {isCreating && (
              <form onSubmit={submitCreate} className="lib-inline-form" style={{ margin: '4px 0 8px 0', padding: 4 }}>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Tên thư mục mới..."
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                  style={{ fontSize: 12, padding: '4px 8px' }}
                />
                <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()} style={{ fontSize: 11, padding: '2px 8px' }}>
                    <Check size={12} />
                    <span>Tạo</span>
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIsCreating(false)} style={{ fontSize: 11, padding: '2px 8px' }}>
                    <X size={12} />
                  </button>
                </div>
              </form>
            )}

            {/* Nút xem Tất cả học phần trên Sidebar Desktop */}
            <div
              className={`quizlet-sidebar-item-row ${!activeFolderId ? 'folder-active' : ''}`}
              style={{ display: 'flex', alignItems: 'center', borderRadius: 'var(--radius-sm)', marginBottom: 4 }}
            >
              <button
                type="button"
                className={`quizlet-sidebar-item ${!activeFolderId ? 'folder-active' : ''}`}
                onClick={() => {
                  if (onClearFolderFilter) onClearFolderFilter();
                  else if (onOpenFolder) onOpenFolder(null);
                }}
                style={{ flex: 1, minWidth: 0, paddingRight: 4 }}
                title="Xem tất cả học phần của bạn"
              >
                <Layers size={18} color={!activeFolderId ? 'var(--accent-blue)' : 'var(--text-secondary)'} />
                <span className="quizlet-sidebar-folder-name" style={{ fontWeight: !activeFolderId ? 700 : 500 }}>
                  Tất cả học phần
                </span>
                <span className="quizlet-sidebar-folder-count">{sets.length}</span>
              </button>
            </div>

            {folders.length === 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '6px 8px' }}>
                Bạn chưa có thư mục nào. Hãy tạo thư mục đầu tiên để bắt đầu thêm học phần!
              </div>
            )}

            {folders.map((f) => {
              const isSelected = f.id === (activeFolder?.id || activeFolderId);
              if (editingId === f.id) {
                return (
                  <form key={f.id} onSubmit={submitRename} className="lib-inline-form" style={{ padding: '4px 6px', margin: '4px 0' }}>
                    <input
                      type="text"
                      className="form-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                      style={{ fontSize: 12, padding: '4px 6px' }}
                    />
                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!editName.trim()} style={{ fontSize: 11, padding: '2px 8px' }}>
                        <Check size={12} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)} style={{ fontSize: 11, padding: '2px 8px' }}>
                        <X size={12} />
                      </button>
                    </div>
                  </form>
                );
              }
              return (
                <div
                  key={f.id}
                  className={`quizlet-sidebar-item-row ${isSelected ? 'folder-active' : ''}`}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderRadius: 'var(--radius-sm)' }}
                >
                  <button
                    type="button"
                    className={`quizlet-sidebar-item ${isSelected ? 'folder-active' : ''}`}
                    onClick={() => {
                      if (isSelected) {
                        if (onClearFolderFilter) onClearFolderFilter();
                        else if (onOpenFolder) onOpenFolder(null);
                      } else {
                        onOpenFolder && onOpenFolder(f.id);
                      }
                    }}
                    style={{ flex: 1, minWidth: 0, paddingRight: 4 }}
                    title={isSelected ? 'Bấm để bỏ lọc (Xem tất cả)' : `Mở thư mục ${f.name}`}
                  >
                    <Folder size={18} color={isSelected ? 'var(--accent-blue)' : (f.color || 'currentColor')} />
                    <span className="quizlet-sidebar-folder-name">{f.name}</span>
                    <span className="quizlet-sidebar-folder-count">{folderCount(f)}</span>
                  </button>
                  {isSelected && (
                    <div className="quizlet-sidebar-folder-actions" style={{ display: 'flex', alignItems: 'center', gap: 2, paddingRight: 6 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs"
                        title="Đổi tên thư mục"
                        onClick={(e) => { e.stopPropagation(); setEditingId(f.id); setEditName(f.name); }}
                        style={{ padding: 4 }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs lib-danger"
                        title="Xóa thư mục"
                        onClick={(e) => { e.stopPropagation(); handleDeleteFolder(f); }}
                        style={{ padding: 4 }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="quizlet-sidebar-item quizlet-sidebar-new-folder"
              onClick={() => setIsCreating((v) => !v)}
            >
              <Plus size={18} />
              <span>Thư mục mới</span>
            </button>
          </div>

          {typeof onOpenFeedback === 'function' && (
            <div className="quizlet-sidebar-group quizlet-sidebar-feedback-group">
              <div className="quizlet-sidebar-heading">Cộng đồng</div>
              <button
                type="button"
                className="quizlet-sidebar-item quizlet-sidebar-feedback-btn"
                onClick={onOpenFeedback}
                title="Gửi góp ý, báo lỗi hoặc đề xuất tính năng mới"
              >
                <MessageSquarePlus size={18} />
                <span>Góp ý &amp; Đóng góp</span>
              </button>
            </div>
          )}
        </aside>
      )}

      {/* Main Content Area */}
      <div className="quizlet-dashboard-main">
        {/* Top Search Bar (Centered Pill like Ảnh 1) */}
        <div className="quizlet-top-search-wrap">
          <div className="quizlet-top-search-box">
            <Search size={17} className="quizlet-top-search-icon" />
            <input
              type="text"
              className="quizlet-top-search-input"
              placeholder="Tìm kiếm học phần..."
              value={mainSearchQuery}
              onChange={(e) => setMainSearchQuery(e.target.value)}
            />
            {mainSearchQuery && (
              <button
                type="button"
                className="quizlet-top-search-clear"
                onClick={() => setMainSearchQuery('')}
                title="Xóa tìm kiếm"
              >
                <X size={15} />
              </button>
            )}
          </div>
        </div>

        {/* Section 1: "Học tiếp" (Jump Back In Carousel — Ảnh 1) */}
        {continueSets.length > 0 && !mainSearchQuery && (
          <section className="quizlet-jump-section" aria-label="Học tiếp">
            <h2 className="quizlet-section-heading">Học tiếp</h2>
            <div className="quizlet-carousel-outer">
              {carouselIndex > 0 && (
                <button
                  type="button"
                  className="quizlet-carousel-arrow prev"
                  onClick={() => scrollCarousel(-1)}
                  aria-label="Học phần trước"
                >
                  <ChevronLeft size={20} />
                </button>
              )}

              <div className="quizlet-carousel-track" ref={carouselRef} onScroll={handleCarouselScroll}>
                {continueSets.map((s, idx) => {
                  const st = setStatsMap.get(s.id) || {};
                  const total = st.totalCards || s.cards?.length || 0;
                  const sorted = st.sortedCount || 0;
                  const pct = total > 0 ? (sorted > 0 ? Math.min(100, Math.max(12, Math.round((sorted / total) * 100))) : 0) : 0;

                  return (
                    <div
                      key={s.id}
                      className={`quizlet-jump-card ${idx === carouselIndex ? 'is-focused' : ''}`}
                    >
                      <div className="quizlet-jump-card-left">
                        <div className="quizlet-jump-card-top">
                          <h3
                            className="quizlet-jump-title"
                            onClick={() => onOpenSet && onOpenSet(s.id)}
                          >
                            {s.title}
                          </h3>
                        </div>

                        <div className="quizlet-jump-progress-wrap">
                          <div className="quizlet-jump-progress-track">
                            <div
                              className="quizlet-jump-progress-fill"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="quizlet-jump-progress-label">
                            Đã học được {sorted}/{total} thẻ
                          </div>
                        </div>

                        <div className="quizlet-jump-actions">
                          <button
                            type="button"
                            className="quizlet-jump-cta-btn"
                            onClick={() => onOpenSet && onOpenSet(s.id)}
                          >
                            Tiếp tục
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {continueSets.length > 1 && carouselIndex < continueSets.length - 1 && (
                <button
                  type="button"
                  className="quizlet-carousel-arrow next"
                  onClick={() => scrollCarousel(1)}
                  aria-label="Học phần tiếp theo"
                >
                  <ChevronRight size={20} />
                </button>
              )}
            </div>

            {continueSets.length > 1 && (
              <div className="quizlet-carousel-dots" role="tablist" aria-label="Trang học tiếp">
                {continueSets.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`quizlet-carousel-dot ${idx === carouselIndex ? 'active' : ''}`}
                    onClick={() => scrollCarousel(idx - carouselIndex)}
                    aria-label={`Chuyển tới ${s.title}`}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Cụm hành động: Tạo bộ từ mới & Tạo thư mục mới (Khung đỏ cùng kiểu) */}
        <div className="lib-unified-action-bar">
          <div className="lib-create-wrapper" ref={createMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setIsCreateMenuOpen((prev) => !prev)}
              title="Tạo bộ từ mới"
              aria-expanded={isCreateMenuOpen}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '10px 22px', borderRadius: 'var(--radius-md)', fontWeight: 700, fontSize: 14 }}
            >
              <span>Tạo bộ từ mới</span>
            </button>

            {isCreateMenuOpen && (
              <div
                className="header-create-dropdown"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  left: 0,
                  minWidth: 260,
                  zIndex: 60,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-card)',
                  padding: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <button
                  type="button"
                  className="header-create-item"
                  onClick={() => {
                    setIsCreateMenuOpen(false);
                    if (onCreateSet) onCreateSet();
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'transparent', textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <PlusCircle size={18} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Tạo học phần mới</div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Tự soạn danh sách từ vựng và định nghĩa</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="header-create-item"
                  onClick={() => {
                    setIsCreateMenuOpen(false);
                    if (onOpenCreateVocab) onOpenCreateVocab();
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'transparent', textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <Sparkles size={18} color="#10b981" style={{ flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Tạo bộ từ vựng (AI)</div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Nhập chủ đề để AI tự động soạn từ & ví dụ</div>
                  </div>
                </button>

                <button
                  type="button"
                  className="header-create-item"
                  onClick={() => {
                    setIsCreateMenuOpen(false);
                    if (onOpenImport) onOpenImport();
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: 'none', background: 'transparent', textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <FolderPlus size={18} color="var(--accent-star)" style={{ flexShrink: 0 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Nhập từ Quizlet / Sheet</div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Dán link Quizlet hoặc file Excel / CSV</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Nút Tạo thư mục mới (Khung đỏ y chang, ấn vô ra giao diện focus và hiển thị bàn phím) */}
          <button
            type="button"
            className="btn"
            onClick={() => {
              setIsCreating(true);
              setTimeout(() => {
                if (folderInputRef.current) {
                  folderInputRef.current.focus();
                  folderInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }, 50);
            }}
            title="Tạo thư mục mới"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 20px',
              borderRadius: 'var(--radius-md)',
              fontWeight: 700,
              fontSize: 14,
              border: '2px solid var(--accent-red, #ff5263)',
              background: 'rgba(255, 82, 99, 0.08)',
              color: 'var(--accent-red, #ff5263)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              justifyContent: 'center',
            }}
          >
            <span>Tạo thư mục mới</span>
          </button>

          {onStartMicroSprint && dueCardsCount > 0 && (
            <button
              type="button"
              className="btn btn-secondary lib-quick-sprint-btn"
              onClick={onStartMicroSprint}
              title="Ôn nhanh 10 từ ưu tiên trong 2 phút"
            >
              <span>Ôn nhanh 2 phút</span>
              <span className="lib-quick-count-badge">{Math.min(10, dueCardsCount)}</span>
            </button>
          )}

          {onStartWeakWords && weakCardsCount > 0 && (
            <button
              type="button"
              className="btn btn-secondary lib-quick-weak-btn"
              onClick={onStartWeakWords}
              title="Ôn lại các từ bạn quên từ 2 lần trở lên"
            >
              <span>Từ hay quên</span>
              <span className="lib-quick-count-badge is-weak">{weakCardsCount}</span>
            </button>
          )}
        </div>

        {/* Khung tạo thư mục mới Inline nổi bật với auto-focus và bật bàn phím */}
        {isCreating && (
          <div style={{
            background: 'var(--bg-card)',
            border: '2px solid var(--accent-red, #ff5263)',
            borderRadius: 'var(--radius-md)',
            padding: '12px 14px',
            marginBottom: 12,
            boxShadow: '0 4px 16px rgba(255, 82, 99, 0.15)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            animation: 'fadeInOverlay 0.2s ease',
          }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = newName.trim();
                if (!trimmed) return;
                if (onCreateFolder) onCreateFolder(trimmed);
                setNewName('');
                setIsCreating(false);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', flexWrap: 'wrap' }}
            >
              <Folder size={18} color="var(--accent-red, #ff5263)" style={{ flexShrink: 0 }} />
              <input
                ref={folderInputRef}
                type="text"
                className="form-input"
                placeholder="Nhập tên thư mục mới..."
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
                inputMode="text"
                enterKeyHint="done"
                style={{
                  flex: 1,
                  minWidth: 160,
                  fontSize: 14,
                  height: 38,
                  borderRadius: 'var(--radius-sm)',
                  padding: '6px 12px',
                  border: '1.5px solid var(--accent-red, #ff5263)',
                }}
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <button
                  type="submit"
                  className="btn btn-sm"
                  style={{
                    height: 36,
                    padding: '0 14px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: 13,
                    fontWeight: 700,
                    background: 'var(--accent-red, #ff5263)',
                    color: '#ffffff',
                    border: 'none',
                  }}
                >
                  Lưu thư mục
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => { setIsCreating(false); setNewName(''); }}
                  style={{ height: 36, padding: '0 10px', borderRadius: 'var(--radius-sm)', fontSize: 13 }}
                >
                  Hủy
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Mobile / Responsive Folder Access Bar */}
        <div className="quizlet-mobile-folders-bar" style={{ display: 'flex', alignItems: 'center', gap: 6, overflowX: 'auto', padding: '4px 0 10px', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch', margin: '-4px 0 6px 0' }}>
          <button
            type="button"
            className={`btn btn-sm ${!activeFolderId ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              if (onClearFolderFilter) onClearFolderFilter();
              else if (onOpenFolder) onOpenFolder(null);
            }}
            style={{ borderRadius: 999, fontSize: 12, padding: '5px 12px', whiteSpace: 'nowrap', flexShrink: 0 }}
          >
            <Folder size={14} style={{ marginRight: 4 }} />
            <span>Tất cả ({sets.length})</span>
          </button>
          {folders.map((f) => {
            const isSelected = f.id === activeFolderId;
            return (
              <button
                key={f.id}
                type="button"
                className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => onOpenFolder && onOpenFolder(f.id)}
                style={{ borderRadius: 999, fontSize: 12, padding: '5px 12px', whiteSpace: 'nowrap', flexShrink: 0 }}
              >
                <Folder size={14} color={isSelected ? 'currentColor' : (f.color || 'currentColor')} style={{ marginRight: 4 }} />
                <span>{f.name} ({folderCount(f)})</span>
              </button>
            );
          })}
        </div>

        {/* Section 2: "Gần đây" (Recent / Folder Sets 2-Column Grid — Ảnh 1) */}
        <div
          id="quizlet-recent-section"
          className="quizlet-recent-header-row"
        >
          <h2 className="quizlet-section-heading" style={{ margin: 0 }}>
            Gần đây
            {activeFolder ? (
              <span className="quizlet-recent-sub-folder">
                • {activeFolder.name} ({visibleSets.length})
              </span>
            ) : null}
          </h2>

          {visibleSets.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Bộ lọc trạng thái học phần">
              {[
                { key: 'all', label: 'Tất cả' },
                { key: 'due', label: 'Cần ôn hôm nay' },
                { key: 'unlearned', label: 'Chưa học' },
              ].map((tab) => {
                const active = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setStatusFilter(tab.key)}
                    style={{ fontSize: 12, padding: '6px 12px', borderRadius: 999 }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {visibleSets.length === 0 && !mainSearchQuery ? (
          <div className="lib-empty-box">
            <div className="lib-empty-text">
              {activeFolder
                ? `Thư mục "${activeFolder.name}" chưa có học phần nào.`
                : 'Chưa có học phần nào.'}
            </div>
            <div className="lib-action-bar" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-secondary" onClick={() => onCreateSet && onCreateSet()}>
                <PlusCircle size={15} />
                <span>Tạo học phần mới</span>
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => onOpenImport && onOpenImport()}>
                <FolderPlus size={15} />
                <span>Nhập từ Quizlet</span>
              </button>
            </div>
          </div>
        ) : filteredMainSets.length === 0 ? (
          <div className="lib-empty-box">
            <div className="lib-empty-text">
              Không tìm thấy học phần nào khớp bộ lọc hiện tại.
            </div>
            <div className="lib-action-bar" style={{ justifyContent: 'center', marginTop: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setMainSearchQuery('');
                  setStatusFilter('all');
                }}
              >
                Xóa bộ lọc
              </button>
            </div>
          </div>
        ) : (
          <div className="lib-set-list quizlet-recent-grid">
            {filteredMainSets.map((s) => {
              const st = setStatsMap.get(s.id);
              const isEditing = editingSetId === s.id;
              const missingCount = Array.isArray(s.cards)
                ? s.cards.filter((c) => !c.example || !String(c.example).trim()).length
                : 0;
              return (
                <div key={s.id} className="lib-set-row quizlet-recent-item">
                  {isEditing ? (
                    <form onSubmit={submitRenameSet} className="lib-inline-form" style={{ flex: 1, width: '100%' }}>
                      <input
                        type="text"
                        className="form-input"
                        value={editSetTitle}
                        onChange={(e) => setEditSetTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingSetId(null);
                        }}
                        autoFocus
                        placeholder="Nhập tên học phần..."
                        style={{ height: 34, fontSize: 14 }}
                      />
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        disabled={!editSetTitle.trim()}
                        title="Lưu tên học phần"
                      >
                        <Check size={14} />
                        <span>Lưu</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setEditingSetId(null)}
                        title="Hủy"
                      >
                        <X size={14} />
                      </button>
                    </form>
                  ) : (
                    <>
                      <div
                        className="quizlet-recent-clickable"
                        onClick={() => onOpenSet && onOpenSet(s.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            if (onOpenSet) onOpenSet(s.id);
                          }
                        }}
                      >
                        <div className="quizlet-recent-icon-box" aria-hidden="true">
                          <Layers size={20} />
                        </div>
                        <div className="lib-set-info">
                          <div className="lib-set-title">{s.title}</div>
                          <div className="lib-set-meta" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{s.cards?.length || 0} thẻ</span>
                            {st?.reviewDueCount > 0 && (
                              <span className="lib-meta-due">
                                • {st.reviewDueCount} từ cần ôn
                              </span>
                            )}
                            {st?.newDueCount > 0 && (
                              <span className="lib-meta-new">
                                • {st.newDueCount} từ mới
                              </span>
                            )}
                            {missingCount > 0 && (
                              <span className="badge-missing-examples">
                                • Thiếu {missingCount} ví dụ
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="lib-row-actions">
                        {missingCount > 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm btn-batch-fill-examples lib-batch-fill-btn"
                            title={`Bổ sung ${missingCount} câu ví dụ còn thiếu bằng AI`}
                            onClick={() => setBatchFillTargetSet(s)}
                          >
                            <Sparkles size={13} />
                            <span className="btn-batch-fill-label-desktop">+ Ví dụ ({missingCount})</span>
                            <span className="btn-batch-fill-label-mobile">{missingCount}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm lib-icon-btn"
                          title="Đổi tên học phần"
                          onClick={() => {
                            setEditingSetId(s.id);
                            setEditSetTitle(s.title);
                          }}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm lib-icon-btn lib-danger"
                          title="Xóa bộ này vĩnh viễn"
                          onClick={() => onDeleteSet && onDeleteSet(s.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {deleteFolderTarget && (
        <DeleteFolderModal
          folder={folders.find((f) => f.id === deleteFolderTarget.id) || deleteFolderTarget}
          sets={sets}
          folders={folders}
          onMoveSelected={(selectedIds, targetFolderId, sourceFolderId) => {
            if (onMoveSets) onMoveSets(selectedIds, targetFolderId, sourceFolderId);
          }}
          onDeleteFolderKeepSets={(folderId) => {
            if (onDeleteFolder) onDeleteFolder(folderId);
            setDeleteFolderTarget(null);
          }}
          onDeleteFolderAndSets={(folderId) => {
            if (onDeleteFolder) onDeleteFolder(folderId);
            setDeleteFolderTarget(null);
          }}
          onClose={() => setDeleteFolderTarget(null)}
        />
      )}

      {batchFillTargetSet && (
        <BatchFillModal
          isOpen={Boolean(batchFillTargetSet)}
          set={batchFillTargetSet}
          onClose={() => setBatchFillTargetSet(null)}
          onSaveSet={(updatedSet) => {
            if (onUpdateSet) onUpdateSet(updatedSet);
          }}
        />
      )}
    </div>
  );
}
