/**
 * indexedDbStore.js
 * 
 * Tầng lưu trữ IndexedDB độc lập (per-set store) cho QuizFast (Phase 2).
 * 
 * Kiến trúc & Tiêu chuẩn tuân thủ:
 * - C1 (Muse AI): KHÔNG lưu app_settings trong IndexedDB để giữ đồng bộ tuyệt đối với các constructor (như kokoroClient, audioEngine).
 * - C2 (Muse AI): Web Locks API (navigator.locks.request) để serialize concurrent writes + BroadcastChannel thông báo đa tab.
 * - C3: Lưu trực tiếp Structured Clone của từng set/folder, không stringify/parse JSON trên Main Thread.
 * - C4: Bọc try/catch an toàn toàn diện cho Safari Private Browsing / QuotaExceeded, không bao giờ văng unhandled rejection.
 */

export const DB_NAME = 'quizfast_user_data_v2';
export const DB_VERSION = 1;
export const SETS_STORE = 'sets';
export const FOLDERS_STORE = 'folders';
export const METADATA_STORE = 'metadata';
export const BROADCAST_CHANNEL_NAME = 'quizfast_storage_sync';

let dbPromise = null;
let isIdbAvailable = true;
let syncChannel = null;

/**
 * Kiểm tra môi trường có hỗ trợ IndexedDB hay không
 * @returns {boolean}
 */
export function isIndexedDBSupported() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

/**
 * Kiểm tra IndexedDB có khả dụng và chưa bị vô hiệu hóa bởi Safari Private/SecurityError hay không
 * @returns {boolean}
 */
export function isIndexedDBAvailable() {
  return isIndexedDBSupported() && isIdbAvailable;
}

/**
 * Đặt lại trạng thái bộ nhớ đệm (dùng cho unit test hoặc reset)
 */
export function resetDatabaseState() {
  dbPromise = null;
  isIdbAvailable = true;
  if (syncChannel) {
    try {
      syncChannel.close();
    } catch (_) {}
    syncChannel = null;
  }
}

/**
 * Đóng kết nối IndexedDB hiện tại
 * @returns {Promise<void>}
 */
export async function closeDatabase() {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      if (db && typeof db.close === 'function') {
        db.close();
      }
    } catch (_) {}
  }
  dbPromise = null;
}

/**
 * Mở kết nối IndexedDB (Singleton Promise)
 * Tự động tạo 3 object stores: 'sets' (keyPath: 'id'), 'folders' (keyPath: 'id'), 'metadata' (keyPath: 'key').
 * @returns {Promise<IDBDatabase|null>}
 */
export function openDatabase() {
  if (!isIndexedDBSupported()) {
    return Promise.resolve(null);
  }
  if (!isIdbAvailable) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        try {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(SETS_STORE)) {
            db.createObjectStore(SETS_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(FOLDERS_STORE)) {
            db.createObjectStore(FOLDERS_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(METADATA_STORE)) {
            db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
          }
        } catch (upgradeErr) {
          console.warn('[indexedDbStore] onupgradeneeded error:', upgradeErr);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          try {
            db.close();
          } catch (_) {}
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = (event) => {
        console.warn('[indexedDbStore] open error:', request.error || event);
        isIdbAvailable = false;
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        console.warn('[indexedDbStore] open blocked by another tab');
      };
    } catch (err) {
      // Bắt các ngoại lệ đồng bộ ném ra trong Safari Private Browsing hoặc quota
      console.warn('[indexedDbStore] openDatabase exception (Safari private fallback):', err);
      isIdbAvailable = false;
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

/**
 * Thực thi callback an toàn bên trong Web Lock nếu trình duyệt hỗ trợ
 * Nếu không hỗ trợ (Safari < 15.4 hoặc Node test), fallback gọi trực tiếp callback
 * @param {string} lockName
 * @param {Function} callback - (lock) => Promise<any>
 * @returns {Promise<any>}
 */
export async function withStorageLock(lockName, callback) {
  if (typeof callback !== 'function') {
    throw new TypeError('callback must be a function');
  }
  const name = lockName || 'quizfast_storage_lock';

  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    try {
      return await navigator.locks.request(name, async (lock) => {
        return await callback(lock);
      });
    } catch (err) {
      console.warn('[indexedDbStore] Web Lock error, running directly:', err);
      return await callback(null);
    }
  }

  return await callback(null);
}

/**
 * Lấy hoặc khởi tạo instance BroadcastChannel duy nhất
 * @returns {BroadcastChannel|null}
 */
export function getBroadcastChannel() {
  if (typeof BroadcastChannel !== 'undefined') {
    if (!syncChannel) {
      try {
        syncChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      } catch (err) {
        console.warn('[indexedDbStore] BroadcastChannel init error:', err);
        syncChannel = null;
      }
    }
    return syncChannel;
  }
  return null;
}

/**
 * Phát sự kiện lưu trữ đến các tab khác qua BroadcastChannel
 * @param {string} type - 'SET_UPDATED' | 'SET_DELETED' | 'SETS_SAVED' | 'FOLDERS_SAVED' | 'METADATA_SAVED'
 * @param {Object} [payload={}]
 * @returns {boolean}
 */
export function broadcastStorageEvent(type, payload = {}) {
  try {
    const channel = getBroadcastChannel();
    if (channel && typeof channel.postMessage === 'function') {
      channel.postMessage({
        type,
        payload,
        timestamp: Date.now(),
      });
      return true;
    }
  } catch (err) {
    console.warn('[indexedDbStore] broadcastStorageEvent error:', err);
  }
  return false;
}

/* ==========================================================================
   SETS STORE (per-set Structured Clone)
   ========================================================================== */

/**
 * Lấy tất cả bộ từ từ IndexedDB
 * @returns {Promise<Array>}
 */
export async function getAllSets() {
  try {
    const db = await openDatabase();
    if (!db) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readonly');
        const store = tx.objectStore(SETS_STORE);
        const req = store.getAll();

        req.onsuccess = () => {
          resolve(Array.isArray(req.result) ? req.result : []);
        };
        req.onerror = () => {
          console.warn('[indexedDbStore] getAllSets error:', req.error);
          resolve([]);
        };
      } catch (err) {
        console.warn('[indexedDbStore] getAllSets tx error:', err);
        resolve([]);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getAllSets error:', e);
    return [];
  }
}

/**
 * Lấy một bộ từ theo ID
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export async function getSetById(id) {
  if (!id) return null;
  try {
    const db = await openDatabase();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readonly');
        const store = tx.objectStore(SETS_STORE);
        const req = store.get(id);

        req.onsuccess = () => {
          resolve(req.result || null);
        };
        req.onerror = () => {
          console.warn('[indexedDbStore] getSetById error:', req.error);
          resolve(null);
        };
      } catch (err) {
        console.warn('[indexedDbStore] getSetById tx error:', err);
        resolve(null);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getSetById error:', e);
    return null;
  }
}

/**
 * Lưu hoặc cập nhật một bộ từ (Structured Clone)
 * @param {Object} set
 * @returns {Promise<boolean>}
 */
export async function putSet(set) {
  if (!set || typeof set !== 'object' || !set.id) {
    console.warn('[indexedDbStore] putSet invalid set:', set);
    return false;
  }
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);
        const req = store.put(set);

        let resolved = false;
        req.onsuccess = () => {
          if (typeof tx.oncomplete === 'undefined' && !resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] putSet tx error:', tx.error || req.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
        tx.onabort = () => {
          console.warn('[indexedDbStore] putSet tx aborted');
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] putSet exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] putSet error:', e);
    return false;
  }
}

/**
 * Lưu hàng loạt bộ từ vào IndexedDB
 * @param {Array<Object>} sets
 * @param {Object} [options]
 * @param {boolean} [options.clearFirst=false] - Có xóa sạch store sets trước khi ghi không
 * @returns {Promise<boolean>}
 */
export async function putAllSets(sets, { clearFirst = false } = {}) {
  if (!Array.isArray(sets)) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);

        if (clearFirst && typeof store.clear === 'function') {
          store.clear();
        }

        for (const set of sets) {
          if (set && set.id) {
            store.put(set);
          }
        }

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] putAllSets tx error:', tx.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
        tx.onabort = () => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
        if (sets.length === 0 && typeof tx.oncomplete === 'undefined') {
          resolve(true);
        }
      } catch (err) {
        console.warn('[indexedDbStore] putAllSets exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] putAllSets error:', e);
    return false;
  }
}

/**
 * Xóa một bộ từ theo ID
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function deleteSet(id) {
  if (!id) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);
        const req = store.delete(id);

        let resolved = false;
        req.onsuccess = () => {
          if (typeof tx.oncomplete === 'undefined' && !resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] deleteSet error:', tx.error || req.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] deleteSet exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] deleteSet error:', e);
    return false;
  }
}

/* ==========================================================================
   FOLDERS STORE
   ========================================================================== */

/**
 * Lấy tất cả thư mục từ IndexedDB
 * @returns {Promise<Array>}
 */
export async function getAllFolders() {
  try {
    const db = await openDatabase();
    if (!db) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FOLDERS_STORE, 'readonly');
        const store = tx.objectStore(FOLDERS_STORE);
        const req = store.getAll();

        req.onsuccess = () => {
          resolve(Array.isArray(req.result) ? req.result : []);
        };
        req.onerror = () => {
          console.warn('[indexedDbStore] getAllFolders error:', req.error);
          resolve([]);
        };
      } catch (err) {
        console.warn('[indexedDbStore] getAllFolders tx error:', err);
        resolve([]);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getAllFolders error:', e);
    return [];
  }
}

/**
 * Lưu danh sách thư mục vào IndexedDB
 * @param {Array<Object>} folders
 * @param {Object} [options]
 * @param {boolean} [options.clearFirst=false]
 * @returns {Promise<boolean>}
 */
export async function putAllFolders(folders, { clearFirst = false } = {}) {
  if (!Array.isArray(folders)) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FOLDERS_STORE, 'readwrite');
        const store = tx.objectStore(FOLDERS_STORE);

        if (clearFirst && typeof store.clear === 'function') {
          store.clear();
        }

        for (const folder of folders) {
          if (folder && folder.id) {
            store.put(folder);
          }
        }

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] putAllFolders tx error:', tx.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
        tx.onabort = () => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
        if (folders.length === 0 && typeof tx.oncomplete === 'undefined') {
          resolve(true);
        }
      } catch (err) {
        console.warn('[indexedDbStore] putAllFolders exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] putAllFolders error:', e);
    return false;
  }
}

/* ==========================================================================
   METADATA STORE
   ========================================================================== */

/**
 * Lấy giá trị metadata theo key
 * @param {string} key
 * @returns {Promise<any>} - Trả về value hoặc null nếu không tồn tại
 */
export async function getMetadata(key) {
  if (!key) return null;
  try {
    const db = await openDatabase();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(METADATA_STORE, 'readonly');
        const store = tx.objectStore(METADATA_STORE);
        const req = store.get(key);

        req.onsuccess = () => {
          if (req.result && typeof req.result === 'object' && 'value' in req.result) {
            resolve(req.result.value);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => {
          console.warn('[indexedDbStore] getMetadata error:', req.error);
          resolve(null);
        };
      } catch (err) {
        console.warn('[indexedDbStore] getMetadata tx error:', err);
        resolve(null);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getMetadata error:', e);
    return null;
  }
}

/**
 * Lưu hoặc cập nhật một cặp key/value trong metadata
 * @param {string} key
 * @param {any} value
 * @returns {Promise<boolean>}
 */
export async function setMetadata(key, value) {
  if (!key) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(METADATA_STORE, 'readwrite');
        const store = tx.objectStore(METADATA_STORE);
        const record = { key, value, updatedAt: Date.now() };
        const req = store.put(record);

        let resolved = false;
        req.onsuccess = () => {
          if (typeof tx.oncomplete === 'undefined' && !resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] setMetadata tx error:', tx.error || req.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] setMetadata exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] setMetadata error:', e);
    return false;
  }
}

/**
 * Xóa một mục metadata theo key
 * @param {string} key
 * @returns {Promise<boolean>}
 */
export async function deleteMetadata(key) {
  if (!key) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(METADATA_STORE, 'readwrite');
        const store = tx.objectStore(METADATA_STORE);
        const req = store.delete(key);

        let resolved = false;
        req.onsuccess = () => {
          if (typeof tx.oncomplete === 'undefined' && !resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] deleteMetadata tx error:', tx.error || req.error);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] deleteMetadata exception:', err);
        resolve(false);
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] deleteMetadata error:', e);
    return false;
  }
}

/**
 * Xóa sạch dữ liệu của một Object Store
 * @param {string} storeName
 * @returns {Promise<boolean>}
 */
export async function clearStore(storeName) {
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.clear();

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      } catch (e) {
        resolve(false);
      }
    });
  } catch (e) {
    return false;
  }
}

const indexedDbStore = {
  DB_NAME,
  DB_VERSION,
  SETS_STORE,
  FOLDERS_STORE,
  METADATA_STORE,
  BROADCAST_CHANNEL_NAME,
  openDatabase,
  closeDatabase,
  resetDatabaseState,
  isIndexedDBSupported,
  isIndexedDBAvailable,
  getAllSets,
  getSetById,
  putSet,
  putAllSets,
  deleteSet,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  deleteMetadata,
  clearStore,
  withStorageLock,
  broadcastStorageEvent,
  getBroadcastChannel,
};

export default indexedDbStore;
