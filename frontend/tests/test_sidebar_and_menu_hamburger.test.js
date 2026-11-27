import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCssWithImports } from './helpers/readSource.js';
import {
  MOBILE_DRAWER_BREAKPOINT,
  SIDEBAR_BREAKPOINT,
  getHeaderNavMode,
  canToggleSidebar,
  shouldAutoCloseDrawer,
} from '../src/services/navAffordance.js';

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
// Nhóm A — Decision Matrix & Breakpoint Boundaries (Unit tests for navAffordance)
// -----------------------------------------------------------------------------
test('Group A1: Mobile / Split-screen (width <= 768px) returns "drawer" across all modes', () => {
  assert.equal(getHeaderNavMode({ width: 320, showLibrary: true }), 'drawer');
  assert.equal(getHeaderNavMode({ width: 600, showLibrary: true }), 'drawer');
  assert.equal(getHeaderNavMode({ width: 768, showLibrary: true }), 'drawer');
  assert.equal(getHeaderNavMode({ width: 768, showLibrary: false }), 'drawer');
  assert.equal(getHeaderNavMode({ width: 768, showLibrary: false, isAdminDashboard: true }), 'drawer');
});

test('Group A2: Dead-Zone (width 769px–960px) strictly returns "none" in Library (Never "sidebar")', () => {
  assert.equal(getHeaderNavMode({ width: 769, showLibrary: true }), 'none');
  assert.equal(getHeaderNavMode({ width: 850, showLibrary: true }), 'none');
  assert.equal(getHeaderNavMode({ width: 900, showLibrary: true }), 'none');
  assert.equal(getHeaderNavMode({ width: 960, showLibrary: true }), 'none');
});

test('Group A3: Desktop Full (width >= 961px) returns "sidebar" only in Library, "none" in Study/Admin', () => {
  assert.equal(getHeaderNavMode({ width: 961, showLibrary: true, isAdminDashboard: false }), 'sidebar');
  assert.equal(getHeaderNavMode({ width: 1024, showLibrary: true, isAdminDashboard: false }), 'sidebar');
  assert.equal(getHeaderNavMode({ width: 1440, showLibrary: true, isAdminDashboard: false }), 'sidebar');

  // Study mode & Admin dashboard on desktop must be 'none'
  assert.equal(getHeaderNavMode({ width: 1440, showLibrary: false, isAdminDashboard: false }), 'none');
  assert.equal(getHeaderNavMode({ width: 1440, showLibrary: true, isAdminDashboard: true }), 'none');
});

test('Group A4: Boundary & Fallback safety', () => {
  assert.equal(getHeaderNavMode({ width: 768, showLibrary: true }), 'drawer');
  assert.equal(getHeaderNavMode({ width: 769, showLibrary: true }), 'none');
  assert.equal(getHeaderNavMode({ width: 960, showLibrary: true }), 'none');
  assert.equal(getHeaderNavMode({ width: 961, showLibrary: true }), 'sidebar');

  // Safe fallback for undefined, NaN, 0
  assert.equal(getHeaderNavMode({ width: 0 }), 'none');
  assert.equal(getHeaderNavMode({ width: undefined }), 'none');
  assert.equal(getHeaderNavMode({ width: NaN }), 'none');
});

// -----------------------------------------------------------------------------
// Nhóm B — State Integrity & Lifecycle
// -----------------------------------------------------------------------------
test('Group B1: canToggleSidebar is permitted only in Library non-admin view', () => {
  assert.equal(canToggleSidebar({ showLibrary: true, isAdminDashboard: false }), true);
  assert.equal(canToggleSidebar({ showLibrary: false, isAdminDashboard: false }), false);
  assert.equal(canToggleSidebar({ showLibrary: true, isAdminDashboard: true }), false);
  assert.equal(canToggleSidebar({ showLibrary: false, isAdminDashboard: true }), false);
});

test('Group B2: shouldAutoCloseDrawer closes only when width > 768 and drawer is open', () => {
  assert.equal(shouldAutoCloseDrawer({ width: 1024, isDrawerOpen: true }), true);
  assert.equal(shouldAutoCloseDrawer({ width: 769, isDrawerOpen: true }), true);
  assert.equal(shouldAutoCloseDrawer({ width: 768, isDrawerOpen: true }), false);
  assert.equal(shouldAutoCloseDrawer({ width: 600, isDrawerOpen: true }), false);
  assert.equal(shouldAutoCloseDrawer({ width: 1024, isDrawerOpen: false }), false);
});

// -----------------------------------------------------------------------------
// Nhóm C — Static Contract: CSS & JSX Architecture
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

test('Group C6: LibraryHome.jsx sets id="quizlet-sidebar" for a11y pairing', () => {
  const libContent = readSrc('src/components/LibraryHome.jsx');
  assert.match(libContent, /<aside[^>]*id=['"]quizlet-sidebar['"]/, 'LibraryHome aside must have id="quizlet-sidebar"');
});

test('Group C7: Breakpoint constants match between JS service and CSS rules', () => {
  const css = readCssWithImports('src/index.css');
  assert.equal(MOBILE_DRAWER_BREAKPOINT, 768, 'MOBILE_DRAWER_BREAKPOINT must be 768');
  assert.equal(SIDEBAR_BREAKPOINT, 960, 'SIDEBAR_BREAKPOINT must be 960');
  assert.match(css, /@media\s*\(\s*max-width:\s*960px\s*\)/, 'CSS must have max-width: 960px rule');
  assert.match(css, /@media\s*\(\s*max-width:\s*768px\s*\)/, 'CSS must have max-width: 768px rule');
});
