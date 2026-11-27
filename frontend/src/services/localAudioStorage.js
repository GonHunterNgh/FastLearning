/**
 * localAudioStorage.js
 * 
 * Tầng lưu trữ âm thanh ngoại tuyến (Offline TTS Cache) dùng IndexedDB:
 * 1. Lưu trữ vĩnh viễn audio blob sinh ra từ Kokoro AI trên máy của học viên.
 * 2. Hỗ trợ xin cấp quyền Persistent Storage (navigator.storage.persist()) để dữ liệu không bị trình duyệt xoá.
 * 3. Cơ chế tự động dọn dẹp thông minh (Smart LRU Eviction): Khống chế tối đa MAX_ITEMS (mặc định 300 từ)
 *    để bộ nhớ trình duyệt luôn nhẹ (~8MB), không bao giờ phình to.
 */

const DB_NAME = 'quizfast_local_tts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'audio_cache';
export const MAX_LOCAL_AUDIO_ITEMS = 3000;
export const AUDIO_CACHE_VERSION_KEY = 'quizfast_audio_cache_version_v2';

let dbPromise = null;
let cacheVersionChecked = false;

/**
 * Đảm bảo cache audio IndexedDB được nâng cấp/purge sạch sẽ các entry cũ bị nhiễm trước commit a878067
 */
export async function ensureAudioCacheVersion() {
  if (cacheVersionChecked || typeof localStorage === 'undefined') return;
  cacheVersionChecked = true;
  try {
    const version = localStorage.getItem(AUDIO_CACHE_VERSION_KEY);
    if (!version) {
      await clearLocalAudioCache();
      localStorage.setItem(AUDIO_CACHE_VERSION_KEY, '2');
    }
  } catch (_) {}
}

/**
 * Khởi tạo hoặc lấy kết nối IndexedDB (Singleton)
 */
export function openLocalAudioDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  ensureAudioCacheVersion().catch(() => {});
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      let settled = false;
      const settle = (db) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!db) dbPromise = null;
        resolve(db);
      };
      const timer = setTimeout(() => {
        console.warn('IndexedDB open timeout — falling back gracefully');
        settle(null);
      }, 2000);

      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
            store.createIndex('voice', 'voice', { unique: false });
          }
        };

        request.onsuccess = () => settle(request.result);
        request.onerror = () => {
          console.warn('Không thể mở IndexedDB local audio cache:', request.error);
          settle(null);
        };
        request.onblocked = () => {
          console.warn('IndexedDB open blocked');
          settle(null);
        };
      } catch (err) {
        console.warn('IndexedDB open threw:', err);
        settle(null);
      }
    });
  }
  return dbPromise;
}

/**
 * Xin quyền dữ liệu trường tồn (Persistent Storage)
 */
export async function requestPersistentStorage() {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      const isPersisted = await navigator.storage.persist();
      return isPersisted;
    } catch (e) {
      console.warn('Lỗi khi xin quyền persistent storage:', e);
      return false;
    }
  }
  return false;
}

/**
 * Kiểm tra nhanh xem key đã có trong IndexedDB chưa mà KHÔNG mở transaction readwrite
 * @param {string} key - Ví dụ: "kokoro:bf_emma:abandon"
 * @returns {Promise<boolean>}
 */
export async function hasLocalAudio(key) {
  if (!key) return false;
  const db = await openLocalAudioDb();
  if (!db) return false;

  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(false), 2000);
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.count ? store.count(key) : store.getKey(key);

      req.onsuccess = () => {
        if (typeof req.result === 'number') {
          done(req.result > 0);
        } else {
          done(req.result !== undefined);
        }
      };

      req.onerror = () => done(false);
    } catch (_) {
      done(false);
    }
  });
}

/**
 * Lấy audio blob từ IndexedDB theo cache key
 * @param {string} key - Ví dụ: "kokoro:bf_emma:abandon"
 * @returns {Promise<Blob|null>}
 */
export async function getLocalAudio(key) {
  if (!key) return null;
  const db = await openLocalAudioDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(key);

      getReq.onsuccess = () => {
        const record = getReq.result;
        if (!record || !record.audioBlob) {
          resolve(null);
          return;
        }

        // Cập nhật lastAccessedAt phục vụ LRU
        record.lastAccessedAt = Date.now();
        store.put(record);
        resolve(record.audioBlob);
      };

      getReq.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

/**
 * Lưu audio blob vào IndexedDB và kích hoạt dọn dẹp LRU nếu vượt ngưỡng
 * @param {string} key
 * @param {string} voice
 * @param {string} text
 * @param {Blob} audioBlob
 */
export async function saveLocalAudio(key, voice, text, audioBlob) {
  if (!key || !audioBlob) return false;
  const db = await openLocalAudioDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const record = {
        key,
        voice: voice || 'default',
        text: text || '',
        audioBlob,
        size: audioBlob.size || 0,
        createdAt: Date.now(),
        lastAccessedAt: Date.now(),
      };

      store.put(record);

      tx.oncomplete = () => {
        // Tự động kiểm tra và dọn dẹp LRU bất đồng bộ
        evictLruIfNeeded().catch(() => {});
        resolve(true);
      };

      tx.onerror = () => resolve(false);
    } catch (_) {
      resolve(false);
    }
  });
}

/**
 * Thuật toán dọn dẹp LRU thông minh: Giữ tối đa MAX_LOCAL_AUDIO_ITEMS bản ghi mới nhất
 */
export async function evictLruIfNeeded(maxItems = MAX_LOCAL_AUDIO_ITEMS) {
  const db = await openLocalAudioDb();
  if (!db) return 0;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();

      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total <= maxItems) {
          resolve(0);
          return;
        }

        const itemsToDelete = total - maxItems;
        let deletedCount = 0;

        const index = store.index('lastAccessedAt');
        const cursorReq = index.openCursor(); // Sắp xếp từ cũ nhất đến mới nhất

        cursorReq.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor && deletedCount < itemsToDelete) {
            cursor.delete();
            deletedCount++;
            cursor.continue();
          } else {
            resolve(deletedCount);
          }
        };

        cursorReq.onerror = () => resolve(deletedCount);
      };

      countReq.onerror = () => resolve(0);
    } catch (_) {
      resolve(0);
    }
  });
}

/**
 * Xoá sạch toàn bộ audio trong local storage
 */
export async function clearLocalAudioCache() {
  const db = await openLocalAudioDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    } catch (_) {
      resolve(false);
    }
  });
}

/**
 * Lấy thống kê số lượng và dung lượng đã lưu
 */
export async function getLocalAudioStats() {
  const db = await openLocalAudioDb();
  if (!db) {
    return { count: 0, estimatedBytes: 0, isPersisted: false };
  }

  let isPersisted = false;
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persisted) {
    try {
      isPersisted = await navigator.storage.persisted();
    } catch (_) {}
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const cursorReq = store.openCursor();
      let count = 0;
      let totalBytes = 0;

      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          count++;
          totalBytes += cursor.value.size || 0;
          cursor.continue();
        } else {
          resolve({ count, estimatedBytes: totalBytes, isPersisted });
        }
      };

      cursorReq.onerror = () => resolve({ count: 0, estimatedBytes: 0, isPersisted });
    } catch (_) {
      resolve({ count: 0, estimatedBytes: 0, isPersisted });
    }
  });
}
