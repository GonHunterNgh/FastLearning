import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  Folder, BookOpen, Play, Plus, PlusCircle, FolderPlus,
  Search, Pencil, Trash2, Check, X, Sparkles, Download,
  Home, Bell, Layers, Gamepad2, ChevronRight, ChevronLeft, MoreVertical,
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
  onUpdateSet, onOpenNotifications, currentUser,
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
  const carouselRef = useRef(null);
  const { confirmDialog } = useConfirm();
  const todayStr = useMemo(() => getTodayDateString(), []);

  const activeFolder = folders.find((f) => f.id === activeFolderId) || folders[0] || null;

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
      const isUnlearned = totalCards === 0 || stats.stage0Count === totalCards || stats.stage0Count > 0;

      // Calculate sorted / learned cards count from saved session or SRS stage > 0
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

      map.set(s.id, {
        dueCount: stats.dueCount || 0,
        reviewDueCount: stats.reviewDueCount || 0,
        newDueCount: stats.newDueCount || 0,
        stage0Count: stats.stage0Count || 0,
        isDue: (stats.dueCount || 0) > 0,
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

  const scrollCarousel = (dir) => {
    if (! continueSets.length) return;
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
    <div className="lib-home quizlet-dashboard-layout">
      {/* Left Sidebar Navigation (Quizlet Home Style - Ảnh 1) */}
      <aside className="quizlet-sidebar" aria-label="Điều hướng trang chủ">
        <div className="quizlet-sidebar-group">
          <button
            type="button"
            className={`quizlet-sidebar-item ${sidebarTab === 'home' ? 'active' : ''}`}
            onClick={() => setSidebarTab('home')}
          >
            <Home size={18} />
            <span>Trang chủ</span>
          </button>
          <button
            type="button"
            className={`quizlet-sidebar-item ${sidebarTab === 'library' ? 'active' : ''}`}
            onClick={() => {
              setSidebarTab('library');
              const el = document.getElementById('quizlet-recent-section');
              if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            <Folder size={18} />
            <span>Thư viện của bạn</span>
          </button>
          <button
            type="button"
            className="quizlet-sidebar-item"
            onClick={() => {
              if (onOpenNotifications) {
                onOpenNotifications();
              } else {
                setStatusFilter((prev) => (prev === 'due' ? 'all' : 'due'));
              }
            }}
          >
            <Bell size={18} />
            <span>Thông báo</span>
          </button>
        </div>

        <div className="quizlet-sidebar-divider" />

        <div className="quizlet-sidebar-group">
          <div className="quizlet-sidebar-heading">Bắt đầu tại đây</div>
          <button
            type="button"
            className="quizlet-sidebar-item"
            onClick={() => {
              const target = activeSet || visibleSets[0] || sets[0];
              if (target && onOpenSet) onOpenSet(target.id, 'due');
            }}
          >
            <Layers size={18} />
            <span>Thẻ ghi nhớ</span>
          </button>
          <button
            type="button"
            className="quizlet-sidebar-item"
            onClick={() => {
              const target = activeSet || visibleSets[0] || sets[0];
              if (target && onOpenSet) onOpenSet(target.id, 'match');
            }}
          >
            <Gamepad2 size={18} />
            <span>Trò chơi</span>
          </button>
        </div>

        <div className="quizlet-sidebar-divider" />

        <div className="quizlet-sidebar-group">
          <div className="quizlet-sidebar-heading">Thư mục của bạn</div>
          {folders.map((f) => {
            const isSelected = f.id === (activeFolder?.id || activeFolderId);
            return (
              <button
                key={f.id}
                type="button"
                className={`quizlet-sidebar-item ${isSelected ? 'folder-active' : ''}`}
                onClick={() => onOpenFolder && onOpenFolder(f.id)}
              >
                <Folder size={18} color={isSelected ? '#4255ff' : (f.color || 'currentColor')} />
                <span className="quizlet-sidebar-folder-name">{f.name}</span>
                <span className="quizlet-sidebar-folder-count">{folderCount(f)}</span>
              </button>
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
      </aside>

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

              <div className="quizlet-carousel-track" ref={carouselRef}>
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
                          <button
                            type="button"
                            className="quizlet-jump-more-btn"
                            title="Đổi tên học phần"
                            onClick={() => {
                              setEditingSetId(s.id);
                              setEditSetTitle(s.title);
                              const el = document.getElementById('quizlet-recent-section');
                              if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                          >
                            <MoreVertical size={18} />
                          </button>
                        </div>

                        <div className="quizlet-jump-progress-wrap">
                          <div className="quizlet-jump-progress-track">
                            <div
                              className="quizlet-jump-progress-fill"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="quizlet-jump-progress-label">
                            Đã sắp xếp {sorted}/{total} thẻ
                          </div>
                        </div>

                        <div className="quizlet-jump-actions">
                          <button
                            type="button"
                            className="quizlet-jump-cta-btn"
                            onClick={() => onOpenSet && onOpenSet(s.id)}
                          >
                            {sorted > 0 ? 'Tiếp tục' : 'Tiếp tục'}
                          </button>
                        </div>
                      </div>

                      {/* Decorative Flashcard Illustration (matching Ảnh 1 right side) */}
                      <div
                        className="quizlet-jump-art"
                        aria-hidden="true"
                        onClick={() => onOpenSet && onOpenSet(s.id)}
                      >
                        <div className="quizlet-art-backdrop">
                          <div className="quizlet-art-card card-left">
                            <span>✕</span>
                          </div>
                          <div className="quizlet-art-card card-right">
                            <span>✓</span>
                            <div className="quizlet-art-lines">
                              <span />
                              <span />
                            </div>
                          </div>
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

        {/* Folder Strip & Creation Form */}
        <div className="lib-section-head" style={{ marginTop: 8 }}>
          <div className="lib-section-title" style={{ marginBottom: 0 }}>Thư mục</div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setIsCreating((v) => !v)}
          >
            <Plus size={14} />
            <span>Thư mục</span>
          </button>
        </div>

        {isCreating && (
          <form onSubmit={submitCreate} className="lib-inline-form">
            <input
              type="text"
              className="form-input"
              placeholder="Tên thư mục mới..."
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()}>
              <Check size={14} />
              <span>Thêm</span>
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIsCreating(false)}>
              <X size={14} />
            </button>
          </form>
        )}

        {folders.length === 0 ? (
          <div className="lib-empty-box" style={{ margin: '12px 0 24px' }}>
            <div className="lib-empty-text">
              Bạn chưa có thư mục nào. Hãy tạo thư mục đầu tiên để bắt đầu thêm học phần!
            </div>
            {!isCreating && (
              <div className="lib-action-bar" style={{ justifyContent: 'center', marginTop: 10 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setIsCreating(true)}
                >
                  <Plus size={14} />
                  <span>Tạo thư mục đầu tiên</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="lib-folder-grid">
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`lib-folder-tile${f.id === (activeFolder?.id || activeFolderId) ? ' selected' : ''}`}
                onClick={() => onOpenFolder && onOpenFolder(f.id)}
              >
                <span className="lib-folder-dot" style={{ background: f.color || 'var(--accent-blue)' }} />
                <span className="lib-folder-name">{f.name}</span>
                <span className="lib-folder-count">{folderCount(f)} bộ</span>
              </button>
            ))}
          </div>
        )}

        {activeFolder && (
          <div className="lib-folder-head">
            {editingId === activeFolder.id ? (
              <form onSubmit={submitRename} className="lib-inline-form" style={{ flex: 1 }}>
                <input
                  type="text"
                  className="form-input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary btn-sm" disabled={!editName.trim()}>
                  <Check size={14} />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingId(null)}>
                  <X size={14} />
                </button>
              </form>
            ) : (
              <>
                <span className="lib-folder-dot" style={{ background: activeFolder.color || 'var(--accent-blue)' }} />
                <span className="lib-folder-head-name">{activeFolder.name}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm lib-icon-btn"
                  title="Xuất thư mục ra CSV / Excel"
                  onClick={() => handleExportFolder(activeFolder)}
                >
                  <Download size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm lib-icon-btn"
                  title="Đổi tên thư mục"
                  onClick={() => { setEditingId(activeFolder.id); setEditName(activeFolder.name); }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm lib-icon-btn lib-danger"
                  title="Xóa thư mục"
                  onClick={() => handleDeleteFolder(activeFolder)}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        )}

        {activeFolder && (
          <div className="lib-action-bar">
            <button
              type="button"
              className="btn btn-secondary"
              title="Xuất toàn bộ học phần trong thư mục này ra file CSV / Excel"
              onClick={() => handleExportFolder(activeFolder)}
              style={{ color: 'var(--accent-blue)', borderColor: 'rgba(66, 85, 255, 0.3)' }}
            >
              <Download size={15} />
              <span>Xuất thư mục (Excel)</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onOpenCreateVocab && onOpenCreateVocab()}
              style={{ color: '#10b981', borderColor: 'rgba(16, 185, 129, 0.3)' }}
            >
              <Sparkles size={15} />
              <span>Tạo bộ từ vựng (AI)</span>
            </button>
            <button
              type="button"
              className={`btn ${showPicker ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setShowPicker((v) => !v)}
            >
              <Plus size={15} />
              <span>{showPicker ? '← Quay lại' : 'Thêm học phần từ bộ đã có'}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onCreateSet && onCreateSet()}
            >
              <PlusCircle size={15} />
              <span>Tạo học phần mới</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onOpenImport && onOpenImport()}
            >
              <FolderPlus size={15} />
              <span>Nhập từ Quizlet / Sheet</span>
            </button>
          </div>
        )}

        {activeFolder && showPicker && (
          <div className="lib-picker">
            <div className="lib-picker-head">
              <div>
                <div className="lib-picker-title">Thêm học phần có sẵn vào &ldquo;{activeFolder.name}&rdquo;</div>
                <div className="lib-picker-sub">Chạm để thêm vào, chạm lại để gỡ ra.</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowPicker(false)}
              >
                Xong
              </button>
            </div>
            {sets.length > 4 && (
              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  color="#939bb4"
                  style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
                />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Tìm kiếm học phần..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  style={{ paddingLeft: 32, fontSize: 16 }}
                />
              </div>
            )}
            <div className="lib-picker-list">
              {pickerSets.length === 0 ? (
                <div className="lib-empty-text">Không tìm thấy học phần nào phù hợp.</div>
              ) : (
                pickerSets.map((s) => {
                  const assigned = (activeFolder.setIds || []).includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`lib-check-row${assigned ? ' assigned' : ''}`}
                      onClick={() => onToggleSetInFolder && onToggleSetInFolder(activeFolder.id, s.id)}
                    >
                      <span className="lib-check-box">{assigned ? <Check size={14} /> : null}</span>
                      <span className="lib-check-text">
                        <span className="lib-set-title">{s.title}</span>
                        <span className="lib-set-meta">{s.cards?.length || 0} thẻ</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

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
            {!activeFolder && (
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
            )}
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
                            <span>{s.cards?.length || 0} thẻ • Tác giả: {s.author || authorDisplay}</span>
                            {st?.reviewDueCount > 0 && (
                              <span style={{ color: '#ff725b', fontWeight: 600, fontSize: 11 }}>
                                • {st.reviewDueCount} từ cần ôn
                              </span>
                            )}
                            {st?.newDueCount > 0 && (
                              <span style={{ color: '#939bb4', fontSize: 11 }}>
                                • {st.newDueCount} từ mới
                              </span>
                            )}
                            {missingCount > 0 && (
                              <span
                                className="badge-missing-examples"
                                style={{
                                  color: '#f59e0b',
                                  fontSize: 11,
                                  fontWeight: 600,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                }}
                              >
                                • ⚠️ Thiếu {missingCount} ví dụ
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="lib-row-actions">
                        {missingCount > 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm btn-batch-fill-examples"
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
