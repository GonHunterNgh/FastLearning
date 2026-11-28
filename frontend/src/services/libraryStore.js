/**
 * libraryStore.js
 *
 * Dedicated IndexedDB storage & API client for QuizFast's Built-In Vocabulary Library.
 * - NEVER writes library sets into localStorage (`quizfast_sets_u_*`) to protect the 5MB quota.
 * - NEVER touches `/api/sync/data` or `/api/sync/delta`.
 * - Caches manifest, hydrated sets (invalidated by version), cross-set lemma SRS map,
 *   and durable offline review queue in IndexedDB `quizfast_library_v1` (with memory fallback).
 */

import { getAuthToken } from './auth.js';
import { calculateNextReviewIPU, getTodayDateString } from './srsEngine.js';

const LIB_DB_NAME = 'quizfast_library_v1';
const LIB_DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_SETS = 'sets';
const STORE_QUEUE = 'queue';

let dbPromise = null;
const memoryKv = new Map();
const memorySets = new Map();
const memoryQueue = new Map();
const progressListeners = new Set();
let opSeqCounter = 0;
const flushChainsByUser = new Map();
const inFlightOpIds = new Set();
const progressGenByLemma = new Map();

function isIdbAvailable() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openLibDb() {
  if (!isIdbAvailable()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(LIB_DB_NAME, LIB_DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(STORE_SETS)) db.createObjectStore(STORE_SETS, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(STORE_QUEUE)) db.createObjectStore(STORE_QUEUE, { keyPath: 'client_op_id' });
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(storeName, key) {
  const db = await openLibDb();
  if (!db) {
    if (storeName === STORE_KV) return memoryKv.get(key) ?? null;
    if (storeName === STORE_SETS) return memorySets.get(key) ?? null;
    return memoryQueue.get(key) ?? null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(storeName, record) {
  const db = await openLibDb();
  if (!db) {
    if (storeName === STORE_KV) memoryKv.set(record.key, record);
    else if (storeName === STORE_SETS) memorySets.set(record.key, record);
    else memoryQueue.set(record.client_op_id, record);
    return true;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(storeName, key) {
  const db = await openLibDb();
  if (!db) {
    if (storeName === STORE_KV) memoryKv.delete(key);
    else if (storeName === STORE_SETS) memorySets.delete(key);
    else memoryQueue.delete(key);
    return true;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbGetAll(storeName) {
  const db = await openLibDb();
  if (!db) {
    if (storeName === STORE_QUEUE) return Array.from(memoryQueue.values());
    if (storeName === STORE_SETS) return Array.from(memorySets.values());
    return Array.from(memoryKv.values());
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function authHeaders(extra = {}) {
  const token = getAuthToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

export function generateOpId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function subscribeLibraryProgress(listener) {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

function notifyProgress(detail) {
  progressListeners.forEach((fn) => {
    try {
      fn(detail);
    } catch {}
  });
}

export function getSavedHomeTab(userId = 'guest') {
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(`quizfast_home_tab__${userId || 'guest'}`);
      if (val === 'catalog' || val === 'my_sets' || val === 'attribution') return val;
    }
  } catch {}
  return null;
}

export function saveHomeTab(userId = 'guest', tab = 'catalog') {
  try {
    if (typeof localStorage !== 'undefined' && (tab === 'catalog' || tab === 'my_sets')) {
      localStorage.setItem(`quizfast_home_tab__${userId || 'guest'}`, tab);
    }
  } catch {}
}

export async function getCachedLemmaProgressMap(userId = 'guest') {
  const rec = await idbGet(STORE_KV, `progress:${userId}`);
  return rec && typeof rec.value === 'object' && rec.value ? rec.value : {};
}

export async function saveCachedLemmaProgressMap(userId = 'guest', map = {}) {
  await idbPut(STORE_KV, { key: `progress:${userId}`, value: map, updatedAt: Date.now() });
}

export async function getCachedLemmaStars(userId = 'guest') {
  const rec = await idbGet(STORE_KV, `stars:${userId}`);
  return new Set(Array.isArray(rec?.value) ? rec.value : []);
}

export async function saveCachedLemmaStars(userId = 'guest', starSet) {
  await idbPut(STORE_KV, { key: `stars:${userId}`, value: Array.from(starSet || []), updatedAt: Date.now() });
}

export async function fetchLibraryManifest({ userId = 'guest', forceRefresh = false } = {}) {
  const cacheKey = `manifest:${userId}`;
  const cached = await idbGet(STORE_KV, cacheKey);
  const headers = authHeaders();
  if (!forceRefresh && cached?.etag) {
    headers['If-None-Match'] = cached.etag;
  }
  try {
    const res = await fetch('/api/library/manifest', { headers });
    if (res.status === 304 && cached?.value) {
      return cached.value;
    }
    if (!res.ok) {
      if (cached?.value) return cached.value;
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const etag = res.headers.get('etag') || res.headers.get('ETag') || null;
    await idbPut(STORE_KV, { key: cacheKey, value: data, etag, updatedAt: Date.now() });
    return data;
  } catch (err) {
    if (cached?.value) return cached.value;
    throw err;
  }
}

export async function fetchLibrarySetDetail(setId, { userId = 'guest', expectedVersion = null } = {}) {
  const cacheKey = `${userId}:${setId}`;
  const progGenSnap = new Map(progressGenByLemma);
  const cached = await idbGet(STORE_SETS, cacheKey);
  try {
    const res = await fetch(`/api/library/sets/${encodeURIComponent(setId)}`, {
      headers: authHeaders(),
    });
    if (!res.ok) {
      if (cached?.value && (!expectedVersion || cached.value.version === expectedVersion)) {
        return cached.value;
      }
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    await idbPut(STORE_SETS, { key: cacheKey, value: data, updatedAt: Date.now() });

    // Merge server SRS & stars into local cross-set cache
    if (!data.isPreview && Array.isArray(data.cards) && userId !== 'guest') {
      const starSet = await getCachedLemmaStars(userId);
      let progChanged = false;
      let starChanged = false;
      const pendingOps = (await idbGetAll(STORE_QUEUE)).filter((op) => String(op.user_id) === String(userId));
      const progressMap = await getCachedLemmaProgressMap(userId);
      for (const c of data.cards) {
        if (!c.lemmaId) continue;
        const genKey = `${userId}:${c.lemmaId}`;
        const hasPending = pendingOps.some((op) => op.lemma_id === c.lemmaId);
        if (c.srs && !hasPending && (progressGenByLemma.get(genKey) || 0) === (progGenSnap.get(genKey) || 0)) {
          progressMap[c.lemmaId] = c.srs;
          progChanged = true;
        }
        if (c.isStarred) {
          if (!starSet.has(c.lemmaId)) {
            starSet.add(c.lemmaId);
            starChanged = true;
          }
        } else if (starSet.has(c.lemmaId)) {
          starSet.delete(c.lemmaId);
          starChanged = true;
        }
      }
      if (progChanged) await saveCachedLemmaProgressMap(userId, progressMap);
      if (starChanged) await saveCachedLemmaStars(userId, starSet);
    }
    return data;
  } catch (err) {
    if (cached?.value) return cached.value;
    throw err;
  }
}

export async function fetchLibraryTopicView(track, topic) {
  const params = new URLSearchParams({ track, topic });
  const res = await fetch(`/api/library/topic-view?${params.toString()}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function searchLibraryApi({ q = '', track = '', topic = '', limit = 40, signal } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (track) params.set('track', track);
  if (topic) params.set('topic', topic);
  params.set('limit', String(limit));
  const res = await fetch(`/api/library/search?${params.toString()}`, {
    headers: authHeaders(),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function enrollLibrarySet(setId, body = {}) {
  const res = await fetch(`/api/library/enroll/${encodeURIComponent(setId)}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function unenrollLibrarySet(setId) {
  const res = await fetch(`/api/library/enroll/${encodeURIComponent(setId)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function forkLibrarySet(setId) {
  const res = await fetch(`/api/library/sets/${encodeURIComponent(setId)}/fork`, {
    method: 'POST',
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchLibraryAttribution() {
  const res = await fetch('/api/library/attribution');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchAdminReviewQueue({ status = 'needs_review', q = '', limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams({ status, limit: String(limit), offset: String(offset) });
  if (q) params.set('q', q);
  const res = await fetch(`/api/library/admin/review-queue?${params.toString()}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function patchAdminLemma(lemmaId, patch) {
  const res = await fetch(`/api/library/admin/lemmas/${encodeURIComponent(lemmaId)}`, {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Hydrates a LibrarySet detail into the exact StudySet shape consumed by
 * LearnMode, MatchMode, SpellingMode, and QuizMode.
 */
export function resolveLibrarySetForStudy(setDetail, lemmaProgressMap = {}, lemmaStarSet = null) {
  if (!setDetail) return null;
  const stars = lemmaStarSet instanceof Set ? lemmaStarSet : new Set(lemmaStarSet || []);
  const hasAuthoritativeStars = lemmaStarSet instanceof Set;
  const cards = (Array.isArray(setDetail.cards) ? setDetail.cards : []).map((card) => {
    const lid = card.lemmaId;
    const latestSrs = (lid && lemmaProgressMap[lid]) || card.srs;
    const isStarred = lid
      ? (hasAuthoritativeStars ? stars.has(lid) : (stars.has(lid) || Boolean(card.isStarred)))
      : Boolean(card.isStarred);
    return {
      ...card,
      id: card.id || `lib:${lid}`,
      lemmaId: lid,
      isLibraryCard: true,
      originSetId: '__library__',
      originSetTitle: setDetail.title,
      originBadge: '[Thư viện]',
      isStarred,
      ...(latestSrs ? { srs: latestSrs } : {}),
    };
  });
  return {
    ...setDetail,
    isLibrarySet: true,
    cards,
  };
}

export async function recordLemmaReview({
  userId = 'guest',
  lemmaId,
  isKnown,
  todayStr = getTodayDateString(),
  currentSrs = null,
  setId = null,
  lastPosition = null,
  clientOpId = null,
}) {
  if (!lemmaId) return null;
  const progressMap = await getCachedLemmaProgressMap(userId);
  const baseSrs = currentSrs || progressMap[lemmaId] || null;
  const nextSrs = calculateNextReviewIPU(baseSrs, Boolean(isKnown), todayStr);

  progressMap[lemmaId] = nextSrs;
  const genKey = `${String(userId)}:${lemmaId}`;
  progressGenByLemma.set(genKey, (progressGenByLemma.get(genKey) || 0) + 1);
  await saveCachedLemmaProgressMap(userId, progressMap);
  notifyProgress({ userId, lemmaId, srs: nextSrs, setId });

  if (userId !== 'guest') {
    const op = {
      client_op_id: clientOpId || generateOpId(),
      user_id: String(userId),
      lemma_id: lemmaId,
      op_type: 'review',
      seq: ++opSeqCounter,
      created_at: Date.now(),
      is_known: Boolean(isKnown),
      client_studied_date: String(todayStr).slice(0, 10),
      set_id: setId || null,
      last_position: typeof lastPosition === 'number' ? lastPosition : null,
    };
    await idbPut(STORE_QUEUE, op);
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      flushLemmaProgressQueue(userId).catch(() => {});
    }
  }
  return nextSrs;
}

export async function revertLemmaReview({
  userId = 'guest',
  lemmaId,
  previousSrs = null,
  targetClientOpId = null,
}) {
  if (!lemmaId) return null;
  const uid = String(userId);
  const progressMap = await getCachedLemmaProgressMap(uid);
  if (previousSrs && (previousSrs.stage > 0 || previousSrs.lastReviewedDate || previousSrs.firstStudiedDate)) {
    progressMap[lemmaId] = { ...previousSrs };
  } else {
    delete progressMap[lemmaId];
  }
  const genKey = `${uid}:${lemmaId}`;
  progressGenByLemma.set(genKey, (progressGenByLemma.get(genKey) || 0) + 1);
  await saveCachedLemmaProgressMap(uid, progressMap);
  notifyProgress({ userId: uid, lemmaId, srs: progressMap[lemmaId] || null, reverted: true });

  const allOps = await idbGetAll(STORE_QUEUE);
  const userOps = allOps.filter((op) => String(op.user_id) === uid);
  if (targetClientOpId) {
    const target = userOps.find((op) => op.client_op_id === targetClientOpId);
    if (target && !inFlightOpIds.has(targetClientOpId)) {
      await idbDelete(STORE_QUEUE, targetClientOpId);
    }
  } else {
    const target = userOps.filter((op) => op.op_type !== 'revert' && op.lemma_id === lemmaId && !inFlightOpIds.has(op.client_op_id))
      .sort((a, b) => (b.seq ?? b.created_at ?? 0) - (a.seq ?? a.created_at ?? 0))[0];
    if (target) await idbDelete(STORE_QUEUE, target.client_op_id);
  }

  if (uid !== 'guest') {
    const revertOp = {
      client_op_id: generateOpId(), user_id: uid, op_type: 'revert',
      reverts_op_id: targetClientOpId || null, lemma_id: lemmaId,
      previous_srs: progressMap[lemmaId] || null,
      seq: ++opSeqCounter, created_at: Date.now(),
    };
    await idbPut(STORE_QUEUE, revertOp);
    if (getAuthToken() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      flushLemmaProgressQueue(uid).catch(() => {});
    }
  }
  return progressMap[lemmaId] || null;
}

async function _flushOnce(uid) {
  if (uid === 'guest' || !getAuthToken()) return { flushed: 0 };
  let totalFlushed = 0;
  while (true) {
    const allOps = await idbGetAll(STORE_QUEUE);
    const userOps = allOps.filter((op) => String(op.user_id) === uid)
      .sort((a, b) => (a.seq ?? a.created_at ?? 0) - (b.seq ?? b.created_at ?? 0));
    if (!userOps.length) break;
    const first = userOps[0];
    if (first.op_type === 'revert') {
      inFlightOpIds.add(first.client_op_id);
      try {
        const res = await fetch(`/api/library/progress/${encodeURIComponent(first.lemma_id)}`, {
          method: 'PUT',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ client_op_id: first.client_op_id, previous_srs: first.previous_srs ?? null }),
        });
        if (res.ok || res.status === 404) {
          await idbDelete(STORE_QUEUE, first.client_op_id);
          totalFlushed += 1;
        } else if (res.status === 400 || res.status === 422) {
          console.warn('[libraryStore] Dropping invalid revert op', first.client_op_id, res.status);
          await idbDelete(STORE_QUEUE, first.client_op_id);
        } else {
          throw new Error(`HTTP ${res.status}`);
        }
      } finally {
        inFlightOpIds.delete(first.client_op_id);
      }
      continue;
    }

    const chunk = [];
    for (const op of userOps) {
      if (op.op_type === 'revert' || chunk.length >= 100) break;
      chunk.push(op);
    }
    const chunkIds = chunk.map((op) => op.client_op_id);
    chunkIds.forEach((id) => inFlightOpIds.add(id));
    const genSnap = new Map(progressGenByLemma);
    try {
      const lastOp = chunk[chunk.length - 1];
      const setPositions = {};
      for (const op of chunk) {
        if (op.set_id) {
          setPositions[op.set_id] = typeof op.last_position === 'number' ? op.last_position : 0;
        }
      }
      const res = await fetch('/api/library/progress/delta', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          set_id: lastOp.set_id || null,
          last_position: lastOp.last_position,
          set_positions: setPositions,
          ops: chunk.map((op) => ({
            client_op_id: op.client_op_id, lemma_id: op.lemma_id, is_known: op.is_known,
            client_studied_date: op.client_studied_date,
          })),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const acked = new Set(Array.isArray(data?.ackedOpIds) ? data.ackedOpIds : []);
      for (const opId of acked) {
        await idbDelete(STORE_QUEUE, opId);
        totalFlushed += 1;
      }
      if (data?.progress && typeof data.progress === 'object') {
        const remainingOps = (await idbGetAll(STORE_QUEUE)).filter((op) => String(op.user_id) === uid);
        const progressMap = await getCachedLemmaProgressMap(uid);
        for (const [lid, srs] of Object.entries(data.progress)) {
          const key = `${uid}:${lid}`;
          if ((progressGenByLemma.get(key) || 0) === (genSnap.get(key) || 0)
            && !remainingOps.some((op) => op.lemma_id === lid)) progressMap[lid] = srs;
        }
        await saveCachedLemmaProgressMap(uid, progressMap);
        notifyProgress({ userId: uid, progress: data.progress });
      }
      if (acked.size === 0) break;
    } finally {
      chunkIds.forEach((id) => inFlightOpIds.delete(id));
    }
  }
  return { flushed: totalFlushed };
}

export async function flushLemmaProgressQueue(userId = 'guest') {
  const uid = String(userId);
  const prev = flushChainsByUser.get(uid) || Promise.resolve();
  const current = prev.then(() => _flushOnce(uid), () => _flushOnce(uid));
  flushChainsByUser.set(uid, current.catch(() => {}));
  return current;
}

export async function toggleLemmaStar({ userId = 'guest', lemmaId, starred }) {
  if (!lemmaId) return false;
  const uid = String(userId);
  const starSet = await getCachedLemmaStars(uid);
  const prevStarred = starSet.has(lemmaId);
  if (starred) starSet.add(lemmaId);
  else starSet.delete(lemmaId);
  await saveCachedLemmaStars(uid, starSet);
  notifyProgress({ userId: uid, lemmaId, isStarred: Boolean(starred) });

  if (uid !== 'guest' && getAuthToken()) {
    try {
      const res = await fetch(`/api/library/stars/${encodeURIComponent(lemmaId)}`, {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ starred: Boolean(starred) }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      // Roll back optimistic local star if server write failed
      const rollbackSet = await getCachedLemmaStars(uid);
      if (prevStarred) rollbackSet.add(lemmaId);
      else rollbackSet.delete(lemmaId);
      await saveCachedLemmaStars(uid, rollbackSet);
      notifyProgress({ userId: uid, lemmaId, isStarred: prevStarred });
      throw err;
    }
  }
  return Boolean(starred);
}

export async function clearLibraryUserCache(userId) {
  if (!userId) return;
  const uid = String(userId);
  await Promise.all([
    idbDelete(STORE_KV, `manifest:${uid}`),
    idbDelete(STORE_KV, `progress:${uid}`),
    idbDelete(STORE_KV, `stars:${uid}`),
  ]);
  const allSets = await idbGetAll(STORE_SETS);
  const prefix = `${uid}:`;
  for (const entry of allSets) {
    if (typeof entry?.key === 'string' && entry.key.startsWith(prefix)) {
      await idbDelete(STORE_SETS, entry.key);
    }
  }
  const allOps = await idbGetAll(STORE_QUEUE);
  for (const op of allOps) {
    if (String(op?.user_id) === uid && op.client_op_id) {
      await idbDelete(STORE_QUEUE, op.client_op_id);
    }
  }
}

export async function getPendingQueueSize(userId = 'guest') {
  const allOps = await idbGetAll(STORE_QUEUE);
  return allOps.filter((op) => String(op.user_id) === String(userId)).length;
}

export function resetLibraryStoreMemoryForTests() {
  memoryKv.clear();
  memorySets.clear();
  memoryQueue.clear();
  progressListeners.clear();
  opSeqCounter = 0;
  flushChainsByUser.clear();
  inFlightOpIds.clear();
  progressGenByLemma.clear();
  dbPromise = null;
}
