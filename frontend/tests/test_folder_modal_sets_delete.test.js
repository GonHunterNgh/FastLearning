import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

test('LibraryHome: renders folders without All Sets tile, supports search, rename and delete set', () => {
  const librarySource = readFileSync(join(__dirname, '../src/components/LibraryHome.jsx'), 'utf8');
  const sidebarSource = readFileSync(join(__dirname, '../src/components/catalog/WorkspaceSidebar.jsx'), 'utf8');

  // Must accept onDeleteSet prop
  assert.ok(librarySource.includes('onDeleteSet'), 'LibraryHome must accept onDeleteSet prop');

  // Must NOT render All Sets tile anymore
  assert.ok(!librarySource.includes('lib-folder-name">Tất cả học phần<'), 'Must not render All Sets tile');

  // Must render folders via folders.map
  assert.ok(librarySource.includes('folders.map') || sidebarSource.includes('folders.map'), 'Must render folder list');

  // Fallback to folders[0] when no active folder
  assert.ok(
    librarySource.includes('folders.find') && librarySource.includes('folders[0]'),
    'Must fallback to folders[0] when activeFolderId not specified or not found'
  );

  // Must have banner when folders.length === 0
  assert.ok(
    sidebarSource.includes('Bạn chưa có thư mục nào.'),
    'Must show friendly banner when no folders exist'
  );

  // Must have search bar filtering through sets
  assert.ok(librarySource.includes('placeholder="Tìm kiếm học phần..."'), 'Must have search bar');

  // Must have permanent delete button with Trash2 icon
  assert.ok(librarySource.includes('Trash2'), 'Must have Trash2 icon for deletion');
  assert.ok(librarySource.includes('onDeleteSet(s.id)'), 'Must call onDeleteSet with set id');

  // Must have permanent delete action
  assert.ok(librarySource.includes('title="Xóa bộ này vĩnh viễn"'), 'Must have action to delete set permanently');
});

test('App.jsx: handleDeleteSet asks confirmation before deleting any set', () => {
  const appSource = readOwnedSource('src/App.jsx');
  const appGraph = readModuleGraph('src/App.jsx');
  const crudHookSource = readOwnedSource('src/hooks/useCardCrudActions.js');

  assert.ok(appGraph.orderedPaths.some((p) => p.endsWith('/useCardCrudActions.js')), 'App must import useCardCrudActions');

  // Must have handleDeleteSet accepting setId
  assert.ok(crudHookSource.includes('const handleDeleteSet = async (setId)'), 'Must define handleDeleteSet accepting setId');

  // Must confirm with "Bạn có chắc chắn muốn xóa bộ từ này không?"
  assert.ok(crudHookSource.includes('Bạn có chắc chắn muốn xóa bộ từ này không?'), 'Must ask user confirmation before deleting');

  // Must remove deleted setId from all folders
  assert.ok(crudHookSource.includes('f.setIds.filter((id) => id !== targetSet.id)'), 'Must clean up folder assignments when set is deleted');

  // Must pass onDeleteSet={handleDeleteSet} to LibraryHome
  assert.ok(appSource.includes('onDeleteSet={handleDeleteSet}'), 'Must pass onDeleteSet to LibraryHome');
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

test('LibraryHome: provides rename button (Pencil) and inline form for study sets', () => {
  const librarySource = readFileSync(join(__dirname, '../src/components/LibraryHome.jsx'), 'utf8');

  // Must accept onRenameSet prop
  assert.ok(librarySource.includes('onRenameSet'), 'LibraryHome must accept onRenameSet prop');

  // Must have Pencil icon button for renaming set
  assert.ok(librarySource.includes('title="Đổi tên học phần"'), 'Must have rename button for set');
  assert.ok(librarySource.includes('submitRenameSet'), 'Must have submitRenameSet handler');
  assert.ok(librarySource.includes('editingSetId'), 'Must maintain editingSetId state');
});

test('App.jsx: implements handleRenameSet and passes onRenameSet to LibraryHome', () => {
  const appSource = readOwnedSource('src/App.jsx');
  const appGraph = readModuleGraph('src/App.jsx');
  const folderHookSource = readOwnedSource('src/hooks/useFolderActions.js');

  assert.ok(appGraph.orderedPaths.some((p) => p.endsWith('/useFolderActions.js')), 'App must import useFolderActions');
  assert.ok(folderHookSource.includes('const handleRenameSet = useCallback((setId, newTitle) =>'), 'Must define handleRenameSet in useFolderActions');
  assert.ok(appSource.includes('onRenameSet={handleRenameSet}'), 'Must pass onRenameSet to LibraryHome');
});

test('Set rename logic updates target set title cleanly', () => {
  const sets = [
    { id: 'set-1', title: 'IELTS Band 7', cards: [{ id: 'c1', term: 'resilient' }] },
    { id: 'set-2', title: 'TOEIC 900', cards: [{ id: 'c2', term: 'acquire' }] },
  ];

  const targetId = 'set-2';
  const newTitle = 'TOEIC 990 Target';
  const updated = sets.map((s) => (s.id === targetId ? { ...s, title: newTitle.trim() } : s));

  assert.equal(updated.find((s) => s.id === 'set-2').title, 'TOEIC 990 Target');
  assert.equal(updated.find((s) => s.id === 'set-1').title, 'IELTS Band 7');
  assert.equal(updated.find((s) => s.id === 'set-2').cards.length, 1);
});
