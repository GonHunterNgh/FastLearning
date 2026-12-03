import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '@babel/parser';
import postcss from 'postcss';

const read = (name) => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const catalog = read('components/catalog/CatalogWorkspace.jsx');
const card = read('components/Card3DContainer.jsx');
const terms = read('components/TermsList.jsx');
const actions = read('components/StudyActionBar.jsx');
const theme = postcss.parse(read('styles/01-fonts-and-theme-tokens.css'));
const library = postcss.parse(read('styles/11-library-home-and-contrast.css'));
const controls = postcss.parse(read('styles/04-study-controls-and-modals.css'));
const study = postcss.parse(read('styles/03-flashcard-3d-and-swipe.css'));
const base = postcss.parse(read('styles/02-base-buttons-and-header.css'));
const srs = postcss.parse(read('styles/09-srs-and-daily-quotas.css'));

function rules(css, selector) {
  const matches = [];
  css.walkRules((rule) => {
    if (rule.selectors.includes(selector)) matches.push(rule);
  });
  assert.ok(matches.length, `Missing CSS selector: ${selector}`);
  return matches;
}

function declaration(css, selector, property) {
  const values = rules(css, selector).flatMap((rule) =>
    rule.nodes.filter((node) => node.type === 'decl' && node.prop === property).map((node) => node.value));
  assert.ok(values.length, `Missing ${property} on ${selector}`);
  return values.at(-1);
}

function jsxElements(source) {
  const found = [];
  function visit(node, ancestors = []) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXElement') found.push({ node, ancestors });
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => visit(child, [...ancestors, node]));
      else if (value && typeof value === 'object') visit(value, [...ancestors, node]);
    }
  }
  visit(parse(source, { sourceType: 'module', plugins: ['jsx'] }));
  return found;
}

function attribute(node, name) {
  return node.openingElement.attributes.find((attr) => attr.name?.name === name)?.value;
}

function hasClass(source, node, name) {
  const value = attribute(node, 'className');
  return value && source.slice(value.start, value.end).includes(name);
}

function propagationGuard(source, node, event) {
  const handler = attribute(node, event);
  return handler && /\.stopPropagation\(\)/.test(source.slice(handler.start, handler.end));
}

test('Catalog: create is hidden only in my_sets while import remains available', () => {
  assert.match(catalog, /subView !== 'my_sets' && \(\s*<button[\s\S]*?Tạo bộ từ mới\s*<\/button>\s*\)/);
  const importOffset = catalog.indexOf('Nhập Quizlet / Sheet');
  const conditionalOffset = catalog.indexOf("{subView !== 'my_sets'");
  assert.ok(importOffset > 0 && importOffset < conditionalOffset);
  assert.match(catalog.slice(catalog.lastIndexOf('<button', importOffset), importOffset), /libraryHomeProps\.onOpenImport\(\)/);
});

test('Catalog: more than four enrolled sets expose view-all without expanding the strip', () => {
  assert.match(catalog, /enrolledSets\.length > 4 && \([\s\S]*?catalog-view-all[\s\S]*?switchTab\('my_sets'\)[\s\S]*?Xem tất cả \(\{enrolledSets\.length\}\)/);
  assert.match(catalog, /enrolledSets\.slice\(0, 4\)\.map/);
});

test('Catalog: both enrolled and browse cards use semantic CEFR groups', () => {
  assert.equal((catalog.match(/cefr-\$\{s\.cefrBand\.charAt\(0\)\.toLowerCase\(\)\}/g) || []).length, 2);
  for (const [group, token] of [['a', 'green'], ['b', 'amber'], ['c', 'red']]) {
    assert.equal(declaration(library, `.catalog-cefr-pill.cefr-${group}`, 'background'), `var(--${token}-soft)`);
  }
});

test('Catalog: Essential Topics are numbered 01–16 in manifest order', () => {
  assert.match(catalog, /essentialTopics\.map\(\(tp, index\) => \(/);
  assert.match(catalog, /catalog-topic-number[^>]*aria-hidden="true">\{String\(index \+ 1\)\.padStart\(2, '0'\)\}/);
  assert.match(catalog, /Lọc theo 16 Chủ đề đời sống/);
});

test('Catalog: full accessible and short mobile tab labels stay paired', () => {
  for (const [full, short] of [['Kho từ vựng có sẵn', 'Kho từ'], ['Bộ từ của tôi', 'Bộ của tôi']]) {
    assert.ok(catalog.includes(`className="catalog-tab-label-full">${full}</span>`));
    assert.ok(catalog.includes(`className="catalog-tab-label-short" aria-hidden="true">${short}</span>`));
  }
  assert.equal(declaration(library, '.catalog-tab-label-short', 'display'), 'inline');
  assert.equal(declaration(library, '.catalog-tab-label-full', 'clip-path'), 'inset(50%)');
});

test('Catalog: attribution panel and footer remain outside the primary tablist', () => {
  const elements = jsxElements(catalog);
  const panels = elements.filter(({ node }) => node.openingElement.name.name === 'AttributionPanel');
  const footers = elements.filter(({ node }) => hasClass(catalog, node, 'catalog-footer'));
  assert.equal(panels.length, 1);
  assert.equal(footers.length, 2); // Footer and its link.
  for (const { ancestors } of [...panels, ...footers]) {
    assert.ok(!ancestors.some((node) => node.type === 'JSXElement' && attribute(node, 'role')?.value === 'tablist'));
  }
  assert.match(catalog, /onClick=\{\(\) => switchTab\('attribution'\)\}/);
});

test('Card3D: Warm Paper sentence unit, POS pill, 3-layer meanings and footer controls on both faces', () => {
  assert.match(card, /const renderExampleCard = \(example, translation\) =>/);
  assert.match(card, /className="qf-paper-example-card sentence-unit"/);
  assert.match(card, /className="qf-paper-example-top"[\s\S]*?qf-paper-example-audio[\s\S]*?className="qf-paper-example-vi"/);
  // Example wrapper must NOT block touch/click propagation (Finding #6: swipe/tap from example text works)
  assert.doesNotMatch(card, /className="qf-paper-example-card sentence-unit"[^>]*onTouchStart/);
  assert.doesNotMatch(card, /className="qf-paper-example-card sentence-unit"[^>]*onClick/);
  assert.match(card, /className="qf-pos-pill"/);
  assert.match(card, /renderFooter\('Lật thẻ'\)/);
  assert.match(card, /renderFooter\('Lật lại thẻ'\)/);
});

test('Card3D: every nested button blocks click and touch, directly or in its action wrapper', () => {
  const buttons = jsxElements(card).filter(({ node }) => node.openingElement.name.name === 'button');
  assert.ok(buttons.length >= 8);
  for (const { node, ancestors } of buttons) {
    const wrappers = ancestors.filter(
      (parent) =>
        parent.type === 'JSXElement' &&
        (hasClass(card, parent, 'qf-paper-topbar') || hasClass(card, parent, 'qf-paper-footer'))
    );
    for (const event of ['onClick', 'onTouchStart']) {
      assert.ok([node, ...wrappers].some((target) => propagationGuard(card, target, event)), `Missing ${event} guard: ${card.slice(node.start, node.start + 120)}`);
    }
  }
});

test('Catalog: Featured IELTS & TOEIC Nâng Cao card navigates to advanced_group covering both tracks in grid and search', () => {
  const overview = read('components/catalog/WarmPaperCatalogOverview.jsx');
  assert.match(overview, /onSelectTrack\('advanced_group'\)/);
  assert.match(catalog, /selectedTrack === 'advanced_group'/);
  assert.match(catalog, /s\.track !== 'academic_nawl' && s\.track !== 'toeic_core'/);
  // Search in advanced_group must query academic_nawl + toeic_core and filter hit sets to those tracks
  assert.match(catalog, /searchLibraryApi\(\{\s*q,\s*track:\s*'academic_nawl'/);
  assert.match(catalog, /searchLibraryApi\(\{\s*q,\s*track:\s*'toeic_core'/);
  assert.match(catalog, /allowedTracks\.has\(s\?\.track\)/);
});

test('StudyActionBar: quiet control row preserves autoplay pressed semantics', () => {
  assert.match(actions, /secondary-controls-bar quiet-controls-row/);
  assert.match(actions, /className=\{`quiet-control-btn[\s\S]*?aria-pressed=\{autoPlay\}/);
  assert.match(actions, /setAutoPlay\(nextVal\)/);
});

test('TermsList: read-mode sentence and translation structure preserves event containment', () => {
  for (const name of ['term-card-read', 'term-example-unit', 'term-example-en-row', 'term-example-vi']) assert.ok(terms.includes(name));
  for (const name of ['btn-audio', 'btn-example-audio', 'btn-translate-example']) {
    const buttons = jsxElements(terms).filter(({ node }) => hasClass(terms, node, name));
    assert.ok(buttons.length, name);
    for (const { node } of buttons) {
      for (const event of ['onClick', 'onTouchStart']) assert.ok(propagationGuard(terms, node, event), `${name}: ${event}`);
    }
  }
  assert.equal(declaration(base, '.term-card-row.term-card-read', 'contain-intrinsic-size'), 'auto 100px');
});

test('Theme: Vietnamese leading and Dark semantic soft surfaces remain defined', () => {
  assert.equal(declaration(theme, ':root', '--leading-vi'), '1.5');
  for (const token of ['--green-soft', '--amber-soft', '--red-soft']) assert.match(declaration(theme, ':root', token), /^rgba\(/);
});

test('ModeNavigation: Desktop Light inherits identical capsule geometry and quiet transitions', () => {
  for (const selector of ['.mode-tabs-container', '.mode-tab-btn']) {
    const lightRules = rules(theme, `[data-theme="light"] ${selector}`);
    const radius = lightRules.flatMap((rule) => rule.nodes.filter((node) => node.prop === 'border-radius').map((node) => node.value));
    assert.equal(declaration(study, selector, 'border-radius'), '999px');
    assert.ok(radius.every((value) => value === '999px'), `${selector}: conflicting Light radius`);
    assert.ok(lightRules.every((rule) => !rule.nodes.some((node) => node.prop === 'transition' && /\ball\b/.test(node.value))));
  }
});

test('Catalog: intermediate tablet breakpoint reduces all three grids to two columns', () => {
  const tablet = [];
  library.walkAtRules('media', (rule) => {
    if (/max-width:\s*(1024|1080)px/.test(rule.params)) tablet.push(rule);
  });
  assert.ok(tablet.length, 'Missing intermediate tablet breakpoint');
  for (const selector of ['.catalog-grid', '.catalog-continue-row', '.catalog-topic-grid']) {
    assert.ok(tablet.some((media) => media.nodes.some((rule) => rule.type === 'rule' && rule.selectors.includes(selector)
      && rule.nodes.some((node) => node.prop === 'grid-template-columns' && node.value === 'repeat(2, minmax(0, 1fr))'))), selector);
  }
});

test('Catalog: card and continue buttons constrain long guest and preview labels', () => {
  for (const selector of ['.catalog-card-actions .btn', '.catalog-continue-foot .btn']) {
    for (const [property, value] of [['min-width', '0'], ['overflow', 'hidden'], ['text-overflow', 'ellipsis']]) {
      assert.equal(declaration(library, selector, property), value);
    }
    assert.match(declaration(library, selector, 'padding-inline'), /^(10|12)px$/);
  }
});

test('Light: targeted hover, pill and catalog selectors contain no hardcoded blue leaks', () => {
  for (const [css, selectors] of [
    [theme, ['.btn-primary:hover']],
    [controls, ['.catalog-pos-pill', '.catalog-cefr-pill', '.catalog-guest-gate-box']],
    [library, ['.quizlet-recent-item:hover', '.quizlet-jump-card:hover', '.catalog-set-card:hover', '.catalog-set-card.enrolled', '.catalog-tab-btn.active .catalog-tab-count']],
  ]) {
    for (const selector of selectors) for (const rule of rules(css, selector)) assert.doesNotMatch(rule.toString(), /rgba\(66,\s*85,\s*255/);
  }
  assert.equal(declaration(theme, '.btn-primary:hover', 'box-shadow'), 'var(--shadow-primary-hover)');
  assert.match(declaration(theme, '[data-theme="light"]', '--shadow-primary-hover'), /rgba\(192, 57, 43,/);
  assert.ok(!library.toString().includes('.catalog-workspace .btn-primary:hover'));
});

test('Dark: interactive text uses a separate accessible foreground without changing primary fills', () => {
  assert.equal(declaration(theme, ':root', '--accent-interactive-text'), '#a8bcff');
  assert.equal(declaration(theme, '[data-theme="light"]', '--accent-interactive-text'), 'var(--accent-blue)');
  assert.equal(declaration(theme, ':root', '--accent-blue'), '#4255ff');
  for (const [css, selector] of [
    [theme, '.btn-audio'],
    [study, '.btn-example-audio'],
    [base, '.term-card-read .btn-create-ipa-small'],
    [base, '.term-example-vi .btn-translate-example'],
    [srs, '.btn-translate-example'],
    [controls, '.quiet-control-btn.is-active'],
    [library, '.catalog-view-all'],
  ]) {
    assert.equal(declaration(css, selector, 'color'), 'var(--accent-interactive-text)', selector);
  }
});

test('Light & Dark: quiet-control-btn.is-active and catalog-view-all meet >=4.5:1 AA contrast across normal/hover/active', () => {
  const rgb = (hex) => hex.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16));
  const parseRgba = (expr) => expr.match(/[\d.]+/g).map(Number);
  const luminance = (channels) => channels.reduce((sum, channel, index) => {
    const value = channel / 255;
    const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
  const ratio = (fgHex, bgChannels) => {
    const l1 = luminance(rgb(fgHex));
    const l2 = luminance(bgChannels);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const composite = (bgHex, rgba) => {
    const a = rgba[3];
    return rgb(bgHex).map((ch, idx) => ch * (1 - a) + rgba[idx] * a);
  };

  assert.equal(declaration(controls, '.quiet-control-btn.is-active:hover', 'color'), 'var(--accent-interactive-text)');
  assert.equal(declaration(controls, '.quiet-control-btn.is-active:active', 'color'), 'var(--accent-interactive-text)');
  assert.equal(declaration(controls, '[data-theme="light"] .quiet-control-btn.is-active:hover', 'color'), 'var(--accent-blue-hover)');
  assert.equal(declaration(controls, '[data-theme="light"] .quiet-control-btn.is-active:active', 'color'), 'var(--accent-blue-hover)');

  assert.equal(declaration(library, '.btn-ghost.catalog-view-all:hover', 'color'), 'var(--accent-interactive-text)');
  assert.equal(declaration(library, '.btn-ghost.catalog-view-all:active', 'color'), 'var(--accent-interactive-text)');
  assert.equal(declaration(library, '[data-theme="light"] .btn-ghost.catalog-view-all:hover', 'color'), 'var(--accent-blue-hover)');
  assert.equal(declaration(library, '[data-theme="light"] .btn-ghost.catalog-view-all:active', 'color'), 'var(--accent-blue-hover)');

  const darkFg = declaration(theme, ':root', '--accent-interactive-text');
  const darkTint = parseRgba(declaration(theme, ':root', '--accent-blue-light'));
  for (const bg of [declaration(theme, ':root', '--bg-primary'), declaration(theme, ':root', '--bg-secondary'), declaration(theme, ':root', '--bg-card')]) {
    assert.ok(ratio(darkFg, rgb(bg)) >= 4.5, `Dark normal on ${bg}`);
    assert.ok(ratio(darkFg, composite(bg, darkTint)) >= 4.5, `Dark tinted/hover/active on ${bg}`);
  }

  const lightFg = declaration(theme, '[data-theme="light"]', '--accent-blue');
  const lightHoverFg = declaration(theme, '[data-theme="light"]', '--accent-blue-hover');
  const lightTint = parseRgba(declaration(theme, '[data-theme="light"]', '--accent-blue-light'));
  for (const bg of [declaration(theme, '[data-theme="light"]', '--bg-primary'), declaration(theme, '[data-theme="light"]', '--bg-secondary')]) {
    assert.ok(ratio(lightFg, rgb(bg)) >= 4.5, `Light normal on ${bg}`);
    assert.ok(ratio(lightFg, composite(bg, lightTint)) >= 4.5, `Light active tint on ${bg}`);
    assert.ok(ratio(lightHoverFg, composite(bg, lightTint)) >= 4.5, `Light hover/active on ${bg}`);
  }
});

test('Dark: interactive foreground retains AA contrast on solid and blue-tinted study surfaces', () => {
  const rgb = (hex) => hex.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16));
  const luminance = (channels) => channels.reduce((sum, channel, index) => {
    const value = channel / 255;
    const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
  const foreground = luminance(rgb(declaration(theme, ':root', '--accent-interactive-text')));
  const tint = declaration(theme, ':root', '--accent-blue-light').match(/[\d.]+/g).map(Number);
  for (const surface of [declaration(theme, ':root', '--bg-card'), declaration(theme, ':root', '--bg-card-hover'), '#1f2644']) {
    for (const alpha of [0, tint[3]]) {
      const background = luminance(rgb(surface).map((channel, index) => channel * (1 - alpha) + tint[index] * alpha));
      const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      assert.ok(ratio >= 4.5, `${surface}, tint=${alpha}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test('Header: compact width <=960px shows + icon when create label hides', () => {
  const header = read('components/Header.jsx');
  const games = postcss.parse(read('styles/06-games-match-spelling-quiz.css'));
  assert.match(header, /<Plus[^>]*className="header-create-icon"/);
  assert.equal(declaration(games, '.header-create-icon', 'display'), 'none');
  const compactProps = [];
  library.walkAtRules('media', (rule) => {
    if (!rule.params.includes('960px')) return;
    rule.walkRules((inner) => {
      if (inner.selectors.includes('.header-create-icon')) {
        inner.nodes.forEach((n) => n.type === 'decl' && compactProps.push(`${n.prop}:${n.value}`));
      }
    });
  });
  assert.ok(compactProps.some((d) => d.startsWith('display:block')), `Expected display:block on .header-create-icon <=960px, got ${compactProps}`);
});
