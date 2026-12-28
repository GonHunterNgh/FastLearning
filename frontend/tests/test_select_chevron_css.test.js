import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const parseCss = (rel) => postcss.parse(readFileSync(join(root, rel), 'utf8'));

test('form-input base rule uses background-color (not shorthand background) so select.form-input never resets chevron repeat', () => {
  const css03 = parseCss('src/styles/03-flashcard-3d-and-swipe.css');
  css03.walkRules((rule) => {
    if (!rule.selector.includes('.form-input')) return;
    rule.walkDecls('background', () => {
      assert.fail(`Shorthand "background:" on "${rule.selector}" resets background-repeat/position/size for <select class="form-input">; use background-color instead.`);
    });
  });
});

test('select.form-input receives non-repeating positioned chevron in both base and light theme rules', () => {
  const checkHasChevronProps = (rel, expectedSelector) => {
    const ast = parseCss(rel);
    let matched = false;
    ast.walkRules((rule) => {
      if (!rule.selector.includes(expectedSelector)) return;
      const decls = new Map();
      rule.walkDecls((d) => decls.set(d.prop, d.value));
      if (decls.has('background-image')) {
        matched = true;
        assert.equal(decls.get('background-repeat'), 'no-repeat', `${rel}: ${expectedSelector} missing background-repeat: no-repeat`);
        assert.ok(decls.get('background-position'), `${rel}: ${expectedSelector} missing background-position`);
        assert.ok(decls.get('background-size'), `${rel}: ${expectedSelector} missing background-size`);
      }
    });
    assert.ok(matched, `${rel}: expected rule matching ${expectedSelector} with background-image`);
  };

  checkHasChevronProps('src/styles/04-study-controls-and-modals.css', 'select.form-input');
  checkHasChevronProps('src/styles/10-mobile-responsive-and-ios.css', '[data-theme="light"] select.form-input');
});
