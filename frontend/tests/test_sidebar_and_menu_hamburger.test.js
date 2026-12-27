import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCssWithImports } from './helpers/readSource.js';

function readSrc(relativePath) {
  const candidates = [
    path.resolve(relativePath),
    path.resolve('frontend', relativePath),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  }
  throw new Error(`File not found: ${relativePath}`);
}

// -----------------------------------------------------------------------------
// Static Contract: CSS & JSX Architecture (breakpoints 768px & 960px)
// -----------------------------------------------------------------------------
test('Group C1: CSS @media (max-width: 960px) synchronizes both .quizlet-sidebar and .header-sidebar-toggle', () => {
  const css = readCssWithImports('src/index.css');

  // Extract the max-width: 960px media query block
  const m960Match = css.match(/@media\s*\(\s*max-width:\s*960px\s*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(m960Match, 'Must define @media (max-width: 960px) in index.css');
  const blockContent = m960Match[1];

  assert.match(blockContent, /\.quizlet-sidebar\s*\{[^}]*display:\s*none\s*!important/, 'Must hide .quizlet-sidebar at <=960px');
  assert.match(blockContent, /\.header-sidebar-toggle\s*\{[^}]*display:\s*none\s*!important/, 'Must hide .header-sidebar-toggle at <=960px');
});

test('Group C2: CSS prevents unstyled drawer overlay when expanded to >768px', () => {
  const css = readCssWithImports('src/index.css');
  assert.match(
    css,
    /@media\s*\(\s*min-width:\s*769px\s*\)\s*\{[\s\S]*?\.mobile-drawer-overlay\s*\{[^}]*display:\s*none\s*!important/,
    'Must define min-width: 769px guard hiding .mobile-drawer-overlay to prevent unstyled drawer leaks'
  );
});

test('Group C3: Header.jsx Escape key handler closes Drawer alongside dropdowns', () => {
  const headerContent = readSrc('src/components/Header.jsx');
  const escapeBlock = headerContent.match(/e\.key\s*===\s*['"]Escape['"][\s\S]*?\}/);
  assert.ok(escapeBlock, 'Header must handle Escape key');
  assert.match(escapeBlock[0], /setIsDrawerOpen\(false\)/, 'Escape key must close isDrawerOpen');
});

test('Group C4: Header.jsx header-sidebar-toggle does not use Menu icon and does not hold admin pending badge', () => {
  const headerContent = readSrc('src/components/Header.jsx');
  const toggleBtnMatch = headerContent.match(/<button[^>]*header-sidebar-toggle[\s\S]*?<\/button>/);
  assert.ok(toggleBtnMatch, 'Must define .header-sidebar-toggle button');
  const btnHtml = toggleBtnMatch[0];

  assert.doesNotMatch(btnHtml, /<Menu\b/, 'header-sidebar-toggle must not use Menu icon (use PanelLeft / PanelLeftClose)');
  assert.doesNotMatch(btnHtml, /mobile-menu-badge/, 'header-sidebar-toggle must not carry mobile-menu-badge');
  assert.match(btnHtml, /aria-controls=['"]quizlet-sidebar['"]/, 'Must specify aria-controls="quizlet-sidebar"');
  assert.match(btnHtml, /aria-expanded=\{!isSidebarCollapsed\}/, 'Must bind aria-expanded to open state');
});

test('Group C5: App.jsx conditionally supplies onToggleSidebar only when sidebar is available', () => {
  const appContent = readSrc('src/App.jsx');
  // Check the Header props in App.jsx
  assert.doesNotMatch(
    appContent,
    /<Header[\s\S]*?onToggleSidebar=\{handleToggleSidebar\}[\s\S]*?\/>/,
    'App.jsx must not pass onToggleSidebar={handleToggleSidebar} unconditionally without checking library and admin view mode'
  );
  assert.match(
    appContent,
    /canToggleSidebar|showLibrary\s*&&\s*adminViewMode\s*!==\s*['"]dashboard['"]/,
    'App.jsx must guard onToggleSidebar with sidebar availability condition'
  );
});

test('Group C6: WorkspaceSidebar.jsx sets id="quizlet-sidebar" for a11y pairing', () => {
  const sidebarContent = readSrc('src/components/catalog/WorkspaceSidebar.jsx');
  assert.match(sidebarContent, /<aside[^>]*id=['"]quizlet-sidebar['"]/, 'WorkspaceSidebar aside must have id="quizlet-sidebar"');
});

test('Group C7: Breakpoint constants match between Header resize handling and CSS rules', () => {
  const css = readCssWithImports('src/index.css');
  const headerContent = readSrc('src/components/Header.jsx');
  assert.match(headerContent, /innerWidth\s*>\s*768/, 'Header.jsx must auto-close drawer when window.innerWidth > 768');
  assert.match(css, /@media\s*\(\s*max-width:\s*960px\s*\)/, 'CSS must have max-width: 960px rule');
  assert.match(css, /@media\s*\(\s*max-width:\s*768px\s*\)/, 'CSS must have max-width: 768px rule');
});

test('Group C8: WorkspaceSidebar DeleteFolderModal contract, tablet switcher specificity & mobile drawer feedback entry', () => {
  const sidebarContent = readSrc('src/components/catalog/WorkspaceSidebar.jsx');
  const headerContent = readSrc('src/components/Header.jsx');
  const css11 = readSrc('src/styles/11-library-home-and-contrast.css');

  // DeleteFolderModal must receive its real contract props (never onConfirmDelete)
  assert.match(sidebarContent, /onDeleteFolderKeepSets=/, 'WorkspaceSidebar must pass onDeleteFolderKeepSets to DeleteFolderModal');
  assert.match(sidebarContent, /onMoveSelected=/, 'WorkspaceSidebar must pass onMoveSelected to DeleteFolderModal');
  assert.doesNotMatch(sidebarContent, /onConfirmDelete=/, 'WorkspaceSidebar must not pass unsupported onConfirmDelete prop');

  // Tablet 769-960px rule must match [data-subview] specificity and desktop hide must be scoped to >=961px
  assert.match(css11, /@media\s*\(\s*min-width:\s*961px\s*\)\s*\{[\s\S]*?\.catalog-workspace\[data-subview="my_sets"\]\s+\.catalog-top-switcher/, 'Desktop switcher hide must be scoped to min-width: 961px');
  assert.match(css11, /@media\s*\(\s*min-width:\s*769px\s*\)\s+and\s+\(\s*max-width:\s*960px\s*\)\s*\{[\s\S]*?\.catalog-workspace\[data-subview\]\s+\.catalog-top-switcher[\s\S]*?display:\s*flex/, 'Tablet switcher rule must display: flex across all subviews');

  // Mobile drawer must retain a feedback entry when pills are hidden on <=768px
  assert.match(headerContent, /mobile-drawer-nav-item[\s\S]*?onOpenFeedback\(\)/, 'Header mobile drawer must provide a Feedback action');
});
