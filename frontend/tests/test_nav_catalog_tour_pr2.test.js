import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('PR2 Header: consolidates desktop utility clutter into Account / Guest menu with text labels', () => {
  const header = read('src/components/Header.jsx');
  assert.doesNotMatch(header, /className="header-utility-group"/, 'Desktop 6-icon utility cluster should be consolidated into Account/Guest menu');
  assert.match(header, /className="header-account-dropdown"/, 'Account/Guest menu dropdown must exist');
  assert.match(header, /data-tour="header-account-menu"/, 'Tour target for account/guest menu must exist');
  assert.match(header, /data-tour="create-set"/, 'Header Create button must carry create-set tour target');
  assert.match(header, /aria-label=\{`Mở thống kê học tập: Streak/, 'Streak/Goal pill must keep Streak and have clear stats aria-label');
  // Guest overflow menu must appear AFTER primary Đăng nhập button
  const guestLoginIdx = header.indexOf('<span>Đăng nhập</span>');
  const guestMenuIdx = header.indexOf('header-guest-menu-btn');
  assert.ok(guestLoginIdx > 0 && guestMenuIdx > guestLoginIdx, 'Guest overflow menu ⋮ must sit after primary Đăng nhập CTA');
});

test('PR2 Sidebar & Catalog: remove duplicate CTAs, uppercase noise, and redundant All Sets row', () => {
  const sidebar = read('src/components/catalog/WorkspaceSidebar.jsx');
  const catalog = read('src/components/catalog/CatalogWorkspace.jsx');
  const overview = read('src/components/catalog/WarmPaperCatalogOverview.jsx');
  const libHome = read('src/components/LibraryHome.jsx');

  assert.doesNotMatch(sidebar, /KHÁM PHÁ &amp; HỌC TẬP/, 'Remove noisy uppercase sidebar heading');
  assert.doesNotMatch(sidebar, /quizlet-sidebar-new-folder/, 'Remove duplicate bottom new-folder button');
  assert.doesNotMatch(sidebar, />Tất cả bộ từ</, 'Remove duplicate Tất cả bộ từ row below Bộ từ của tôi');
  assert.match(sidebar, /onClick=\{handleSelectAllSets\}/, 'Clicking Bộ từ của tôi must reset folder filter');

  assert.doesNotMatch(catalog, /className="catalog-top-actions"/, 'Remove duplicate top Create/Import bar from CatalogWorkspace');
  assert.doesNotMatch(catalog, /className="catalog-hero-sub"/, 'Remove redundant subtitle from Catalog hero');
  assert.match(catalog, /hasEnrolledSets=\{enrolledSets\.length > 0\}/, 'Catalog passes hasEnrolledSets to WarmPaperCatalogOverview');
  assert.match(overview, /isReturningLearner/, 'Roadmap hides automatically for returning learners');
  assert.doesNotMatch(libHome, /className="lib-create-wrapper"/, 'Remove duplicate Create/Import dropdown from LibraryHome header');
});

test('PR2 Onboarding Tour: every non-null step target exists in DOM for both Desktop and Mobile', () => {
  const onboarding = read('src/components/OnboardingGuideModal.jsx');
  const combinedUi = [
    read('src/components/Header.jsx'),
    read('src/components/catalog/WorkspaceSidebar.jsx'),
    read('src/components/catalog/CatalogWorkspace.jsx'),
  ].join('\n');

  const stepTargets = [...onboarding.matchAll(/target:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(stepTargets.length >= 5, 'Must have tour targets');
  for (const target of stepTargets) {
    assert.ok(
      combinedUi.includes(`data-tour="${target}"`),
      `Tour target "${target}" must exist as data-tour="${target}" in rendered UI`
    );
  }
  assert.match(onboarding, /findVisibleTourTarget/, 'OnboardingGuideModal must resolve only visible tour targets');
});
