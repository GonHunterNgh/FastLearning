import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readModuleGraph, readOwnedSource } from './helpers/readSource.js';

// Chạy được từ cả repo root lẫn frontend/ (npm test đổi cwd) — cùng pattern test_header_theme.
const srcPath = (rel) => {
  const fromRoot = path.resolve('frontend', rel);
  return fs.existsSync(fromRoot) ? fromRoot : path.resolve(rel);
};

test('Header.jsx: uses custom accessible dropdown for study sets instead of native select', () => {
  const headerPath = srcPath('src/components/Header.jsx');
  const content = fs.readFileSync(headerPath, 'utf8');

  // Must not have native select for set-select-btn
  assert.doesNotMatch(content, /<select\s+className="set-select-btn"/, 'Should not render native <select> for set-select-btn');
  // Must render custom button with ChevronDown
  assert.match(content, /<button[^>]+className=\{`set-select-btn/, 'Should render custom button for set selection');
  assert.match(content, /<ChevronDown/, 'Should render ChevronDown icon inside trigger button');
  // Must render dropdown popover with role="listbox"
  assert.match(content, /className="set-select-dropdown"/, 'Should render set-select-dropdown container');
  assert.match(content, /role="listbox"/, 'Dropdown must have accessible role="listbox"');
  // Must handle empty state with message when folder is empty
  assert.match(content, /Thư mục này chưa có học phần nào\./, 'Must display empty folder message');
  assert.doesNotMatch(content, /onClearFolderFilter/, 'Must not offer action to clear folder filter');
});

test('Header.jsx: sets dropdown provides search filtering and quick actions', () => {
  const headerPath = srcPath('src/components/Header.jsx');
  const content = fs.readFileSync(headerPath, 'utf8');

  assert.match(content, /dropdownFilteredSets/, 'Must compute filtered sets for dropdown');
  assert.match(content, /set-dropdown-search-input/, 'Must render search input for finding sets');
  assert.match(content, /onOpenCreateSet/, 'Must have quick action to create new set');
  assert.match(content, /onOpenImport/, 'Must have quick action to import set');
});

test('App.jsx: batch import accumulates setsRef.current preventing stale closure deletion', () => {
  const content = readOwnedSource('src/App.jsx');
  const appGraph = readModuleGraph('src/App.jsx');
  const importHookSource = readOwnedSource('src/hooks/useBackgroundImportQueue.js');

  assert.ok(appGraph.orderedPaths.some((p) => p.endsWith('/useBackgroundImportQueue.js')), 'App must import useBackgroundImportQueue');
  assert.match(content, /const setsRef = useRef\(sets\);/, 'Must define setsRef');
  assert.match(content, /const foldersRef = useRef\(folders\);/, 'Must define foldersRef');
  assert.match(importHookSource, /setsRef\.current = updatedSets;/, 'Must update setsRef.current in batch import loop');
  assert.match(importHookSource, /syncUserData\(setsRef\.current, foldersRef\.current/, 'Must sync final accumulated setsRef at batch completion');
});

test('LibraryHome.jsx: folder set count strictly reflects valid available sets & App self-heals orphans', () => {
  const libraryPath = srcPath('src/components/LibraryHome.jsx');
  const content = fs.readFileSync(libraryPath, 'utf8');

  // Must filter folder count against available sets
  assert.match(content, /sets\.filter\(\(s\)\s*=>\s*ids\.has\(s\.id\)\)/, 'Folder count must strictly filter by available sets in sets array');
  assert.match(content, /folderCount\(f\)/, 'Tile must render computed folderCount');

  // App self-heals broken references silently
  const appPath = srcPath('src/App.jsx');
  const appContent = fs.readFileSync(appPath, 'utf8');
  assert.match(appContent, /f\.setIds\.filter\(\(id\)\s*=>\s*liveIds\.has\(id\)\)/, 'App must silently filter orphaned setIds against live sets');
});
