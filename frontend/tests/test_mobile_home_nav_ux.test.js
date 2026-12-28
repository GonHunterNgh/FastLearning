import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { readCssWithImports } from './helpers/readSource.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');
const readSrc = (rel) => fs.readFileSync(path.join(FRONTEND_ROOT, 'src', rel), 'utf8');

function findMediaRules(cssAst, mediaPattern, selector) {
  const found = [];
  cssAst.walkAtRules('media', (atRule) => {
    if (!mediaPattern.test(atRule.params)) return;
    atRule.walkRules((rule) => {
      if (rule.selectors.includes(selector)) found.push(rule);
    });
  });
  return found;
}

function getDecl(rules, prop) {
  const vals = rules.flatMap((r) =>
    r.nodes.filter((n) => n.type === 'decl' && n.prop === prop).map((n) => n.value)
  );
  return vals.at(-1);
}

test('Deliverable 1: Study Header removes 1-tap logout, adds 44x44 safe quick actions, restores mobile streak pill & hides touch shortcuts', () => {
  const appSrc = readSrc('App.jsx');
  const headerSrc = readSrc('components/Header.jsx');
  const cmdSrc = readSrc('components/CommandPaletteModal.jsx');
  const css10 = postcss.parse(readSrc('styles/10-mobile-responsive-and-ios.css'));
  const css14Raw = readSrc('styles/14-command-palette-and-header-pills.css');
  const css14 = postcss.parse(css14Raw);

  // No dangerous 1-tap logout in Study Header
  assert.doesNotMatch(appSrc, /study-mobile-logout/);
  assert.match(appSrc, /study-mobile-quick-actions/);
  assert.match(appSrc, /study-mobile-search-btn[\s\S]*?handleOpenCommandPalette/);
  assert.match(appSrc, /study-mobile-theme-btn[\s\S]*?handleToggleTheme/);

  // 44x44 mobile study quick actions & safe Mobile Drawer logout (zero !important in 14-*.css)
  const studyBtnRules = findMediaRules(css14, /max-width:\s*768px/, '.study-mobile-action-btn');
  assert.ok(studyBtnRules.length > 0, 'Must style .study-mobile-action-btn on mobile');
  assert.match(getDecl(studyBtnRules, 'min-width') || '', /44px/);
  assert.match(getDecl(studyBtnRules, 'min-height') || '', /44px/);
  assert.match(headerSrc, /mobile-drawer-logout-btn[\s\S]*?minHeight:\s*44/);

  // Mobile Home Header Streak / Daily Goal mini pill
  assert.match(headerSrc, /header-mobile-streak-pill/);
  assert.match(headerSrc, /header-mobile-streak-pill[\s\S]*?onOpenAnalytics\(\)/);
  assert.match(headerSrc, /header-mobile-streak-count/);
  assert.match(headerSrc, /header-mobile-goal-fraction/);
  const streakMobileRules = findMediaRules(css14, /max-width:\s*768px/, '.header-mobile-streak-pill');
  assert.ok(streakMobileRules.length > 0, 'Must show .header-mobile-streak-pill at <=768px');
  assert.equal(getDecl(streakMobileRules, 'display'), 'inline-flex');
  assert.equal(getDecl(streakMobileRules, 'min-height'), '40px');

  // Hide desktop keyboard hints on touch devices via @media (hover: none) and (pointer: coarse)
  assert.equal(css14Raw.includes('!important'), false, '14-command-palette-and-header-pills.css must never contain !important');
  const touchKbdRules = findMediaRules(css14, /hover:\s*none.*pointer:\s*coarse/, '.drawer-kbd-hint');
  assert.ok(touchKbdRules.length > 0, 'Must hide .drawer-kbd-hint on coarse touch devices');
  assert.equal(getDecl(touchKbdRules, 'display'), 'none');
  const touchCloseIconRules = findMediaRules(css14, /hover:\s*none.*pointer:\s*coarse/, '.cmd-palette-close-icon');
  assert.ok(touchCloseIconRules.length > 0, 'Must reveal .cmd-palette-close-icon on touch tablets (>768px) when Esc kbd is hidden');
  assert.equal(getDecl(touchCloseIconRules, 'display'), 'inline-flex');
  const cmdBadgeTouchRules = findMediaRules(css14, /hover:\s*none.*pointer:\s*coarse/, '.cmd-palette-item-badge.is-kbd-badge');
  assert.ok(cmdBadgeTouchRules.length > 0, 'Must hide keyboard shortcut badges on touch devices');
  assert.match(headerSrc, /drawer-kbd-hint/);
  assert.match(cmdSrc, /isKbdBadge:\s*true/);
  assert.match(cmdSrc, /cmd-palette-enter-icon touch-hide-kbd/);
  // CSS partial size guards (<= 1000 lines)
  assert.ok(readSrc('styles/10-mobile-responsive-and-ios.css').split('\n').length <= 1000, '10-mobile-responsive-and-ios.css must stay <= 1000 lines');
  assert.ok(css14Raw.split('\n').length <= 1000, '14-command-palette-and-header-pills.css must stay <= 1000 lines');
});

test('Deliverable 2: Dictionary & My Sets above-the-fold declutter, Vietnamese select fix, touch targets & Dark AA contrast', () => {
  const catalogSrc = readSrc('components/catalog/CatalogWorkspace.jsx');
  const dictSrc = readSrc('components/DictionaryView.jsx');
  const css11 = postcss.parse(readSrc('styles/11-library-home-and-contrast.css'));
  const css12 = postcss.parse(readSrc('styles/12-dictionary.css'));

  // Dictionary hides Nhập Quizlet / Sheet & Tạo bộ từ mới
  assert.match(
    catalogSrc,
    /subView !== 'dictionary'(?:\s*&&\s*subView !== 'feedback')?\s*&&\s*\(\s*<div className="catalog-top-actions">[\s\S]*?Nhập Quizlet \/ Sheet[\s\S]*?Tạo bộ từ mới/,
    'CatalogWorkspace must hide .catalog-top-actions when active tab is dictionary'
  );

  // DictionaryView marks has-result so mobile collapses intro and lifts search
  assert.match(dictSrc, /const hasResult = Boolean\(resA \|\| loadingA \|\| errA\)/);
  assert.match(dictSrc, /dict-hero \$\{hasResult \? 'has-result' : ''\}/);
  const collapseIntroRules = findMediaRules(css12, /max-width:\s*768px/, '.dict-hero.has-result .dict-hero-copy');
  assert.equal(getDecl(collapseIntroRules, 'display'), 'none');

  // Fix Vietnamese diacritic clipping on <select> & raise Dictionary touch targets
  const dictSelectRules = [];
  css12.walkRules((r) => {
    if (r.selectors.includes('.dict-cefr-select')) dictSelectRules.push(r);
  });
  assert.equal(getDecl(dictSelectRules, 'height'), 'auto');
  assert.equal(getDecl(dictSelectRules, 'line-height'), '1.45');
  assert.match(getDecl(dictSelectRules, 'min-height') || '', /^4[024]px$/);

  const dictSpeakRules = [];
  const dictClearRules = [];
  const dictInputRules = [];
  css12.walkRules((r) => {
    if (r.selectors.includes('.dict-speak-btn')) dictSpeakRules.push(r);
    if (r.selectors.includes('.dict-clear-btn')) dictClearRules.push(r);
    if (r.selectors.includes('.dict-search-input')) dictInputRules.push(r);
  });
  assert.equal(getDecl(dictSpeakRules, 'min-width'), '40px');
  assert.equal(getDecl(dictSpeakRules, 'min-height'), '40px');
  assert.equal(getDecl(dictClearRules, 'min-width'), '40px');
  assert.equal(getDecl(dictClearRules, 'min-height'), '40px');
  assert.equal(getDecl(dictInputRules, 'min-height'), '44px');

  // My Sets compact Học tiếp banner on mobile
  const jumpLeftMobile = findMediaRules(css11, /max-width:\s*768px/, '.quizlet-jump-card-left');
  assert.equal(getDecl(jumpLeftMobile, 'display'), 'grid');

  // Dark Mode Catalog AA contrast & touch targets
  const activeTabRules = [];
  const heroLinkRules = [];
  const catalogSearchInputRules = [];
  css11.walkRules((r) => {
    if (r.selectors.includes('.catalog-tab-btn.active')) activeTabRules.push(r);
    if (r.selectors.includes('.catalog-workspace .qf-hero-open-link')) heroLinkRules.push(r);
    if (r.selectors.includes('.catalog-search-input')) catalogSearchInputRules.push(r);
  });
  assert.equal(getDecl(activeTabRules, 'color'), 'var(--accent-interactive-text)');
  assert.equal(getDecl(heroLinkRules, 'min-height'), '40px');
  assert.equal(getDecl(heroLinkRules, 'color'), 'var(--accent-interactive-text)');
  assert.equal(getDecl(catalogSearchInputRules, 'min-height'), '42px');
});

test('Deliverable 3: Home Mobile Bottom Tab Bar is scoped to Home/Catalog/My Sets/Dictionary only, z-index 90 < modals 1200', () => {
  const catalogSrc = readSrc('components/catalog/CatalogWorkspace.jsx');
  const appSrc = readSrc('App.jsx');
  const css14 = postcss.parse(readSrc('styles/14-command-palette-and-header-pills.css'));
  const css11 = postcss.parse(readSrc('styles/11-library-home-and-contrast.css'));

  // Rendered ONLY inside CatalogWorkspace (never inside Study View / App.jsx)
  assert.match(catalogSrc, /className="mobile-bottom-tab-bar"/);
  assert.doesNotMatch(appSrc, /mobile-bottom-tab-bar/);
  for (const label of ['Kho từ', 'Bộ của tôi', 'Từ điển', '+ Tạo']) {
    assert.ok(catalogSrc.includes(`<span>${label}</span>`), `Bottom Tab Bar must include "${label}"`);
  }
  // Tab switch resets scroll to top after commit for all tabs (not just attribution) so bottom-bar switches never land mid-page
  assert.doesNotMatch(catalogSrc, /if \(subView !== 'attribution' \|\| typeof window === 'undefined'\) return;/);
  assert.match(catalogSrc, /useEffect\(\(\) => \{\s*if \(typeof window === 'undefined'\) return;[\s\S]*?window\.scrollTo\(\{ top: 0, left: 0, behavior: 'instant' \}\);[\s\S]*?\}, \[subView\]\);/);

  // Hidden on desktop (>768px), visible fixed grid on mobile (<=768px) with z-index 90 (< 1200 modals)
  const desktopHideRules = [];
  css14.walkRules((r) => {
    if (r.parent?.type === 'root' && r.selectors.includes('.mobile-bottom-tab-bar')) desktopHideRules.push(r);
  });
  assert.equal(getDecl(desktopHideRules, 'display'), 'none');

  const mobileBarRules = findMediaRules(css14, /max-width:\s*768px/, '.mobile-bottom-tab-bar');
  assert.equal(getDecl(mobileBarRules, 'z-index'), '90');
  assert.match(getDecl(mobileBarRules, 'padding') || '', /env\(safe-area-inset-bottom/);

  const mobileTabItemRules = findMediaRules(css14, /max-width:\s*768px/, '.mobile-bottom-tab-item');
  assert.equal(getDecl(mobileTabItemRules, 'min-height'), '48px');

  // Matching bottom clearance on .catalog-workspace at <=768px
  const workspaceMobile = findMediaRules(css11, /max-width:\s*768px/, '.catalog-workspace');
  assert.match(getDecl(workspaceMobile, 'padding') || '', /calc\(84px \+ env\(safe-area-inset-bottom/);
});

test('Deliverable 4: InstallAppCard non-occluding mobile flow, /icon-192.png asset fix, Modal touch targets & Popcat preserved', () => {
  const installSrc = readSrc('components/InstallAppCard.jsx');
  const reminderSrc = readSrc('components/ReminderOnboardingModal.jsx');
  const createSetSrc = readSrc('components/CreateSetModal.jsx');
  const css10 = postcss.parse(readSrc('styles/10-mobile-responsive-and-ios.css'));
  const css14 = postcss.parse(readSrc('styles/14-command-palette-and-header-pills.css'));
  const allCss = readCssWithImports('src/index.css');

  // Broken /logo192.png completely replaced with /icon-192.png
  assert.doesNotMatch(reminderSrc, /logo192\.png/);
  assert.match(reminderSrc, /src=["']\/icon-192\.png["']/);
  assert.doesNotMatch(installSrc, /logo192\.png/);
  assert.match(installSrc, /src=["']\/icon-192\.png["']/);

  // InstallAppCard non-truncating title & in-flow mobile layout (0 occluded buttons)
  assert.match(installSrc, /Cài ứng dụng QuizFast/);
  assert.doesNotMatch(installSrc, /<aside[\s\S]{0,220}install-app-card-wrapper[\s\S]{0,220}paddingBottom/, 'Inline paddingBottom on .install-app-card-wrapper must not override mobile tab-bar clearance');
  const installWrapperMobile = findMediaRules(css14, /max-width:\s*768px/, '.install-app-card-wrapper');
  assert.equal(getDecl(installWrapperMobile, 'position'), 'relative');
  assert.match(getDecl(installWrapperMobile, 'padding') || '', /calc\(84px \+ env\(safe-area-inset-bottom/);
  // Mobile carousel arrows hidden so they never overlap Jump-Back-In CTA
  const css11 = postcss.parse(readSrc('styles/11-library-home-and-contrast.css'));
  const carouselArrowMobile = findMediaRules(css11, /max-width:\s*768px/, '.quizlet-carousel-arrow');
  assert.equal(getDecl(carouselArrowMobile, 'display'), 'none');
  const installTitleMobile = findMediaRules(css14, /max-width:\s*768px/, '.install-app-title');
  assert.equal(getDecl(installTitleMobile, 'white-space'), 'normal');
  const installPrimaryMobile = findMediaRules(css14, /max-width:\s*768px/, '.install-app-btn-primary');
  const installCloseMobile = findMediaRules(css14, /max-width:\s*768px/, '.install-app-btn-close');
  assert.equal(getDecl(installPrimaryMobile, 'min-height'), '44px');
  assert.equal(getDecl(installCloseMobile, 'min-height'), '44px');
  assert.equal(getDecl(installCloseMobile, 'min-width'), '44px');

  // CommandPaletteModal mobile touch targets
  const cmdInputMobile = findMediaRules(css14, /max-width:\s*768px/, '.cmd-palette-dialog .cmd-palette-input');
  const cmdCloseMobile = findMediaRules(css14, /max-width:\s*768px/, '.cmd-palette-close-btn');
  assert.equal(getDecl(cmdInputMobile, 'min-height'), '44px');
  assert.equal(getDecl(cmdCloseMobile, 'min-width'), '44px');
  assert.equal(getDecl(cmdCloseMobile, 'min-height'), '44px');

  // CreateSetModal bottom-sheet feel + sticky safe-area footer + modal chip touch targets
  assert.match(createSetSrc, /create-set-modal-overlay/);
  assert.match(createSetSrc, /create-set-modal-footer/);
  const createFooterMobile = findMediaRules(css14, /max-width:\s*768px/, '.create-set-modal-footer');
  assert.match(getDecl(createFooterMobile, 'position') || '', /sticky/);
  assert.match(getDecl(createFooterMobile, 'padding') || '', /env\(safe-area-inset-bottom/);
  const modalChipMobile = findMediaRules(css14, /max-width:\s*768px/, '.modal-dialog .form-group button');
  assert.match(getDecl(modalChipMobile, 'min-height') || '', /40px/);

  // Mascot Preservation Rule: NEVER hide Popcat
  const allCssAst = postcss.parse(allCss);
  allCssAst.walkRules((rule) => {
    if (/popcat/i.test(rule.selector)) {
      const displayDecl = rule.nodes.find((n) => n.type === 'decl' && n.prop === 'display');
      assert.notEqual(displayDecl?.value?.replace(/\s*!important\s*$/, '').trim(), 'none', 'Popcat mascot must NEVER be hidden');
    }
  });
});
