/**
 * indexedDbStore.js
 * 
 * Tầng lưu trữ IndexedDB độc lập (per-set store) cho QuizFast (Phase 2).
 * 
 * Tuân thủ nghiêm ngặt 7 Ràng buộc Bắt buộc từ Muse AI (A1–A7):
 * - A1: app_settings và active_set_id giữ đồng bộ trên LocalStorage cho các sync readers.
 * - A2: Web Locks API (navigator.locks.request) + Soft-Lock Heartbeat fallback (Safari < 16)
 *       + BroadcastChannel invalidation ({ v: 1, type, setId, rev, originTabId })
 *       + Cross-tab Storage Event fallback (Safari < 15.4)
 *       + Sync Leader Election ('quizfast_sync_leader').
 * - A3: Write-Probe thực tế lúc boot phát hiện chuẩn xác 'idb' | 'localstorage' | 'memory'
 *       + Runtime QuotaExceeded degradation an toàn, không bao giờ vỡ phiên học.
 * - A4: Deep Checksum (sets, cards, srsCards, folders, referentialIntegrity, FNV-1a 32-bit hash)
 *       + Staging Semantics (IDB write-only trong lúc migrate, chỉ switch khi verified).
 * - A5: Nguyên tử liên store (atomicDeleteSet spanning sets + folders + metadata)
 *       + Strict SRS write (await tx.oncomplete, zero debounce phía IDB).
 * - A6: Boot Reconciliation (data_rev đơn điệu, so sánh IDB vs LS lúc boot, bên cao hơn thắng).
 * - A7: Ba bẫy IDB (onversionchange đóng connection singleton; cấm await việc ngoài IDB bên trong tx;
 *       so sánh object theo .id; DB_NAME _v2 là thế hệ storage, DB_VERSION 1 là schema version).
 */

export const DB_NAME = 'quizfast_user_data_v2';
export const DB_VERSION = 1;
export const SETS_STORE = 'sets';
export const FOLDERS_STORE = 'folders';
export const METADATA_STORE = 'metadata';
export const BROADCAST_CHANNEL_NAME = 'quizfast_storage_sync';
export const BC_FALLBACK_KEY = 'quizfast_bc_fallback';
export const SOFT_LOCK_PREFIX = 'quizfast_soft_lock_';

// Unique Tab ID to avoid self-processing invalidation events
export const TAB_ID = 'tab_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now();

let dbPromise = null;
let isIdbAvailable = true;
let syncChannel = null;
let currentStorageMode = null;
const invalidationListeners = new Set();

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
  currentStorageMode = null;
  if (syncChannel) {
    try {
      syncChannel.close();
    } catch (_) {}
    syncChannel = null;
  }
  invalidationListeners.clear();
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
 * A7: Lắng nghe db.onversionchange để tự đóng kết nối, tránh block nâng cấp schema từ tab khác.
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
        // A7: Tự đóng connection nếu tab khác hoặc phiên bản sau yêu cầu nâng cấp schema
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
      // Bắt các ngoại lệ đồng bộ ném ra trong Safari Private Browsing hoặc SecurityError
      console.warn('[indexedDbStore] openDatabase exception (Safari private fallback):', err);
      isIdbAvailable = false;
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

/* ==========================================================================
   A3: WRITE-PROBE & STORAGE MODE DETECTION
   ========================================================================== */

/**
 * Phân loại chính xác môi trường lưu trữ qua Write-Probe thực tế lúc boot:
 * 'idb' | 'localstorage' | 'memory'
 * @returns {Promise<'idb'|'localstorage'|'memory'>}
 */
export async function detectStorageMode() {
  if (currentStorageMode) {
    return currentStorageMode;
  }

  // 1. Thử ghi probe vào IndexedDB
  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      if (db) {
        const probeKey = '__storage_probe__';
        const probeVal = { t: Date.now(), rand: Math.random() };
        const writeOk = await setMetadata(probeKey, probeVal);
        if (writeOk) {
          const readBack = await getMetadata(probeKey);
          if (readBack && readBack.t === probeVal.t) {
            await deleteMetadata(probeKey);
            currentStorageMode = 'idb';
            isIdbAvailable = true;
            return 'idb';
          }
        }
      }
    } catch (err) {
      console.warn('[indexedDbStore] IDB write probe failed:', err);
    }
  }

  // 2. Thử ghi probe vào LocalStorage (Safari Private Mode fallback)
  if (typeof localStorage !== 'undefined') {
    try {
      const probeKey = '__storage_probe__';
      const probeVal = String(Date.now());
      localStorage.setItem(probeKey, probeVal);
      const readVal = localStorage.getItem(probeKey);
      localStorage.removeItem(probeKey);
      if (readVal === probeVal) {
        currentStorageMode = 'localstorage';
        isIdbAvailable = false;
        return 'localstorage';
      }
    } catch (err) {
      console.warn('[indexedDbStore] LocalStorage write probe failed:', err);
    }
  }

  // 3. Fallback cuối cùng: Bộ nhớ RAM (In-Memory)
  currentStorageMode = 'memory';
  isIdbAvailable = false;
  return 'memory';
}

/**
 * Lấy chế độ lưu trữ hiện tại
 * @returns {string|null}
 */
export function getStorageMode() {
  return currentStorageMode;
}

/**
 * Đặt chế độ lưu trữ (dùng khi runtime QuotaExceeded hoặc fallback)
 * @param {'idb'|'localstorage'|'memory'} mode
 */
export function setStorageMode(mode) {
  currentStorageMode = mode;
  if (mode !== 'idb') {
    isIdbAvailable = false;
  }
}

/* ==========================================================================
   A2: WEB LOCKS, SOFT-LOCK HEARTBEAT & BROADCAST CHANNEL
   ========================================================================== */

/**
 * Khóa mềm đa tab qua LocalStorage Heartbeat (Fallback cho Safari < 16 hoặc Node tests)
 * @param {string} lockName
 * @param {Function} callback
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=5000]
 * @param {number} [options.pollIntervalMs=40]
 * @returns {Promise<any>}
 */
async function acquireSoftLock(lockName, callback, { timeoutMs = 5000, pollIntervalMs = 40 } = {}) {
  if (typeof localStorage === 'undefined') {
    return await callback(null);
  }

  const key = SOFT_LOCK_PREFIX + lockName;
  const startTime = Date.now();
  let acquired = false;
  let heartbeatTimer = null;

  try {
    while (Date.now() - startTime < timeoutMs) {
      const now = Date.now();
      const raw = localStorage.getItem(key);
      let isFree = true;

      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.expiresAt && parsed.expiresAt > now && parsed.tabId !== TAB_ID) {
            isFree = false;
          }
        } catch (_) {
          isFree = true;
        }
      }

      if (isFree) {
        localStorage.setItem(key, JSON.stringify({ tabId: TAB_ID, expiresAt: now + 4000 }));
        acquired = true;
        break;
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    if (acquired) {
      heartbeatTimer = setInterval(() => {
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.tabId === TAB_ID) {
              localStorage.setItem(key, JSON.stringify({ tabId: TAB_ID, expiresAt: Date.now() + 4000 }));
            }
          }
        } catch (_) {}
      }, 1500);
    } else {
      console.warn(`[indexedDbStore] Soft lock timeout for '${lockName}', proceeding without lock.`);
    }

    return await callback({ name: lockName, mode: 'soft' });
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
    }
    if (acquired) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.tabId === TAB_ID) {
            localStorage.removeItem(key);
          }
        }
      } catch (_) {}
    }
  }
}

/**
 * Thực thi callback an toàn bên trong Web Lock nếu trình duyệt hỗ trợ
 * Nếu không hỗ trợ (Safari < 16), tự động chuyển sang Soft-Lock Heartbeat qua LocalStorage
 * @param {string} lockName
 * @param {Function} callback - (lock) => Promise<any>
 * @param {Object} [options]
 * @returns {Promise<any>}
 */
export async function withStorageLock(lockName, callback, options = {}) {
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
      console.warn('[indexedDbStore] Web Lock error, fallback to soft lock:', err);
      return await acquireSoftLock(name, callback, options);
    }
  }

  // Fallback Safari < 16 & Node tests
  return await acquireSoftLock(name, callback, options);
}

/**
 * Bầu Leader duy nhất cho Server Sync (chỉ 1 tab kéo /data hoặc /delta, tránh dual-merge)
 * @param {Function} callback
 * @returns {Promise<any>}
 */
export async function acquireSyncLeader(callback) {
  return await withStorageLock('quizfast_sync_leader', async (lock) => {
    return await callback(lock);
  });
}

/**
 * Đăng ký listener nhận sự kiện Storage Invalidation từ các tab khác
 * @param {Function} listener - (message) => void
 * @returns {Function} unsubscribe function
 */
export function onStorageInvalidation(listener) {
  if (typeof listener === 'function') {
    invalidationListeners.add(listener);
    return () => invalidationListeners.delete(listener);
  }
  return () => {};
}

function handleIncomingMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.v !== 1) return;
  if (msg.originTabId === TAB_ID) return; // Bỏ qua tin của chính tab mình

  invalidationListeners.forEach((fn) => {
    try {
      fn(msg);
    } catch (e) {
      console.warn('[indexedDbStore] Invalidation listener error:', e);
    }
  });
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
        syncChannel.onmessage = (event) => {
          handleIncomingMessage(event.data);
        };
      } catch (err) {
        console.warn('[indexedDbStore] BroadcastChannel init error:', err);
        syncChannel = null;
      }
    }
    return syncChannel;
  }
  return null;
}

// Fallback Safari < 15.4: Lắng nghe window storage event
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key === BC_FALLBACK_KEY && event.newValue) {
      try {
        const msg = JSON.parse(event.newValue);
        handleIncomingMessage(msg);
      } catch (_) {}
    }
  });
}

/**
 * Phát sự kiện vô hiệu hóa (Invalidation Event) đến các tab khác qua BroadcastChannel & Storage Event
 * Payload luôn mang: { v: 1, type, setId, rev, originTabId, timestamp }
 * @param {string} type - 'SET_UPDATED' | 'SET_DELETED' | 'SETS_SAVED' | 'FOLDERS_SAVED' | 'METADATA_SAVED'
 * @param {Object} [payload={}]
 * @returns {boolean}
 */
export function broadcastStorageEvent(type, payload = {}) {
  const message = {
    v: 1,
    type,
    setId: payload.setId || null,
    rev: payload.rev || null,
    originTabId: TAB_ID,
    timestamp: Date.now(),
    payload,
  };

  let sent = false;
  try {
    const channel = getBroadcastChannel();
    if (channel && typeof channel.postMessage === 'function') {
      channel.postMessage(message);
      sent = true;
    }
  } catch (err) {
    console.warn('[indexedDbStore] broadcastStorageEvent error:', err);
  }

  // Fallback Safari < 15.4 via LocalStorage storage event
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(BC_FALLBACK_KEY, JSON.stringify({ ...message, _r: Math.random() }));
      sent = true;
    } catch (_) {}
  }

  return sent;
}

/* ==========================================================================
   A4: FNV-1a HASH & DEEP CHECKSUM
   ========================================================================== */

/**
 * Tính mã hash 32-bit FNV-1a từ một chuỗi (siêu nhẹ, không tốn CPU)
 * @param {string} str
 * @returns {string} 8-ký tự hex
 */
export function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Tính Deep Checksum kiểm chứng toàn vẹn dữ liệu:
 * Số set, số card, số card có tiến độ SRS, số folder, tính toàn vẹn liên kết và mã hash FNV-1a
 * @param {Array<Object>} sets
 * @param {Array<Object>} folders
 * @returns {Object}
 */
export function computeSetsChecksum(sets = [], folders = []) {
  const safeSets = Array.isArray(sets) ? sets : [];
  const safeFolders = Array.isArray(folders) ? folders : [];

  const setCount = safeSets.length;
  let cardCount = 0;
  let srsCardCount = 0;

  const setIdsSet = new Set();
  const setSignatures = [];

  for (const set of safeSets) {
    if (!set) continue;
    const setId = set.id || '';
    if (setId) setIdsSet.add(setId);

    const cards = Array.isArray(set.cards) ? set.cards : [];
    cardCount += cards.length;

    let setSrsCount = 0;
    for (const card of cards) {
      if (!card) continue;
      const srs = card.srs;
      const hasStage = srs && typeof srs.stage === 'number' && srs.stage > 0;
      const hasReviewed = Boolean(
        card.lastReviewedDate ||
        (srs && (srs.lastReviewedDate || srs.nextReviewDate || srs.interval > 0))
      );
      if (hasStage || hasReviewed) {
        srsCardCount++;
        setSrsCount++;
      }
    }

    setSignatures.push(`${setId}:${cards.length}:${setSrsCount}:${set._rev || 0}`);
  }

  // Sắp xếp các chữ ký để đảm bảo FNV-1a hash có tính xác định tuyệt đối
  setSignatures.sort();
  const combinedString = setSignatures.join(';');
  const hash = fnv1a32(combinedString);

  // Kiểm tra tính toàn vẹn liên kết: folder.setIds ⊆ sets
  let referentialIntegrity = true;
  for (const folder of safeFolders) {
    if (!folder || !Array.isArray(folder.setIds)) continue;
    for (const sid of folder.setIds) {
      if (!setIdsSet.has(sid)) {
        referentialIntegrity = false;
        break;
      }
    }
    if (!referentialIntegrity) break;
  }

  return {
    setCount,
    cardCount,
    srsCardCount,
    folderCount: safeFolders.length,
    referentialIntegrity,
    hash,
    computedAt: Date.now(),
  };
}

/* ==========================================================================
   SETS STORE (per-set Structured Clone & Optimistic Concurrency)
   ========================================================================== */

/**
 * Lấy tất cả bộ từ từ IndexedDB (có hỗ trợ lọc theo userId)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getAllSets(userId = null) {
  try {
    const db = await openDatabase();
    if (!db) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readonly');
        const store = tx.objectStore(SETS_STORE);
        const req = store.getAll();

        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          if (userId === undefined || userId === null) {
            resolve(all);
            return;
          }
          const targetUid = String(userId);
          const filtered = all.filter((s) => {
            if (!s) return false;
            if (targetUid === 'guest') {
              return !s.user_id || String(s.user_id) === 'guest';
            }
            return String(s.user_id) === targetUid;
          });
          resolve(filtered);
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
 * A3: Tự động bắt lỗi QuotaExceeded và kích hoạt cờ suy biến an toàn
 * @param {Object} set
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function putSet(set, userId = null) {
  if (!set || typeof set !== 'object' || !set.id) {
    console.warn('[indexedDbStore] putSet invalid set:', set);
    return false;
  }
  const effectiveUid = userId !== null && userId !== undefined ? String(userId) : (set.user_id ? String(set.user_id) : null);
  const setToSave = effectiveUid ? { ...set, user_id: effectiveUid } : { ...set };
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);
        const req = store.put(setToSave);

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
          const err = tx.error || req.error;
          if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) {
            console.warn('[indexedDbStore] IDB QuotaExceeded detected, switching to degraded mode');
            setStorageMode('localstorage');
          }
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
 * A2: Lưu bộ từ có kiểm soát Revision (Optimistic Concurrency)
 * Đọc bản ghi hiện tại trong transaction, kiểm tra _rev: nếu _rev đang ghi nhỏ hơn _rev trong DB -> hủy ghi.
 * CẤM await ngoài IDB bên trong tx (A7).
 * @param {Object} set
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function putSetWithRev(set, userId = null) {
  if (!set || typeof set !== 'object' || !set.id) {
    return false;
  }
  const effectiveUid = userId !== null && userId !== undefined ? String(userId) : (set.user_id ? String(set.user_id) : null);
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);

        const getReq = store.get(set.id);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          const currentRev = (existing && existing._rev) || 0;
          const incomingRev = set._rev || 0;

          // Nếu revision gửi đến cũ hơn revision hiện tại trong DB -> xung đột, từ chối
          if (existing && incomingRev > 0 && incomingRev < currentRev) {
            console.warn(`[indexedDbStore] Revision conflict on set ${set.id}: incoming ${incomingRev} < current ${currentRev}`);
            if (!resolved) {
              resolved = true;
              resolve(false);
            }
            if (typeof tx.abort === 'function') {
              tx.abort();
            }
            return;
          }

          const setToSave = {
            ...set,
            ...(effectiveUid ? { user_id: effectiveUid } : {}),
            _rev: Math.max(currentRev, incomingRev) + 1,
            updatedAt: Date.now(),
          };

          store.put(setToSave);
        };

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          const err = tx.error || getReq.error;
          if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) {
            setStorageMode('localstorage');
          }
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
      } catch (err) {
        console.warn('[indexedDbStore] putSetWithRev exception:', err);
        resolve(false);
      }
    });
  } catch (err) {
    console.warn('[indexedDbStore] putSetWithRev error:', err);
    return false;
  }
}

/**
 * Lưu hàng loạt bộ từ vào IndexedDB
 * @param {Array<Object>} sets
 * @param {Object} [options]
 * @param {boolean} [options.clearFirst=false]
 * @param {string|number|null} [options.userId=null]
 * @returns {Promise<boolean>}
 */
export async function putAllSets(sets, { clearFirst = false, userId = null } = {}) {
  if (!Array.isArray(sets)) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);
        const targetUid = userId !== null && userId !== undefined ? String(userId) : null;

        const writeSets = () => {
          for (const set of sets) {
            if (set && set.id) {
              const setToPut = targetUid ? { ...set, user_id: targetUid } : set;
              store.put(setToPut);
            }
          }
        };

        if (clearFirst) {
          if (targetUid) {
            // Targeted clearing: chỉ xóa bộ từ thuộc user này
            const getAllReq = store.getAll();
            getAllReq.onsuccess = () => {
              const items = Array.isArray(getAllReq.result) ? getAllReq.result : [];
              for (const item of items) {
                if (item && item.id) {
                  const itemUid = item.user_id ? String(item.user_id) : 'guest';
                  if (itemUid === targetUid) {
                    store.delete(item.id);
                  }
                }
              }
              writeSets();
            };
          } else {
            if (typeof store.clear === 'function') {
              store.clear();
            }
            writeSets();
          }
        } else {
          writeSets();
        }

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          const err = tx.error;
          if (err && (err.name === 'QuotaExceededError' || /quota/i.test(err.message || ''))) {
            setStorageMode('localstorage');
          }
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

/**
 * A5: Xóa bộ từ nguyên tử liên store (Atomic Cross-Store Delete)
 * Trong 1 transaction duy nhất spanning [sets, folders, metadata]:
 * - Xóa set khỏi setsStore
 * - Gỡ setId khỏi mọi folder trong foldersStore
 * - Xóa active_set_id trong metadataStore nếu đang trỏ vào set này
 * @param {string} setId
 * @returns {Promise<boolean>}
 */
export async function atomicDeleteSet(setId) {
  if (!setId) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([SETS_STORE, FOLDERS_STORE, METADATA_STORE], 'readwrite');
        const setsStore = tx.objectStore(SETS_STORE);
        const foldersStore = tx.objectStore(FOLDERS_STORE);
        const metadataStore = tx.objectStore(METADATA_STORE);

        // 1. Xóa set
        setsStore.delete(setId);

        // 2. Gỡ setId khỏi các folder
        const foldersReq = foldersStore.getAll();
        foldersReq.onsuccess = () => {
          const folders = Array.isArray(foldersReq.result) ? foldersReq.result : [];
          for (const folder of folders) {
            if (folder && Array.isArray(folder.setIds) && folder.setIds.includes(setId)) {
              const updatedFolder = {
                ...folder,
                setIds: folder.setIds.filter((id) => id !== setId),
                updatedAt: Date.now(),
              };
              foldersStore.put(updatedFolder);
            }
          }
        };

        // 3. Xóa active_set_id trong metadata nếu trùng
        const metaReq = metadataStore.get('active_set_id');
        metaReq.onsuccess = () => {
          const rec = metaReq.result;
          const currentActive = rec && typeof rec === 'object' ? rec.value : rec;
          if (currentActive === setId) {
            metadataStore.delete('active_set_id');
          }
        };

        let resolved = false;
        tx.oncomplete = () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        };
        tx.onerror = () => {
          console.warn('[indexedDbStore] atomicDeleteSet error:', tx.error);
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
      } catch (err) {
        console.warn('[indexedDbStore] atomicDeleteSet exception:', err);
        resolve(false);
      }
    });
  } catch (err) {
    console.warn('[indexedDbStore] atomicDeleteSet error:', err);
    return false;
  }
}

/* ==========================================================================
   FOLDERS STORE
   ========================================================================== */

/**
 * Lấy tất cả thư mục từ IndexedDB (có hỗ trợ lọc theo userId)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getAllFolders(userId = null) {
  try {
    const db = await openDatabase();
    if (!db) return [];

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FOLDERS_STORE, 'readonly');
        const store = tx.objectStore(FOLDERS_STORE);
        const req = store.getAll();

        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? req.result : [];
          if (userId === undefined || userId === null) {
            resolve(all);
            return;
          }
          const targetUid = String(userId);
          const filtered = all.filter((f) => {
            if (!f) return false;
            if (targetUid === 'guest') {
              return !f.user_id || String(f.user_id) === 'guest';
            }
            return String(f.user_id) === targetUid;
          });
          resolve(filtered);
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
 * @param {string|number|null} [options.userId=null]
 * @returns {Promise<boolean>}
 */
export async function putAllFolders(folders, { clearFirst = false, userId = null } = {}) {
  if (!Array.isArray(folders)) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(FOLDERS_STORE, 'readwrite');
        const store = tx.objectStore(FOLDERS_STORE);
        const targetUid = userId !== null && userId !== undefined ? String(userId) : null;

        const writeFolders = () => {
          for (const folder of folders) {
            if (folder && folder.id) {
              const folderToPut = targetUid ? { ...folder, user_id: targetUid } : folder;
              store.put(folderToPut);
            }
          }
        };

        if (clearFirst) {
          if (targetUid) {
            // Targeted clearing: chỉ xóa thư mục thuộc user này
            const getAllReq = store.getAll();
            getAllReq.onsuccess = () => {
              const items = Array.isArray(getAllReq.result) ? getAllReq.result : [];
              for (const item of items) {
                if (item && item.id) {
                  const itemUid = item.user_id ? String(item.user_id) : 'guest';
                  if (itemUid === targetUid) {
                    store.delete(item.id);
                  }
                }
              }
              writeFolders();
            };
          } else {
            if (typeof store.clear === 'function') {
              store.clear();
            }
            writeFolders();
          }
        } else {
          writeFolders();
        }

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
   A1: CẤM lưu 'app_settings' vào metadata. Chỉ lưu revision, migration, active_set_id.
   ========================================================================== */

/**
 * Lấy giá trị metadata theo key
 * @param {string} key
 * @returns {Promise<any>}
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
 * A1: Chặn ghi 'app_settings'
 * @param {string} key
 * @param {any} value
 * @returns {Promise<boolean>}
 */
export async function setMetadata(key, value) {
  if (!key) return false;
  if (key === 'app_settings') {
    console.warn('[indexedDbStore] A1 violation: app_settings must remain in LocalStorage!');
    return false;
  }
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(METADATA_STORE, 'readwrite');
        const store = tx.objectStore(METADATA_STORE);
        const record = { key, value, updatedAt: Date.now() };
        store.put(record);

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
        store.delete(key);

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
  BC_FALLBACK_KEY,
  TAB_ID,
  openDatabase,
  closeDatabase,
  resetDatabaseState,
  isIndexedDBSupported,
  isIndexedDBAvailable,
  detectStorageMode,
  getStorageMode,
  setStorageMode,
  fnv1a32,
  computeSetsChecksum,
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
  deleteMetadata,
  clearStore,
  withStorageLock,
  acquireSyncLeader,
  onStorageInvalidation,
  broadcastStorageEvent,
  getBroadcastChannel,
};

export default indexedDbStore;
