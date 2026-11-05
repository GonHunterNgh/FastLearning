/**
 * storageAdapter.js
 * 
 * Tầng chuyển đổi lưu trữ (Storage Adapter) cho QuizFast.
 * Cung cấp giao diện bất đồng bộ (Promise-based Async Interface) kết nối IndexedDB (Phase 2),
 * đồng thời duy trì Dual-Write an toàn với LocalStorage và giữ cầu nối đồng bộ tương thích ngược.
 * 
 * Kiến trúc & Tuân thủ:
 * - C1 (Muse AI): app_settings giữ trong LocalStorage (đồng bộ) để tương thích constructor.
 * - C2 (Muse AI): Web Locks API serialize ghi + BroadcastChannel thông báo đa tab.
 * - G1 & G2: Checksum migration và Dual-write (không xóa LocalStorage, giữ làm bản backup).
 * - C4: Fallback trong suốt về LocalStorage khi chạy Safari Private Mode hoặc QuotaExceeded.
 */

import {
  getSets,
  saveSets,
  scheduleSaveSets,
  getFolders,
  saveFolders,
  getActiveSetId,
  setActiveSetId,
  getAppSettings,
  saveAppSettings,
  updateCardSRS,
} from './storage.js';

import {
  openDatabase,
  getAllSets,
  getSetById,
  putSet,
  putAllSets,
  deleteSet,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  withStorageLock,
  broadcastStorageEvent,
  isIndexedDBAvailable,
} from './indexedDbStore.js';

let isInitialized = false;
let activeSource = 'localStorage';
let pendingSaveTimer = null;

/**
 * Khởi tạo Storage Adapter (Phase 2: IndexedDB backend với Dual-Write & Checksum Migration)
 * @returns {Promise<{ isReady: boolean, source: string }>}
 */
export async function initStorageAdapter() {
  if (isInitialized) {
    return { isReady: true, source: activeSource };
  }

  // Kiểm tra khả năng hỗ trợ IndexedDB
  if (!isIndexedDBAvailable()) {
    isInitialized = true;
    activeSource = 'localStorage';
    return { isReady: true, source: activeSource };
  }

  try {
    const db = await openDatabase();
    if (!db) {
      isInitialized = true;
      activeSource = 'localStorage';
      return { isReady: true, source: activeSource };
    }

    // Kiểm tra trạng thái di cư (Migration G1 & Checksum)
    const migrationMeta = await getMetadata('migration_status');
    const isMigrationDone = migrationMeta && (migrationMeta === 'completed' || migrationMeta.value === 'completed');

    if (!isMigrationDone) {
      const localSets = getSets();
      const localFolders = getFolders();

      const checksum = {
        setCount: localSets.length,
        cardCount: localSets.reduce((sum, s) => sum + (s.cards?.length || 0), 0),
        migratedAt: new Date().toISOString(),
      };

      if (localSets.length > 0) {
        await putAllSets(localSets, { clearFirst: true });
      }
      if (localFolders.length > 0) {
        await putAllFolders(localFolders);
      }

      // Xác thực kiểm chứng sau khi ghi
      const readBackSets = await getAllSets();
      if (readBackSets.length === localSets.length) {
        await setMetadata('migration_status', 'completed');
        await setMetadata('migration_checksum', checksum);
      }
    }

    activeSource = 'indexedDB';
    isInitialized = true;
    return { isReady: true, source: 'indexedDB' };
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
 * Đặt lại trạng thái adapter (dùng cho unit test)
 */
export function resetAdapterState() {
  isInitialized = false;
  activeSource = 'localStorage';
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
}

/**
 * Lấy danh sách bộ từ bất đồng bộ (Ưu tiên IndexedDB, fallback LocalStorage)
 * @returns {Promise<Array>}
 */
export async function getSetsAsync() {
  if (activeSource === 'indexedDB') {
    try {
      const idbSets = await getAllSets();
      if (Array.isArray(idbSets) && idbSets.length > 0) {
        return idbSets;
      }
    } catch (err) {
      console.warn('[storageAdapter] getSetsAsync error, fallback to LS:', err);
    }
  }
  return getSets();
}

/**
 * Lưu danh sách bộ từ bất đồng bộ (G2: Dual-Write ghi cả IndexedDB lẫn LocalStorage)
 * @param {Array} sets
 * @returns {Promise<boolean>}
 */
export async function saveSetsAsync(sets) {
  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_sets_lock', async () => {
        await putAllSets(sets, { clearFirst: true });
      });
      broadcastStorageEvent('SETS_SAVED', { count: sets.length });
    } catch (err) {
      console.warn('[storageAdapter] saveSetsAsync IDB write error:', err);
    }
  }
  return saveSets(sets);
}

/**
 * Lên lịch lưu bộ từ có debounce bất đồng bộ
 * @param {Array} sets
 * @param {number} [delayMs=500]
 * @returns {Promise<boolean>}
 */
export async function scheduleSaveSetsAsync(sets, delayMs = 500) {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
  }
  scheduleSaveSets(sets, delayMs); // Cập nhật debounce LocalStorage backup

  if (activeSource === 'indexedDB') {
    pendingSaveTimer = setTimeout(async () => {
      try {
        await withStorageLock('quizfast_sets_lock', async () => {
          await putAllSets(sets, { clearFirst: true });
        });
        broadcastStorageEvent('SETS_SAVED', { count: sets.length });
      } catch (err) {
        console.warn('[storageAdapter] scheduleSaveSetsAsync IDB write error:', err);
      }
    }, delayMs);
  }
  return true;
}

/**
 * Cập nhật SRS của thẻ bất đồng bộ với cơ chế per-set write siêu nhanh
 * @param {Array} sets
 * @param {string} setId
 * @param {string} cardId
 * @param {Object} srsData
 * @returns {Promise<Array>}
 */
export async function updateCardSRSAsync(sets, setId, cardId, srsData) {
  const updatedSets = sets.map((s) => {
    if (s.id !== setId) return s;
    const updatedCards = (s.cards || []).map((c) =>
      c.id === cardId ? { ...c, srs: srsData } : c
    );
    return { ...s, cards: updatedCards };
  });

  // O(1) per-set write: Chỉ ghi đúng 1 set bị thay đổi vào IndexedDB
  if (activeSource === 'indexedDB') {
    const targetSet = updatedSets.find((s) => s.id === setId);
    if (targetSet) {
      try {
        await withStorageLock('quizfast_set_update_lock', async () => {
          await putSet(targetSet);
        });
        broadcastStorageEvent('SET_UPDATED', { setId, cardId });
      } catch (err) {
        console.warn('[storageAdapter] updateCardSRSAsync putSet error:', err);
      }
    }
  }

  // Backup LocalStorage debounce
  scheduleSaveSets(updatedSets);
  return updatedSets;
}

/**
 * Lấy danh sách thư mục bất đồng bộ
 * @param {Array} [sets]
 * @returns {Promise<Array>}
 */
export async function getFoldersAsync(sets) {
  if (activeSource === 'indexedDB') {
    try {
      const idbFolders = await getAllFolders();
      if (Array.isArray(idbFolders) && idbFolders.length > 0) {
        return idbFolders;
      }
    } catch (err) {
      console.warn('[storageAdapter] getFoldersAsync error:', err);
    }
  }
  return getFolders();
}

/**
 * Lưu danh sách thư mục bất đồng bộ
 * @param {Array} folders
 * @returns {Promise<boolean>}
 */
export async function saveFoldersAsync(folders) {
  if (activeSource === 'indexedDB') {
    try {
      await withStorageLock('quizfast_folders_lock', async () => {
        await putAllFolders(folders);
      });
      broadcastStorageEvent('FOLDERS_SAVED', { count: folders.length });
    } catch (err) {
      console.warn('[storageAdapter] saveFoldersAsync error:', err);
    }
  }
  return saveFolders(folders);
}

/**
 * Lấy ID bộ từ đang học bất đồng bộ
 * @param {Array} [sets]
 * @returns {Promise<string>}
 */
export async function getActiveSetIdAsync(sets) {
  if (activeSource === 'indexedDB') {
    try {
      const meta = await getMetadata('active_set_id');
      const val = meta && typeof meta === 'object' ? meta.value : meta;
      if (val && typeof val === 'string') {
        return val;
      }
    } catch (_) {}
  }
  return getActiveSetId(sets);
}

/**
 * Lưu ID bộ từ đang học bất đồng bộ
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function setActiveSetIdAsync(id) {
  if (activeSource === 'indexedDB') {
    try {
      await setMetadata('active_set_id', id);
    } catch (_) {}
  }
  return setActiveSetId(id);
}

/**
 * C1 (Muse AI): Lấy cấu hình ứng dụng bất đồng bộ (Lưu trữ đồng bộ trong LocalStorage)
 * @returns {Promise<Object>}
 */
export async function getAppSettingsAsync() {
  return getAppSettings();
}

/**
 * C1 (Muse AI): Lưu cấu hình ứng dụng bất đồng bộ (Lưu trữ đồng bộ trong LocalStorage)
 * @param {Object} settings
 * @returns {Promise<boolean>}
 */
export async function saveAppSettingsAsync(settings) {
  return saveAppSettings(settings);
}

// Cầu nối đồng bộ tương thích ngược (Synchronous Backwards-Compatible Helpers)
export const getSetsSync = getSets;
export const saveSetsSync = saveSets;
export const getFoldersSync = getFolders;
export const saveFoldersSync = saveFolders;
export { scheduleSaveSets, updateCardSRS };

const storageAdapter = {
  initStorageAdapter,
  getActiveStorageSource,
  resetAdapterState,
  getSetsAsync,
  saveSetsAsync,
  scheduleSaveSetsAsync,
  updateCardSRSAsync,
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
  updateCardSRS,
};

export default storageAdapter;
