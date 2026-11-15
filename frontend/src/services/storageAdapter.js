/**
 * storageAdapter.js
 * 
 * Tầng chuyển đổi lưu trữ (Storage Adapter) cho QuizFast (Phase 2).
 * Cung cấp giao diện bất đồng bộ (Promise-based Async Interface) kết nối IndexedDB,
 * đồng thời duy trì Dual-Write an toàn với LocalStorage và giữ cầu nối đồng bộ tương thích ngược.
 * 
 * Set writes journal immutable intent before yielding, then commit a three-way
 * field CAS. Web Locks serialize owner backup publication and LS-only fallback.
 * Pending conflicts reject and remain recoverable; no last-writer-wins retry.
 * Synchronous legacy bridges remain for callers not yet migrated by the parent.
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
  commitSetChanges,
  mergeSetChangeRows,
  getAllFolders,
  putAllFolders,
  getMetadata,
  setMetadata,
  withStorageLock,
  acquireSyncLeader,
  broadcastStorageEvent,
} from './indexedDbStore.js';

let activeSource = 'localStorage';
const knownSets = new Map();
const ownerLock = uid => `quizfast_storage_${uid}`;
const journalPrefix = uid => `quizfast_pending_sets_${encodeURIComponent(uid)}:`;
const fallbackKey = uid => `quizfast_fallback_sets_${encodeURIComponent(uid)}`;
let operationSequence = 0;
const scheduledWrites = new Map();

function remember(uid, sets) {
  knownSets.set(uid, structuredClone(sets));
  return sets;
}

function contentConflict() {
  return Object.assign(new Error('Storage content conflict; pending operation retained'), { code: 'STORAGE_CONFLICT' });
}

async function applyOperation(operation, key) {
  const { uid, baseSets, nextSets } = operation;
  const locks = globalThis.navigator?.locks;
  const commit = async () => {
    let receipt;
    try {
      receipt = await commitSetChanges(baseSets, nextSets, uid);
    } catch (error) {
      if (!locks?.request) throw new Error('Cannot persist without IndexedDB or Web Lock', { cause: error });
      const current = getSets(uid);
      const sets = mergeSetChangeRows(baseSets, nextSets, current);
      if (!sets) throw contentConflict();
      localStorage.setItem(`quizfast_sets_u_${uid}`, JSON.stringify(sets));
      localStorage.setItem(fallbackKey(uid), JSON.stringify({ uid, baseSets, nextSets, savedAt: Date.now() }));
      receipt = { status: 'saved', sets, revision: null };
      activeSource = 'localStorage';
    }
    if (receipt.status === 'conflict') throw contentConflict();
    if (receipt.revision !== null) activeSource = 'indexedDB';
    // Only receipts published while holding the shared owner Web Lock are backups.
    if (locks?.request) {
      try {
        if (receipt.revision !== null) {
          localStorage.setItem(`quizfast_sets_u_${uid}`, JSON.stringify(receipt.sets));
          localStorage.setItem(`quizfast_data_rev_${uid}`, String(receipt.revision));
        }
      } catch (_) { isBackupDegraded = true; }
    }
    if (receipt.revision !== null) {
      try { localStorage.removeItem(fallbackKey(uid)); } catch (_) { isBackupDegraded = true; }
    }
    try { localStorage.removeItem(key); } catch (_) { isBackupDegraded = true; }
    remember(uid, receipt.sets);
    broadcastStorageEvent('SETS_SAVED', { count: receipt.sets.length, userId: uid });
    return receipt.sets;
  };
  return locks?.request ? locks.request(ownerLock(uid), commit) : commit();
}

function persistOperation(baseSets, nextSets, uid) {
  const { operation, key } = createJournal(baseSets, nextSets, uid);
  return applyOperation(operation, key);
}

function createJournal(baseSets, nextSets, uid) {
  const operation = structuredClone({ uid, baseSets, nextSets });
  const key = `${journalPrefix(uid)}${Date.now()}-${String(++operationSequence).padStart(10, '0')}-${globalThis.crypto.randomUUID()}`;
  try { localStorage.setItem(key, JSON.stringify(operation)); }
  catch (_) { isBackupDegraded = true; } // IDB commit may still be durable.
  return { operation, key };
}

async function replayPending(uid) {
  let keys;
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
      .filter(key => key?.startsWith(journalPrefix(uid))).sort();
  } catch (_) { return; } // IDB remains usable when LS access is denied.
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const operation = JSON.parse(raw);
    if (operation.conflict === true) continue;
    if (operation.uid !== uid) throw new Error('Pending storage owner mismatch');
    try {
      await applyOperation(operation, key);
    } catch (error) {
      if (error?.code !== 'STORAGE_CONFLICT') throw error;
      // Keep the immutable operation recoverable, but poison it so every read
      // does not fail forever while another tab's content remains authoritative.
      try {
        localStorage.setItem(key, JSON.stringify({ ...operation, conflict: true, conflictAt: Date.now() }));
      } catch (_) { isBackupDegraded = true; }
    }
  }
}
let isBackupDegraded = false;

async function replayFallback(uid) {
  if (typeof localStorage === 'undefined') return null;
  let operation;
  try {
    const raw = localStorage.getItem(fallbackKey(uid));
    if (!raw) return null;
    operation = JSON.parse(raw);
    if (operation?.uid !== uid || !Array.isArray(operation.baseSets) || !Array.isArray(operation.nextSets)) return null;
  } catch {
    return null;
  }

  try {
    const receipt = await commitSetChanges(operation.baseSets, operation.nextSets, uid);
    if (receipt.status === 'conflict') {
      activeSource = 'localStorage';
      return { status: 'conflict', sets: operation.nextSets };
    }
    localStorage.removeItem(fallbackKey(uid));
    return receipt;
  } catch (error) {
    console.warn('[storageAdapter] fallback replay deferred:', error);
    return null;
  }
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
 * Seed missing sets without replacing existing content; replay pending intent.
 * @param {string|number|null} [userId=null]
 * @returns {Promise<{ isReady: boolean, source: string, storageMode: string }>}
 */
export async function initStorageAdapter(userId = null) {
  const uid = getEffectiveUserId(userId);
  const db = await openDatabase();
  activeSource = db ? 'indexedDB' : 'localStorage';
  if (db) await replayFallback(uid);
  if (db && !(await getMetadata(`migration_version_${uid}`))) {
    // Only seed absent IDs; existing content wins. CAS rejects racing insertions.
    const existing = await getAllSets(uid, { throwOnError: true });
    const additions = getSets(uid).filter(set => !existing.some(row => row.id === set.id));
    if (additions.length) {
      const receipt = await commitSetChanges([], additions, uid);
      if (receipt.status === 'conflict') throw contentConflict();
    }
    const folders = await getAllFolders(uid, { throwOnError: true });
    const localFolders = getFolders(uid);
    if (!folders.length && localFolders.length) await putAllFolders(localFolders, { userId: uid });
    await setMetadata(`migration_version_${uid}`, 2);
  }
  await getSetsAsync(uid);
  return { isReady: true, source: activeSource };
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
  activeSource = 'localStorage';
  isBackupDegraded = false;
  knownSets.clear();
  for (const state of scheduledWrites.values()) clearTimeout(state.timer);
  scheduledWrites.clear();
}

/**
 * Lấy danh sách bộ từ bất đồng bộ (Ưu tiên IndexedDB, fallback LocalStorage)
 * B25: Khi đọc IDB thành công, mảng rỗng [] là có căn cứ thẩm quyền (authoritative)
 * @param {string|number|null} [userId=null]
 * @returns {Promise<Array>}
 */
export async function getSetsAsync(userId = null) {
  const uid = getEffectiveUserId(userId);
  await replayPending(uid);
  if (activeSource === 'indexedDB') {
    try {
      const idbSets = await getAllSets(uid, { throwOnError: true });
      if (Array.isArray(idbSets)) {
        return remember(uid, idbSets);
      }
    } catch (err) {
      console.warn('[storageAdapter] getSetsAsync error, fallback to LS:', err);
    }
  }
  return remember(uid, getSets(uid));
}

/**
 * Lưu danh sách bộ từ bất đồng bộ (G2: Dual-Write ghi cả IndexedDB lẫn LocalStorage)
 * B47: Hủy scheduled write đang chờ của cùng owner để snapshot cũ không ghi đè save mới
 * B56: Revision strictly owner-specific
 * @param {Array} sets
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function saveSetsAsync(sets, userId = null, baseSets = undefined) {
  const uid = getEffectiveUserId(userId);
  const scheduled = scheduledWrites.get(uid);
  if (scheduled) {
    clearTimeout(scheduled.timer);
    scheduledWrites.delete(uid);
    try { localStorage.removeItem(scheduled.key); } catch (_) { isBackupDegraded = true; }
  }
  try {
    const saved = await persistOperation(baseSets ?? knownSets.get(uid) ?? getSets(uid), sets, uid);
    scheduled?.resolve(true);
    return true;
  } catch (error) {
    scheduled?.reject(error);
    throw error;
  }
}

export function scheduleSaveSetsAsync(sets, delayMs = 500, userId = null, baseSets = undefined) {
  const uid = getEffectiveUserId(userId);
  const existing = scheduledWrites.get(uid);
  if (existing) {
    const merged = mergeSetChangeRows(existing.baseSets, sets, existing.nextSets);
    if (merged) {
      existing.nextSets = structuredClone(merged);
      existing.operation.nextSets = structuredClone(merged);
      try { localStorage.setItem(existing.key, JSON.stringify(existing.operation)); } catch (_) { isBackupDegraded = true; }
      clearTimeout(existing.timer);
      existing.timer = setTimeout(() => flushScheduledWrite(uid, existing), Math.max(0, Number(delayMs) || 0));
      return existing.promise;
    }
    // A same-field edit cannot be safely coalesced; let the first batch settle,
    // then schedule the later edit against that durable snapshot.
    return existing.promise.then(() => scheduleSaveSetsAsync(sets, delayMs, uid, existing.nextSets));
  }

  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  const state = {
    baseSets: structuredClone(baseSets ?? knownSets.get(uid) ?? getSets(uid)),
    nextSets: structuredClone(sets),
    promise,
    resolve: resolvePromise,
    reject: rejectPromise,
    timer: null,
  };
  const journal = createJournal(state.baseSets, state.nextSets, uid);
  state.operation = journal.operation;
  state.key = journal.key;
  state.timer = setTimeout(() => flushScheduledWrite(uid, state), Math.max(0, Number(delayMs) || 0));
  scheduledWrites.set(uid, state);
  return promise;
}

async function flushScheduledWrite(uid, state) {
  if (scheduledWrites.get(uid) !== state) return;
  scheduledWrites.delete(uid);
  try {
    const saved = await applyOperation(state.operation, state.key);
    state.resolve(true);
  } catch (error) {
    state.reject(error);
  }
}

export async function updateCardSRSAsync(sets, setId, cardId, srsData, userId = null, previousSrs = undefined) {
  const uid = getEffectiveUserId(userId);
  const scheduled = scheduledWrites.get(uid);
  if (scheduled) {
    const scheduledSet = scheduled.nextSets.find(set => set.id === setId);
    const scheduledCard = scheduledSet?.cards?.find(item => item.id === cardId);
    if (scheduledCard) {
      if (previousSrs !== undefined
        && JSON.stringify(scheduledCard.srs ?? null) !== JSON.stringify(previousSrs ?? null)) {
        throw contentConflict();
      }
      scheduledCard.srs = structuredClone(srsData);
      scheduled.operation.nextSets = structuredClone(scheduled.nextSets);
      clearTimeout(scheduled.timer);
      scheduledWrites.delete(uid);
      return applyOperation(scheduled.operation, scheduled.key).then((saved) => {
        scheduled.resolve(true);
        return saved;
      }, (error) => {
        scheduled.reject(error);
        throw error;
      });
    }
  }
  let base = previousSrs !== undefined
    ? structuredClone(Array.isArray(sets) ? sets : (knownSets.get(uid) ?? getSets(uid)))
    : structuredClone(knownSets.get(uid) ?? getSets(uid));
  // Callers that omit previousSrs are asking for a best-effort current-card
  // update. Refresh the durable IDB snapshot first so an older RAM/LS copy does
  // not manufacture a same-field conflict.
  if (previousSrs === undefined) {
    try {
      const durable = await getAllSets(uid, { throwOnError: true });
      if (durable.some(set => set.id === setId)) base = structuredClone(durable);
    } catch (_) {}
  }
  const card = base.find(set => set.id === setId)?.cards?.find(item => item.id === cardId);
  if (!card) throw new Error('Cannot persist SRS for missing card');
  if (arguments.length >= 6) {
    if (previousSrs === undefined) delete card.srs;
    else card.srs = structuredClone(previousSrs);
  }
  const next = structuredClone(base);
  next.find(set => set.id === setId).cards.find(item => item.id === cardId).srs = structuredClone(srsData);
  return persistOperation(base, next, uid);
}

/**
 * Delete set through content CAS, then remove its folder references.
 * @param {string} setId
 * @param {string|number|null} [userId=null]
 * @returns {Promise<boolean>}
 */
export async function deleteSetAsync(setId, userId = null) {
  if (!setId) return false;
  const uid = getEffectiveUserId(userId);
  const base = knownSets.get(uid) ?? getSets(uid);
  await persistOperation(base, base.filter(set => set.id !== setId), uid);
  const folders = (await getFoldersAsync(uid)).map(folder => ({ ...folder,
    setIds: folder.setIds?.filter(id => id !== setId),
  }));
  return saveFoldersAsync(folders, uid);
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
      await withStorageLock(ownerLock(uid), async () => {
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
export const getSetsSync = (userId = null) => {
  const uid = getEffectiveUserId(userId);
  return remember(uid, getSets(uid));
};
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
