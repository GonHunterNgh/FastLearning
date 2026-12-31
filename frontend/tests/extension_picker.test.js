import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const uiSharedPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'ui-shared.js');
const uiSharedSource = readFileSync(uiSharedPath, 'utf8');

function loadUiShared() {
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(uiSharedSource, sandbox);
  return sandbox.QuizFastUI;
}

const SAMPLE_FOLDERS = [
  { id: 'f-ielts', name: 'Ielts' },
  { id: 'f-ext', name: 'Sổ tay Extension' },
  { id: 'f-topic', name: 'Theo chủ đề' },
];

const SAMPLE_SETS = [
  { id: 's1', title: 'Buổi 7', cards: 42, folderIds: ['f-ielts'] },
  { id: 's2', title: 'Buổi 8', cards: 38, folderIds: ['f-ielts', 'f-topic'] },
  { id: 's3', title: 'Từ lưu nhanh', cards: 5, folderIds: ['f-ext'] },
  { id: 's4', title: 'Buổi 7', cards: 42, folderIds: [] },
];

test('Folder-First Step 1 returns folders first with default folder pinned on top and valid recent items', () => {
  const ui = loadUiShared();
  const model = ui.buildPickerModel({
    sets: SAMPLE_SETS,
    folders: SAMPLE_FOLDERS,
    recentIds: ['s1', 'deleted-id', 's3'],
    selectedId: 's1',
    defaultTarget: { folderId: 'f-ext', folderName: 'Sổ tay Extension', setId: 's3', setTitle: 'Từ lưu nhanh' },
  });

  assert.equal(model.view, 'folders');
  assert.equal(model.folderRows[0].name, 'Sổ tay Extension');
  assert.equal(model.folderRows.find((f) => f.id === 'f-ielts').setCount, 2);
  assert.equal(model.folderRows.find((f) => f.id === 'f-ielts').hasSelected, true);
  assert.equal(model.folderRows.find((f) => f.id === ui.UNGROUPED_FOLDER_ID).setCount, 1);
  assert.deepEqual(Array.from(model.recentItems, (i) => i.id), ['s1', 's3']);
});

test('Folder-First Step 2 drills into selected folder and shows only its sets', () => {
  const ui = loadUiShared();
  const model = ui.buildPickerModel({
    sets: SAMPLE_SETS,
    folders: SAMPLE_FOLDERS,
    activeFolderId: 'f-ielts',
    selectedId: 's1',
  });

  assert.equal(model.view, 'sets');
  assert.equal(model.activeFolder.name, 'Ielts');
  assert.deepEqual(Array.from(model.visibleItems, (i) => i.id), ['s1', 's2']);
  assert.equal(model.visibleItems[0].isSelected, true);
});

test('Search view filters across all folders, deduplicates by set.id, and attaches folderName badges', () => {
  const ui = loadUiShared();
  const duplicated = [...SAMPLE_SETS, { id: 's1', title: 'Buổi 7', cards: 42, folderIds: ['f-ielts'] }];
  const model = ui.buildPickerModel({
    sets: duplicated,
    folders: SAMPLE_FOLDERS,
    query: 'buổi 7',
  });

  assert.equal(model.view, 'search');
  assert.deepEqual(Array.from(model.visibleItems, (i) => i.id), ['s1', 's4']);
  assert.equal(model.visibleItems[0].folderName, 'Ielts');
  assert.equal(model.visibleItems[1].folderName, 'Chưa phân loại');
});

test('SVG speaker icon is a clean vector <svg> without ♪ or 🔊', () => {
  const ui = loadUiShared();
  assert.match(ui.ICONS.speaker, /<svg[^>]*>/);
  assert.doesNotMatch(ui.ICONS.speaker, /[♪🔊]/);
});

test('Review fixes: multi-folder search, fresh folderName preference, default set highlight & malformed folder safety', () => {
  const ui = loadUiShared();
  // 1. Multi-folder search finds s2 via its second folder ("Theo chủ đề")
  const multiSearch = ui.buildPickerModel({
    sets: SAMPLE_SETS,
    folders: [...SAMPLE_FOLDERS, { id: null, name: 'Broken' }],
    query: 'theo chủ đề',
  });
  assert.deepEqual(Array.from(multiSearch.visibleItems, (i) => i.id), ['s2']);

  // 2. Empty selectedId marks real defaultTarget.setId as isSelected
  const defaultHighlighted = ui.buildPickerModel({
    sets: SAMPLE_SETS,
    folders: SAMPLE_FOLDERS,
    selectedId: '',
    activeFolderId: 'f-ext',
    defaultTarget: { folderId: 'f-ext', folderName: 'Sổ tay Extension', setId: 's3', setTitle: 'Từ lưu nhanh' },
  });
  assert.equal(defaultHighlighted.visibleItems[0].id, 's3');
  assert.equal(defaultHighlighted.visibleItems[0].isSelected, true);

  // 3. formatDestinationParts prefers fresh renamed folderName over stale cached target.folderName
  const parts = ui.formatDestinationParts(
    { setId: 's1', setTitle: 'Buổi 7', folderName: 'Old Name' },
    SAMPLE_SETS,
    [{ id: 'f-ielts', name: 'IELTS Renamed' }]
  );
  assert.equal(parts.folderName, 'IELTS Renamed');
});
