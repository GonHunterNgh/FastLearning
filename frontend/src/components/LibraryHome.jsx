import React, { useMemo } from 'react';
import { Folder, BookOpen, Play, Settings2 } from 'lucide-react';

export default function LibraryHome({
  folders = [], sets = [], activeSetId,
  activeFolderId, onOpenSet, onOpenFolder,
  onClearFolderFilter, onManageFolders,
}) {
  const visibleSets = useMemo(() => {
    if (!activeFolderId) return sets;
    const f = folders.find((x) => x.id === activeFolderId);
    if (!f) return sets;
    const ids = new Set(f.setIds || []);
    return sets.filter((s) => ids.has(s.id));
  }, [folders, sets, activeFolderId]);
  const activeSet = sets.find((s) => s.id === activeSetId) || null;

  const folderCount = (f) => {
    const ids = new Set(f.setIds || []);
    return sets.filter((s) => ids.has(s.id)).length;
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

      <div className="lib-section-title">Thư mục</div>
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

      <div className="lib-section-title">Học phần</div>
      {visibleSets.length === 0 ? (
        <p className="lib-empty-text">Thư mục này chưa có bộ nào.</p>
      ) : (
        <div className="lib-set-list">
          {visibleSets.map((s) => (
            <div key={s.id} className="lib-set-row">
              <div className="lib-set-info">
                <div className="lib-set-title">{s.title}</div>
                <div className="lib-set-meta">{s.cards?.length || 0} thẻ</div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onOpenSet && onOpenSet(s.id)}
              >
                <Play size={13} />
                <span>Học</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        className="btn btn-secondary lib-manage-btn"
        onClick={() => onManageFolders && onManageFolders()}
      >
        <Settings2 size={15} />
        <span>Quản lý thư mục</span>
      </button>
    </div>
  );
}
