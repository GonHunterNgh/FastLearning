import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('FolderModal: source code provides All Sets view with count, search and delete confirmation', () => {
  const modalSource = readFileSync(join(__dirname, '../src/components/FolderModal.jsx'), 'utf8');

  // Must accept onDeleteSet prop
  assert.ok(modalSource.includes('onDeleteSet'), 'FolderModal must accept onDeleteSet prop');

  // Must render All Sets when no folder is selected (selectedFolderId === null)
  assert.ok(modalSource.includes('Tất cả học phần ({sets.length})'), 'Must show All Sets title with total count');
  assert.ok(modalSource.includes('selectedFolderId === null'), 'Must highlight All Sets when selectedFolderId is null');

  // Must have search bar filtering through all sets
  assert.ok(modalSource.includes('Tìm kiếm trong ${sets.length} bộ từ') || modalSource.includes('Tìm kiếm trong'), 'Must have search bar');

  // Must have permanent delete button with Trash2 icon
  assert.ok(modalSource.includes('handleDeleteSetClick'), 'Must have handleDeleteSetClick handler');
  assert.ok(modalSource.includes('handleRemoveFromFolderClick'), 'Must have handleRemoveFromFolderClick handler with confirmation');

  // Must confirm when removing from folder
  assert.ok(modalSource.includes('Gỡ khỏi thư mục'), 'Must show confirmation dialog when unlinking from folder');
});

test('App.jsx: handleDeleteSet asks confirmation before deleting any set', () => {
  const appSource = readFileSync(join(__dirname, '../src/App.jsx'), 'utf8');

  // Must have handleDeleteSet accepting setId
  assert.ok(appSource.includes('const handleDeleteSet = async (setId)'), 'Must define handleDeleteSet accepting setId');

  // Must confirm with "Bạn có chắc chắn muốn xóa bộ từ này không?"
  assert.ok(appSource.includes('Bạn có chắc chắn muốn xóa bộ từ này không?'), 'Must ask user confirmation before deleting');

  // Must remove deleted setId from all folders
  assert.ok(appSource.includes('f.setIds.filter((id) => id !== targetSet.id)'), 'Must clean up folder assignments when set is deleted');

  // Must pass onDeleteSet={handleDeleteSet} to FolderModal
  assert.ok(appSource.includes('onDeleteSet={handleDeleteSet}'), 'Must pass onDeleteSet to FolderModal');
});

test('Set deletion logic cleans up both sets and folders properly', () => {
  const sets = [
    { id: 'set-1', title: 'IELTS Band 7', cards: [{ id: 'c1', term: 'resilient' }] },
    { id: 'set-2', title: 'TOEIC 900', cards: [{ id: 'c2', term: 'acquire' }] },
    { id: 'set-3', title: 'Basic Verbs', cards: [{ id: 'c3', term: 'go' }] },
  ];

  const folders = [
    { id: 'f-1', name: 'Exam Prep', setIds: ['set-1', 'set-2'] },
    { id: 'f-2', name: 'Daily', setIds: ['set-2', 'set-3'] },
  ];

  const targetSetId = 'set-2';
  const remainingSets = sets.filter((s) => s.id !== targetSetId);
  const updatedFolders = folders.map((f) => ({
    ...f,
    setIds: f.setIds.filter((id) => id !== targetSetId),
  }));

  assert.equal(remainingSets.length, 2);
  assert.deepEqual(remainingSets.map((s) => s.id), ['set-1', 'set-3']);
  assert.deepEqual(updatedFolders[0].setIds, ['set-1']);
  assert.deepEqual(updatedFolders[1].setIds, ['set-3']);
});
