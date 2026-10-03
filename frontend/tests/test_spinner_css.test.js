import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'src/index.css'), 'utf8');

function extractMediaBlock(marker) {
  const start = css.indexOf(marker);
  assert.ok(start > -1, `Không tìm thấy "${marker}" trong index.css`);
  let i = css.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < css.length; j++) {
    if (css[j] === '{') depth++;
    if (css[j] === '}') depth--;
    if (depth === 0) return css.slice(start, j + 1);
  }
  return '';
}

test('3 class spinner đều khai báo animation spin dùng chung @keyframes', () => {
  assert.ok(css.includes('@keyframes spin'), 'index.css thiếu @keyframes spin');
  for (const cls of ['.animate-spin', '.spin-icon', '.spin']) {
    const re = new RegExp(`(^|[\\s,])${cls.replace('.', '\\.')}\\s*\\{[^}]*animation:\\s*spin\\s+1\\.2s`, 'm');
    assert.ok(re.test(css), `CSS thiếu rule ${cls} { animation: spin 1.2s ... }`);
  }
});

test('prefers-reduced-motion tắt spin (tôn trọng accessibility)', () => {
  const block = extractMediaBlock('@media (prefers-reduced-motion: reduce)');
  assert.ok(block.includes('animation: none'), 'block prefers-reduced-motion phải đặt animation: none');
  for (const cls of ['.animate-spin', '.spin-icon', '.spin', '.spin-animate']) {
    assert.ok(block.includes(cls), `prefers-reduced-motion thiếu ${cls}`);
  }
});
