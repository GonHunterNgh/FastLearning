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
export const DB_VERSION = 2;
export const LEGACY_SETS_STORE = 'sets';
export const LEGACY_FOLDERS_STORE = 'folders';
export const SETS_STORE = 'user_sets';
export const USER_SETS_STORE = 'user_sets';
export const FOLDERS_STORE = 'user_folders';
export const USER_FOLDERS_STORE = 'user_folders';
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
    let isSettled = false;
    let blockedTimer = null;

    const cleanupBlockedTimer = () => {
      if (blockedTimer) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
    };

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        try {
          const db = event.target.result;
          const tx = event.target.transaction;

          // Legacy stores (DB_VERSION 1)
          if (!db.objectStoreNames.contains(LEGACY_SETS_STORE)) {
            db.createObjectStore(LEGACY_SETS_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(LEGACY_FOLDERS_STORE)) {
            db.createObjectStore(LEGACY_FOLDERS_STORE, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(METADATA_STORE)) {
            db.createObjectStore(METADATA_STORE, { keyPath: 'key' });
          }

          // New owner-keyed stores with compound key ['user_id', 'id'] (DB_VERSION 2)
          let newSetsStore = null;
          if (!db.objectStoreNames.contains(SETS_STORE)) {
            newSetsStore = db.createObjectStore(SETS_STORE, { keyPath: ['user_id', 'id'] });
            if (typeof newSetsStore.createIndex === 'function') {
              try { newSetsStore.createIndex('by_user', 'user_id', { unique: false }); } catch (_) {}
              try { newSetsStore.createIndex('by_id', 'id', { unique: false }); } catch (_) {}
            }
          }
          let newFoldersStore = null;
          if (!db.objectStoreNames.contains(FOLDERS_STORE)) {
            newFoldersStore = db.createObjectStore(FOLDERS_STORE, { keyPath: ['user_id', 'id'] });
            if (typeof newFoldersStore.createIndex === 'function') {
              try { newFoldersStore.createIndex('by_user', 'user_id', { unique: false }); } catch (_) {}
              try { newFoldersStore.createIndex('by_id', 'id', { unique: false }); } catch (_) {}
            }
          }

          // Versionchange migration: copy legacy stores to new stores
          // row.user_id preserved; absent owner treated as 'guest' (never current user)
          // Keep legacy stores untouched as recovery source, never use them for ordinary writes after upgrade
          try {
            if (tx && db.objectStoreNames.contains(LEGACY_SETS_STORE) && db.objectStoreNames.contains(SETS_STORE)) {
              const legStore = tx.objectStore(LEGACY_SETS_STORE);
              const targetStore = tx.objectStore(SETS_STORE);
              if (typeof legStore.openCursor === 'function') {
                const curReq = legStore.openCursor();
                curReq.onsuccess = (e) => {
                  const cursor = e.target.result;
                  if (cursor) {
                    const row = cursor.value;
                    if (row && row.id) {
                      const owner = row.user_id !== undefined && row.user_id !== null && String(row.user_id).trim() !== ''
                        ? String(row.user_id)
                        : 'guest';
                      targetStore.put({ ...row, user_id: owner });
                    }
                    cursor.continue();
                  }
                };
              } else if (typeof legStore.getAll === 'function') {
                const allReq = legStore.getAll();
                allReq.onsuccess = () => {
                  const items = Array.isArray(allReq.result) ? allReq.result : [];
                  for (const row of items) {
                    if (row && row.id) {
                      const owner = row.user_id !== undefined && row.user_id !== null && String(row.user_id).trim() !== ''
                        ? String(row.user_id)
                        : 'guest';
                      targetStore.put({ ...row, user_id: owner });
                    }
                  }
                };
              }
            }

            if (tx && db.objectStoreNames.contains(LEGACY_FOLDERS_STORE) && db.objectStoreNames.contains(FOLDERS_STORE)) {
              const legStore = tx.objectStore(LEGACY_FOLDERS_STORE);
              const targetStore = tx.objectStore(FOLDERS_STORE);
              if (typeof legStore.openCursor === 'function') {
                const curReq = legStore.openCursor();
                curReq.onsuccess = (e) => {
                  const cursor = e.target.result;
                  if (cursor) {
                    const row = cursor.value;
                    if (row && row.id) {
                      const owner = row.user_id !== undefined && row.user_id !== null && String(row.user_id).trim() !== ''
                        ? String(row.user_id)
                        : 'guest';
                      targetStore.put({ ...row, user_id: owner });
                    }
                    cursor.continue();
                  }
                };
              } else if (typeof legStore.getAll === 'function') {
                const allReq = legStore.getAll();
                allReq.onsuccess = () => {
                  const items = Array.isArray(allReq.result) ? allReq.result : [];
                  for (const row of items) {
                    if (row && row.id) {
                      const owner = row.user_id !== undefined && row.user_id !== null && String(row.user_id).trim() !== ''
                        ? String(row.user_id)
                        : 'guest';
                      targetStore.put({ ...row, user_id: owner });
                    }
                  }
                };
              }
            }
          } catch (migErr) {
            console.warn('[indexedDbStore] Legacy data migration error:', migErr);
          }
        } catch (upgradeErr) {
          console.warn('[indexedDbStore] onupgradeneeded error:', upgradeErr);
        }
      };

      request.onsuccess = () => {
        cleanupBlockedTimer();
        const db = request.result;

        if (isSettled) {
          // B37: Late onsuccess after blocked timeout settled: close connection immediately
          // to avoid leaking singleton or falsely ready state
          console.warn('[indexedDbStore] Late onsuccess received after timeout, closing connection');
          try {
            db.close();
          } catch (_) {}
          return;
        }

        isSettled = true;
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
        cleanupBlockedTimer();
        if (!isSettled) {
          isSettled = true;
          console.warn('[indexedDbStore] open error:', request.error || event);
          isIdbAvailable = false;
          dbPromise = null;
          resolve(null);
        }
      };

      request.onblocked = () => {
        console.warn('[indexedDbStore] open blocked by another tab');
        if (!blockedTimer && !isSettled) {
          // B37: Settle blocked open with bounded timeout (2000ms) and fallback
          blockedTimer = setTimeout(() => {
            if (!isSettled) {
              isSettled = true;
              console.warn('[indexedDbStore] open blocked timeout exceeded, settling with null fallback');
              isIdbAvailable = false;
              dbPromise = null;
              resolve(null);
            }
          }, 2000);
        }
      };
    } catch (err) {
      cleanupBlockedTimer();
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
 * Khóa nguyên tử đa tab qua IndexedDB metadata store readwrite tx (A2 / Ticket 14)
 * - Sử dụng metadata store sẵn có với record có cấu trúc { key: 'lock_' + name, nonce, expiresAt }
 * - Nonce ngẫu nhiên cho mỗi lần acquisition (không dựa vào TAB_ID reentrancy)
 * - Kiểm tra hết hạn và chiếm quyền sở hữu nguyên tử trong 1 transaction readwrite
 * - Heartbeat gia hạn lease trong lúc callback chạy
 * - Chỉ release khi token khớp chính xác (non-owner release không xóa lease)
 * - Timeout fail-closed ném ngoại lệ
 * - Khi IDB không khả dụng (Safari private / SecurityError), ném explicit LOCK_UNAVAILABLE error
 * @param {string} lockName
 * @param {Function} callback
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=5000]
 * @param {number} [options.pollIntervalMs=40]
 * @param {number} [options.leaseDurationMs=4000]
 * @returns {Promise<any>}
 */
export async function acquireIdbLeaseLock(lockName, callback, { timeoutMs = 5000, pollIntervalMs = 40, leaseDurationMs = 4000 } = {}) {
  const db = await openDatabase();
  if (!db) {
    const err = new Error(`[indexedDbStore] Storage lock unavailable for '${lockName}': IndexedDB not available`);
    err.code = 'LOCK_UNAVAILABLE';
    throw err;
  }

  const metaKey = `lock_${lockName}`;
  const nonce = 'nonce_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now();
  const startTime = Date.now();
  let acquired = false;
  let heartbeatTimer = null;

  const tryClaim = () => {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(METADATA_STORE, 'readwrite');
        const store = tx.objectStore(METADATA_STORE);
        const req = store.get(metaKey);

        req.onsuccess = () => {
          const existing = req.result;
          const now = Date.now();
          let isFree = false;

          if (!existing) {
            isFree = true;
          } else {
            const record = existing.value !== undefined ? existing.value : existing;
            const expiresAt = record?.expiresAt || 0;
            if (expiresAt <= now) {
              isFree = true; // Lease đã hết hạn, ứng viên mới được quyền chiếm
            }
          }

          if (isFree) {
            const leaseRecord = {
              key: metaKey,
              value: { nonce, expiresAt: now + leaseDurationMs, acquiredAt: now },
              updatedAt: now,
            };
            store.put(leaseRecord);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } else {
            tx.oncomplete = () => resolve(false);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          }
        };

        req.onerror = () => resolve(false);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  };

  while (Date.now() - startTime < timeoutMs) {
    acquired = await tryClaim();
    if (acquired) break;
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  if (!acquired) {
    console.warn(`[indexedDbStore] IDB lease lock timeout for '${lockName}', failing closed.`);
    const err = new Error(`[indexedDbStore] Storage lock timeout for '${lockName}': lock held by another context`);
    err.code = 'LOCK_TIMEOUT';
    throw err;
  }

  // Heartbeat gia hạn lease định kỳ khi callback chạy
  heartbeatTimer = setInterval(async () => {
    try {
      const tx = db.transaction(METADATA_STORE, 'readwrite');
      const store = tx.objectStore(METADATA_STORE);
      const req = store.get(metaKey);
      req.onsuccess = () => {
        const rec = req.result;
        const val = rec?.value !== undefined ? rec.value : rec;
        if (val && val.nonce === nonce) {
          store.put({
            key: metaKey,
            value: { nonce, expiresAt: Date.now() + leaseDurationMs, acquiredAt: val.acquiredAt },
            updatedAt: Date.now(),
          });
        }
      };
    } catch (_) {}
  }, Math.max(500, Math.floor(leaseDurationMs / 3)));

  try {
    return await callback({ name: lockName, mode: 'idb-lease', nonce });
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    // Giải phóng lease nếu và chỉ nếu token nonce khớp chính xác
    try {
      const tx = db.transaction(METADATA_STORE, 'readwrite');
      const store = tx.objectStore(METADATA_STORE);
      const req = store.get(metaKey);
      req.onsuccess = () => {
        const rec = req.result;
        const val = rec?.value !== undefined ? rec.value : rec;
        if (val && val.nonce === nonce) {
          store.delete(metaKey);
        }
      };
    } catch (_) {}
  }
}

/**
 * Thực thi callback an toàn bên trong Web Lock nếu trình duyệt hỗ trợ
 * Nếu không hỗ trợ (Safari < 16 hoặc Node tests), tự động chuyển sang IDB Lease Lock nguyên tử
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
    let callbackExecuted = false;
    try {
      return await navigator.locks.request(name, async (lock) => {
        callbackExecuted = true;
        return await callback(lock);
      });
    } catch (err) {
      if (callbackExecuted) {
        // Callback itself threw inside the Web Lock - do NOT rerun callback!
        throw err;
      }
      console.warn('[indexedDbStore] Web Lock error, fallback to IDB lease lock:', err);
      return await acquireIdbLeaseLock(name, callback, options);
    }
  }

  // Fallback Safari < 16 & Node tests: Atomic IDB lease lock via metadata store
  return await acquireIdbLeaseLock(name, callback, options);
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
    const cardSignatures = [];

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

      // F4 Canonical card content: id, term, definition, ipa, pos, example, example_vi, examples, srs
      const term = (card.term || '').trim();
      const def = (card.definition || '').trim();
      const ipa = (card.ipa || card.phonetic || '').trim();
      const pos = (card.pos || card.partOfSpeech || '').trim();
      const example = (card.example || '').trim();
      const exampleVi = (card.example_vi || card.exampleVi || card.example_trans || '').trim();
      let examplesList = [];
      if (Array.isArray(card.examples) && card.examples.length > 0) {
        examplesList = card.examples
          .map((e) => (typeof e === 'string' ? e : (e?.text || '')).trim())
          .filter(Boolean);
      }
      const examplesStr = examplesList.join('|');
      const srsStage = srs?.stage || 0;
      const srsInterval = srs?.interval || 0;
      const srsEase = srs?.easeFactor || srs?.factor || 0;
      const srsNext = srs?.nextReviewDate || '';
      const srsLast = srs?.lastReviewedDate || '';

      cardSignatures.push(
        `${card.id || ''}:${term}:${def}:${ipa}:${pos}:${example}:${exampleVi}:${examplesStr}:${srsStage}:${srsInterval}:${srsEase}:${srsNext}:${srsLast}`
      );
    }

    const title = (set.title || '').trim();
    const desc = (set.description || '').trim();
    const cardsJoined = cardSignatures.join(';');

    // Known storage metadata (_rev, user_id, updatedAt) excluded from content hash
    setSignatures.push(
      `${setId}:${title}:${desc}:${cards.length}:${setSrsCount}:[${cardsJoined}]`
    );
  }

  // Sắp xếp các chữ ký để đảm bảo FNV-1a hash có tính xác định tuyệt đối
  setSignatures.sort();

  // Folder canonical content: id, name, sorted setIds
  const folderSignatures = [];
  for (const folder of safeFolders) {
    if (!folder) continue;
    const folderId = folder.id || '';
    const folderName = (folder.name || folder.title || '').trim();
    const setIds = Array.isArray(folder.setIds) ? [...folder.setIds].sort().join(',') : '';
    folderSignatures.push(`${folderId}:${folderName}:[${setIds}]`);
  }
  folderSignatures.sort();

  const combinedString = setSignatures.join(';;') + '||' + folderSignatures.join(';;');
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
export async function getAllSets(userId = null, options = {}) {
  const throwOnError = Boolean(options && options.throwOnError);
  try {
    const db = await openDatabase();
    if (!db) {
      if (throwOnError) throw new Error('[indexedDbStore] IndexedDB not available');
      return [];
    }

    return new Promise((resolve, reject) => {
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
          if (throwOnError) {
            reject(req.error || new Error('getAllSets request error'));
          } else {
            resolve([]);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] getAllSets tx error:', err);
        if (throwOnError) {
          reject(err);
        } else {
          resolve([]);
        }
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getAllSets error:', e);
    if (throwOnError) throw e;
    return [];
  }
}

/**
 * Lấy một bộ từ theo ID
 * @param {string} id
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Object|null>}
 */
export async function getSetById(id, userId = null) {
  if (!id) return null;
  try {
    const db = await openDatabase();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readonly');
        const store = tx.objectStore(SETS_STORE);

        // If userId is provided, look up exact compound key [user_id, id]
        if (userId !== null && userId !== undefined) {
          const targetUid = String(userId);
          const req = store.get([targetUid, id]);
          req.onsuccess = () => {
            const res = req.result || null;
            if (res) {
              resolve(res);
            } else if (targetUid === 'guest') {
              // Try absent user_id fallback
              const allReq = store.getAll();
              allReq.onsuccess = () => {
                const all = allReq.result || [];
                const found = all.find((s) => s && s.id === id && (!s.user_id || String(s.user_id) === 'guest'));
                resolve(found || null);
              };
              allReq.onerror = () => resolve(null);
            } else {
              resolve(null);
            }
          };
          req.onerror = () => resolve(null);
        } else {
          // If userId is not provided, find by id across store
          const req = store.getAll();
          req.onsuccess = () => {
            const all = req.result || [];
            const found = all.find((s) => s && s.id === id);
            resolve(found || null);
          };
          req.onerror = () => resolve(null);
        }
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
  const effectiveUid = userId !== null && userId !== undefined
    ? String(userId)
    : (set.user_id ? String(set.user_id) : 'guest');
  const setToSave = { ...set, user_id: effectiveUid };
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
  const effectiveUid = userId !== null && userId !== undefined
    ? String(userId)
    : (set.user_id ? String(set.user_id) : 'guest');
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);

        const getReq = store.get([effectiveUid, set.id]);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          const currentRev = (existing && existing._rev) || 0;
          const incomingRev = set._rev || 0;

          // B26: Reject stale or missing revision for existing versioned set
          // If existing set has a revision (> 0), incoming revision must be >= currentRev.
          // incomingRev=0 or missing is rejected for versioned set! Preserve insertion semantics when !existing.
          if (existing && currentRev > 0 && incomingRev < currentRev) {
            console.warn(`[indexedDbStore] Revision conflict on set ${set.id}: incoming ${incomingRev} < current ${currentRev}`);
            if (!resolved) {
              resolved = true;
              resolve(false);
            }
            if (typeof tx.abort === 'function') {
              try { tx.abort(); } catch (_) {}
            }
            return;
          }

          // Owner matching verification: if existing belongs to another user, reject!
          if (existing && existing.user_id) {
            const existingUid = String(existing.user_id);
            if (existingUid !== effectiveUid) {
              console.warn(`[indexedDbStore] Owner mismatch on set ${set.id}: existing ${existingUid} vs target ${effectiveUid}`);
              if (!resolved) {
                resolved = true;
                resolve(false);
              }
              if (typeof tx.abort === 'function') {
                try { tx.abort(); } catch (_) {}
              }
              return;
            }
          }

          const setToSave = {
            ...set,
            user_id: effectiveUid,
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
        const targetUid = userId !== null && userId !== undefined ? String(userId) : 'guest';

        const writeSets = () => {
          for (const set of sets) {
            if (set && set.id) {
              const setToPut = { ...set, user_id: targetUid };
              store.put(setToPut);
            }
          }
        };

        if (clearFirst) {
          // Targeted clearing: chỉ xóa bộ từ thuộc user này qua compound key
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            const items = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            for (const item of items) {
              if (item && item.id) {
                const itemUid = item.user_id ? String(item.user_id) : 'guest';
                if (itemUid === targetUid) {
                  store.delete([targetUid, item.id]);
                }
              }
            }
            writeSets();
          };
          getAllReq.onerror = () => {
            writeSets();
          };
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
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function deleteSet(id, userId = null) {
  if (!id) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SETS_STORE, 'readwrite');
        const store = tx.objectStore(SETS_STORE);
        let resolved = false;
        if (userId !== null && userId !== undefined) {
          const req = store.delete([String(userId), id]);
          req.onsuccess = () => {
            if (typeof tx.oncomplete === 'undefined' && !resolved) {
              resolved = true;
              resolve(true);
            }
          };
        } else {
          const req = store.getAll();
          req.onsuccess = () => {
            const all = req.result || [];
            for (const item of all) {
              if (item && item.id === id) {
                store.delete([String(item.user_id || 'guest'), id]);
              }
            }
            if (typeof tx.oncomplete === 'undefined' && !resolved) {
              resolved = true;
              resolve(true);
            }
          };
        }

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
 * Trong 1 transaction duy nhất spanning [user_sets, user_folders, metadata]:
 * - Xóa set khỏi setsStore
 * - Gỡ setId khỏi mọi folder trong foldersStore thuộc đúng owner
 * - Xóa active_set_id trong metadataStore nếu đang trỏ vào set này của đúng owner
 * @param {string} setId
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function atomicDeleteSet(setId, userId = null) {
  if (!setId) return false;
  try {
    const db = await openDatabase();
    if (!db) return false;

    const targetUid = userId !== null && userId !== undefined ? String(userId) : 'guest';

    return new Promise((resolve) => {
      try {
        const tx = db.transaction([SETS_STORE, FOLDERS_STORE, METADATA_STORE], 'readwrite');
        const setsStore = tx.objectStore(SETS_STORE);
        const foldersStore = tx.objectStore(FOLDERS_STORE);
        const metadataStore = tx.objectStore(METADATA_STORE);

        // 1. Xóa set của đúng owner
        setsStore.delete([targetUid, setId]);

        // 2. Gỡ setId khỏi các folder của đúng owner
        const foldersReq = foldersStore.getAll();
        foldersReq.onsuccess = () => {
          const folders = Array.isArray(foldersReq.result) ? foldersReq.result : [];
          for (const folder of folders) {
            if (folder && Array.isArray(folder.setIds) && folder.setIds.includes(setId)) {
              const folderUid = folder.user_id ? String(folder.user_id) : 'guest';
              if (folderUid === targetUid) {
                const updatedFolder = {
                  ...folder,
                  setIds: folder.setIds.filter((id) => id !== setId),
                  updatedAt: Date.now(),
                };
                foldersStore.put(updatedFolder);
              }
            }
          }
        };

        // 3. Xóa active_set trong metadata nếu trùng của đúng owner
        const metaKey = `active_set_${targetUid}`;
        const metaReq = metadataStore.get(metaKey);
        metaReq.onsuccess = () => {
          const rec = metaReq.result;
          const currentActive = rec && typeof rec === 'object' && 'value' in rec ? rec.value : rec;
          if (currentActive === setId) {
            metadataStore.delete(metaKey);
          }
        };

        if (targetUid === 'guest') {
          const legacyMetaReq = metadataStore.get('active_set_id');
          legacyMetaReq.onsuccess = () => {
            const rec = legacyMetaReq.result;
            const currentActive = rec && typeof rec === 'object' && 'value' in rec ? rec.value : rec;
            if (currentActive === setId) {
              metadataStore.delete('active_set_id');
            }
          };
        }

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
export async function getAllFolders(userId = null, options = {}) {
  const throwOnError = Boolean(options && options.throwOnError);
  try {
    const db = await openDatabase();
    if (!db) {
      if (throwOnError) throw new Error('[indexedDbStore] IndexedDB not available');
      return [];
    }

    return new Promise((resolve, reject) => {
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
          if (throwOnError) {
            reject(req.error || new Error('getAllFolders request error'));
          } else {
            resolve([]);
          }
        };
      } catch (err) {
        console.warn('[indexedDbStore] getAllFolders tx error:', err);
        if (throwOnError) {
          reject(err);
        } else {
          resolve([]);
        }
      }
    });
  } catch (e) {
    console.warn('[indexedDbStore] getAllFolders error:', e);
    if (throwOnError) throw e;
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
        const targetUid = userId !== null && userId !== undefined ? String(userId) : 'guest';

        const writeFolders = () => {
          for (const folder of folders) {
            if (folder && folder.id) {
              const folderToPut = { ...folder, user_id: targetUid };
              store.put(folderToPut);
            }
          }
        };

        if (clearFirst) {
          // Targeted clearing: chỉ xóa thư mục thuộc user này qua compound key
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            const items = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            for (const item of items) {
              if (item && item.id) {
                const itemUid = item.user_id ? String(item.user_id) : 'guest';
                if (itemUid === targetUid) {
                  store.delete([targetUid, item.id]);
                }
              }
            }
            writeFolders();
          };
          getAllReq.onerror = () => {
            writeFolders();
          };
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

    const actualName = db.objectStoreNames.contains(storeName)
      ? storeName
      : (storeName === 'sets' ? SETS_STORE : (storeName === 'folders' ? FOLDERS_STORE : storeName));

    if (!db.objectStoreNames.contains(actualName)) return false;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(actualName, 'readwrite');
        const store = tx.objectStore(actualName);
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

// Content equality ignores object property order, but preserves array values.
function equalSetChangeValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && equalSetChangeValue(a[key], b[key]));
}

const SET_LOCAL_FIELDS = new Set(['_rev', 'updatedAt', 'user_id']);

function setChangeContent(row, isSet) {
  if (!isSet) return row;
  return Object.fromEntries(Object.entries(row).filter(([key]) => !SET_LOCAL_FIELDS.has(key))
    .map(([key, value]) => [key, key === 'cards' ? Object.fromEntries(
      (value || []).map((card) => [card.id, card])
    ) : value]));
}

function setChangeMap(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Expected an array of sets/cards');
  const map = new Map();
  for (const row of rows) {
    if (!row || !['string', 'number'].includes(typeof row.id) || row.id === '' || map.has(row.id)) {
      throw new TypeError('Sets/cards require unique string or number IDs');
    }
    map.set(row.id, row);
  }
  return map;
}

// null signals a content conflict; no writes are queued until the whole merge succeeds.
export function mergeSetChangeRows(baseRows, nextRows, currentRows, isSet = true) {
  const base = setChangeMap(baseRows), next = setChangeMap(nextRows);
  const current = setChangeMap(currentRows), result = new Map(current);
  const same = (a, b) => equalSetChangeValue(setChangeContent(a, isSet), setChangeContent(b, isSet));
  for (const id of new Set([...base.keys(), ...next.keys()])) {
    const before = base.get(id), after = next.get(id), now = current.get(id);
    if (!before) {
      if (now && !same(now, after)) return null;
      if (!now) result.set(id, after);
    } else if (!after) {
      if (now && !same(now, before)) return null;
      result.delete(id);
    } else if (!same(before, after)) {
      if (!now) return null; // An explicit edit cannot resurrect a deleted row.
      const merged = { ...now };
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (isSet && SET_LOCAL_FIELDS.has(key)) continue;
        if (isSet && key === 'cards') {
          const cards = mergeSetChangeRows(before.cards || [], after.cards || [], now.cards || [], false);
          if (!cards) return null;
          merged.cards = cards;
          continue;
        }
        if (equalSetChangeValue(before[key], after[key])) continue;
        if (!equalSetChangeValue(now[key], before[key]) && !equalSetChangeValue(now[key], after[key])) return null;
        if (Object.hasOwn(after, key)) merged[key] = after[key];
        else delete merged[key];
      }
      result.set(id, merged);
    }
  }
  return [...result.values()];
}

/**
 * Apply a base→next content delta to the current owner's library atomically.
 * No lock/lease or caller revision is trusted. Only transaction completion saves.
 * Returns saved + actual sets + revision, or conflict + unchanged owner sets.
 * Storage failures reject; putAllSets remains the legacy migration primitive.
 */
export async function commitSetChanges(baseSets, nextSets, userId = null) {
  // Capture caller intent before opening the database (callers may mutate arrays).
    const base = structuredClone(baseSets), next = structuredClone(nextSets);
    setChangeMap(base); setChangeMap(next);
    const uid = userId == null ? 'guest' : String(userId);
    return openDatabase().then((db) => {
      if (!db) throw new Error('IndexedDB unavailable');
      return new Promise((resolve, reject) => {
        const tx = db.transaction([SETS_STORE, METADATA_STORE], 'readwrite');
        let outcome, failure;
        tx.oncomplete = () => resolve(outcome);
        tx.onerror = (event) => { failure = tx.error || event?.target?.error || failure; };
        tx.onabort = () => reject(failure || tx.error || new Error('IndexedDB transaction aborted'));
        const fail = (error) => { failure = error; tx.abort(); };
        try {
          const store = tx.objectStore(SETS_STORE), metadata = tx.objectStore(METADATA_STORE);
          const read = store.getAll();
          read.onsuccess = () => {
            try {
              const current = read.result.filter((row) => String(row.user_id ?? 'guest') === uid);
              const merged = mergeSetChangeRows(base, next, current, true);
              if (!merged) {
                outcome = { status: 'conflict', sets: current };
                return; // Read-only outcome in the same readwrite transaction.
              }
              const byId = setChangeMap(current), finalIds = new Set(merged.map((row) => row.id));
              const removed = current.filter((row) => !finalIds.has(row.id));
              const changed = [];
              const sets = merged.map((row) => {
                const old = byId.get(row.id);
                if (old && equalSetChangeValue(setChangeContent(old, true), setChangeContent(row, true))) return old;
                const saved = { ...row, user_id: uid, _rev: (Number(old?._rev) || 0) + 1, updatedAt: Date.now() };
                changed.push(saved);
                return saved;
              });
              const revisionKey = `data_rev_${uid}`;
              const revRead = metadata.get(revisionKey);
              revRead.onsuccess = () => {
                try {
                  const dirty = changed.length > 0 || removed.length > 0;
                  const revision = (Number(revRead.result?.value) || 0) + (dirty ? 1 : 0);
                  for (const row of removed) store.delete([uid, row.id]);
                  for (const row of changed) store.put(row);
                  if (dirty) metadata.put({ key: revisionKey, value: revision, updatedAt: Date.now() });
                  outcome = { status: 'saved', sets, revision };
                } catch (error) { fail(error); }
              };
            } catch (error) { fail(error); }
          };
        } catch (error) { fail(error); }
      });
    });
}

const indexedDbStore = {
  DB_NAME,
  DB_VERSION,
  LEGACY_SETS_STORE,
  LEGACY_FOLDERS_STORE,
  SETS_STORE,
  USER_SETS_STORE,
  FOLDERS_STORE,
  USER_FOLDERS_STORE,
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
  commitSetChanges,
  deleteSet,
  atomicDeleteSet,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  deleteMetadata,
  clearStore,
  withStorageLock,
  acquireIdbLeaseLock,
  acquireSyncLeader,
  onStorageInvalidation,
  broadcastStorageEvent,
  getBroadcastChannel,
};

export default indexedDbStore;
