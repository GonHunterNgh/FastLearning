import test from 'node:test';
import assert from 'node:assert/strict';
import {
  migrateAndEnsureFolders,
  deleteFolderSafe,
  DEFAULT_FOLDER_ID,
  DEMO_FOLDER_ID,
  DEMO_SET_IDS,
} from '../src/services/exportFolderEngine.js';

test('migrateAndEnsureFolders does not auto-create Demo folder for orphaned demo sets', () => {
  const sets = [
    { id: 'set-guest-trial', title: 'Trải nghiệm nhanh (6 từ mẫu)' },
    { id: 'set-guest-fun-daily', title: 'Từ vựng Giao tiếp Hàng ngày (6 từ mẫu)' },
  ];
  const folders = [];

  const result = migrateAndEnsureFolders(sets, folders);
  assert.equal(result.length, 0);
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
  assert.equal(result.length, 1);

  const examFolder = result.find((f) => f.id === 'f-exam');
  assert.ok(examFolder);
  assert.deepEqual(examFolder.setIds, ['set-assigned-1', 'set-assigned-2']);
});

test('deleteFolderSafe moves unique sets to remaining folder without creating immortal Default Folder', () => {
  const folders = [
    { id: 'f-1', name: 'Old Folder', setIds: ['set-unique-1', 'set-shared'] },
    { id: 'f-2', name: 'Other Folder', setIds: ['set-shared'] },
  ];

  const updated = deleteFolderSafe(folders, 'f-1');
  assert.equal(updated.length, 1); // Chỉ còn đúng f-2, không tạo thư mục mặc định bất tử

  const otherFolder = updated.find((f) => f.id === 'f-2');
  assert.ok(otherFolder);
  assert.ok(otherFolder.setIds.includes('set-shared'));
  assert.ok(otherFolder.setIds.includes('set-unique-1'), 'Bộ từ mồ côi phải được chuyển vào thư mục còn lại');

  const defaultFolder = updated.find((f) => f.id === DEFAULT_FOLDER_ID || f.name === 'Thư mục mặc định');
  assert.equal(defaultFolder, undefined, 'Không được tự động sinh lại Thư mục mặc định khi đã có thư mục khác');
});

test('deleteFolderSafe fallback: when deleting last folder and sets exist, provides 1 default folder containing all sets', () => {
  const sets = [
    { id: 'set-1', title: 'Set 1' },
    { id: 'set-2', title: 'Set 2' },
  ];
  const folders = [
    { id: 'f-only', name: 'Only Folder', setIds: ['set-1'] },
  ];

  const updated = deleteFolderSafe(folders, 'f-only', sets);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].name, 'Thư mục mặc định');
  assert.ok(updated[0].setIds.includes('set-1'));
  assert.ok(updated[0].setIds.includes('set-2'));
});

test('deleteFolderSafe when deleting last folder and no sets exist returns empty array', () => {
  const sets = [];
  const folders = [
    { id: 'f-empty', name: 'Empty Folder', setIds: [] },
  ];

  const updated = deleteFolderSafe(folders, 'f-empty', sets);
  assert.equal(updated.length, 0);
});

test('migrateAndEnsureFolders renames legacy "Thư mục Demo" to "Thư mục Mẫu" on load for DEMO_FOLDER_ID', () => {
  const sets = [
    { id: 'set-guest-trial', title: '6 từ mẫu' },
  ];
  const folders = [
    { id: DEMO_FOLDER_ID, name: 'Thư mục Demo', setIds: ['set-guest-trial'] },
  ];

  const updated = migrateAndEnsureFolders(sets, folders);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, DEMO_FOLDER_ID);
  assert.equal(updated[0].name, 'Thư mục Mẫu');
});
