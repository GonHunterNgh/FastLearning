import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Header.jsx: uses custom accessible dropdown for study sets instead of native select', () => {
  const headerPath = path.resolve('frontend/src/components/Header.jsx');
  const content = fs.readFileSync(headerPath, 'utf8');

  // Must not have native select for set-select-btn
  assert.doesNotMatch(content, /<select\s+className="set-select-btn"/, 'Should not render native <select> for set-select-btn');
  // Must render custom button with ChevronDown
  assert.match(content, /<button[^>]+className=\{`set-select-btn/, 'Should render custom button for set selection');
  assert.match(content, /<ChevronDown/, 'Should render ChevronDown icon inside trigger button');
  // Must render dropdown popover with role="listbox"
  assert.match(content, /className="set-select-dropdown"/, 'Should render set-select-dropdown container');
  assert.match(content, /role="listbox"/, 'Dropdown must have accessible role="listbox"');
  // Must handle empty state with option to view all sets
  assert.match(content, /onClearFolderFilter/, 'Must provide action to clear folder filter on empty state');
});

test('Header.jsx: sets dropdown provides search filtering and quick actions', () => {
  const headerPath = path.resolve('frontend/src/components/Header.jsx');
  const content = fs.readFileSync(headerPath, 'utf8');

  assert.match(content, /dropdownFilteredSets/, 'Must compute filtered sets for dropdown');
  assert.match(content, /set-dropdown-search-input/, 'Must render search input for finding sets');
  assert.match(content, /onOpenCreateSet/, 'Must have quick action to create new set');
  assert.match(content, /onOpenImport/, 'Must have quick action to import set');
});

test('App.jsx: batch import accumulates setsRef.current preventing stale closure deletion', () => {
  const appPath = path.resolve('frontend/src/App.jsx');
  const content = fs.readFileSync(appPath, 'utf8');

  assert.match(content, /const setsRef = useRef\(sets\);/, 'Must define setsRef');
  assert.match(content, /const foldersRef = useRef\(folders\);/, 'Must define foldersRef');
  assert.match(content, /setsRef\.current = updatedSets;/, 'Must update setsRef.current in batch import loop');
  assert.match(content, /syncUserData\(setsRef\.current, foldersRef\.current/, 'Must sync final accumulated setsRef at batch completion');
});

test('FolderModal.jsx: sidebar set count strictly reflects valid available sets & offers recovery', () => {
  const folderModalPath = path.resolve('frontend/src/components/FolderModal.jsx');
  const content = fs.readFileSync(folderModalPath, 'utf8');

  // Must filter setCount against available sets
  assert.match(content, /\(f\.setIds \|\| \[\]\)\.filter\(\(id\) => sets\.some/, 'Sidebar count must strictly filter by available sets in sets array');
  // Must calculate orphanedCount
  assert.match(content, /orphanedCount/, 'Must calculate orphanedCount for missing sets');
  // Must offer recovery banner
  assert.match(content, /handleRecoverSets/, 'Must provide handleRecoverSets action');
  assert.match(content, /handleCleanOrphanedIds/, 'Must provide handleCleanOrphanedIds action');
});
