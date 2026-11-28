export function mergeCloudChanges(snapshot, local, remote, options = {}) {
  const restoredSetIds = toIdSet(options?.restoredSetIds ?? options?.restored_set_ids);
  const restoredFolderIds = toIdSet(options?.restoredFolderIds ?? options?.restored_folder_ids);
  const equal = (a, b) => canonicalJson(a) === canonicalJson(b);
  function merge(base, ours, theirs, key = '') {
    if (equal(ours, theirs) || equal(base, theirs)) return ours;
    const activeRestored = key === 'sets' ? restoredSetIds : (key === 'folders' ? restoredFolderIds : null);
    if (equal(base, ours) && (!activeRestored || activeRestored.size === 0)) return theirs;
    if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs) && ['sets', 'folders', 'cards'].includes(key)) {
      const index = items => new Map(items.map(item => [String(item.id), item]));
      const b = index(base), o = index(ours), t = index(theirs);
      return [...new Set([...o.keys(), ...t.keys(), ...b.keys()])]
        .map(id => {
          if (activeRestored && activeRestored.has(id) && o.get(id) !== undefined && t.get(id) === undefined) {
            return o.get(id);
          }
          return merge(b.get(id), o.get(id), t.get(id));
        })
        .filter(item => item !== undefined);
    }
    if (base && ours && theirs && !Array.isArray(ours) && typeof ours === 'object' && typeof theirs === 'object') {
      const out = {};
      for (const field of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
        const value = merge(base[field], ours[field], theirs[field], field);
        if (value !== undefined) out[field] = value;
      }
      return out;
    }
    throw new Error('Có chỉnh sửa xung đột. Dữ liệu trên máy được giữ lại; kiểm tra trước khi đồng bộ.');
  }
  const base = { sets: Object.values(snapshot.sets).map(JSON.parse), folders: Object.values(snapshot.folders).map(JSON.parse) };
  return { sets: merge(base.sets, local.sets, remote.sets, 'sets'), folders: merge(base.folders, local.folders, remote.folders, 'folders') };
}

// ---- Task 7: delta sync — xác định set/folder dirty + id xóa tường minh ----
// Diff thuần, KHÔNG phụ thuộc network/storage — unit test bằng node --test.

// JSON với key sắp xếp: bất biến thứ tự field (mảng GIỮ NGUYÊN thứ tự).
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

// Ảnh chụp trạng thái đã đồng bộ: { sets: {id -> canonicalJson}, folders: {...} }.
export function snapshotFromCloudData(data) {
  const snapshot = { sets: {}, folders: {} };
  if (!data) return snapshot;
  for (const s of Array.isArray(data.sets) ? data.sets : []) {
    if (s && s.id) snapshot.sets[s.id] = canonicalJson(s);
  }
  for (const f of Array.isArray(data.folders) ? data.folders : []) {
    if (f && f.id) snapshot.folders[f.id] = canonicalJson(f);
  }
  return snapshot;
}

function toIdSet(val) {
  if (!val) return new Set();
  if (val instanceof Set) return new Set([...val].map(String));
  if (Array.isArray(val)) return new Set(val.map(String));
  return new Set();
}

// So snapshot gần nhất với state hiện tại -> chỉ phần dirty + id vắng mặt có chủ đích xóa.
export function buildSyncDelta(prevSnapshot, sets, folders, options = {}) {
  const prev = prevSnapshot || { sets: {}, folders: {} };
  const next = { sets: {}, folders: {} };
  const changedSets = [];
  const changedFolders = [];

  const explicitSetDeletions = toIdSet(
    options?.deletedSetIds ?? options?.deleted_set_ids ?? options?.explicitDeletedSetIds
  );
  const explicitFolderDeletions = toIdSet(
    options?.deletedFolderIds ?? options?.deleted_folder_ids ?? options?.explicitFolderDeletions
  );
  const restoredSetIds = toIdSet(options?.restoredSetIds ?? options?.restored_set_ids);
  const restoredFolderIds = toIdSet(options?.restoredFolderIds ?? options?.restored_folder_ids);

  for (const s of Array.isArray(sets) ? sets : []) {
    if (!s || !s.id) continue;
    const json = canonicalJson(s);
    next.sets[s.id] = json;
    if (prev.sets[s.id] !== json || restoredSetIds.has(String(s.id))) changedSets.push(s);
  }
  for (const f of Array.isArray(folders) ? folders : []) {
    if (!f || !f.id) continue;
    const json = canonicalJson(f);
    next.folders[f.id] = json;
    if (prev.folders[f.id] !== json || restoredFolderIds.has(String(f.id))) changedFolders.push(f);
  }

  // Chỉ xóa khi:
  // 1. Có trong confirmed snapshot (Object.keys(prev.sets))
  // 2. Có trong explicit tombstones (explicitSetDeletions.has(id))
  // 3. Vắng mặt trong local data (!(id in next.sets)) - local ID thắng tombstone
  const deleted_set_ids = Object.keys(prev.sets || {}).filter(
    (id) => explicitSetDeletions.has(String(id)) && !(id in next.sets)
  );
  const deleted_folder_ids = Object.keys(prev.folders || {}).filter(
    (id) => explicitFolderDeletions.has(String(id)) && !(id in next.folders)
  );

  // Snapshot commit phải giữ lại các bản ghi cũ bị bỏ sót mà không có ý định xóa
  // (ví dụ: load rỗng, load subset cục bộ khi chưa hydrate xong)
  for (const id of Object.keys(prev.sets || {})) {
    if (!(id in next.sets) && !deleted_set_ids.includes(id)) {
      next.sets[id] = prev.sets[id];
    }
  }
  for (const id of Object.keys(prev.folders || {})) {
    if (!(id in next.folders) && !deleted_folder_ids.includes(id)) {
      next.folders[id] = prev.folders[id];
    }
  }

  const changed =
    changedSets.length > 0 ||
    changedFolders.length > 0 ||
    deleted_set_ids.length > 0 ||
    deleted_folder_ids.length > 0;

  return {
    sets: changedSets,
    folders: changedFolders,
    deleted_set_ids,
    deleted_folder_ids,
    changed,
    snapshot: next,
  };
}
