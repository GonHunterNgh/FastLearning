import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCssWithImports } from './helpers/readSource.js';

function resolveCssPath() {
  const candidates = [
    path.resolve('frontend/src/index.css'),
    path.resolve('src/index.css'),
    path.resolve('/Users/nguyenthoai/opencode/test/frontend/src/index.css'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  assert.ok(found, 'index.css not found (tried frontend/src/index.css, src/index.css)');
  return found;
}

function resolveHeaderPath() {
  const candidates = [
    path.resolve('frontend/src/components/Header.jsx'),
    path.resolve('src/components/Header.jsx'),
    path.resolve('/Users/nguyenthoai/opencode/test/frontend/src/components/Header.jsx'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  assert.ok(found, 'Header.jsx not found');
  return found;
}

function lightDeclsFor(css, className) {
  const re = new RegExp(
    `\\[data-theme=["']light["']\\][^{]*\\.${className}\\b[^{]*\\{([^}]*)\\}`,
    'g',
  );
  const out = [];
  let m;
  while ((m = re.exec(css)) !== null) out.push(m[1]);
  return out;
}

test('liquid-glass light surfaces use backdrop-filter blur+saturate', () => {
  const css = readCssWithImports('src/index.css');
  const required = [
    'header-create-dropdown',
    'header-notif-popover',
  ];
  for (const cls of required) {
    const decls = lightDeclsFor(css, cls);
    assert.ok(
      decls.length > 0,
      `[data-theme="light"] block missing for .${cls}`,
    );
    const withBlur = decls.filter(
      (d) => d.includes('backdrop-filter') && d.includes('blur(') && d.includes('saturate('),
    );
    assert.ok(
      withBlur.length > 0,
      `.${cls} light block must contain backdrop-filter with blur() and saturate()`,
    );
    const withGlassBg = decls.filter((d) =>
      /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.72\s*\)/.test(d),
    );
    assert.ok(
      withGlassBg.length > 0,
      `.${cls} light block must use rgba(255,255,255,.72) glass background`,
    );
    const withGlassBorder = decls.filter((d) =>
      /rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*0?\.6\s*\)/.test(d),
    );
    assert.ok(
      withGlassBorder.length > 0,
      `.${cls} light block must use 1px rgba(255,255,255,.6) glass border`,
    );
  }
});

test('card-face and mode-tabs-container have solid opaque background and backdrop-filter none for iOS WebKit compatibility', () => {
  const css = readCssWithImports('src/index.css');
  assert.ok(
    css.includes('.mode-tabs-container') && css.includes('backdrop-filter: none !important'),
    'mode-tabs-container must have backdrop-filter: none !important to prevent blur bleed on iOS',
  );
  assert.ok(
    css.includes('.card-face') && css.includes('backdrop-filter: none !important'),
    'card-face must have backdrop-filter: none !important to prevent 3D blur bleed on iOS',
  );
});

test('dark-mode base tokens stay untouched', () => {
  const css = readCssWithImports('src/index.css');
  const rootMatch = css.match(/:root\s*\{([^}]+)\}/);
  assert.ok(rootMatch, 'Must keep :root dark block');
  assert.match(rootMatch[1], /--bg-primary:\s*#0a092d;/, 'Dark --bg-primary must stay #0a092d');
  assert.match(rootMatch[1], /--text-primary:\s*#ffffff;/, 'Dark --text-primary must stay #ffffff');
});

test("Header.jsx has no hardcoded white text/bg on light surfaces (intentional glyph whites kept)", () => {
  const header = fs.readFileSync(resolveHeaderPath(), 'utf8');
  // Brand text or intentional glyph
  assert.ok(
    header.includes('QuizFast') || header.includes('fill="#ffffff"'),
    'Brand QuizFast must be kept',
  );
  // No translucent-white pill backgrounds left (invisible on light theme).
  assert.doesNotMatch(
    header,
    /rgba\(\s*255\s*,\s*255\s*,\s*255/,
    'Header.jsx must not use rgba(255,255,255,...) pill backgrounds (breaks light mode)',
  );
  // No hardcoded white *text* colors left outside intentional SVG/avatar glyphs:
  // drop fill="..." lines (logo Zap) and the avatar <User> glyph (white on accent circle).
  const rest = header
    .split('\n')
    .filter((line) => !line.includes('fill=') && !line.includes('<User'))
    .join('\n');
  assert.doesNotMatch(
    rest,
    /#ffffff/i,
    "Header.jsx must not hardcode '#ffffff' text color on light surfaces (use var(--text-primary))",
  );
  assert.doesNotMatch(
    rest,
    /color\s*:\s*['"]#fff['"]/i,
    "Header.jsx must not hardcode white 'color' style (use var(--text-primary))",
  );
});
