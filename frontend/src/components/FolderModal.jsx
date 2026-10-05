import React, { useState } from 'react';
import {
  X,
  Folder,
  FolderPlus,
  FolderMinus,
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
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import {
  createFolder,
  updateFolder,
  deleteFolder,
  assignSetToFolder,
  removeSetFromFolder,
} from '../services/exportFolderEngine';
import { fetchAllSystemSets } from '../services/auth';
import { toast } from '../services/toast';
import { useConfirm } from './ConfirmProvider';
import { useModalGuards } from '../hooks/useModalGuards';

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
  onDeleteSet,
  onOpenCreateSet,
  onOpenImport,
  onImportSet,
}) {
  const [selectedFolderId, setSelectedFolderId] = useState(activeFolderId || null);
  const [isCreating, setIsCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [newFolderColor, setNewFolderColor] = useState(PRESET_COLORS[0]);
  const [editingFolderId, setEditingFolderId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [isAddingExisting, setIsAddingExisting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const { confirmDialog } = useConfirm();

  useModalGuards(isOpen, onClose);

  const [isRecovering, setIsRecovering] = useState(false);

  const currentFolder = folders.find((f) => f.id === selectedFolderId);
  const folderSets = sets.filter((s) => (currentFolder?.setIds || []).includes(s.id));
  const orphanedCount = currentFolder
    ? (currentFolder.setIds || []).filter((id) => !sets.some((s) => s.id === id)).length
    : 0;

  const handleCleanOrphanedIds = () => {
    if (!currentFolder) return;
    const validIds = (currentFolder.setIds || []).filter((id) => sets.some((s) => s.id === id));
    const updated = updateFolder(folders, currentFolder.id, { setIds: validIds });
    onUpdateFolders(updated);
    toast('Đã dọn dẹp các liên kết học phần không còn tồn tại.', { type: 'success' });
  };

  const handleRecoverSets = async () => {
    if (!currentFolder || !onImportSet) return;
    setIsRecovering(true);
    try {
      const allSets = await fetchAllSystemSets();
      if (!allSets || allSets.length === 0) {
        toast('Không tìm thấy học phần nào trong bộ nhớ đệm hệ thống.', { type: 'info' });
        return;
      }
      const orphanedIdSet = new Set((currentFolder.setIds || []).filter((id) => !sets.some((s) => s.id === id)));
      let matchingSets = allSets.filter((s) => orphanedIdSet.has(s.id));
      if (matchingSets.length === 0 && orphanedIdSet.size > 0) {
        matchingSets = allSets.slice(0, orphanedIdSet.size);
      }
      if (matchingSets.length > 0) {
        onImportSet(matchingSets, currentFolder.id);
        toast(`🎉 Đã khôi phục thành công ${matchingSets.length} học phần vào thư mục!`, { type: 'success' });
      } else {
        toast('Không tìm thấy dữ liệu học phần phù hợp.', { type: 'info' });
      }
    } catch (err) {
      console.error('Error recovering sets:', err);
      toast('Lỗi khi khôi phục học phần từ máy chủ.', { type: 'error' });
    } finally {
      setIsRecovering(false);
    }
  };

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

  const handleDeleteFolder = async (folderId) => {
    const ok = await confirmDialog({
      title: 'Xóa thư mục',
      message: 'Bạn có chắc muốn xóa thư mục này? Các học phần bên trong sẽ không bị xóa.',
      confirmLabel: 'Xóa thư mục',
    });
    if (!ok) return;
    const updated = deleteFolder(folders, folderId);
    onUpdateFolders(updated);
    if (activeFolderId === folderId && onSelectFolder) {
      onSelectFolder(null);
    }
    setSelectedFolderId(updated[0]?.id || null);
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

  const handleDeleteSetClick = async (s) => {
    if (!onDeleteSet) return;
    await onDeleteSet(s.id);
  };

  const handleRemoveFromFolderClick = async (s) => {
    if (!currentFolder) return;
    const ok = await confirmDialog({
      title: 'Gỡ khỏi thư mục',
      message: `Bạn có chắc muốn gỡ bộ từ "${s.title}" khỏi thư mục "${currentFolder.name}" không?\n(Bộ từ vẫn được giữ nguyên trong danh sách Tất cả học phần).`,
      confirmLabel: 'Gỡ khỏi thư mục',
    });
    if (!ok) return;
    const updated = removeSetFromFolder(folders, currentFolder.id, s.id);
    onUpdateFolders(updated);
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
                background: selectedFolderId === null ? 'rgba(66, 85, 255, 0.18)' : 'transparent',
                border: selectedFolderId === null ? '1px solid #4255ff' : '1px solid transparent',
                transition: 'all 0.15s ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color={selectedFolderId === null ? '#4255ff' : '#939bb4'} />
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: selectedFolderId === null ? 700 : 500,
                    color: 'var(--text-primary)',
                  }}
                >
                  Tất cả học phần
                </span>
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
                const setCount = (f.setIds || []).filter((id) => sets.some((s) => s.id === id)).length;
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
                <div className="folder-action-bar">
                  <button
                    type="button"
                    className={`btn ${isAddingExisting ? 'btn-primary' : 'btn-secondary'} folder-action-btn`}
                    onClick={() => setIsAddingExisting((prev) => !prev)}
                  >
                    <Plus size={16} />
                    <span>{isAddingExisting ? '← Quay lại thư mục' : 'Thêm học phần từ bộ đã có'}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-secondary folder-action-btn"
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
                    className="btn btn-secondary folder-action-btn"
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

                {orphanedCount > 0 && (
                  <div
                    style={{
                      background: 'rgba(245, 158, 11, 0.12)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      marginTop: 4,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Sparkles size={16} color="#f59e0b" style={{ flexShrink: 0 }} />
                      <span style={{ fontSize: 12, color: 'var(--text-primary)' }}>
                        Phát hiện <strong>{orphanedCount}</strong> học phần đang chờ khôi phục từ máy chủ.
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      {onImportSet && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ fontSize: 11, padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 4 }}
                          onClick={handleRecoverSets}
                          disabled={isRecovering}
                        >
                          <RefreshCw size={12} className={isRecovering ? 'spin-animate' : ''} />
                          <span>{isRecovering ? 'Đang nạp...' : 'Khôi phục ngay'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ fontSize: 11, padding: '4px 8px', color: '#ff725b' }}
                        onClick={handleCleanOrphanedIds}
                        title="Bỏ các ID học phần không còn tồn tại khỏi thư mục này"
                      >
                        Dọn dẹp
                      </button>
                    </div>
                  </div>
                )}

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
                      <div className="folder-empty-state-box">
                        <Folder size={28} color="#939bb4" />
                        <div>
                          <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 2 }}>
                            Thư mục này chưa có học phần nào
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            Bạn có thể chọn từ các bộ từ đã có trong tài khoản hoặc tạo bộ từ mới.
                          </div>
                        </div>
                        <div className="folder-empty-action-btns">
                          <button
                            type="button"
                            className="btn btn-primary folder-empty-btn"
                            onClick={() => setIsAddingExisting(true)}
                          >
                            <Plus size={14} />
                            <span>Thêm học phần từ bộ đã có</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary folder-empty-btn"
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

                            <div className="folder-set-actions" style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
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
                                style={{ color: 'var(--text-secondary)', padding: 6 }}
                                onClick={() => handleRemoveFromFolderClick(s)}
                                title="Gỡ khỏi thư mục này"
                              >
                                <FolderMinus size={15} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                style={{ color: '#ff725b', padding: 6 }}
                                onClick={() => handleDeleteSetClick(s)}
                                title="Xóa vĩnh viễn bộ từ này"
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
              /* All Sets View (Tất cả học phần) */
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Header for All Sets */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderBottom: '1px solid var(--border-color)',
                    paddingBottom: 14,
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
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
                        flexShrink: 0,
                      }}
                    >
                      <Layers size={20} color="#4255ff" />
                    </div>
                    <div>
                      <h3 style={{ fontSize: 18, fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                        Tất cả học phần ({sets.length})
                      </h3>
                      <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '2px 0 0 0' }}>
                        Toàn bộ các bộ từ trong tài khoản. Xem, học hoặc xóa bớt nhanh chóng.
                      </p>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 12, padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 6 }}
                      onClick={() => {
                        onClose();
                        if (onOpenCreateSet) onOpenCreateSet();
                      }}
                    >
                      <PlusCircle size={14} />
                      <span>Tạo học phần</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ fontSize: 12, padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 6 }}
                      onClick={() => {
                        onClose();
                        if (onOpenImport) onOpenImport();
                      }}
                    >
                      <FolderPlus size={14} />
                      <span>Nhập Quizlet</span>
                    </button>
                  </div>
                </div>

                {/* Search Bar for All Sets */}
                {sets.length > 0 && (
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={15}
                      color="#939bb4"
                      style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
                    />
                    <input
                      type="text"
                      className="form-input"
                      placeholder={`Tìm kiếm trong ${sets.length} bộ từ...`}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      style={{ paddingLeft: 36, paddingRight: searchQuery ? 32 : 12, fontSize: 13 }}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        style={{
                          position: 'absolute',
                          right: 8,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          padding: 4,
                          color: 'var(--text-secondary)',
                        }}
                        onClick={() => setSearchQuery('')}
                        title="Xóa tìm kiếm"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                )}

                {/* Sets List */}
                {filteredExistingSets.length === 0 ? (
                  <div className="folder-empty-state-box">
                    <BookOpen size={28} color="#939bb4" />
                    <div>
                      <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 2 }}>
                        {sets.length === 0 ? 'Bạn chưa có học phần nào' : 'Không tìm thấy học phần phù hợp'}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {sets.length === 0
                          ? 'Bắt đầu bằng cách tạo học phần mới hoặc nhập bộ từ từ Quizlet.'
                          : `Không có học phần nào khớp với từ khóa "${searchQuery}".`}
                      </div>
                    </div>
                    {sets.length === 0 && (
                      <div className="folder-empty-action-btns">
                        <button
                          type="button"
                          className="btn btn-primary folder-empty-btn"
                          onClick={() => {
                            onClose();
                            if (onOpenCreateSet) onOpenCreateSet();
                          }}
                        >
                          <PlusCircle size={14} />
                          <span>Tạo học phần mới</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {filteredExistingSets.map((s) => {
                      const parentFolders = folders.filter((f) => (f.setIds || []).includes(s.id));
                      return (
                        <div
                          key={s.id}
                          className="folder-set-item"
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
                                title={s.title}
                              >
                                {s.title}
                              </div>
                              <div
                                style={{
                                  fontSize: 12,
                                  color: 'var(--text-secondary)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  flexWrap: 'wrap',
                                  marginTop: 2,
                                }}
                              >
                                <span>{s.cards?.length || 0} thẻ</span>
                                {s.description && (
                                  <span style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    • {s.description}
                                  </span>
                                )}
                                {parentFolders.length > 0 ? (
                                  parentFolders.map((pf) => (
                                    <span
                                      key={pf.id}
                                      style={{
                                        fontSize: 10.5,
                                        padding: '1px 6px',
                                        borderRadius: 6,
                                        background: `${pf.color || '#4255ff'}22`,
                                        color: pf.color || '#7282ff',
                                        fontWeight: 600,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 3,
                                      }}
                                    >
                                      📁 {pf.name}
                                    </span>
                                  ))
                                ) : (
                                  <span style={{ fontSize: 10.5, color: 'var(--text-secondary)', opacity: 0.65 }}>
                                    (Chưa xếp thư mục)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="folder-set-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ fontSize: 12, padding: '5px 12px' }}
                              onClick={() => {
                                if (onSelectSet) onSelectSet(s.id);
                                if (onSelectFolder) onSelectFolder(null);
                                onClose();
                              }}
                            >
                              Học bộ này
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              style={{ color: '#ff725b', padding: 6 }}
                              onClick={() => handleDeleteSetClick(s)}
                              title={`Xóa bộ từ "${s.title}"`}
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="modal-footer folder-modal-footer">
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
