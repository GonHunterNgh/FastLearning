import { useCallback } from 'react';
import {
  DEFAULT_GUEST_SETS,
  setActiveSetId,
  saveFolders,
  addDeletedSetId,
  unmarkDeletedSetId,
} from '../services/storage.js';
import { syncUserData } from '../services/auth.js';
import { assignSetToFolder } from '../services/exportFolderEngine.js';
import { toast } from '../services/toast.js';

export function useCardCrudActions({
  activeSet,
  sets,
  setsRef,
  folders,
  foldersRef,
  activeSetId,
  setActiveId,
  setActiveFolderId,
  updateSets,
  updateFolders,
  setFolders,
  currentUser,
  confirmDialog,
}) {
  // Update a single card's IPA on-demand
  const handleUpdateCardIpa = useCallback((cardId, ipa) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === cardId ? { ...c, ipa } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleToggleStar = useCallback((cardId) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === cardId ? { ...c, isStarred: !c.isStarred } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleDeleteCard = useCallback((cardId) => {
    if (!activeSet) return;
    const targetCard = activeSet.cards?.find((c) => c.id === cardId);
    const targetSetId = targetCard?.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).filter((c) => c.id !== cardId) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleAddCard = useCallback((newCard) => {
    if (!activeSet || activeSet.id === '__global_due__') return;
    const updatedCards = [...activeSet.cards, newCard];
    const updatedSets = sets.map((s) =>
      s.id === activeSet.id ? { ...s, cards: updatedCards } : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleUpdateCard = useCallback((updatedCard) => {
    if (!activeSet || !updatedCard) return;
    const targetSetId = updatedCard.originSetId || activeSet.id;
    const updatedSets = sets.map((s) =>
      s.id === targetSetId
        ? { ...s, cards: (s.cards || []).map((c) => (c.id === updatedCard.id ? { ...c, ...updatedCard } : c)) }
        : s
    );
    updateSets(updatedSets);
  }, [activeSet, sets, updateSets]);

  const handleUpdateSet = useCallback((updatedSet) => {
    if (!updatedSet || !updatedSet.id) return;
    const current = setsRef.current || sets;
    const updatedSets = current.map((s) => (s.id === updatedSet.id ? updatedSet : s));
    updateSets(updatedSets);
  }, [sets, setsRef, updateSets]);

  const handleImportSet = useCallback((newSetOrSets, targetFolderId = null) => {
    const toAdd = Array.isArray(newSetOrSets) ? newSetOrSets : [newSetOrSets];
    if (toAdd.length === 0) return;
    const currentSets = setsRef.current;
    const restoredSetIds = toAdd.map((s) => s?.id).filter(Boolean);
    restoredSetIds.forEach((id) => unmarkDeletedSetId(id, currentUser?.id));
    const toAddIds = new Set(toAdd.map((s) => s.id));
    const updatedSets = [...toAdd, ...currentSets.filter((s) => !toAddIds.has(s.id))];
    updateSets(updatedSets, { restoredSetIds });
    setActiveId(toAdd[0].id);
    setActiveSetId(toAdd[0].id);

    if (targetFolderId) {
      let currentFolders = foldersRef.current;
      toAdd.forEach((s) => {
        currentFolders = assignSetToFolder(currentFolders, targetFolderId, s.id);
      });
      // Chỉ chuyển thư mục đang mở khi thư mục đích TỒN TẠI thật. Nhận phải id
      // thư mục ma sẽ làm filteredSets rỗng và màn hình học hiện bộ trống,
      // dù bộ vừa lưu hoàn toàn đúng.
      if (currentFolders.some((f) => f.id === targetFolderId)) {
        updateFolders(currentFolders);
        setActiveFolderId(targetFolderId);
      }
    }
  }, [updateSets, updateFolders, setsRef, foldersRef, setActiveId, setActiveFolderId, currentUser?.id]);

  const handleDeleteSet = async (setId) => {
    const preConfirmSets = setsRef?.current || sets;
    const targetSet = preConfirmSets.find((s) => s.id === setId) || (activeSet?.id === setId ? activeSet : null);
    if (!targetSet) return false;
    const isGuestDefault = DEFAULT_GUEST_SETS.some((s) => s.id === targetSet.id);
    const confirmMsg = isGuestDefault
      ? `Bạn có chắc muốn ẩn học phần mẫu "${targetSet.title}" khỏi danh sách hiển thị không?`
      : `Bạn có chắc chắn muốn xóa bộ từ này không?\n\n"${targetSet.title}" (${targetSet.cards?.length || 0} thẻ)\nMọi từ vựng và tiến độ học sẽ bị xóa hoàn toàn và không thể khôi phục.`;

    const ok = await confirmDialog({
      title: isGuestDefault ? 'Ẩn học phần mẫu' : 'Xóa bộ từ',
      message: confirmMsg,
      confirmLabel: isGuestDefault ? 'Ẩn' : 'Xóa vĩnh viễn',
    });
    if (!ok) return false;

    let remainingSets = (setsRef?.current || sets).filter((s) => s.id !== targetSet.id);
    if (!(await updateSets(remainingSets, { deletedSetIds: [targetSet.id] }))) return false;

    // If a concurrent sync/import re-introduced targetSet while awaiting persistence,
    // re-filter and re-persist (bounded) so local state, storage, and syncUserData stay aligned.
    for (
      let attempt = 0;
      attempt < 2 && Array.isArray(setsRef?.current) && setsRef.current.some((s) => s.id === targetSet.id);
      attempt += 1
    ) {
      remainingSets = setsRef.current.filter((s) => s.id !== targetSet.id);
      if (!(await updateSets(remainingSets))) return false;
    }

    if (Array.isArray(setsRef?.current) && setsRef.current.some((s) => s.id === targetSet.id)) {
      return false;
    }

    const latestFolders = foldersRef?.current || folders;
    const finalSets = setsRef?.current || remainingSets;
    const updatedFolders = latestFolders.map((f) => ({
      ...f,
      setIds: Array.isArray(f.setIds) ? f.setIds.filter((id) => id !== targetSet.id) : [],
    }));

    // Track deleted set id so guest/admin auto-inject never resurrects it
    try {
      addDeletedSetId(targetSet.id, currentUser?.id);
    } catch {}

    if (foldersRef) foldersRef.current = updatedFolders;
    setFolders(updatedFolders);
    saveFolders(updatedFolders);
    if (currentUser) {
      syncUserData(finalSets, updatedFolders, { deletedSetIds: [targetSet.id] });
    }

    if (activeSetId === targetSet.id) {
      const nextId = finalSets[0]?.id || '';
      setActiveId(nextId);
      setActiveSetId(nextId);
    }
    toast(`Đã xóa bộ từ "${targetSet.title}"`, { type: 'info' });
    return true;
  };

  const handleDeleteActiveSet = () => {
    if (activeSet) {
      handleDeleteSet(activeSet.id);
    }
  };

  return {
    handleUpdateCardIpa,
    handleToggleStar,
    handleDeleteCard,
    handleAddCard,
    handleUpdateCard,
    handleUpdateSet,
    handleImportSet,
    handleDeleteSet,
    handleDeleteActiveSet,
  };
}
