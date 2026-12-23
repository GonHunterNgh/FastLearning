import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lineCount = (rel) => read(rel).trimEnd().split('\n').length;

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => Number.parseInt(clean.slice(i, i + 2), 16));
}

function luminance(rgb) {
  return rgb.reduce((sum, ch, idx) => {
    const v = ch / 255;
    const lin = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    return sum + lin * [0.2126, 0.7152, 0.0722][idx];
  }, 0);
}

function contrastRatio(fgHex, bgHex) {
  const l1 = luminance(hexToRgb(fgHex));
  const l2 = luminance(hexToRgb(bgHex));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('self-hosted Be Vietnam Pro woff2 subsets exist and drive --font-family', () => {
  const weights = [400, 500, 600, 700, 800];
  const subsets = ['vietnamese', 'latin'];
  const css01 = read('src/styles/01-fonts-and-theme-tokens.css');
  const css11 = read('src/styles/11-library-home-and-contrast.css');

  for (const w of weights) {
    for (const s of subsets) {
      const file = `be-vietnam-pro-${w}-${s}.woff2`;
      const stat = fs.statSync(path.join(ROOT, 'public/fonts', file));
      assert.ok(stat.size > 1000, `${file} must be non-empty woff2`);
      assert.ok(css01.includes(`/fonts/${file}`), `01 CSS must declare ${file}`);
    }
  }

  assert.match(css01, /--font-family:\s*'Be Vietnam Pro',/);
  assert.doesNotMatch(css11, /font-family:\s*'Inter'/);
  assert.match(css11, /\.quiz-prompt-ipa[\s\S]*?font-family:\s*var\(--font-family\)/);
});

test('CSS line-count gates and accessible placeholder tokens hold', () => {
  assert.ok(lineCount('src/styles/01-fonts-and-theme-tokens.css') <= 995);
  assert.ok(lineCount('src/styles/06-games-match-spelling-quiz.css') <= 980);
  assert.ok(lineCount('src/styles/12-dictionary.css') <= 975);
  assert.equal(read('src/styles/12-dictionary.css').toLowerCase().includes('!important'), false);

  const css01 = read('src/styles/01-fonts-and-theme-tokens.css');
  assert.match(css01, /--text-placeholder:\s*#a6afcc;/);
  assert.match(css01, /--text-placeholder:\s*#5b6474;/);
  assert.ok(contrastRatio('#5b6474', '#ffffff') >= 5.4);
  assert.ok(contrastRatio('#5b6474', '#f6f7fb') >= 5.4);
  assert.ok(contrastRatio('#a6afcc', '#1b203c') >= 5.5);
  assert.match(css01, /input::placeholder,\s*textarea::placeholder\s*\{[^}]*color:\s*var\(--text-placeholder\);\s*opacity:\s*1;/);
});

test('notification badge, CEFR pills, folder-active, and carousel satisfy Impeccable contrast & polish', () => {
  const css06 = read('src/styles/06-games-match-spelling-quiz.css');
  const css11 = read('src/styles/11-library-home-and-contrast.css');

  assert.match(css06, /\.header-notif-badge\s*\{[^}]*background:\s*#b91c1c;/);
  assert.match(css06, /\.header-notif-badge\s*\{[^}]*font-size:\s*11px;/);
  assert.match(css06, /\.header-notif-badge\s*\{[^}]*min-width:\s*18px;/);
  assert.match(css06, /\.header-notif-badge\s*\{[^}]*height:\s*18px;/);
  assert.match(css06, /\.header-notif-badge\s*\{[^}]*animation:\s*none;/);
  assert.ok(contrastRatio('#ffffff', '#b91c1c') >= 6.4);

  assert.ok(contrastRatio('#14532d', '#dcfce7') >= 8.0);
  assert.ok(contrastRatio('#78350f', '#fef3c7') >= 8.0);
  assert.ok(contrastRatio('#881337', '#ffe4e6') >= 7.9);
  assert.ok(contrastRatio('#7f1d1d', '#f8e8e8') >= 7.2);

  assert.match(css11, /\[data-theme="light"\]\s*\.catalog-cefr-pill\.cefr-a\s*\{\s*color:\s*#14532d;\s*background:\s*#dcfce7;/);
  assert.match(css11, /\[data-theme="light"\]\s*\.catalog-cefr-pill\.cefr-b\s*\{\s*color:\s*#78350f;\s*background:\s*#fef3c7;/);
  assert.match(css11, /\[data-theme="light"\]\s*\.catalog-cefr-pill\.cefr-c\s*\{\s*color:\s*#881337;\s*background:\s*#ffe4e6;/);
  assert.match(css11, /\.quizlet-sidebar-item\.folder-active[\s\S]*?color:\s*#7f1d1d;\s*background:\s*#f8e8e8;/);
  assert.match(css11, /\.quizlet-carousel-track\s*\{[^}]*padding:\s*4px 12px 12px;[^}]*scroll-padding-inline:\s*12px;/);
  assert.match(css11, /text-wrap:\s*balance;/);
  assert.match(css11, /text-wrap:\s*pretty;/);
});

test('Catalog, My Sets, and Dictionary share unified layout width, search bar, and clean copy', () => {
  const catalog = read('src/components/catalog/CatalogWorkspace.jsx');
  const overview = read('src/components/catalog/WarmPaperCatalogOverview.jsx');
  const libHome = read('src/components/LibraryHome.jsx');
  const dict = read('src/components/DictionaryView.jsx');
  const css11 = read('src/styles/11-library-home-and-contrast.css');
  const css12 = read('src/styles/12-dictionary.css');

  // Unified width, radius, and search height (outer .catalog-workspace is full-bleed so desktop sidebar sits flush-left)
  assert.match(css11, /\.qf-catalog-shell\s*\{[^}]*max-width:\s*var\(--workspace-max-width,\s*1120px\)/);
  assert.match(css11, /\.quizlet-dashboard-main\s*\{[^}]*max-width:\s*var\(--workspace-max-width,\s*1120px\)/);
  assert.match(css12, /\.dict-workspace\s*\{[^}]*max-width:\s*var\(--workspace-max-width,\s*1120px\)/);
  assert.match(css11, /\.catalog-search-box\s*\{[^}]*border-radius:\s*12px;[^}]*height:\s*44px;/);
  assert.match(css11, /\.quizlet-top-search-input\s*\{[^}]*height:\s*44px;[^}]*border-radius:\s*12px;/);
  assert.match(css12, /\.dict-search-input-row\s*\{[^}]*min-height:\s*44px;[^}]*border-radius:\s*12px;/);

  // Catalog hero comes before overview, progressive pagination exists, em-dash formatter strips spaced em-dashes
  const heroIdx = catalog.indexOf('className="catalog-hero-bar"');
  const overviewIdx = catalog.indexOf('<WarmPaperCatalogOverview');
  assert.ok(heroIdx > 0 && overviewIdx > heroIdx, 'Primary hero must appear before WarmPaperCatalogOverview');
  assert.match(catalog, /CATALOG_PAGE_SIZE\s*=\s*24/);
  assert.match(catalog, /Xem thêm học phần/);
  assert.match(catalog, /formatCatalogText/);
  assert.match(catalog, /<h2 className="catalog-section-title">Danh sách học phần<\/h2>/);
  assert.doesNotMatch(overview, /Bộ từ vựng đề xuất\./);

  // LibraryHome uses semantic accessible meta classes instead of low-contrast inline colors
  assert.match(libHome, /className="lib-meta-due"/);
  assert.match(libHome, /className="lib-meta-new"/);
  assert.match(libHome, /className="badge-missing-examples"/);
  assert.match(libHome, /lib-batch-fill-btn/);
  assert.doesNotMatch(libHome, /color:\s*'#ff725b'/);
  assert.doesNotMatch(libHome, /color:\s*'#939bb4'/);
  assert.doesNotMatch(libHome, /color:\s*'#f59e0b'/);

  // DictionaryView fixes skipped heading level (h2 -> h3, no h4), side-tab accent border, and spaced em-dashes
  assert.doesNotMatch(dict, /<h4>/);
  assert.match(dict, /<h3 className="dict-meta-heading">/);
  assert.doesNotMatch(dict, / — /);
  assert.doesNotMatch(css12, /\.dict-example-box\s*\{[^}]*border-left:/);
  assert.match(css12, /\.dict-example-box\s*\{[^}]*border-top:\s*1px solid var\(--border-color/);
  assert.match(css12, /\.dict-example-box\s*\{[^}]*background:\s*transparent;/);
  assert.match(css12, /\.dict-ipa-item\s*\{[^}]*background:\s*transparent;/);
});
