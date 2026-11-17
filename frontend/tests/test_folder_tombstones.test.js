import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDeletedFolderIds,
  addDeletedFolderId,
  unmarkDeletedFolderId,
  getFolders,
  saveFolders,
  STORAGE_KEY_DELETED_FOLDERS,
} from '../src/services/storage.js';

// Setup mock localStorage in Node.js test environment if not present
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] || null,
  };
}

test('Storage folder tombstones: add, get, unmark deleted folder ids', () => {
  localStorage.removeItem(STORAGE_KEY_DELETED_FOLDERS);

  assert.deepEqual(getDeletedFolderIds(), []);

  addDeletedFolderId('folder-xyz');
  assert.deepEqual(getDeletedFolderIds(), ['folder-xyz']);

  // Adding duplicate should not duplicate
  addDeletedFolderId('folder-xyz');
  assert.deepEqual(getDeletedFolderIds(), ['folder-xyz']);

  addDeletedFolderId('folder-abc');
  assert.deepEqual(getDeletedFolderIds(), ['folder-xyz', 'folder-abc']);

  unmarkDeletedFolderId('folder-xyz');
  assert.deepEqual(getDeletedFolderIds(), ['folder-abc']);
});

test('Legacy global tombstones migrate only to the guest partition', async () => {
  localStorage.clear();
  localStorage.setItem('quizlet_deleted_set_ids_v1', JSON.stringify(['legacy-set']));
  localStorage.setItem(STORAGE_KEY_DELETED_FOLDERS, JSON.stringify(['legacy-folder']));

  const storageModule = await import('../src/services/storage.js');
  assert.deepEqual(storageModule.getDeletedSetIds('guest'), ['legacy-set']);
  assert.deepEqual(storageModule.getDeletedFolderIds('guest'), ['legacy-folder']);

  localStorage.setItem('quizfast_user_v1', JSON.stringify({ id: 'user-b' }));
  assert.deepEqual(storageModule.getDeletedSetIds('user-b'), []);
  assert.deepEqual(storageModule.getDeletedFolderIds('user-b'), []);
});

test('getFolders and saveFolders strictly exclude deleted folders to prevent resurrection', () => {
  localStorage.removeItem(STORAGE_KEY_DELETED_FOLDERS);
  addDeletedFolderId('folder-deleted-1');

  const sampleFolders = [
    { id: 'folder-live-1', name: 'Live Folder', setIds: [] },
    { id: 'folder-deleted-1', name: 'Deleted Folder', setIds: [] },
  ];

  saveFolders(sampleFolders);

  const loaded = getFolders();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, 'folder-live-1');
  assert.equal(loaded.find((f) => f.id === 'folder-deleted-1'), undefined);
});
