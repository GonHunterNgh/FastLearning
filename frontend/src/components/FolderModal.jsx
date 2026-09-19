import React, { useState } from 'react';
import { X, Folder, FolderPlus, Trash2, Edit2, Check, FolderOpen, Layers, CheckSquare, Square } from 'lucide-react';
import {
  createFolder,
  updateFolder,
  deleteFolder,
  assignSetToFolder,
  removeSetFromFolder,
} from '../services/exportFolderEngine';

const PRESET_COLORS = ['#4255ff', '#23b26d', '#ffcd1f', '#ff725b', '#a033ff', '#3ccfcf'];

export default function FolderModal({
  isOpen,
  onClose,
  folders = [],
  sets = [],
  activeFolderId = null,
  onSelectFolder,
  onUpdateFolders,
}) {
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || (folders[0]?.id ?? null));
  const [isCreating, setIsCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [newFolderColor, setNewFolderColor] = useState(PRESET_COLORS[0]);
  const [editingFolderId, setEditingFolderId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');

  if (!isOpen) return null;

  const currentFolder = folders.find((f) => f.id === selectedFolderId);

  const handleCreateFolder = (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    const updated = createFolder(folders, {
      name: newFolderName,
      description: newFolderDesc,
      color: newFolderColor,
    });
    onUpdateFolders(updated);
    const created = updated[updated.length - 1];
    setSelectedFolderId(created.id);
    setNewFolderName('');
    setNewFolderDesc('');
    setIsCreating(false);
  };

  const handleDeleteFolder = (folderId) => {
    if (window.confirm('Bạn có chắc muốn xóa thư mục này? Các học phần bên trong sẽ không bị xóa.')) {
      const updated = deleteFolder(folders, folderId);
      onUpdateFolders(updated);
      if (activeFolderId === folderId && onSelectFolder) {
        onSelectFolder(null);
      }
      setSelectedFolderId(updated[0]?.id || null);
    }
  };

  const handleStartEdit = (folder) => {
    setEditingFolderId(folder.id);
    setEditName(folder.name);
    setEditDesc(folder.description || '');
  };

  const handleSaveEdit = (folderId) => {
    if (!editName.trim()) return;
    const updated = updateFolder(folders, folderId, {
      name: editName.trim(),
      description: editDesc.trim(),
    });
    onUpdateFolders(updated);
    setEditingFolderId(null);
  };

  const handleToggleSetInFolder = (folderId, setId) => {
    const targetFolder = folders.find((f) => f.id === folderId);
    if (!targetFolder) return;
    const hasSet = (targetFolder.setIds || []).includes(setId);
    const updated = hasSet
      ? removeSetFromFolder(folders, folderId, setId)
      : assignSetToFolder(folders, folderId, setId);
    onUpdateFolders(updated);
  };

  const handleApplyFilter = (folderId) => {
    if (onSelectFolder) {
      onSelectFolder(folderId);
    }
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-dialog"
        style={{ maxWidth: 840, width: '92%', height: '82vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'rgba(66, 85, 255, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Folder size={20} color="#4255ff" />
            </div>
            <div>
              <h2 className="modal-title" style={{ margin: 0, fontSize: 18 }}>Quản lý Thư mục Học phần</h2>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                Tổ chức và phân loại các bộ từ vựng theo chủ đề, cấp độ hoặc kỳ thi
              </p>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Modal Body: 2-column layout */}
        <div className="modal-body" style={{ flex: 1, display: 'grid', gridTemplateColumns: '260px 1fr', gap: 16, overflow: 'hidden', padding: 16 }}>
          {/* Left Column: Folders List & Create Action */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, borderRight: '1px solid var(--border-color)', paddingRight: 14, overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-secondary)', letterSpacing: 0.5 }}>
                Thư mục ({folders.length})
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: 12, padding: '4px 8px', color: '#7282ff' }}
                onClick={() => {
                  setIsCreating(true);
                  setEditingFolderId(null);
                }}
              >
                <FolderPlus size={14} />
                <span>Thêm</span>
              </button>
            </div>

            {/* "All Sets" Filter Option */}
            <div
              onClick={() => handleApplyFilter(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                cursor: 'pointer',
                background: activeFolderId === null && !selectedFolderId ? 'rgba(66, 85, 255, 0.18)' : 'transparent',
                border: activeFolderId === null ? '1px solid #4255ff' : '1px solid transparent',
                transition: 'all 0.15s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="#939bb4" />
                <span style={{ fontSize: 13, fontWeight: 600, color: '#ffffff' }}>Tất cả học phần</span>
              </div>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)', background: 'var(--bg-card)', padding: '2px 6px', borderRadius: 10 }}>
                {sets.length}
              </span>
            </div>

            {/* Folder List Items */}
            {folders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 10px', color: 'var(--text-secondary)', fontSize: 13 }}>
                Chưa có thư mục nào.<br />Bấm <strong>"+ Thêm"</strong> để tạo thư mục đầu tiên.
              </div>
            ) : (
              folders.map((f) => {
                const isSelected = f.id === selectedFolderId;
                const isActiveFilter = f.id === activeFolderId;
                const setCount = (f.setIds || []).length;
                return (
                  <div
                    key={f.id}
                    onClick={() => {
                      setSelectedFolderId(f.id);
                      setIsCreating(false);
                      setEditingFolderId(null);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-md)',
                      cursor: 'pointer',
                      background: isSelected ? 'rgba(66, 85, 255, 0.15)' : 'var(--bg-card)',
                      border: isSelected ? '1px solid #4255ff' : '1px solid var(--border-color)',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                      <div
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          background: f.color || '#4255ff',
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: isSelected ? 700 : 500,
                          color: '#ffffff',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.name}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      {isActiveFilter && (
                        <span style={{ fontSize: 10, background: '#23b26d', color: '#fff', padding: '1px 5px', borderRadius: 8, fontWeight: 700 }}>
                          Đang lọc
                        </span>
                      )}
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)', background: 'var(--bg-primary)', padding: '2px 6px', borderRadius: 10 }}>
                        {setCount}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Column: Folder Details or Create Form */}
          <div style={{ overflowY: 'auto', paddingRight: 4 }}>
            {isCreating ? (
              /* Create Folder Form */
              <form onSubmit={handleCreateFolder} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: '#ffffff', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FolderPlus size={18} color="#4255ff" />
                  <span>Tạo Thư mục Mới</span>
                </h3>

                <div className="form-group">
                  <label className="form-label">Tên thư mục *</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="VD: IELTS Band 7.0, Từ vựng chuyên ngành..."
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    autoFocus
                    required
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Mô tả (tuỳ chọn)</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Ghi chú ngắn về mục tiêu học..."
                    value={newFolderDesc}
                    onChange={(e) => setNewFolderDesc(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Màu sắc nhận diện</label>
                  <div style={{ display: 'flex', gap: 10 }}>
                    {PRESET_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewFolderColor(c)}
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: '50%',
                          background: c,
                          border: newFolderColor === c ? '2px solid #ffffff' : 'none',
                          cursor: 'pointer',
                          boxShadow: newFolderColor === c ? `0 0 0 2px ${c}` : 'none',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                  <button type="submit" className="btn btn-primary" style={{ padding: '8px 16px' }}>
                    <Check size={16} />
                    <span>Lưu Thư mục</span>
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setIsCreating(false)}>
                    Hủy
                  </button>
                </div>
              </form>
            ) : currentFolder ? (
              /* Folder Details & Set Management */
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Folder Header & Actions */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border-color)', paddingBottom: 14 }}>
                  <div>
                    {editingFolderId === currentFolder.id ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <input
                          type="text"
                          className="form-input"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          autoFocus
                          style={{ fontSize: 16, fontWeight: 700 }}
                        />
                        <input
                          type="text"
                          className="form-input"
                          placeholder="Mô tả thư mục..."
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          style={{ fontSize: 13 }}
                        />
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            onClick={() => handleSaveEdit(currentFolder.id)}
                          >
                            Lưu
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: '4px 10px', fontSize: 12 }}
                            onClick={() => setEditingFolderId(null)}
                          >
                            Hủy
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{ width: 12, height: 12, borderRadius: '50%', background: currentFolder.color || '#4255ff' }} />
                          <h3 style={{ fontSize: 18, fontWeight: 800, color: '#ffffff', margin: 0 }}>
                            {currentFolder.name}
                          </h3>
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            style={{ width: 26, height: 26, padding: 4 }}
                            onClick={() => handleStartEdit(currentFolder)}
                            title="Sửa tên thư mục"
                          >
                            <Edit2 size={13} />
                          </button>
                        </div>
                        {currentFolder.description && (
                          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '4px 0 0 22px' }}>
                            {currentFolder.description}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 12, padding: '6px 12px' }}
                      onClick={() => handleApplyFilter(currentFolder.id)}
                    >
                      <FolderOpen size={14} />
                      <span>{activeFolderId === currentFolder.id ? 'Đang lọc thư mục này' : 'Lọc học phần theo thư mục'}</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      style={{ color: '#ff725b' }}
                      onClick={() => handleDeleteFolder(currentFolder.id)}
                      title="Xóa thư mục"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                {/* Set Assignment Checklist */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#ffffff' }}>
                      Các học phần trong thư mục ({(currentFolder.setIds || []).length}/{sets.length})
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Tích chọn học phần để thêm vào thư mục
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {sets.map((s) => {
                      const isAssigned = (currentFolder.setIds || []).includes(s.id);
                      return (
                        <div
                          key={s.id}
                          onClick={() => handleToggleSetInFolder(currentFolder.id, s.id)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '10px 14px',
                            borderRadius: 'var(--radius-md)',
                            background: isAssigned ? 'rgba(66, 85, 255, 0.1)' : 'var(--bg-card)',
                            border: isAssigned ? '1px solid rgba(66, 85, 255, 0.4)' : '1px solid var(--border-color)',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {isAssigned ? (
                              <CheckSquare size={18} color="#4255ff" />
                            ) : (
                              <Square size={18} color="#939bb4" />
                            )}
                            <div>
                              <div style={{ fontSize: 14, fontWeight: 600, color: '#ffffff' }}>{s.title}</div>
                              {s.description && (
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{s.description}</div>
                              )}
                            </div>
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--text-secondary)', background: 'var(--bg-primary)', padding: '2px 8px', borderRadius: 10 }}>
                            {s.cards?.length || 0} thẻ
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                Chọn một thư mục ở danh sách bên trái hoặc tạo mới để quản lý học phần.
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="modal-footer" style={{ borderTop: '1px solid var(--border-color)', padding: 14, display: 'flex', justifyContent: 'space-between' }}>
          <div>
            {activeFolderId && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: 12, color: '#ff725b' }}
                onClick={() => handleApplyFilter(null)}
              >
                Hủy lọc (Xem tất cả học phần)
              </button>
            )}
          </div>
          <button className="btn btn-primary" onClick={onClose}>
            Xong
          </button>
        </div>
      </div>
    </div>
  );
}
