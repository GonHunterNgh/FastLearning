import React, { useMemo, useState, useEffect } from 'react';
import {
  Folder, BookOpen, Play, Plus, PlusCircle, FolderPlus,
  Search, Pencil, Trash2, Check, X,
} from 'lucide-react';
import { useConfirm } from './ConfirmProvider';

export default function LibraryHome({
  folders = [], sets = [], activeSetId,
  activeFolderId, onOpenSet, onOpenFolder,
  onClearFolderFilter, onToggleSetInFolder,
  onCreateFolder, onRenameFolder, onDeleteFolder,
  onDeleteSet, onCreateSet, onOpenImport,
}) {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [query, setQuery] = useState('');
  const { confirmDialog } = useConfirm();

  const activeFolder = folders.find((f) => f.id === activeFolderId) || null;

  useEffect(() => {
    setShowPicker(false);
    setQuery('');
    setEditingId(null);
  }, [activeFolderId]);

  const visibleSets = useMemo(() => {
    if (!activeFolder) return sets;
    const ids = new Set(activeFolder.setIds || []);
    return sets.filter((s) => ids.has(s.id));
  }, [sets, activeFolder]);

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

  const handleDeleteFolder = async (f) => {
    if (!onDeleteFolder) return;
    const ok = await confirmDialog({
      title: 'Xóa thư mục',
      message: `Bạn có chắc muốn xóa thư mục "${f.name}" không? Các học phần bên trong sẽ không bị xóa.`,
      confirmLabel: 'Xóa thư mục',
    });
    if (ok) onDeleteFolder(f.id);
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

      <div className="lib-folder-grid">
        <button
          type="button"
          className={`lib-folder-tile${!activeFolderId ? ' selected' : ''}`}
          onClick={() => onClearFolderFilter && onClearFolderFilter()}
        >
          <Folder size={18} />
          <span className="lib-folder-name">Tất cả học phần</span>
          <span className="lib-folder-count">{sets.length} bộ</span>
        </button>
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`lib-folder-tile${f.id === activeFolderId ? ' selected' : ''}`}
            onClick={() => onOpenFolder && onOpenFolder(f.id)}
          >
            <span className="lib-folder-dot" style={{ background: f.color || 'var(--accent-blue)' }} />
            <span className="lib-folder-name">{f.name}</span>
            <span className="lib-folder-count">{folderCount(f)} bộ</span>
          </button>
        ))}
      </div>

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
            <span>Nhập từ Quizlet</span>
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
                style={{ paddingLeft: 32, fontSize: 13 }}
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
        {activeFolder ? `Học phần trong thư mục (${visibleSets.length})` : `Học phần (${visibleSets.length})`}
      </div>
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
      ) : (
        <div className="lib-set-list">
          {visibleSets.map((s) => (
            <div key={s.id} className="lib-set-row">
              <div className="lib-set-info">
                <div className="lib-set-title">{s.title}</div>
                <div className="lib-set-meta">{s.cards?.length || 0} thẻ</div>
              </div>
              <div className="lib-row-actions">
              {activeFolder && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm lib-icon-btn"
                  title="Gỡ khỏi thư mục"
                  onClick={() => onToggleSetInFolder && onToggleSetInFolder(activeFolder.id, s.id)}
                >
                  <X size={14} />
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onOpenSet && onOpenSet(s.id)}
              >
                <Play size={13} />
                <span>Học</span>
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
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
