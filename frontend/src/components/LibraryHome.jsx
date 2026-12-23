import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  Folder, Plus, PlusCircle, FolderPlus,
  Search, Pencil, Trash2, Check, X, Sparkles,
  Layers, MoreHorizontal, MessageSquarePlus, Flame, ChevronDown,
} from 'lucide-react';
import { getSRSStats, getTodayDateString } from '../services/srsEngine';
import { getSpellingProgress } from '../services/storage';
import DeleteFolderModal from './DeleteFolderModal.jsx';
import BatchFillModal from './BatchFillModal.jsx';

function formatTitle(text) {
  return String(text || '').replace(/\s*—\s*/g, ' · ');
}

export default function LibraryHome({
  folders = [],
  sets = [],
  activeSetId,
  activeFolderId,
  onOpenSet,
  onOpenFolder,
  onClearFolderFilter,
  onToggleSetInFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveSets,
  onDeleteSet,
  onRenameSet,
  onCreateSet,
  onOpenCreateVocab,
  onOpenImport,
  onUpdateSet,
  onOpenFeedback,
  isSidebarCollapsed = false,
  dueCardsCount = 0,
  weakCardsCount = 0,
  onStartMicroSprint,
  onStartWeakWords,
  enrolledLibrarySets = [],
  onOpenLibrarySet,
  onUnenrollLibrarySet,
  onBrowseCatalog,
}) {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editingSetId, setEditingSetId] = useState(null);
  const [editSetTitle, setEditSetTitle] = useState('');
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);
  const [batchFillTargetSet, setBatchFillTargetSet] = useState(null);
  const [mainSearchQuery, setMainSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('recent'); // 'recent' | 'az' | 'due'
  const [showAllContinue, setShowAllContinue] = useState(false);
  const [isCreateMenuOpen, setIsCreateMenuOpen] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState(null);
  const [moveSubmenuSetId, setMoveSubmenuSetId] = useState(null);

  const createMenuRef = useRef(null);
  const folderInputRef = useRef(null);
  const rowMenuRef = useRef(null);
  const todayStr = useMemo(() => getTodayDateString(), []);

  useEffect(() => {
    if (!isCreateMenuOpen && !openRowMenuId) return;
    function handleClickOutside(e) {
      if (isCreateMenuOpen && createMenuRef.current && !createMenuRef.current.contains(e.target)) {
        setIsCreateMenuOpen(false);
      }
      if (openRowMenuId) {
        const insideMenu = rowMenuRef.current && rowMenuRef.current.contains(e.target);
        const insideWrap = e.target && typeof e.target.closest === 'function' && e.target.closest('.lib-overflow-wrap');
        if (!insideMenu && !insideWrap) {
          setOpenRowMenuId(null);
          setMoveSubmenuSetId(null);
        }
      }
    }
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setIsCreateMenuOpen(false);
        setOpenRowMenuId(null);
        setMoveSubmenuSetId(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCreateMenuOpen, openRowMenuId]);

  const activeFolder = activeFolderId ? (folders.find((f) => f.id === activeFolderId) || folders[0] || null) : null;

  useEffect(() => {
    setEditingId(null);
    setEditingSetId(null);
    setOpenRowMenuId(null);
    setMoveSubmenuSetId(null);
  }, [activeFolderId]);

  const setFolderMap = useMemo(() => {
    const map = new Map();
    for (const f of folders) {
      for (const sid of (f.setIds || [])) {
        if (!map.has(sid)) map.set(sid, f);
      }
    }
    return map;
  }, [folders]);

  const visibleSets = useMemo(() => {
    if (!activeFolder) return sets;
    const ids = new Set(activeFolder.setIds || []);
    return sets.filter((s) => ids.has(s.id));
  }, [sets, activeFolder]);

  // Compute SRS & session progress stats across ALL sets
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

      const isDue = Boolean((stats.reviewDueCount || 0) > 0 || ((stats.dueCount || 0) > 0 && sortedCount > 0));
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

  // Unified "Học tiếp" items: enrolled library sets + personal recent sets in ONE clean row
  const unifiedContinueItems = useMemo(() => {
    const items = [];

    if (!activeFolder && Array.isArray(enrolledLibrarySets)) {
      for (const ls of enrolledLibrarySets) {
        items.push({
          kind: 'library',
          key: `lib-${ls.id}`,
          id: ls.id,
          title: formatTitle(ls.title),
          cefrBand: ls.cefrBand || '',
          track: ls.track || '',
          sorted: ls.learnedCount || 0,
          total: ls.lemmaCount || 0,
          reviewDueCount: ls.reviewDueCount || 0,
          raw: ls,
        });
      }
    }

    const baseList = visibleSets.length > 0 ? visibleSets : sets;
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

    for (const { set: s } of scored.slice(0, 6)) {
      const st = setStatsMap.get(s.id) || {};
      const folder = setFolderMap.get(s.id);
      items.push({
        kind: 'personal',
        key: `set-${s.id}`,
        id: s.id,
        title: s.title,
        folderName: folder?.name || 'Của tôi',
        sorted: st.sortedCount || 0,
        total: st.totalCards || s.cards?.length || 0,
        reviewDueCount: st.reviewDueCount || 0,
        raw: s,
      });
    }

    return items;
  }, [activeFolder, enrolledLibrarySets, visibleSets, sets, activeSetId, setStatsMap, setFolderMap]);

  const visibleContinueItems = useMemo(() => {
    if (showAllContinue || unifiedContinueItems.length <= 3) return unifiedContinueItems;
    const topThree = unifiedContinueItems.slice(0, 3);
    const hasPersonalInTop = topThree.some((item) => item.kind === 'personal');
    if (!hasPersonalInTop) {
      const firstPersonal = unifiedContinueItems.find((item) => item.kind === 'personal');
      if (firstPersonal) {
        return [...topThree.slice(0, 2), firstPersonal];
      }
    }
    return topThree;
  }, [showAllContinue, unifiedContinueItems]);

  const stripViDiacritics = (str) =>
    String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');

  const filteredMainSets = useMemo(() => {
    const q = stripViDiacritics(mainSearchQuery.trim());
    const sourceList = q ? sets : visibleSets;
    const filtered = sourceList.filter((s) => {
      if (!q) return true;
      const titleMatch = s.title && stripViDiacritics(s.title).includes(q);
      const descMatch = s.description && stripViDiacritics(s.description).includes(q);
      return Boolean(titleMatch || descMatch);
    });

    if (sortBy === 'az') {
      return [...filtered].sort((a, b) =>
        String(a.title || '').localeCompare(String(b.title || ''), 'vi', { sensitivity: 'base' })
      );
    }
    if (sortBy === 'due') {
      return [...filtered].sort((a, b) => {
        const stA = setStatsMap.get(a.id) || {};
        const stB = setStatsMap.get(b.id) || {};
        const diffReview = (stB.reviewDueCount || 0) - (stA.reviewDueCount || 0);
        if (diffReview !== 0) return diffReview;
        return (stB.dueCount || 0) - (stA.dueCount || 0);
      });
    }
    return filtered;
  }, [visibleSets, sets, mainSearchQuery, sortBy, setStatsMap]);

  const folderCount = (f) => {
    const ids = new Set(f.setIds || []);
    return sets.filter((s) => ids.has(s.id)).length;
  };

  const submitCreate = (e) => {
    if (e) e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || !onCreateFolder) return;
    onCreateFolder(trimmed);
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

  const handleMoveSetToFolder = (setId, targetFolderId) => {
    const sourceFolderId = activeFolder?.id || null;
    if (sourceFolderId && targetFolderId === sourceFolderId) {
      setOpenRowMenuId(null);
      setMoveSubmenuSetId(null);
      return;
    }
    if (onMoveSets) {
      onMoveSets([setId], targetFolderId, sourceFolderId);
    } else if (onToggleSetInFolder) {
      onToggleSetInFolder(targetFolderId, setId);
    }
    setOpenRowMenuId(null);
    setMoveSubmenuSetId(null);
  };

  return (
    <div className={'lib-home quizlet-dashboard-layout' + (isSidebarCollapsed ? ' sidebar-collapsed' : '')}>
      {/* Left Sidebar Navigation (Desktop > 960px, Flush-Left Sticky) */}
      {!isSidebarCollapsed && (
        <aside id="quizlet-sidebar" className="quizlet-sidebar" aria-label="Thư mục học tập">
          <div className="quizlet-sidebar-group">
            <div className="quizlet-sidebar-heading lib-sidebar-heading-row">
              <span>THƯ MỤC CỦA BẠN</span>
              <button
                type="button"
                className="btn btn-ghost btn-xs lib-sidebar-add-btn"
                onClick={() => setIsCreating((v) => !v)}
                title="Tạo thư mục mới"
                aria-label="Tạo thư mục mới"
              >
                <Plus size={14} />
              </button>
            </div>

            {isCreating && (
              <form onSubmit={submitCreate} className="lib-inline-form lib-sidebar-inline-form">
                <input
                  type="text"
                  className="form-input"
                  placeholder="Tên thư mục mới..."
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  autoFocus
                />
                <div className="lib-sidebar-inline-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()}>
                    <Check size={12} />
                    <span>Tạo</span>
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setIsCreating(false); setNewName(''); }}>
                    <X size={12} />
                  </button>
                </div>
              </form>
            )}

            <div className={`quizlet-sidebar-item-row ${!activeFolderId ? 'folder-active' : ''}`}>
              <button
                type="button"
                className={`quizlet-sidebar-item ${!activeFolderId ? 'folder-active' : ''}`}
                onClick={() => {
                  if (onClearFolderFilter) onClearFolderFilter();
                  else if (onOpenFolder) onOpenFolder(null);
                }}
                title="Xem tất cả học phần của bạn"
              >
                <Layers size={17} color={!activeFolderId ? 'var(--accent-blue)' : 'var(--text-secondary)'} />
                <span className="quizlet-sidebar-folder-name">Tất cả học phần</span>
                <span className="quizlet-sidebar-folder-count">{sets.length}</span>
              </button>
            </div>

            {folders.length === 0 && (
              <div className="lib-sidebar-empty-hint">
                Bạn chưa có thư mục nào. Hãy tạo thư mục đầu tiên để bắt đầu thêm học phần!
              </div>
            )}

            {folders.map((f) => {
              const isSelected = f.id === (activeFolder?.id || activeFolderId);
              if (editingId === f.id) {
                return (
                  <form key={f.id} onSubmit={submitRename} className="lib-inline-form lib-sidebar-inline-form">
                    <input
                      type="text"
                      className="form-input"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                    />
                    <div className="lib-sidebar-inline-actions">
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!editName.trim()}>
                        <Check size={12} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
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
                >
                  <button
                    type="button"
                    className={`quizlet-sidebar-item ${isSelected ? 'folder-active' : ''}`}
                    onClick={() => {
                      if (isSelected) {
                        if (onClearFolderFilter) onClearFolderFilter();
                        else if (onOpenFolder) onOpenFolder(null);
                      } else if (onOpenFolder) {
                        onOpenFolder(f.id);
                      }
                    }}
                    title={isSelected ? 'Bấm để bỏ lọc (Xem tất cả)' : `Mở thư mục ${f.name}`}
                  >
                    <Folder size={17} color={isSelected ? 'var(--accent-blue)' : (f.color || 'currentColor')} />
                    <span className="quizlet-sidebar-folder-name">{f.name}</span>
                    <span className="quizlet-sidebar-folder-count">{folderCount(f)}</span>
                  </button>
                  {isSelected && (
                    <div className="quizlet-sidebar-folder-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs"
                        title="Đổi tên thư mục"
                        aria-label="Đổi tên thư mục"
                        onClick={(e) => { e.stopPropagation(); setEditingId(f.id); setEditName(f.name); }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-xs lib-danger"
                        title="Xóa thư mục"
                        aria-label="Xóa thư mục"
                        onClick={(e) => { e.stopPropagation(); handleDeleteFolder(f); }}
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
              <Plus size={17} />
              <span>Thư mục mới</span>
            </button>
          </div>

          {typeof onOpenFeedback === 'function' && (
            <div className="quizlet-sidebar-group quizlet-sidebar-feedback-group">
              <div className="quizlet-sidebar-heading">CỘNG ĐỒNG</div>
              <button
                type="button"
                className="quizlet-sidebar-item quizlet-sidebar-feedback-btn"
                onClick={onOpenFeedback}
                title="Gửi góp ý, báo lỗi hoặc đề xuất tính năng mới"
              >
                <MessageSquarePlus size={17} />
                <span>Góp ý &amp; Đóng góp</span>
              </button>
            </div>
          )}
        </aside>
      )}

      {/* Right Main Column */}
      <div className="quizlet-dashboard-main">
        {/* 1. Workspace Header Bar */}
        <header className="lib-workspace-header">
          <div className="lib-workspace-heading-group">
            <h1 className="lib-workspace-title">
              {activeFolder ? activeFolder.name : 'Tất cả học phần'}
            </h1>
            <p className="lib-workspace-subtitle">
              {filteredMainSets.length} học phần
              {dueCardsCount > 0 ? ` · ${dueCardsCount} từ cần ôn hôm nay` : ''}
            </p>
          </div>

          <div className="lib-workspace-controls">
            <div className="quizlet-top-search-box">
              <Search size={16} className="quizlet-top-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="quizlet-top-search-input"
                placeholder="Tìm kiếm học phần..."
                value={mainSearchQuery}
                onChange={(e) => setMainSearchQuery(e.target.value)}
                aria-label={activeFolder ? `Lọc trong ${activeFolder.name}` : 'Lọc học phần'}
              />
              {mainSearchQuery && (
                <button
                  type="button"
                  className="quizlet-top-search-clear"
                  onClick={() => setMainSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="lib-workspace-cta-group">
              <div className="lib-create-wrapper" ref={createMenuRef}>
                <button
                  type="button"
                  className="btn btn-primary lib-primary-cta-btn"
                  onClick={() => setIsCreateMenuOpen((prev) => !prev)}
                  aria-expanded={isCreateMenuOpen}
                  aria-haspopup="menu"
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Tạo / Nhập</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>

                {isCreateMenuOpen && (
                  <div className="header-create-dropdown lib-create-dropdown" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="header-create-item"
                      onClick={() => {
                        setIsCreateMenuOpen(false);
                        if (onOpenImport) onOpenImport();
                      }}
                    >
                      <FolderPlus size={18} color="var(--accent-star)" style={{ flexShrink: 0 }} />
                      <div>
                        <div className="lib-dropdown-item-title">Nhập từ Quizlet / Sheet</div>
                        <div className="lib-dropdown-item-desc">Dán link Quizlet hoặc file Excel / CSV</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="header-create-item"
                      onClick={() => {
                        setIsCreateMenuOpen(false);
                        if (onCreateSet) onCreateSet();
                      }}
                    >
                      <PlusCircle size={18} color="var(--accent-blue)" style={{ flexShrink: 0 }} />
                      <div>
                        <div className="lib-dropdown-item-title">Tạo học phần mới</div>
                        <div className="lib-dropdown-item-desc">Tự soạn danh sách từ vựng và định nghĩa</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="header-create-item"
                      onClick={() => {
                        setIsCreateMenuOpen(false);
                        if (onOpenCreateVocab) onOpenCreateVocab();
                      }}
                    >
                      <Sparkles size={18} color="#10b981" style={{ flexShrink: 0 }} />
                      <div>
                        <div className="lib-dropdown-item-title">Tạo bộ từ vựng (AI)</div>
                        <div className="lib-dropdown-item-desc">Nhập chủ đề để AI tự soạn từ &amp; ví dụ</div>
                      </div>
                    </button>
                  </div>
                )}
              </div>

              {onStartMicroSprint && dueCardsCount > 0 && (
                <button
                  type="button"
                  className="btn btn-secondary lib-quick-sprint-btn"
                  onClick={onStartMicroSprint}
                  title="Ôn nhanh 10 từ ưu tiên trong 2 phút"
                >
                  <Flame size={15} aria-hidden="true" />
                  <span>Ôn nhanh</span>
                  <span className="lib-quick-count-badge">{dueCardsCount}</span>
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
          </div>
        </header>

        {/* Mobile Folder Selector & Inline Create Trigger (<= 960px only) */}
        <div className="quizlet-mobile-folders-bar" aria-label="Thư mục di động">
          <button
            type="button"
            className={`btn btn-sm ${!activeFolderId ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              if (onClearFolderFilter) onClearFolderFilter();
              else if (onOpenFolder) onOpenFolder(null);
            }}
          >
            <Folder size={14} aria-hidden="true" />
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
              >
                <Folder size={14} color={isSelected ? 'currentColor' : (f.color || 'currentColor')} aria-hidden="true" />
                <span>{f.name} ({folderCount(f)})</span>
              </button>
            );
          })}
          <button
            type="button"
            className="btn btn-sm btn-secondary lib-mobile-new-folder-pill"
            onClick={() => {
              setIsCreating(true);
              setTimeout(() => {
                if (folderInputRef.current) folderInputRef.current.focus();
              }, 40);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Thư mục mới</span>
          </button>
        </div>

        {/* Mobile Inline Folder Create Box (<= 960px only) */}
        {isCreating && (
          <div className="lib-mobile-create-folder-box">
            <form onSubmit={submitCreate} className="lib-inline-form">
              <Folder size={17} aria-hidden="true" />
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
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()}>
                Lưu
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => { setIsCreating(false); setNewName(''); }}
              >
                Hủy
              </button>
            </form>
          </div>
        )}

        {/* 2. Unified "Học tiếp" Strip (ONE 3-card row combining enrolled library + personal recent sets) */}
        {unifiedContinueItems.length > 0 && !mainSearchQuery && (
          <section className="quizlet-jump-section" aria-label="Học tiếp">
            <div className="lib-section-head">
              <h2 className="quizlet-section-heading">Học tiếp</h2>
              <div className="lib-section-head-actions">
                {unifiedContinueItems.length > 3 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm catalog-view-all"
                    onClick={() => setShowAllContinue((v) => !v)}
                  >
                    {showAllContinue ? 'Thu gọn' : `Xem tất cả (${unifiedContinueItems.length})`}
                  </button>
                )}
                {onBrowseCatalog && enrolledLibrarySets.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm catalog-view-all"
                    onClick={onBrowseCatalog}
                  >
                    Khám phá thêm →
                  </button>
                )}
              </div>
            </div>

            <div className="lib-continue-grid">
              {visibleContinueItems.map((item) => {
                const total = item.total || 0;
                const sorted = item.sorted || 0;
                const pct = total > 0
                  ? (sorted > 0 ? Math.min(100, Math.max(8, Math.round((sorted / total) * 100))) : 0)
                  : 0;
                const isLibrary = item.kind === 'library';

                return (
                  <article
                    key={item.key}
                    className={`quizlet-jump-card is-unified ${isLibrary ? 'is-library-item' : ''}`}
                  >
                    <div className="quizlet-jump-card-left">
                      <div className="lib-continue-card-meta-row">
                        {isLibrary ? (
                          <>
                            <span className={item.cefrBand ? `catalog-cefr-pill cefr-${item.cefrBand.charAt(0).toLowerCase()}` : 'catalog-track-badge'}>
                              {item.cefrBand ? `${item.cefrBand} · Thư viện` : 'Thư viện'}
                            </span>
                            {onUnenrollLibrarySet && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-xs lib-unenroll-btn"
                                onClick={(e) => onUnenrollLibrarySet(e, item.id)}
                                onTouchStart={(e) => e.stopPropagation()}
                              >
                                Bỏ lưu
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="lib-continue-folder-badge">{item.folderName}</span>
                        )}
                      </div>

                      <div className="quizlet-jump-card-top">
                        <h3
                          className="quizlet-jump-title"
                          onClick={() => (isLibrary ? onOpenLibrarySet?.(item.raw) : onOpenSet?.(item.id))}
                        >
                          {item.title}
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
                          onClick={() => (isLibrary ? onOpenLibrarySet?.(item.raw) : onOpenSet?.(item.id))}
                        >
                          {isLibrary ? 'Học tiếp' : 'Tiếp tục'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* 3. Clean "Danh sách học phần" Section with Sort Pills & Row Overflow Menu */}
        <section id="quizlet-recent-section" className="lib-sets-section" aria-label="Danh sách học phần">
          <div className="quizlet-recent-header-row">
            <h2 className="quizlet-section-heading">
              Danh sách học phần
              <span className="quizlet-recent-sub-folder">({filteredMainSets.length})</span>
            </h2>

            {visibleSets.length > 0 && (
              <div className="lib-sort-pills" role="group" aria-label="Sắp xếp học phần">
                {[
                  { key: 'recent', label: 'Gần đây' },
                  { key: 'az', label: 'A–Z' },
                  { key: 'due', label: 'Cần ôn' },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`lib-sort-pill ${sortBy === opt.key ? 'active' : ''}`}
                    aria-pressed={sortBy === opt.key}
                    onClick={() => setSortBy(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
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
                    setSortBy('recent');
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
                const isMenuOpen = openRowMenuId === s.id;
                const folder = setFolderMap.get(s.id);
                const missingCount = Array.isArray(s.cards)
                  ? s.cards.filter((c) => !c.example || !String(c.example).trim()).length
                  : 0;

                return (
                  <div key={s.id} className={`lib-set-row quizlet-recent-item ${isMenuOpen ? 'is-menu-open' : ''}`}>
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
                          style={{ height: 36, fontSize: 14 }}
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
                            <Layers size={19} />
                          </div>
                          <div className="lib-set-info">
                            <div className="lib-set-title">{s.title}</div>
                            <div className="lib-set-meta">
                              <span>{s.cards?.length || 0} thẻ</span>
                              {st?.reviewDueCount > 0 && (
                                <span className="lib-meta-due">
                                  · {st.reviewDueCount} từ cần ôn
                                </span>
                              )}
                              {st?.newDueCount > 0 && (
                                <span className="lib-meta-new">
                                  · {st.newDueCount} từ mới
                                </span>
                              )}
                              {!activeFolder && folder && (
                                <span className="lib-meta-folder">
                                  · {folder.name}
                                </span>
                              )}
                              {missingCount > 0 && (
                                <span className="badge-missing-examples">
                                  · Thiếu {missingCount} ví dụ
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
                              onClick={(e) => {
                                e.stopPropagation();
                                setBatchFillTargetSet(s);
                              }}
                              onTouchStart={(e) => e.stopPropagation()}
                            >
                              <Sparkles size={13} />
                              <span className="btn-batch-fill-label-desktop">+ Ví dụ ({missingCount})</span>
                              <span className="btn-batch-fill-label-mobile">{missingCount}</span>
                            </button>
                          )}

                          <div
                            className="lib-overflow-wrap"
                            ref={isMenuOpen ? rowMenuRef : null}
                          >
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm lib-icon-btn lib-overflow-trigger"
                              title="Thao tác học phần"
                              aria-label="Thao tác học phần"
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                              onClick={(e) => {
                                e.stopPropagation();
                                setMoveSubmenuSetId(null);
                                setOpenRowMenuId((cur) => (cur === s.id ? null : s.id));
                              }}
                              onTouchStart={(e) => e.stopPropagation()}
                            >
                              <MoreHorizontal size={17} />
                            </button>

                            {isMenuOpen && (
                              <div className="lib-row-overflow-menu" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="lib-overflow-item"
                                  title="Đổi tên học phần"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenRowMenuId(null);
                                    setEditingSetId(s.id);
                                    setEditSetTitle(s.title);
                                  }}
                                >
                                  <Pencil size={14} />
                                  <span>Đổi tên</span>
                                </button>

                                {folders.length > 0 && (onMoveSets || onToggleSetInFolder) && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="lib-overflow-item"
                                      aria-expanded={moveSubmenuSetId === s.id}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setMoveSubmenuSetId((cur) => (cur === s.id ? null : s.id));
                                      }}
                                    >
                                      <Folder size={14} />
                                      <span>Chuyển thư mục</span>
                                    </button>
                                    {moveSubmenuSetId === s.id && (
                                      <div className="lib-overflow-submenu">
                                        {folders.map((f) => {
                                          const inFolder = (f.setIds || []).includes(s.id);
                                          return (
                                            <button
                                              key={f.id}
                                              type="button"
                                              className={`lib-overflow-subitem ${inFolder ? 'is-current' : ''}`}
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleMoveSetToFolder(s.id, f.id);
                                              }}
                                            >
                                              <span>{f.name}</span>
                                              {inFolder && <Check size={12} />}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </>
                                )}

                                <button
                                  type="button"
                                  role="menuitem"
                                  className="lib-overflow-item lib-danger"
                                  title="Xóa bộ này vĩnh viễn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenRowMenuId(null);
                                    if (onDeleteSet) onDeleteSet(s.id);
                                  }}
                                >
                                  <Trash2 size={14} />
                                  <span>Xóa</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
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
