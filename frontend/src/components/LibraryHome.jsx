import React, { useMemo, useState, useEffect } from 'react';
import {
  Folder, BookOpen, Play, Plus, PlusCircle, FolderPlus,
  Search, Pencil, Trash2, Check, X, Sparkles, Download,
  AlertTriangle,
} from 'lucide-react';
import { useConfirm } from './ConfirmProvider';
import { getSRSStats, getTodayDateString } from '../services/srsEngine';
import { exportFolderToCSV, triggerBrowserDownload } from '../services/exportFolderEngine';
import { toast } from '../services/toast';
import { hasSeenHeroIntro, markHeroIntroSeen } from '../services/storage';

import DeleteFolderModal from './DeleteFolderModal.jsx';
import BatchFillModal from './BatchFillModal.jsx';
import QuizFastHeroStage from '../stageshow/QuizFastHeroStage.jsx';
import QuizFastModeShowcase from '../stageshow/QuizFastModeShowcase.jsx';

export default function LibraryHome({
  currentUser,
  theme,
  folders = [], sets = [], activeSetId,
  activeFolderId, onOpenSet, onOpenFolder,
  onClearFolderFilter, onToggleSetInFolder,
  onCreateFolder, onRenameFolder, onDeleteFolder, onMoveSets,
  onDeleteSet, onRenameSet, onCreateSet, onOpenCreateVocab, onOpenImport,
  onUpdateSet,
}) {
  const currentUserId = currentUser?.id || currentUser?.username;
  const [showHeroStage, setShowHeroStage] = useState(() => {
    if (!currentUser) return false;
    return !hasSeenHeroIntro(currentUserId);
  });

  useEffect(() => {
    if (!currentUser) {
      setShowHeroStage(false);
    } else {
      setShowHeroStage(!hasSeenHeroIntro(currentUserId));
    }
  }, [currentUserId, currentUser]);

  const handleDismissHero = () => {
    if (currentUserId) {
      markHeroIntroSeen(currentUserId);
    }
    setShowHeroStage(false);
  };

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

  const setStatsMap = useMemo(() => {
    const map = new Map();
    for (const s of visibleSets) {
      const cards = Array.isArray(s.cards) ? s.cards : [];
      const stats = getSRSStats(cards, todayStr);
      const isUnlearned = cards.length === 0 || stats.stage0Count === cards.length || stats.stage0Count > 0;
      map.set(s.id, {
        dueCount: stats.dueCount || 0,
        reviewDueCount: stats.reviewDueCount || 0,
        newDueCount: stats.newDueCount || 0,
        stage0Count: stats.stage0Count || 0,
        isDue: (stats.dueCount || 0) > 0,
        isUnlearned,
      });
    }
    return map;
  }, [visibleSets, todayStr]);

  const filteredMainSets = useMemo(() => {
    const q = mainSearchQuery.trim().toLowerCase();
    return visibleSets.filter((s) => {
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
  }, [visibleSets, mainSearchQuery, statusFilter, setStatsMap]);

  const folderCount = (f) => {
    const ids = new Set(f.setIds || []);
    return sets.filter((s) => ids.has(s.id)).length;
  };

  const pickerSets = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sets;
    return sets.filter((s) => s.title && s.title.toLowerCase().includes(q));
  }, [sets, query]);

  const activeSet = sets.find((s) => s.id === activeSetId) || null;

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

  return (
    <div className="lib-home">
      {activeSet && (
        <div className="lib-continue-card">
          <div className="lib-continue-info">
            <div className="lib-continue-label">
              <BookOpen size={14} />
              <span>Tiếp tục học</span>
            </div>
            <div className="lib-continue-title">{activeSet.title}</div>
            <div className="lib-continue-meta">{activeSet.cards?.length || 0} thẻ</div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenSet && onOpenSet(activeSet.id)}
          >
            <Play size={15} />
            <span>Học tiếp</span>
          </button>
        </div>
      )}

      {/* Stageshow Faux Product Showcase & 3D Flashcard Hero — Only after login and only once */}
      {showHeroStage && (
        <QuizFastHeroStage
          theme={theme}
          onStartStudy={() => {
            handleDismissHero();
            if (activeSet && onOpenSet) {
              onOpenSet(activeSet.id);
            }
          }}
          onDismiss={handleDismissHero}
        />
      )}

      {/* Stageshow Bento Grid: 4 Study Modes Showcase */}
      <div className="lib-section-head" style={{ marginTop: 8 }}>
        <div className="lib-section-title" style={{ marginBottom: 0 }}>Chế độ học tập</div>
      </div>
      <QuizFastModeShowcase
        onSelectMode={(mode) => {
          if (activeSet && onOpenSet) {
            onOpenSet(activeSet.id, mode);
          }
        }}
      />

      <div className="lib-section-head">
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

      <div className="lib-section-title">
        {activeFolder ? `Học phần trong "${activeFolder.name}" (${visibleSets.length})` : 'Học phần'}
      </div>

      {visibleSets.length > 0 && (
        <div
          className="lib-search-filter-bar"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 14,
          }}
        >
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
            <Search
              size={15}
              color="#939bb4"
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              className="form-input"
              placeholder="Tìm nhanh học phần theo tên..."
              value={mainSearchQuery}
              onChange={(e) => setMainSearchQuery(e.target.value)}
              style={{ paddingLeft: 34, paddingRight: mainSearchQuery ? 30 : 12, fontSize: 14, height: 38 }}
            />
            {mainSearchQuery && (
              <button
                type="button"
                onClick={() => setMainSearchQuery('')}
                title="Xóa tìm kiếm"
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'transparent',
                  border: 'none',
                  color: '#939bb4',
                  cursor: 'pointer',
                  padding: 2,
                  display: 'flex',
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>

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
        </div>
      )}

      {visibleSets.length === 0 ? (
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
        <div className="lib-set-list">
          {filteredMainSets.map((s) => {
            const st = setStatsMap.get(s.id);
            const isEditing = editingSetId === s.id;
            const missingCount = Array.isArray(s.cards)
              ? s.cards.filter((c) => !c.example || !String(c.example).trim()).length
              : 0;
            return (
              <div key={s.id} className="lib-set-row">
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
                    <div className="lib-set-info">
                      <div className="lib-set-title">{s.title}</div>
                      <div className="lib-set-meta" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span>{s.cards?.length || 0} thẻ</span>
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
                    <div className="lib-row-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => onOpenSet && onOpenSet(s.id)}
                      >
                        <Play size={13} />
                        <span>Học</span>
                      </button>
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
