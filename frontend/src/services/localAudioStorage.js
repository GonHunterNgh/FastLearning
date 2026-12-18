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
export const MAX_LOCAL_AUDIO_ITEMS = 600;
export const MAX_LOCAL_AUDIO_BYTES = 50 * 1024 * 1024; // ~50MB byte budget
export const AUDIO_CACHE_VERSION_KEY = 'quizfast_audio_cache_version_v2';
const TX_TIMEOUT_MS = 2500;
const LRU_TOUCH_DEBOUNCE_MS = 500;

let dbPromise = null;
let cacheVersionChecked = false;
let versionCheckPromise = null;
const pendingLruTouches = new Set();
let lruTouchTimer = null;

function isQuotaExceededError(err) {
  if (!err) return false;
  if (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014) return true;
  return /quota/i.test(String(err.message || ''));
}

function isInvalidStateError(err) {
  return Boolean(err && (err.name === 'InvalidStateError' || /closing|closed/i.test(String(err.message || ''))));
}

/**
 * Đặt lại trạng thái singleton (dùng cho unit test)
 */
export function resetLocalAudioDbState() {
  dbPromise = null;
  cacheVersionChecked = false;
  versionCheckPromise = null;
  pendingLruTouches.clear();
  if (lruTouchTimer) {
    clearTimeout(lruTouchTimer);
    lruTouchTimer = null;
  }
}

function clearLocalAudioCacheWithDb(db) {
  if (!db) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(false), TX_TIMEOUT_MS);
    timer?.unref?.();
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      tx.oncomplete = () => done(true);
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
      req.onerror = () => done(false);
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done(false);
    }
  });
}

function openRawLocalAudioDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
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
      timer?.unref?.();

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

        request.onsuccess = () => {
          const db = request.result;
          if (db) {
            const resetHandle = () => {
              dbPromise = null;
            };
            db.onclose = resetHandle;
            db.onversionchange = () => {
              try {
                if (typeof db.close === 'function') db.close();
              } catch (_) {}
              dbPromise = null;
            };
          }
          settle(db);
        };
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
 * Đảm bảo cache audio IndexedDB được nâng cấp/purge sạch sẽ các entry cũ bị nhiễm trước commit a878067
 */
export async function ensureAudioCacheVersion(existingDb = null) {
  if (cacheVersionChecked || typeof localStorage === 'undefined') return;
  if (versionCheckPromise) return versionCheckPromise;

  versionCheckPromise = (async () => {
    try {
      const version = localStorage.getItem(AUDIO_CACHE_VERSION_KEY);
      if (!version) {
        const db = existingDb || (await openRawLocalAudioDb());
        if (db) {
          await clearLocalAudioCacheWithDb(db);
        }
        localStorage.setItem(AUDIO_CACHE_VERSION_KEY, '2');
      }
      cacheVersionChecked = true;
    } catch (_) {
      cacheVersionChecked = true;
    } finally {
      versionCheckPromise = null;
    }
  })();

  return versionCheckPromise;
}

/**
 * Khởi tạo hoặc lấy kết nối IndexedDB (Singleton), chờ kiểm tra phiên bản cache trước khi trả về
 */
export async function openLocalAudioDb() {
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  const db = await openRawLocalAudioDb();
  if (!db) return null;
  await ensureAudioCacheVersion(db);
  return db;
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
    const timer = setTimeout(() => done(false), TX_TIMEOUT_MS);
    timer?.unref?.();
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
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done(false);
    }
  });
}

function flushPendingLruTouches() {
  lruTouchTimer = null;
  if (pendingLruTouches.size === 0) return;
  const keys = Array.from(pendingLruTouches);
  pendingLruTouches.clear();

  openRawLocalAudioDb()
    .then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const now = Date.now();
        for (const k of keys) {
          const getReq = store.get(k);
          getReq.onsuccess = () => {
            const rec = getReq.result;
            if (rec) {
              rec.lastAccessedAt = now;
              try {
                store.put(rec);
              } catch (_) {}
            }
          };
        }
      } catch (err) {
        if (isInvalidStateError(err)) dbPromise = null;
      }
    })
    .catch(() => {});
}

function scheduleTouchLastAccessed(key) {
  if (!key) return;
  pendingLruTouches.add(key);
  if (!lruTouchTimer) {
    lruTouchTimer = setTimeout(flushPendingLruTouches, LRU_TOUCH_DEBOUNCE_MS);
    lruTouchTimer?.unref?.();
  }
}

/**
 * Lấy audio blob từ IndexedDB theo cache key (sử dụng readonly tx, cập nhật LRU debounced bất đồng bộ)
 * @param {string} key - Ví dụ: "kokoro:bf_emma:abandon"
 * @returns {Promise<Blob|null>}
 */
export async function getLocalAudio(key) {
  if (!key) return null;
  const db = await openLocalAudioDb();
  if (!db) return null;

  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(null), TX_TIMEOUT_MS);
    timer?.unref?.();

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(key);

      getReq.onsuccess = () => {
        const record = getReq.result;
        if (!record || !record.audioBlob) {
          done(null);
          return;
        }
        scheduleTouchLastAccessed(key);
        done(record.audioBlob);
      };

      getReq.onerror = () => done(null);
      tx.onerror = () => done(null);
      tx.onabort = () => done(null);
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done(null);
    }
  });
}

function writeAudioRecord(db, record) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => done({ ok: false, quotaExceeded: false }), TX_TIMEOUT_MS);
    timer?.unref?.();

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(record);

      tx.oncomplete = () => done({ ok: true, quotaExceeded: false });
      tx.onerror = () => done({
        ok: false,
        quotaExceeded: isQuotaExceededError(tx.error || putReq.error),
      });
      tx.onabort = () => done({
        ok: false,
        quotaExceeded: isQuotaExceededError(tx.error || putReq.error),
      });
      putReq.onerror = () => {
        if (isQuotaExceededError(putReq.error)) {
          done({ ok: false, quotaExceeded: true });
        }
      };
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done({ ok: false, quotaExceeded: isQuotaExceededError(err) });
    }
  });
}

/**
 * Lưu audio blob vào IndexedDB và kích hoạt dọn dẹp LRU (theo số lượng & dung lượng byte) nếu vượt ngưỡng.
 * Tự động evict và thử lại 1 lần khi gặp QuotaExceededError.
 * @param {string} key
 * @param {string} voice
 * @param {string} text
 * @param {Blob} audioBlob
 */
export async function saveLocalAudio(key, voice, text, audioBlob) {
  if (!key || !audioBlob) return false;
  let db = await openLocalAudioDb();
  if (!db) return false;

  const now = Date.now();
  const record = {
    key,
    voice: voice || 'default',
    text: text || '',
    audioBlob,
    size: audioBlob.size || 0,
    createdAt: now,
    lastAccessedAt: now,
  };

  let res = await writeAudioRecord(db, record);
  if (res.ok) {
    evictLruIfNeeded().catch(() => {});
    return true;
  }

  if (res.quotaExceeded) {
    await evictLruIfNeeded(
      Math.floor(MAX_LOCAL_AUDIO_ITEMS / 2),
      Math.floor(MAX_LOCAL_AUDIO_BYTES / 2),
      { forceEvictFraction: 0.3 }
    ).catch(() => 0);

    db = await openLocalAudioDb();
    if (!db) return false;
    res = await writeAudioRecord(db, record);
    return res.ok;
  }

  return false;
}

/**
 * Thuật toán dọn dẹp LRU thông minh: Khống chế đồng thời số bản ghi (<= 600) và tổng dung lượng (~50MB)
 */
export async function evictLruIfNeeded(
  maxItems = MAX_LOCAL_AUDIO_ITEMS,
  maxBytes = MAX_LOCAL_AUDIO_BYTES,
  options = {}
) {
  const db = await openLocalAudioDb();
  if (!db) return 0;

  const forceEvictFraction = typeof options.forceEvictFraction === 'number' ? options.forceEvictFraction : 0;

  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(0), TX_TIMEOUT_MS);
    timer?.unref?.();

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('lastAccessedAt');
      const cursorReq = index.openCursor(); // Sắp xếp từ cũ nhất đến mới nhất

      const entries = [];
      let totalBytes = 0;
      let deletedCount = 0;

      tx.oncomplete = () => done(deletedCount);
      tx.onerror = () => done(deletedCount);
      tx.onabort = () => done(deletedCount);

      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          const val = cursor.value || {};
          const entrySize = typeof val.size === 'number' && Number.isFinite(val.size)
            ? val.size
            : (val.audioBlob?.size || 0);
          entries.push({ key: cursor.primaryKey ?? val.key, size: entrySize });
          totalBytes += entrySize;
          cursor.continue();
          return;
        }

        let remainingItems = entries.length;
        let remainingBytes = totalBytes;
        const minForcedDeletes = forceEvictFraction > 0 && entries.length > 0
          ? Math.max(1, Math.ceil(entries.length * forceEvictFraction))
          : 0;

        for (let i = 0; i < entries.length; i++) {
          const overItems = remainingItems > maxItems;
          const overBytes = remainingBytes > maxBytes;
          const needsForce = deletedCount < minForcedDeletes;
          if (!overItems && !overBytes && !needsForce) break;

          store.delete(entries[i].key);
          remainingItems--;
          remainingBytes = Math.max(0, remainingBytes - entries[i].size);
          deletedCount++;
        }

        if (deletedCount === 0) {
          done(0);
        }
      };

      cursorReq.onerror = () => done(0);
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done(0);
    }
  });
}

/**
 * Xoá sạch toàn bộ audio trong local storage
 */
export async function clearLocalAudioCache() {
  const db = await openLocalAudioDb();
  if (!db) return false;
  return clearLocalAudioCacheWithDb(db);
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
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done({ count: 0, estimatedBytes: 0, isPersisted }), TX_TIMEOUT_MS);
    timer?.unref?.();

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
          done({ count, estimatedBytes: totalBytes, isPersisted });
        }
      };

      cursorReq.onerror = () => done({ count: 0, estimatedBytes: 0, isPersisted });
      tx.onerror = () => done({ count: 0, estimatedBytes: 0, isPersisted });
      tx.onabort = () => done({ count: 0, estimatedBytes: 0, isPersisted });
    } catch (err) {
      if (isInvalidStateError(err)) dbPromise = null;
      done({ count: 0, estimatedBytes: 0, isPersisted });
    }
  });
}
