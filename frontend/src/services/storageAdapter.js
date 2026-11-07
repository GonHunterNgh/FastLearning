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
let pendingSaveTimer = null;
let isBackupDegraded = false;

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
  const revKey = uid ? `data_rev_${uid}` : 'data_rev';
  const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
  const migrationKey = uid ? `migration_version_${uid}` : 'last_migration_version';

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

    // A6: Boot Reconciliation qua data_rev đơn điệu
    const idbDataRev = (await getMetadata(revKey)) || (uid === 'guest' ? (await getMetadata('data_rev')) : 0) || 0;
    let lsDataRev = 0;
    if (typeof localStorage !== 'undefined') {
      try {
        lsDataRev = parseInt(
          localStorage.getItem(lsRevKey) || (uid === 'guest' ? localStorage.getItem('quizfast_data_rev') : null) || '0',
          10
        ) || 0;
      } catch (_) {}
    }

    // Kiểm tra trạng thái di cư (A4 Migration & Staging Semantics)
    const lastMigrationVersion = (await getMetadata(migrationKey)) || (uid === 'guest' ? (await getMetadata('last_migration_version')) : null);
    const isMigrationDone = lastMigrationVersion === 1 || lastMigrationVersion === '1';

    if (!isMigrationDone) {
      // A4: Staging Semantics - Trong lúc di cư, IDB là vùng chỉ-ghi, activeSource vẫn là localStorage
      activeSource = 'localStorage';
      const localSets = getSets(uid);
      const localFolders = getFolders(uid);
      const sourceChecksum = computeSetsChecksum(localSets, localFolders);

      // Ghi theo từng set độc lập (1 set hỏng không giết cả đợt, cấp id nếu thiếu)
      for (const set of localSets) {
        if (!set) continue;
        const safeSet = { ...set };
        if (!safeSet.id) {
          safeSet.id = 'set_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
          console.warn('[storageAdapter] Set missing id, auto-assigned:', safeSet.id);
        }
        await putSet(safeSet, uid);
      }

      if (localFolders.length > 0) {
        await putAllFolders(localFolders, { userId: uid });
      }

      // Xác thực kiểm chứng sâu (Deep Checksum) sau khi ghi
      const readBackSets = await getAllSets(uid);
      const readBackFolders = await getAllFolders(uid);
      const readBackChecksum = computeSetsChecksum(readBackSets, readBackFolders);

      const isVerified =
        readBackChecksum.hash === sourceChecksum.hash &&
        readBackChecksum.setCount === sourceChecksum.setCount &&
        readBackChecksum.cardCount === sourceChecksum.cardCount &&
        readBackChecksum.srsCardCount === sourceChecksum.srsCardCount &&
        readBackChecksum.folderCount === sourceChecksum.folderCount &&
        readBackChecksum.referentialIntegrity === true;

      if (isVerified) {
        await setMetadata(`migration_status_${uid}`, 'completed');
        await setMetadata(`migration_stage_${uid}`, 'verified');
        await setMetadata(migrationKey, 1);
        if (uid === 'guest') {
          await setMetadata('last_migration_version', 1);
          await setMetadata('migration_status', 'completed');
        }
        await setMetadata(`migration_checksum_${uid}`, sourceChecksum);
        const nextRev = Math.max(idbDataRev, lsDataRev, 1);
        await setMetadata(revKey, nextRev);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(nextRev));
            if (uid === 'guest') {
              localStorage.setItem('quizfast_data_rev', String(nextRev));
            }
          } catch (_) {}
        }
        activeSource = 'indexedDB';
      } else {
        console.warn('[storageAdapter] Checksum verification mismatch, retaining localStorage:', {
          sourceChecksum,
          readBackChecksum,
        });
        activeSource = 'localStorage';
      }
    } else {
      // Đã di cư trước đó -> Thực hiện Boot Reconciliation nếu có lệch revision (A6)
      if (idbDataRev > lsDataRev) {
        // IDB mới hơn -> đồng bộ IDB sang LS
        const idbSets = await getAllSets(uid);
        const idbFolders = await getAllFolders(uid);
        if (Array.isArray(idbSets) && idbSets.length > 0) {
          safeSaveLocalStorage(() => saveSets(idbSets, uid));
        }
        if (Array.isArray(idbFolders) && idbFolders.length > 0) {
          safeSaveLocalStorage(() => saveFolders(idbFolders, uid));
        }
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(idbDataRev));
            if (uid === 'guest') {
              localStorage.setItem('quizfast_data_rev', String(idbDataRev));
            }
          } catch (_) {}
        }
      } else if (lsDataRev > idbDataRev) {
        // LocalStorage mới hơn -> đồng bộ LS sang IDB
        const localSets = getSets(uid);
        const localFolders = getFolders(uid);
        if (localSets.length > 0) {
          await putAllSets(localSets, { clearFirst: true, userId: uid });
        }
        if (localFolders.length > 0) {
          await putAllFolders(localFolders, { clearFirst: true, userId: uid });
        }
        await setMetadata(revKey, lsDataRev);
      }
      activeSource = 'indexedDB';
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
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
}

/**
 * Lấy danh sách bộ từ bất đồng bộ (Ưu tiên IndexedDB, fallback LocalStorage)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getSetsAsync(userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      const idbSets = await getAllSets(uid);
      if (Array.isArray(idbSets) && idbSets.length > 0) {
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
 * @param {Array} sets
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function saveSetsAsync(sets, userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_sets_lock', async () => {
        await putAllSets(sets, { clearFirst: true, userId: uid });
        const revKey = uid ? `data_rev_${uid}` : 'data_rev';
        const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
        const prevRev = (await getMetadata(revKey)) || 0;
        const nextRev = prevRev + 1;
        await setMetadata(revKey, nextRev);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(nextRev));
            localStorage.setItem('quizfast_data_rev', String(nextRev));
          } catch (_) {}
        }
      });
      broadcastStorageEvent('SETS_SAVED', { count: sets.length, userId: uid });
    } catch (err) {
      console.warn('[storageAdapter] saveSetsAsync IDB write error:', err);
    }
  } else {
    if (typeof localStorage !== 'undefined') {
      try {
        const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
        const curRev = parseInt(localStorage.getItem(lsRevKey) || localStorage.getItem('quizfast_data_rev') || '0', 10) || 0;
        localStorage.setItem(lsRevKey, String(curRev + 1));
        localStorage.setItem('quizfast_data_rev', String(curRev + 1));
      } catch (_) {}
    }
  }
  return safeSaveLocalStorage(() => saveSets(sets, uid));
}

/**
 * Lên lịch lưu bộ từ có debounce bất đồng bộ
 * @param {Array} sets
 * @param {number} [delayMs=500]
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function scheduleSaveSetsAsync(sets, delayMs = 500, userId = null) {
  const uid = getEffectiveUserId(userId);
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
  }
  scheduleSaveSets(sets, delayMs, uid); // Cập nhật debounce LocalStorage backup

  if (activeSource === 'indexedDB') {
    pendingSaveTimer = setTimeout(async () => {
      try {
        await withStorageLock('quizfast_sets_lock', async () => {
          await putAllSets(sets, { clearFirst: true, userId: uid });
          const revKey = uid ? `data_rev_${uid}` : 'data_rev';
          const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
          const prevRev = (await getMetadata(revKey)) || 0;
          const nextRev = prevRev + 1;
          await setMetadata(revKey, nextRev);
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(lsRevKey, String(nextRev));
              localStorage.setItem('quizfast_data_rev', String(nextRev));
            } catch (_) {}
          }
        });
        broadcastStorageEvent('SETS_SAVED', { count: sets.length, userId: uid });
      } catch (err) {
        console.warn('[storageAdapter] scheduleSaveSetsAsync IDB write error:', err);
      }
    }, delayMs);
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
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = (s.cards || []).map((c) =>
      c.id === cardId ? { ...c, srs: srsData } : c
    );
    return { ...s, cards: updatedCards };
  });

  // A5: Strict SRS write trên IndexedDB - await trực tiếp không debounce
  if (activeSource === 'indexedDB') {
    const targetSet = updatedSets.find((s) => s.id === setId);
    if (targetSet) {
      try {
        let putSuccess = false;
        await withStorageLock('quizfast_set_update_lock', async () => {
          putSuccess = await putSetWithRev(targetSet, uid);
          if (putSuccess) {
            const revKey = uid ? `data_rev_${uid}` : 'data_rev';
            const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
            const prevRev = (await getMetadata(revKey)) || 0;
            const nextRev = prevRev + 1;
            await setMetadata(revKey, nextRev);
            if (typeof localStorage !== 'undefined') {
              try {
                localStorage.setItem(lsRevKey, String(nextRev));
                localStorage.setItem('quizfast_data_rev', String(nextRev));
              } catch (_) {}
            }
          }
        });

        if (putSuccess) {
          broadcastStorageEvent('SET_UPDATED', { setId, cardId, rev: targetSet._rev, userId: uid });
          // Backup LocalStorage debounce với QuotaExceeded guard
          safeSaveLocalStorage(() => scheduleSaveSets(updatedSets, 500, uid));
        } else {
          // N1: Revision conflict - không bump data_rev, không broadcast, đọc lại set tươi từ IDB
          console.warn(`[storageAdapter] updateCardSRSAsync rev conflict on ${setId}, reloading fresh set from IDB`);
          const freshSet = await getSetById(setId);
          if (freshSet) {
            return sets.map((s) => (s.id === setId ? freshSet : s));
          }
        }
      } catch (err) {
        console.warn('[storageAdapter] updateCardSRSAsync putSet error:', err);
      }
    }
  } else {
    // Backup LocalStorage debounce với QuotaExceeded guard
    safeSaveLocalStorage(() => scheduleSaveSets(updatedSets, 500, uid));
  }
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

  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_sets_lock', async () => {
        await atomicDeleteSet(setId);
        const revKey = uid ? `data_rev_${uid}` : 'data_rev';
        const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
        const prevRev = (await getMetadata(revKey)) || 0;
        const nextRev = prevRev + 1;
        await setMetadata(revKey, nextRev);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(nextRev));
            localStorage.setItem('quizfast_data_rev', String(nextRev));
          } catch (_) {}
        }
      });
      broadcastStorageEvent('SET_DELETED', { setId, userId: uid });
    } catch (err) {
      console.warn('[storageAdapter] deleteSetAsync IDB error:', err);
    }
  }

  // Dual-write LocalStorage: xóa set và gỡ khỏi folders
  safeSaveLocalStorage(() => {
    const sets = getSets(uid).filter((s) => s.id !== setId);
    saveSets(sets, uid);

    const folders = getFolders(uid).map((f) => {
      if (Array.isArray(f.setIds) && f.setIds.includes(setId)) {
        return { ...f, setIds: f.setIds.filter((id) => id !== setId) };
      }
      return f;
    });
    saveFolders(folders, uid);
  });

  return true;
}

/**
 * Lấy danh sách thư mục bất đồng bộ
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getFoldersAsync(userId = null) {
  const uid = getEffectiveUserId(userId);
  if (activeSource === 'indexedDB') {
    try {
      const idbFolders = await getAllFolders(uid);
      if (Array.isArray(idbFolders) && idbFolders.length > 0) {
        return idbFolders;
      }
    } catch (err) {
      console.warn('[storageAdapter] getFoldersAsync error:', err);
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
  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_folders_lock', async () => {
        await putAllFolders(folders, { clearFirst: true, userId: uid });
        const revKey = uid ? `data_rev_${uid}` : 'data_rev';
        const lsRevKey = uid ? `quizfast_data_rev_${uid}` : 'quizfast_data_rev';
        const prevRev = (await getMetadata(revKey)) || 0;
        const nextRev = prevRev + 1;
        await setMetadata(revKey, nextRev);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(lsRevKey, String(nextRev));
            localStorage.setItem('quizfast_data_rev', String(nextRev));
          } catch (_) {}
        }
      });
      broadcastStorageEvent('FOLDERS_SAVED', { count: folders.length, userId: uid });
    } catch (err) {
      console.warn('[storageAdapter] saveFoldersAsync error:', err);
    }
  }
  return safeSaveLocalStorage(() => saveFolders(folders, uid));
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
