// Tính danh sách id cần xóa dựa trên lần đồng bộ gần nhất thành công.
// Server KHÔNG suy diễn "payload thiếu = xóa" nữa — client gửi tường minh danh sách này.
export function computeDeletedIds(previousIds, items) {
  if (!previousIds) return [];
  const next = new Set((items || []).map((item) => item && item.id).filter(Boolean));
  return [...previousIds].filter((id) => !next.has(id));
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

// So snapshot gần nhất với state hiện tại -> chỉ phần dirty + id vắng mặt (xóa tường minh).
export function buildSyncDelta(prevSnapshot, sets, folders) {
  const prev = prevSnapshot || { sets: {}, folders: {} };
  const next = { sets: {}, folders: {} };
  const changedSets = [];
  const changedFolders = [];

  for (const s of Array.isArray(sets) ? sets : []) {
    if (!s || !s.id) continue;
    const json = canonicalJson(s);
    next.sets[s.id] = json;
    if (prev.sets[s.id] !== json) changedSets.push(s);
  }
  for (const f of Array.isArray(folders) ? folders : []) {
    if (!f || !f.id) continue;
    const json = canonicalJson(f);
    next.folders[f.id] = json;
    if (prev.folders[f.id] !== json) changedFolders.push(f);
  }

  const deleted_set_ids = Object.keys(prev.sets).filter((id) => !(id in next.sets));
  const deleted_folder_ids = Object.keys(prev.folders).filter((id) => !(id in next.folders));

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
