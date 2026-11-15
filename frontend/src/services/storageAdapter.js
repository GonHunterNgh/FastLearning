/**
 * storageAdapter.js
 * 
 * Tầng chuyển đổi lưu trữ (Storage Adapter) cho QuizFast (Phase 2).
 * Cung cấp giao diện bất đồng bộ (Promise-based Async Interface) kết nối IndexedDB,
 * đồng thời duy trì Dual-Write an toàn với LocalStorage và giữ cầu nối đồng bộ tương thích ngược.
 * 
 * Tuân thủ nghiêm ngặt 7 Ràng buộc Bắt buộc từ Muse AI (A1–A7):
 * - A1: app_settings và active_set_id giữ đồng bộ vĩnh viễn trên LocalStorage.
 * - A2: Web Locks API (navigator.locks) + Soft-Lock Heartbeat + BroadcastChannel invalidation + Sync Leader Election.
 * - A3: Write-Probe phát hiện chính xác 'idb' | 'localstorage' | 'memory'. Cảnh báo toast khi chạy memory mode.
 * - A4: Deep Checksum (sets, cards, srsCards, folders, referentialIntegrity, FNV-1a 32-bit hash) + Staging Semantics.
 * - A5: Nguyên tử liên store (atomicDeleteSet) + Strict SRS write (await IDB tx.oncomplete, zero debounce)
 *       + Dual-write LocalStorage flush đồng bộ on pagehide/visibilitychange + QuotaExceeded isolation.
 * - A6: Boot Reconciliation (data_rev đơn điệu, bên cao hơn thắng, tự động đồng bộ bên thua).
 * - A7: Ba bẫy IDB (connection singleton, cấm await ngoài IDB trong tx, so sánh object theo .id).
 */

import {
  getSets,
  saveSets,
  scheduleSaveSets,
  flushPendingSets,
  getFolders,
  saveFolders,
  getActiveSetId,
  setActiveSetId,
  getAppSettings,
  saveAppSettings,
  updateCardSRS,
  isQuotaExceededError,
  getEffectiveUserId,
  deterministicSetId,
} from './storage.js';

import {
  openDatabase,
  getAllSets,
  getSetById,
  putSet,
  putSetWithRev,
  putAllSets,
  deleteSet,
  atomicDeleteSet,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  withStorageLock,
  acquireSyncLeader,
  broadcastStorageEvent,
  onStorageInvalidation,
  detectStorageMode,
  getStorageMode,
  setStorageMode,
  computeSetsChecksum,
  isIndexedDBAvailable,
  TAB_ID,
} from './indexedDbStore.js';

import { toast } from './toast.js';

let isInitialized = false;
let activeSource = 'localStorage';
const pendingSaveTimersByOwner = new Map();
const saveGenerationByOwner = new Map();
let isBackupDegraded = false;

function cancelPendingSave(uid) {
  if (pendingSaveTimersByOwner.has(uid)) {
    clearTimeout(pendingSaveTimersByOwner.get(uid));
    pendingSaveTimersByOwner.delete(uid);
  }
  const nextGen = (saveGenerationByOwner.get(uid) || 0) + 1;
  saveGenerationByOwner.set(uid, nextGen);
  return nextGen;
}

/**
 * Lưu dữ liệu vào LocalStorage an toàn với khả năng cô lập QuotaExceeded (A5)
 * Nếu LocalStorage đầy, đánh dấu backup_degraded thay vì làm hỏng luồng IDB
 * @param {Function} saveFn
 * @returns {boolean}
 */
function safeSaveLocalStorage(saveFn) {
  try {
    return saveFn();
  } catch (err) {
    if (isQuotaExceededError(err)) {
      console.warn('[storageAdapter] LocalStorage quota exceeded, marking backup_degraded = true');
      isBackupDegraded = true;
      return false;
    }
    console.warn('[storageAdapter] LocalStorage write error:', err);
    return false;
  }
}

/**
 * Khởi tạo Storage Adapter (Phase 2: IndexedDB backend với Dual-Write, Checksum & Boot Reconciliation)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<{ isReady: boolean, source: string, storageMode: string }>}
 */
export async function initStorageAdapter(userId = null) {
  if (isInitialized) {
    return { isReady: true, source: activeSource };
  }

  const uid = getEffectiveUserId(userId);
  const revKey = `data_rev_${uid}`;
  const lsRevKey = `quizfast_data_rev_${uid}`;
  const migrationKey = `migration_version_${uid}`;

  // A3: Phân loại môi trường lưu trữ qua Write-Probe thực tế
  const detectedMode = await detectStorageMode();

  if (detectedMode === 'memory') {
    // A3: Bắt buộc cảnh báo user nếu đang chạy ở chế độ memory
    try {
      toast('Chế độ riêng tư: Dữ liệu học tập sẽ không được lưu khi đóng tab!', {
        type: 'warning',
        duration: 8000,
      });
    } catch (_) {}
    isInitialized = true;
    activeSource = 'localStorage';
    return { isReady: true, source: 'localStorage' };
  }

  if (detectedMode === 'localstorage' || !isIndexedDBAvailable()) {
    isInitialized = true;
    activeSource = 'localStorage';
    return { isReady: true, source: 'localStorage' };
  }

  try {
    const db = await openDatabase();
    if (!db) {
      isInitialized = true;
      activeSource = 'localStorage';
      return { isReady: true, source: 'localStorage' };
    }

    // A6 & B56: Boot Reconciliation qua data_rev đơn điệu strictly owner-specific
    const idbDataRev = (await getMetadata(revKey)) || 0;
    let lsDataRev = 0;
    if (typeof localStorage !== 'undefined') {
      try {
        lsDataRev = parseInt(localStorage.getItem(lsRevKey) || '0', 10) || 0;
      } catch (_) {}
    }

    // Kiểm tra trạng thái di cư (A4 Migration & Staging Semantics, Schema Version 2)
    const lastMigrationVersion = await getMetadata(migrationKey);
    const isMigrationDone = lastMigrationVersion === 2 || lastMigrationVersion === '2';

    if (!isMigrationDone) {
      // A4: Staging Semantics - Trong lúc di cư, IDB là vùng chỉ-ghi, activeSource vẫn là localStorage
      activeSource = 'localStorage';
      let localSets = getSets(uid);
      const localFolders = getFolders(uid);

      // F1: Đọc thêm existingIdbSets để merge dữ liệu local owner với IDB mà không làm mất tiến độ SRS
      let existingIdbSets = [];
      try {
        existingIdbSets = await getAllSets(uid);
      } catch (_) {}

      const mergedMap = new Map();
      if (Array.isArray(existingIdbSets)) {
        for (const s of existingIdbSets) {
          if (s && s.id) mergedMap.set(s.id, { ...s });
        }
      }
      if (Array.isArray(localSets)) {
        for (const s of localSets) {
          if (!s) continue;
          const ex = mergedMap.get(s.id);
          if (!ex) {
            mergedMap.set(s.id, { ...s });
          } else {
            // Merge cards: giữ lại tiến độ SRS cao hơn của từng thẻ
            const cardMap = new Map();
            if (Array.isArray(ex.cards)) {
              for (const c of ex.cards) {
                if (c && c.id) cardMap.set(c.id, { ...c });
              }
            }
            if (Array.isArray(s.cards)) {
              for (const c of s.cards) {
                if (!c) continue;
                const exCard = cardMap.get(c.id);
                if (!exCard) {
                  cardMap.set(c.id, { ...c });
                } else {
                  const exStage = exCard.srs?.stage || 0;
                  const localStage = c.srs?.stage || 0;
                  cardMap.set(c.id, localStage >= exStage ? { ...exCard, ...c } : { ...c, ...exCard });
                }
              }
            }
            mergedMap.set(s.id, {
              ...ex,
              ...s,
              cards: Array.from(cardMap.values()),
            });
          }
        }
      }
      let mergedSets = Array.from(mergedMap.values());

      // B24: Normalize missing IDs deterministically BEFORE checksum and preserve in owner LS partition
      let hasRepaired = false;
      mergedSets = mergedSets.map((s, idx) => {
        if (!s) return s;
        if (!s.id) {
          hasRepaired = true;
          return { ...s, id: deterministicSetId(s, idx) };
        }
        return s;
      }).filter(Boolean);

      if (hasRepaired || mergedSets.length !== localSets.length) {
        safeSaveLocalStorage(() => saveSets(mergedSets, uid));
      }

      const sourceChecksum = computeSetsChecksum(mergedSets, localFolders);

      // Ghi vào store mới có kiểm tra kết quả
      const putSetsOk = await putAllSets(mergedSets, { clearFirst: true, userId: uid });
      let putFoldersOk = true;
      if (localFolders.length > 0) {
        putFoldersOk = await putAllFolders(localFolders, { clearFirst: true, userId: uid });
      }

      // Xác thực kiểm chứng sâu (Deep Checksum) sau khi ghi
      const readBackSets = await getAllSets(uid);
      const readBackFolders = await getAllFolders(uid);
      const readBackChecksum = computeSetsChecksum(readBackSets, readBackFolders);

      const isVerified =
        putSetsOk &&
        putFoldersOk &&
        readBackChecksum.hash === sourceChecksum.hash &&
        readBackChecksum.setCount === sourceChecksum.setCount &&
        readBackChecksum.cardCount === sourceChecksum.cardCount &&
        readBackChecksum.srsCardCount === sourceChecksum.srsCardCount &&
        readBackChecksum.folderCount === sourceChecksum.folderCount &&
        readBackChecksum.referentialIntegrity === true;

      if (isVerified) {
        await setMetadata(`migration_status_${uid}`, 'completed');
        await setMetadata(`migration_stage_${uid}`, 'verified');
        await setMetadata(migrationKey, 2);
        await setMetadata(`migration_checksum_${uid}`, sourceChecksum);
        const nextRev = Math.max(idbDataRev, lsDataRev, 1);
        await setMetadata(revKey, nextRev);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(nextRev));
          } catch (_) {}
        }
        activeSource = 'indexedDB';
      } else {
        console.warn('[storageAdapter] Checksum verification mismatch or IDB write failure, retaining localStorage:', {
          sourceChecksum,
          readBackChecksum,
        });
        activeSource = 'localStorage';
      }
    } else {
      // Đã di cư trước đó -> Thực hiện Boot Reconciliation nếu có lệch revision (A6)
      if (idbDataRev > lsDataRev) {
        // B25: IDB mới hơn -> đồng bộ IDB sang LS (kể cả khi rỗng, không coi lỗi là xóa)
        try {
          const idbSets = await getAllSets(uid, { throwOnError: true });
          const idbFolders = await getAllFolders(uid, { throwOnError: true });
          if (Array.isArray(idbSets)) {
            safeSaveLocalStorage(() => saveSets(idbSets, uid));
          }
          if (Array.isArray(idbFolders)) {
            safeSaveLocalStorage(() => saveFolders(idbFolders, uid));
          }
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(idbDataRev));
            } catch (_) {}
          }
          activeSource = 'indexedDB';
        } catch (err) {
          console.warn('[storageAdapter] Boot reconciliation IDB read failed, preserving LS:', err);
          activeSource = 'localStorage';
        }
      } else if (lsDataRev > idbDataRev) {
        // LocalStorage mới hơn -> đồng bộ LS sang IDB (đồng bộ cả khi rỗng)
        const localSets = getSets(uid);
        const localFolders = getFolders(uid);
        const putSetsOk = await putAllSets(localSets, { clearFirst: true, userId: uid });
        const putFoldersOk = await putAllFolders(localFolders, { clearFirst: true, userId: uid });
        if (putSetsOk && putFoldersOk) {
          await setMetadata(revKey, lsDataRev);
          activeSource = 'indexedDB';
        } else {
          console.warn('[storageAdapter] Boot reconciliation IDB write failed, retaining localStorage');
          activeSource = 'localStorage';
        }
      } else {
        activeSource = 'indexedDB';
      }
    }

    // Lắng nghe Storage Invalidation từ tab khác
    onStorageInvalidation((msg) => {
      if (msg && msg.type === 'SET_UPDATED') {
        // Tab khác đã update set -> sẵn sàng đọc lại khi UI cần
      }
    });

    isInitialized = true;
    return { isReady: true, source: activeSource };
  } catch (err) {
    console.warn('[storageAdapter] IndexedDB init fallback to localStorage:', err);
    activeSource = 'localStorage';
    isInitialized = true;
    return { isReady: true, source: 'localStorage' };
  }
}

/**
 * Lấy nguồn dữ liệu hoạt động hiện tại ('indexedDB' hoặc 'localStorage')
 * @returns {string}
 */
export function getActiveStorageSource() {
  return activeSource;
}

/**
 * Kiểm tra xem bản sao lưu LocalStorage có bị suy biến do đầy bộ nhớ hay không
 * @returns {boolean}
 */
export function isBackupDegradedStatus() {
  return isBackupDegraded;
}

/**
 * Đặt lại trạng thái adapter (dùng cho unit test)
 */
export function resetAdapterState() {
  isInitialized = false;
  activeSource = 'localStorage';
  isBackupDegraded = false;
  for (const timer of pendingSaveTimersByOwner.values()) {
    clearTimeout(timer);
  }
  pendingSaveTimersByOwner.clear();
  saveGenerationByOwner.clear();
}

/**
 * Lấy danh sách bộ từ bất đồng bộ (Ưu tiên IndexedDB, fallback LocalStorage)
 * B25: Khi đọc IDB thành công, mảng rỗng [] là có căn cứ thẩm quyền (authoritative)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getSetsAsync(userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      const idbSets = await getAllSets(uid, { throwOnError: true });
      if (Array.isArray(idbSets)) {
        return idbSets;
      }
    } catch (err) {
      console.warn('[storageAdapter] getSetsAsync error, fallback to LS:', err);
    }
  }
  return getSets(uid);
}

/**
 * Lưu danh sách bộ từ bất đồng bộ (G2: Dual-Write ghi cả IndexedDB lẫn LocalStorage)
 * B47: Hủy scheduled write đang chờ của cùng owner để snapshot cũ không ghi đè save mới
 * B56: Revision strictly owner-specific
 * @param {Array} sets
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function saveSetsAsync(sets, userId = null) {
  const uid = getEffectiveUserId(userId);
  cancelPendingSave(uid);
  let idbSuccess = false;
  let lsSuccess = false;

  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_sets_lock', async () => {
        // F5: serialize generation inside lock
        const nextGen = (saveGenerationByOwner.get(uid) || 0) + 1;
        saveGenerationByOwner.set(uid, nextGen);

        idbSuccess = await putAllSets(sets, { clearFirst: true, userId: uid });
        if (idbSuccess) {
          const revKey = `data_rev_${uid}`;
          const lsRevKey = `quizfast_data_rev_${uid}`;
          const prevRev = (await getMetadata(revKey)) || 0;
          const nextRev = prevRev + 1;
          await setMetadata(revKey, nextRev);
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(nextRev));
            } catch (_) {}
          }
        } else {
          console.warn('[storageAdapter] putAllSets returned false, degrading activeSource to localStorage');
          activeSource = 'localStorage';
        }
      });
      if (idbSuccess) {
        broadcastStorageEvent('SETS_SAVED', { count: sets.length, userId: uid });
      }
    } catch (err) {
      console.warn('[storageAdapter] saveSetsAsync IDB write error:', err);
      activeSource = 'localStorage';
    }
  }

  lsSuccess = safeSaveLocalStorage(() => saveSets(sets, uid));

  if (!idbSuccess && activeSource === 'localStorage') {
    if (lsSuccess && typeof localStorage !== 'undefined') {
      try {
        const lsRevKey = `quizfast_data_rev_${uid}`;
        const curRev = parseInt(localStorage.getItem(lsRevKey) || '0', 10) || 0;
        localStorage.setItem(lsRevKey, String(curRev + 1));
      } catch (_) {}
    }
  }

  return Boolean(idbSuccess || lsSuccess);
}

/**
 * Lên lịch lưu bộ từ có debounce bất đồng bộ
 * B47: Quản lý timer riêng biệt theo từng owner và kiểm tra generation để tránh callback cũ ghi đè
 * @param {Array} sets
 * @param {number} [delayMs=500]
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function scheduleSaveSetsAsync(sets, delayMs = 500, userId = null) {
  const uid = getEffectiveUserId(userId);
  cancelPendingSave(uid);
  const currentGen = saveGenerationByOwner.get(uid);

  scheduleSaveSets(sets, delayMs, uid); // Cập nhật debounce LocalStorage backup

  if (activeSource === 'indexedDB') {
    const timer = setTimeout(async () => {
      pendingSaveTimersByOwner.delete(uid);
      if (saveGenerationByOwner.get(uid) !== currentGen) {
        return;
      }
      try {
        let idbSuccess = false;
        await withStorageLock('quizfast_sets_lock', async () => {
          // F5: re-check generation inside lock immediately before write
          if (saveGenerationByOwner.get(uid) !== currentGen) {
            return;
          }
          idbSuccess = await putAllSets(sets, { clearFirst: true, userId: uid });
          if (idbSuccess) {
            const revKey = `data_rev_${uid}`;
            const lsRevKey = `quizfast_data_rev_${uid}`;
            const prevRev = (await getMetadata(revKey)) || 0;
            const nextRev = prevRev + 1;
            await setMetadata(revKey, nextRev);
            if (typeof localStorage !== 'undefined') {
              try {
                localStorage.setItem(lsRevKey, String(nextRev));
              } catch (_) {}
            }
          } else {
            console.warn('[storageAdapter] scheduleSaveSetsAsync putAllSets returned false, degrading activeSource');
            activeSource = 'localStorage';
          }
        });
        if (idbSuccess) {
          broadcastStorageEvent('SETS_SAVED', { count: sets.length, userId: uid });
        }
      } catch (err) {
        console.warn('[storageAdapter] scheduleSaveSetsAsync IDB write error:', err);
        activeSource = 'localStorage';
      }
    }, delayMs);
    pendingSaveTimersByOwner.set(uid, timer);
  }
  return true;
}

/**
 * A5 Strict SRS Write: Cập nhật SRS của thẻ với ZERO debounce phía IDB
 * Bắt buộc await tx.oncomplete mới coi là đã lưu
 * @param {Array} sets
 * @param {string} setId
 * @param {string} cardId
 * @param {Object} srsData
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function updateCardSRSAsync(sets, setId, cardId, srsData, userId = null) {
  const uid = getEffectiveUserId(userId);
  cancelPendingSave(uid);
  const updatedSets = sets.map((s) => s.id !== setId ? s : {
    ...s,
    cards: (s.cards || []).map((c) => c.id === cardId ? { ...c, srs: srsData } : c),
  });
  // Save before yielding; saveSets also cancels this owner's LS debounce.
  const lsSuccess = safeSaveLocalStorage(() => saveSets(updatedSets, uid));
  const targetOriginal = sets.find((s) => s.id === setId);

  // A5: Strict SRS write trên IndexedDB - await trực tiếp không debounce
  if (activeSource === 'indexedDB' && targetOriginal) {
    try {
      let putSuccess = false;
      let finalTargetSet = null;

      // Build updated set using original targetSet
      const updatedCards = (targetOriginal.cards || []).map((c) =>
        c.id === cardId ? { ...c, srs: srsData } : c
      );
      let candidateSet = { ...targetOriginal, cards: updatedCards };

      await withStorageLock('quizfast_set_update_lock', async () => {
        putSuccess = await putSetWithRev(candidateSet, uid);

        if (!putSuccess) {
          // B26: Revision conflict - reread fresh owner set from IDB and apply only intended card SRS patch
          console.warn(`[storageAdapter] updateCardSRSAsync rev conflict on ${setId}, reloading fresh set from IDB`);
          const freshSet = await getSetById(setId, uid);
          if (freshSet) {
            // Apply ONLY intended card SRS patch on freshSet, preserving all other fields and answers
            const freshCards = (freshSet.cards || []).map((c) =>
              c.id === cardId ? { ...c, srs: srsData } : c
            );
            const patchedFreshSet = { ...freshSet, cards: freshCards };
            putSuccess = await putSetWithRev(patchedFreshSet, uid);
            if (putSuccess) {
              candidateSet = patchedFreshSet;
            }
          }
        }

        if (putSuccess) {
          finalTargetSet = await getSetById(setId, uid);
          if (!finalTargetSet) {
            throw new Error('Unable to read persisted card SRS revision');
          }
          const revKey = `data_rev_${uid}`;
          const lsRevKey = `quizfast_data_rev_${uid}`;
          const prevRev = (await getMetadata(revKey)) || 0;
          const nextRev = prevRev + 1;
          await setMetadata(revKey, nextRev);
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(nextRev));
            } catch (_) {}
          }
        } else {
          console.warn('[storageAdapter] updateCardSRSAsync IDB write conflict/failure, degrading to localStorage');
          activeSource = 'localStorage';
        }
      });

      if (putSuccess && finalTargetSet) {
        broadcastStorageEvent('SET_UPDATED', { setId, cardId, rev: finalTargetSet._rev, userId: uid });
        return sets.map((s) => (s.id === setId ? finalTargetSet : s));
      }
    } catch (err) {
      console.warn('[storageAdapter] updateCardSRSAsync putSet error:', err);
      activeSource = 'localStorage';
    }
  }

  if (!lsSuccess) throw new Error('Failed to persist card SRS');
  return updatedSets;
}

/**
 * A5: Xóa bộ từ bất đồng bộ liên store (Atomic Delete)
 * @param {string} setId
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function deleteSetAsync(setId, userId = null) {
  if (!setId) return false;
  const uid = getEffectiveUserId(userId);
  let idbSuccess = false;

  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_sets_lock', async () => {
        idbSuccess = await atomicDeleteSet(setId, uid);
        if (idbSuccess) {
          const revKey = `data_rev_${uid}`;
          const lsRevKey = `quizfast_data_rev_${uid}`;
          const prevRev = (await getMetadata(revKey)) || 0;
          const nextRev = prevRev + 1;
          await setMetadata(revKey, nextRev);
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(nextRev));
            } catch (_) {}
          }
        }
      });
      if (idbSuccess) {
        broadcastStorageEvent('SET_DELETED', { setId, userId: uid });
      }
    } catch (err) {
      console.warn('[storageAdapter] deleteSetAsync IDB error:', err);
      activeSource = 'localStorage';
    }
  }

  // Dual-write LocalStorage: xóa set và gỡ khỏi folders của đúng owner
  const lsSuccess = safeSaveLocalStorage(() => {
    const sets = getSets(uid).filter((s) => s.id !== setId);
    const setsSaved = saveSets(sets, uid);

    const folders = getFolders(uid).map((f) => {
      if (Array.isArray(f.setIds) && f.setIds.includes(setId)) {
        return { ...f, setIds: f.setIds.filter((id) => id !== setId) };
      }
      return f;
    });
    const foldersSaved = saveFolders(folders, uid);
    return setsSaved && foldersSaved;
  });

  return Boolean(idbSuccess || lsSuccess);
}

/**
 * Lấy danh sách thư mục bất đồng bộ
 * B25: Khi đọc IDB thành công, mảng rỗng [] là có căn cứ thẩm quyền (authoritative)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getFoldersAsync(userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      const idbFolders = await getAllFolders(uid, { throwOnError: true });
      if (Array.isArray(idbFolders)) {
        return idbFolders;
      }
    } catch (err) {
      console.warn('[storageAdapter] getFoldersAsync error, fallback to LS:', err);
    }
  }
  return getFolders(uid);
}

/**
 * Lưu danh sách thư mục bất đồng bộ
 * @param {Array} folders
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function saveFoldersAsync(folders, userId = null) {
  const uid = getEffectiveUserId(userId);
  let idbSuccess = false;
  let lsSuccess = false;

  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_folders_lock', async () => {
        idbSuccess = await putAllFolders(folders, { clearFirst: true, userId: uid });
        if (idbSuccess) {
          const revKey = `data_rev_${uid}`;
          const lsRevKey = `quizfast_data_rev_${uid}`;
          const prevRev = (await getMetadata(revKey)) || 0;
          const nextRev = prevRev + 1;
          await setMetadata(revKey, nextRev);
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(nextRev));
            } catch (_) {}
          }
        } else {
          console.warn('[storageAdapter] putAllFolders returned false, degrading activeSource');
          activeSource = 'localStorage';
        }
      });
      if (idbSuccess) {
        broadcastStorageEvent('FOLDERS_SAVED', { count: folders.length, userId: uid });
      }
    } catch (err) {
      console.warn('[storageAdapter] saveFoldersAsync error:', err);
      activeSource = 'localStorage';
    }
  }

  lsSuccess = safeSaveLocalStorage(() => saveFolders(folders, uid));
  return Boolean(idbSuccess || lsSuccess);
}

/**
 * A1: Lấy ID bộ từ đang học bất đồng bộ (Đọc đồng bộ từ LocalStorage)
 * @param {Array} [sets]
 * @param {string|number|null} [userId=null]
 * @returns {Promise<string>}
 */
export async function getActiveSetIdAsync(sets, userId = null) {
  return getActiveSetId(sets, userId);
}

/**
 * A1: Lưu ID bộ từ đang học bất đồng bộ (Ghi vào LocalStorage và IDB metadata)
 * @param {string} id
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function setActiveSetIdAsync(id, userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      await setMetadata(`active_set_${uid}`, id);
      if (uid === 'guest') {
        await setMetadata('active_set_id', id);
      }
    } catch (_) {}
  }
  return safeSaveLocalStorage(() => setActiveSetId(id, uid));
}

/**
 * A1 (Muse AI): Lấy cấu hình ứng dụng bất đồng bộ (Lưu trữ đồng bộ trong LocalStorage)
 * CẤM lưu vào IndexedDB metadata để đảm bảo đồng bộ với các constructor
 * @returns {Promise<Object>}
 */
export async function getAppSettingsAsync() {
  return getAppSettings();
}

/**
 * A1 (Muse AI): Lưu cấu hình ứng dụng bất đồng bộ (Lưu trữ đồng bộ trong LocalStorage)
 * @param {Object} settings
 * @returns {Promise<boolean>}
 */
export async function saveAppSettingsAsync(settings) {
  return safeSaveLocalStorage(() => saveAppSettings(settings));
}

// Cầu nối đồng bộ tương thích ngược (Synchronous Backwards-Compatible Helpers)
export const getSetsSync = getSets;
export const saveSetsSync = saveSets;
export const getFoldersSync = getFolders;
export const saveFoldersSync = saveFolders;
export { scheduleSaveSets, flushPendingSets, updateCardSRS };

// N3: Flush đồng bộ khẩn cấp khi tab bị ẩn hoặc đóng trang
if (typeof window !== 'undefined') {
  try {
    window.addEventListener('pagehide', () => flushPendingSets());
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          flushPendingSets();
        }
      });
    }
  } catch (_) {}
}

const storageAdapter = {
  initStorageAdapter,
  getActiveStorageSource,
  isBackupDegradedStatus,
  resetAdapterState,
  getSetsAsync,
  saveSetsAsync,
  scheduleSaveSetsAsync,
  updateCardSRSAsync,
  deleteSetAsync,
  getFoldersAsync,
  saveFoldersAsync,
  getActiveSetIdAsync,
  setActiveSetIdAsync,
  getAppSettingsAsync,
  saveAppSettingsAsync,
  getSetsSync,
  saveSetsSync,
  getFoldersSync,
  saveFoldersSync,
  scheduleSaveSets,
  flushPendingSets,
  updateCardSRS,
  acquireSyncLeader,
};

export default storageAdapter;
