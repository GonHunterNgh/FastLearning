import { useCallback } from 'react';
import historyAdapter from '../navigation/historyAdapter.js';
import { toast } from '../services/toast.js';
import {
  saveFolders,
  addDeletedFolderId,
  unmarkDeletedFolderId,
} from '../services/storage.js';
import { syncUserData } from '../services/auth.js';
import {
  assignSetToFolder,
  createFolder,
  updateFolder,
  removeSetFromFolder,
  deleteFolderSafe,
} from '../services/exportFolderEngine.js';

export function useFolderActions({
  setsRef,
  foldersRef,
  activeFolderId,
  setActiveFolderId,
  setFolders,
  updateFolders,
  updateSets,
  setShowLibrary,
  currentUser,
  confirmDialog,
  waitForStudyWrites,
  scrollToTop,
}) {
  const handleOpenFolders = async () => {
    if (!(await waitForStudyWrites())) return;
    // Nút "Thư mục" trên header: mở giao diện duyệt/chọn kiểu explorer (màn Thư viện)
    historyAdapter.navigateToLibrary();
    setShowLibrary(true);
    scrollToTop();
  };

  const handleToggleSetInFolder = useCallback(async (folderId, setId) => {
    const target = foldersRef.current.find((f) => f.id === folderId);
    if (!target) return;
    const has = (target.setIds || []).includes(setId);
    if (has) {
      const targetSet = setsRef.current.find((s) => s.id === setId);
      const setName = targetSet?.title || 'bộ từ này';
      const ok = await confirmDialog({
        title: 'Gỡ khỏi thư mục',
        message: `Bạn có chắc muốn gỡ "${setName}" khỏi thư mục "${target.name}" không?\n(Bộ từ vẫn được giữ nguyên trong thư viện của bạn).`,
        confirmLabel: 'Gỡ',
      });
      if (!ok) return;
    }
    updateFolders(
      has
        ? removeSetFromFolder(foldersRef.current, folderId, setId)
        : assignSetToFolder(foldersRef.current, folderId, setId)
    );
  }, [updateFolders, confirmDialog, foldersRef, setsRef]);

  const handleCreateFolder = useCallback((name) => {
    if (!name || !name.trim()) return null;
    const updated = createFolder(foldersRef.current, { name: name.trim() });
    updateFolders(updated);
    const created = updated[updated.length - 1];
    if (created) setActiveFolderId(created.id);
    return created || null;
  }, [updateFolders, foldersRef, setActiveFolderId]);

  const handleRenameFolder = useCallback((folderId, name) => {
    if (!name || !name.trim()) return;
    updateFolders(updateFolder(foldersRef.current, folderId, { name: name.trim() }));
  }, [updateFolders, foldersRef]);

  const handleMoveSets = useCallback((setIds, targetFolderId, sourceFolderId) => {
    const idSet = new Set((setIds || []).map(String));
    const updated = foldersRef.current.map((f) => {
      if (f.id === sourceFolderId) {
        return { ...f, setIds: (f.setIds || []).filter((id) => !idSet.has(String(id))) };
      }
      if (f.id === targetFolderId) {
        return { ...f, setIds: Array.from(new Set([...(f.setIds || []), ...setIds])) };
      }
      return f;
    });
    updateFolders(updated);
  }, [updateFolders, foldersRef]);

  const handleRenameSet = useCallback((setId, newTitle) => {
    if (!newTitle || !newTitle.trim()) return;
    const trimmed = newTitle.trim();
    const updated = setsRef.current.map((s) => (s.id === setId ? { ...s, title: trimmed } : s));
    updateSets(updated);
    toast(`Đã đổi tên học phần thành "${trimmed}"`, { type: 'success' });
  }, [updateSets, setsRef]);

  const handleDeleteFolder = useCallback((folderId) => {
    const snapshot = { sets: setsRef.current, folders: foldersRef.current, activeFolderId };
    addDeletedFolderId(folderId);
    const newFolders = deleteFolderSafe(foldersRef.current, folderId, setsRef.current);
    foldersRef.current = newFolders;
    setFolders(newFolders);
    saveFolders(newFolders);
    if (currentUser) {
      syncUserData(setsRef.current, newFolders, { immediate: true, deletedFolderIds: [folderId] });
    }
    const newActive = activeFolderId === folderId ? (newFolders[0]?.id || null) : activeFolderId;
    setActiveFolderId(newActive);
    toast('Đã xóa thư mục. Các học phần bên trong vẫn được giữ nguyên.', {
      type: 'info',
      duration: 10000,
      action: {
        label: 'Hoàn tác',
        onClick: () => {
          unmarkDeletedFolderId(folderId);
          foldersRef.current = snapshot.folders;
          setFolders(snapshot.folders);
          saveFolders(snapshot.folders);
          setActiveFolderId(snapshot.activeFolderId);
          if (currentUser) syncUserData(snapshot.sets, snapshot.folders, { immediate: true, restoredFolderIds: [folderId] });
        },
      },
    });
  }, [activeFolderId, currentUser, foldersRef, setsRef, setFolders, setActiveFolderId]);

  return {
    handleOpenFolders,
    handleToggleSetInFolder,
    handleCreateFolder,
    handleRenameFolder,
    handleMoveSets,
    handleRenameSet,
    handleDeleteFolder,
  };
}
