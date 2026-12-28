import React, { useState, useEffect, useMemo } from 'react';
import {
  BookOpen, Layers, BookA, MessageSquare, Folder, Plus, Pencil, Trash2, Check, X,
} from 'lucide-react';
import DeleteFolderModal from '../DeleteFolderModal.jsx';

export default function WorkspaceSidebar({
  subView = 'catalog',
  onSwitchTab,
  catalogCount = 0,
  mySetsCount = 0,
  sets = [],
  folders = [],
  activeFolderId = null,
  isGuest = false,
  isCollapsed = false,
  onOpenFolder,
  onClearFolderFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveSets,
  onOpenFeedback,
}) {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [deleteFolderTarget, setDeleteFolderTarget] = useState(null);

  useEffect(() => {
    setEditingId(null);
  }, [activeFolderId]);

  const folderCountMap = useMemo(() => {
    const validSetIds = new Set(sets.map((s) => s.id));
    const map = new Map();
    for (const folder of folders) {
      let count = 0;
      for (const sid of (folder?.setIds || [])) {
        if (validSetIds.has(sid)) count += 1;
      }
      map.set(folder.id, count);
    }
    return map;
  }, [sets, folders]);

  const submitCreate = (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (onCreateFolder) onCreateFolder(trimmed);
    setNewName('');
    setIsCreating(false);
  };

  const submitRename = (e) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed || !editingId) return;
    if (onRenameFolder) onRenameFolder(editingId, trimmed);
    setEditingId(null);
    setEditName('');
  };

  const handleSelectAllSets = () => {
    if (onClearFolderFilter) onClearFolderFilter();
    else if (onOpenFolder) onOpenFolder(null);
    if (subView !== 'my_sets' && onSwitchTab) onSwitchTab('my_sets');
  };

  const handleSelectFolder = (folderId, isCurrentlySelected) => {
    if (subView !== 'my_sets') {
      if (onOpenFolder) onOpenFolder(folderId);
      if (onSwitchTab) onSwitchTab('my_sets');
      return;
    }
    if (isCurrentlySelected) {
      if (onClearFolderFilter) onClearFolderFilter();
      else if (onOpenFolder) onOpenFolder(null);
    } else if (onOpenFolder) {
      onOpenFolder(folderId);
    }
  };

  const isMySetsView = subView === 'my_sets';

  return (
    <>
      <aside
        id="quizlet-sidebar"
        className="quizlet-sidebar"
        aria-label="Điều hướng và thư mục học tập"
        hidden={isCollapsed}
        aria-hidden={isCollapsed || undefined}
      >
        {/* Primary Navigation — 4 core workspace features */}
        <nav className="quizlet-sidebar-group quizlet-sidebar-nav" aria-label="Điều hướng không gian học tập">
          <div className="quizlet-sidebar-heading">KHÁM PHÁ &amp; HỌC TẬP</div>

          <button
            type="button"
            data-tour="nav-catalog"
            className={`quizlet-sidebar-item quizlet-sidebar-nav-item ${subView === 'catalog' ? 'active' : ''}`}
            aria-current={subView === 'catalog' ? 'page' : undefined}
            onClick={() => onSwitchTab?.('catalog')}
          >
            <BookOpen size={17} strokeWidth={1.85} aria-hidden="true" />
            <span className="quizlet-sidebar-folder-name">Kho từ vựng có sẵn</span>
            {catalogCount > 0 && (
              <span className="quizlet-sidebar-folder-count">{catalogCount}</span>
            )}
          </button>

          <button
            type="button"
            data-tour="nav-my-sets"
            className={`quizlet-sidebar-item quizlet-sidebar-nav-item ${isMySetsView ? 'active' : ''}`}
            aria-current={isMySetsView ? 'page' : undefined}
            onClick={() => onSwitchTab?.('my_sets')}
          >
            <Layers size={17} strokeWidth={1.85} aria-hidden="true" />
            <span className="quizlet-sidebar-folder-name">Bộ từ của tôi</span>
            <span className="quizlet-sidebar-folder-count">{mySetsCount}</span>
          </button>

          <button
            type="button"
            data-tour="nav-dictionary"
            className={`quizlet-sidebar-item quizlet-sidebar-nav-item ${subView === 'dictionary' ? 'active' : ''}`}
            aria-current={subView === 'dictionary' ? 'page' : undefined}
            onClick={() => onSwitchTab?.('dictionary')}
          >
            <BookA size={17} strokeWidth={1.85} aria-hidden="true" />
            <span className="quizlet-sidebar-folder-name">Từ điển</span>
          </button>

          <button
            type="button"
            className={`quizlet-sidebar-item quizlet-sidebar-nav-item ${subView === 'feedback' ? 'active' : ''}`}
            aria-current={subView === 'feedback' ? 'page' : undefined}
            onClick={() => onSwitchTab?.('feedback')}
            title="Xem lỗi & góp ý từ cộng đồng hoặc gửi báo lỗi mới"
          >
            <MessageSquare size={17} strokeWidth={1.85} aria-hidden="true" />
            <span className="quizlet-sidebar-folder-name">Lỗi &amp; Góp ý</span>
          </button>
        </nav>

        {!isGuest && (
          <>
            <div className="quizlet-sidebar-divider" role="separator" />

            {/* User Folders Section */}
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
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => { setIsCreating(false); setNewName(''); }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </form>
              )}

              <div className={`quizlet-sidebar-item-row ${isMySetsView && !activeFolderId ? 'folder-active' : ''}`}>
                <button
                  type="button"
                  className={`quizlet-sidebar-item ${isMySetsView && !activeFolderId ? 'folder-active' : ''}`}
                  onClick={handleSelectAllSets}
                  title="Xem tất cả học phần của bạn"
                >
                  <Layers size={16} strokeWidth={1.85} aria-hidden="true" />
                  <span className="quizlet-sidebar-folder-name">Tất cả học phần</span>
                  <span className="quizlet-sidebar-folder-count">{sets.length}</span>
                </button>
              </div>

              {folders.length === 0 && (
                <div className="lib-sidebar-empty-hint">
                  Bạn chưa có thư mục nào. Hãy tạo thư mục đầu tiên để sắp xếp học phần!
                </div>
              )}

              {folders.map((f) => {
                const isSelected = isMySetsView && f.id === activeFolderId;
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
                      onClick={() => handleSelectFolder(f.id, isSelected)}
                      title={isSelected ? 'Bấm để bỏ lọc (Xem tất cả)' : `Mở thư mục ${f.name}`}
                    >
                      <Folder
                        size={16}
                        strokeWidth={1.85}
                        color={isSelected ? 'currentColor' : (f.color || 'currentColor')}
                        aria-hidden="true"
                      />
                      <span className="quizlet-sidebar-folder-name">{f.name}</span>
                      <span className="quizlet-sidebar-folder-count">{folderCountMap.get(f.id) || 0}</span>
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
                          onClick={(e) => { e.stopPropagation(); setDeleteFolderTarget(f); }}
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
                <Plus size={16} strokeWidth={1.85} aria-hidden="true" />
                <span>Thư mục mới</span>
              </button>
            </div>
          </>
        )}
      </aside>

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
    </>
  );
}
