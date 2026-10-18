import React, { useState, useMemo } from 'react';
import { X, Trash2, ArrowRight, Check } from 'lucide-react';

export default function DeleteFolderModal({
  folder,
  sets = [],
  folders = [],
  onMoveSelected,
  onDeleteFolderKeepSets,
  onDeleteFolderAndSets,
  onClose,
}) {
  const [selected, setSelected] = useState(() => new Set((folder?.setIds || [])));
  const [targetFolderId, setTargetFolderId] = useState('');

  const setsInFolder = useMemo(() => {
    const ids = new Set(folder?.setIds || []);
    return (sets || []).filter((s) => ids.has(s.id));
  }, [sets, folder]);

  const otherFolders = useMemo(
    () => (folders || []).filter((f) => f.id !== folder?.id),
    [folders, folder]
  );

  if (!folder) return null;

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allSelected = setsInFolder.length > 0 && selected.size === setsInFolder.length;
  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(setsInFolder.map((s) => s.id)));
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Xóa thư mục &ldquo;{folder.name}&rdquo;</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
            Chọn các học phần muốn chuyển sang thư mục khác. Những học phần không chọn sẽ ở lại (không thuộc thư mục nào) trừ khi bạn xóa hết.
          </p>

          {setsInFolder.length === 0 ? (
            <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Thư mục này không có học phần nào.</div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={allSelected} onChange={toggleAll} id="df-select-all" />
                <label htmlFor="df-select-all" style={{ fontSize: 13, cursor: 'pointer' }}>Chọn tất cả ({setsInFolder.length})</label>
              </div>
              <div style={{ maxHeight: 240, overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 8, padding: 8 }}>
                {setsInFolder.map((s) => (
                  <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 4px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                    <span style={{ flex: 1, fontSize: 13 }}>{s.title}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{s.cards?.length || 0} thẻ</span>
                  </label>
                ))}
              </div>

              {otherFolders.length > 0 && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select
                    className="form-input"
                    value={targetFolderId}
                    onChange={(e) => setTargetFolderId(e.target.value)}
                    style={{ flex: 1 }}
                  >
                    <option value="">-- Chọn thư mục đích --</option>
                    {otherFolders.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={selected.size === 0 || !targetFolderId}
                    onClick={() => onMoveSelected && onMoveSelected(Array.from(selected), targetFolderId, folder.id)}
                  >
                    <ArrowRight size={14} />
                    <span>Chuyển đã chọn</span>
                  </button>
                </div>
              )}
            </>
          )}

          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Hủy</button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onDeleteFolderKeepSets && onDeleteFolderKeepSets(folder.id)}
            >
              Xóa thư mục (giữ học phần)
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => onDeleteFolderAndSets && onDeleteFolderAndSets(folder.id, setsInFolder.map((s) => s.id))}
            >
              <Trash2 size={14} />
              <span>Xóa thư mục và tất cả học phần</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
