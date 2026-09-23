import React, { useState } from 'react';
import {
  X,
  Folder,
  FolderPlus,
  Trash2,
  Edit2,
  Check,
  FolderOpen,
  Layers,
  CheckSquare,
  Square,
  Plus,
  PlusCircle,
  Search,
  BookOpen,
} from 'lucide-react';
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
  onSelectSet,
  onOpenCreateSet,
  onOpenImport,
}) {
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || (folders[0]?.id ?? null));
  const [isCreating, setIsCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [newFolderColor, setNewFolderColor] = useState(PRESET_COLORS[0]);
  const [editingFolderId, setEditingFolderId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [isAddingExisting, setIsAddingExisting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  if (!isOpen) return null;

  const currentFolder = folders.find((f) => f.id === selectedFolderId);
  const folderSets = sets.filter((s) => (currentFolder?.setIds || []).includes(s.id));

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
    if (onSelectFolder) {
      onSelectFolder(created.id);
    }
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

  const handleSelectFolderItem = (folderId) => {
    setSelectedFolderId(folderId);
    if (onSelectFolder) {
      onSelectFolder(folderId);
    }
    setIsCreating(false);
    setEditingFolderId(null);
    setIsAddingExisting(false);
  };

  const filteredExistingSets = sets.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return s.title.toLowerCase().includes(q) || (s.description && s.description.toLowerCase().includes(q));
  });

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-dialog folder-modal-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'rgba(66, 85, 255, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Folder size={20} color="#4255ff" />
            </div>
            <div>
              <h2 className="modal-title" style={{ margin: 0, fontSize: 18 }}>
                Quản lý Thư mục Học phần
              </h2>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                Tổ chức và phân loại các bộ từ vựng theo chủ đề, cấp độ hoặc kỳ thi
              </p>
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Đóng">
            <X size={20} />
          </button>
        </div>

        {/* Modal Body: Responsive Dual-Platform Layout */}
        <div className="modal-body folder-modal-layout">
          {/* Left Column: Folders List & Create Action */}
          <div className="folder-modal-left">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'var(--text-secondary)',
                  letterSpacing: 0.5,
                }}
              >
                Thư mục ({folders.length})
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: 12, padding: '4px 8px', color: '#7282ff' }}
                onClick={() => {
                  setIsCreating(true);
                  setEditingFolderId(null);
                  setIsAddingExisting(false);
                }}
              >
                <FolderPlus size={14} />
                <span>Thêm</span>
              </button>
            </div>

            {/* "All Sets" Filter Option */}
            <div
              onClick={() => handleSelectFolderItem(null)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                cursor: 'pointer',
                background: activeFolderId === null && !selectedFolderId ? 'rgba(66, 85, 255, 0.18)' : 'transparent',
                border: activeFolderId === null && !selectedFolderId ? '1px solid #4255ff' : '1px solid transparent',
                transition: 'all 0.15s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="#939bb4" />
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>Tất cả học phần</span>
              </div>
              <span
                style={{
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-card)',
                  padding: '2px 6px',
                  borderRadius: 10,
                }}
              >
                {sets.length}
              </span>
            </div>

            {/* Folder List Items */}
            {folders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 10px', color: 'var(--text-secondary)', fontSize: 13 }}>
                Chưa có thư mục nào.
                <br />
                Bấm <strong>&ldquo;+ Thêm&rdquo;</strong> để tạo thư mục đầu tiên.
              </div>
            ) : (
              folders.map((f) => {
                const isSelected = f.id === selectedFolderId;
                const isActiveFilter = f.id === activeFolderId;
                const setCount = (f.setIds || []).length;
                return (
                  <div
                    key={f.id}
                    onClick={() => handleSelectFolderItem(f.id)}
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
                          color: 'var(--text-primary)',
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
                        <span
                          style={{
                            fontSize: 10,
                            background: '#23b26d',
                            color: '#fff',
                            padding: '1px 5px',
                            borderRadius: 8,
                            fontWeight: 700,
                          }}
                        >
                          Đang học
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: 12,
                          color: 'var(--text-secondary)',
                          background: 'var(--bg-primary)',
                          padding: '2px 6px',
                          borderRadius: 10,
                        }}
                      >
                        {setCount}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Column: Folder Details or Create Form */}
          <div className="folder-modal-right">
            {isCreating ? (
              /* Create Folder Form */
              <form onSubmit={handleCreateFolder} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <h3
                  style={{
                    fontSize: 16,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    margin: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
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
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    borderBottom: '1px solid var(--border-color)',
                    paddingBottom: 14,
                  }}
                >
                  <div style={{ flex: 1, marginRight: 16 }}>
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
                          <div
                            style={{
                              width: 12,
                              height: 12,
                              borderRadius: '50%',
                              background: currentFolder.color || '#4255ff',
                            }}
                          />
                          <h3 style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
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

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ fontSize: 12, padding: '6px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                      onClick={() => {
                        if (onSelectFolder) onSelectFolder(currentFolder.id);
                        onClose();
                      }}
                    >
                      <FolderOpen size={14} />
                      <span>Vào học thư mục này</span>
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

                {/* Prominent Action Bar */}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`btn ${isAddingExisting ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ fontSize: 13, padding: '7px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                    onClick={() => setIsAddingExisting((prev) => !prev)}
                  >
                    <Plus size={16} />
                    <span>{isAddingExisting ? '← Quay lại thư mục' : 'Thêm học phần từ bộ đã có'}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: 13, padding: '7px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                    onClick={() => {
                      if (onSelectFolder) onSelectFolder(currentFolder.id);
                      onClose();
                      if (onOpenCreateSet) onOpenCreateSet();
                    }}
                  >
                    <PlusCircle size={16} />
                    <span>Tạo học phần mới</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ fontSize: 13, padding: '7px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                    onClick={() => {
                      if (onSelectFolder) onSelectFolder(currentFolder.id);
                      onClose();
                      if (onOpenImport) onOpenImport();
                    }}
                  >
                    <FolderPlus size={16} />
                    <span>Nhập từ Quizlet</span>
                  </button>
                </div>

                {/* Sub-view: Add Existing Sets Checklist */}
                {isAddingExisting ? (
                  <div
                    style={{
                      background: 'rgba(255, 255, 255, 0.03)',
                      padding: 14,
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                          Thêm học phần có sẵn vào &ldquo;{currentFolder.name}&rdquo;
                        </h4>
                        <p style={{ margin: '2px 0 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                          Tích chọn các học phần để thêm vào thư mục, bỏ tích để gỡ ra.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ fontSize: 12, padding: '4px 10px' }}
                        onClick={() => setIsAddingExisting(false)}
                      >
                        Xong
                      </button>
                    </div>

                    {/* Search bar for existing sets */}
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
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          style={{ paddingLeft: 32, fontSize: 13 }}
                        />
                      </div>
                    )}

                    {/* Checklist of all sets */}
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        maxHeight: 280,
                        overflowY: 'auto',
                        paddingRight: 4,
                      }}
                    >
                      {filteredExistingSets.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-secondary)', fontSize: 13 }}>
                          Không tìm thấy học phần nào phù hợp.
                        </div>
                      ) : (
                        filteredExistingSets.map((s) => {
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
                                background: isAssigned ? 'rgba(66, 85, 255, 0.12)' : 'var(--bg-card)',
                                border: isAssigned ? '1px solid #4255ff' : '1px solid var(--border-color)',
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
                                  <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>{s.title}</div>
                                  {s.description && (
                                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{s.description}</div>
                                  )}
                                </div>
                              </div>
                              <span
                                style={{
                                  fontSize: 12,
                                  color: 'var(--text-secondary)',
                                  background: 'var(--bg-primary)',
                                  padding: '2px 8px',
                                  borderRadius: 10,
                                }}
                              >
                                {s.cards?.length || 0} thẻ
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  /* Normal view: Sets already in folder */
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 10,
                      }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                        Học phần trong thư mục ({folderSets.length})
                      </span>
                      {folderSets.length > 0 && (
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          Bấm vào học phần để chọn học ngay
                        </span>
                      )}
                    </div>

                    {folderSets.length === 0 ? (
                      <div
                        style={{
                          textAlign: 'center',
                          padding: '36px 16px',
                          background: 'rgba(255, 255, 255, 0.02)',
                          borderRadius: 'var(--radius-md)',
                          border: '1px dashed var(--border-color)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 12,
                        }}
                      >
                        <Folder size={32} color="#939bb4" />
                        <div>
                          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 4 }}>
                            Thư mục này chưa có học phần nào
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            Bạn có thể chọn từ các bộ từ đã có trong tài khoản hoặc tạo bộ từ mới.
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ fontSize: 12, padding: '6px 14px' }}
                            onClick={() => setIsAddingExisting(true)}
                          >
                            <Plus size={14} />
                            <span>Thêm học phần từ bộ đã có</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ fontSize: 12, padding: '6px 14px' }}
                            onClick={() => {
                              if (onSelectFolder) onSelectFolder(currentFolder.id);
                              onClose();
                              if (onOpenCreateSet) onOpenCreateSet();
                            }}
                          >
                            <PlusCircle size={14} />
                            <span>Tạo mới</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {folderSets.map((s) => (
                          <div
                            key={s.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              padding: '10px 14px',
                              borderRadius: 'var(--radius-md)',
                              background: 'var(--bg-card)',
                              border: '1px solid var(--border-color)',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  width: 32,
                                  height: 32,
                                  borderRadius: 8,
                                  background: 'rgba(66, 85, 255, 0.12)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <BookOpen size={16} color="#4255ff" />
                              </div>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontSize: 14,
                                    fontWeight: 600,
                                    color: 'var(--text-primary)',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                  }}
                                >
                                  {s.title}
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                                  {s.cards?.length || 0} thẻ {s.description ? `• ${s.description}` : ''}
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ fontSize: 12, padding: '5px 12px' }}
                                onClick={() => {
                                  if (onSelectSet) onSelectSet(s.id);
                                  if (onSelectFolder) onSelectFolder(currentFolder.id);
                                  onClose();
                                }}
                              >
                                Học bộ này
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                style={{ color: '#ff725b', padding: 6 }}
                                onClick={() => handleToggleSetInFolder(currentFolder.id, s.id)}
                                title="Gỡ khỏi thư mục này (không xóa học phần)"
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-secondary)' }}>
                Chọn một thư mục ở danh sách bên trái hoặc tạo mới để quản lý học phần.
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div
          className="modal-footer"
          style={{
            borderTop: '1px solid var(--border-color)',
            padding: 14,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <div>
            {activeFolderId && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ fontSize: 12, color: '#ff725b' }}
                onClick={() => handleSelectFolderItem(null)}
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
