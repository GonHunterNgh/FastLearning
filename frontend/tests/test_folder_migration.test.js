import test from 'node:test';
import assert from 'node:assert/strict';
import {
  migrateAndEnsureFolders,
  deleteFolderSafe,
  DEFAULT_FOLDER_ID,
  DEMO_FOLDER_ID,
  DEMO_SET_IDS,
} from '../src/services/exportFolderEngine.js';

test('migrateAndEnsureFolders puts demo sets into Demo Folder for guest with no folders', () => {
  const sets = [
    { id: 'set-guest-trial', title: 'Trải nghiệm nhanh (Demo 6 từ)' },
    { id: 'set-guest-fun-daily', title: 'Từ vựng Giao tiếp Hàng ngày (Demo 6 từ)' },
  ];
  const folders = [];

  const result = migrateAndEnsureFolders(sets, folders);
  assert.equal(result.length, 1);
  assert.equal(result[0].id, DEMO_FOLDER_ID);
  assert.equal(result[0].name, 'Thư mục Demo');
  assert.deepEqual(result[0].setIds, DEMO_SET_IDS);
});

test('migrateAndEnsureFolders puts unassigned user sets into Default Folder and keeps assigned sets intact', () => {
  const sets = [
    { id: 'set-assigned-1', title: 'IELTS Vocabulary' },
    { id: 'set-assigned-2', title: 'TOEIC Prep' },
    { id: 'set-unassigned-1', title: 'Oxford 3000' },
  ];
  const folders = [
    { id: 'f-exam', name: 'Exam Prep', setIds: ['set-assigned-1', 'set-assigned-2'] },
  ];

  const result = migrateAndEnsureFolders(sets, folders);
  assert.equal(result.length, 2);

  const examFolder = result.find((f) => f.id === 'f-exam');
  assert.ok(examFolder);
  assert.deepEqual(examFolder.setIds, ['set-assigned-1', 'set-assigned-2']);

  const defaultFolder = result.find((f) => f.id === DEFAULT_FOLDER_ID || f.name === 'Thư mục mặc định');
  assert.ok(defaultFolder);
  assert.equal(defaultFolder.name, 'Thư mục mặc định');
  assert.deepEqual(defaultFolder.setIds, ['set-unassigned-1']);
});

test('deleteFolderSafe moves unique sets to Default Folder instead of losing them', () => {
  const folders = [
    { id: 'f-1', name: 'Old Folder', setIds: ['set-unique-1', 'set-shared'] },
    { id: 'f-2', name: 'Other Folder', setIds: ['set-shared'] },
  ];

  const updated = deleteFolderSafe(folders, 'f-1');
  assert.equal(updated.length, 2); // f-2 and newly created Default Folder

  const otherFolder = updated.find((f) => f.id === 'f-2');
  assert.ok(otherFolder);
  assert.deepEqual(otherFolder.setIds, ['set-shared']);

  const defaultFolder = updated.find((f) => f.id === DEFAULT_FOLDER_ID || f.name === 'Thư mục mặc định');
  assert.ok(defaultFolder);
  assert.deepEqual(defaultFolder.setIds, ['set-unique-1']);
});
