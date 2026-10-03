import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Quét TOÀN BỘ src/**/*.{js,jsx} — file mới thêm vào sau này vẫn bị bắt.
const SRC_DIR = join(root, 'src');
const TARGET_FILES = readdirSync(SRC_DIR, { recursive: true })
  .map((rel) => rel.replaceAll('\\', '/'))
  .filter((rel) => /\.(js|jsx)$/.test(rel))
  .map((rel) => join('src', rel));

const FORBIDDEN = [
  { name: 'alert()', re: /(?<![\w.$])alert\s*\(/ },
  { name: 'confirm() trần', re: /(?<![\w.$])confirm\s*\(/ },
  { name: 'prompt() trần', re: /(?<![\w.$])prompt\s*\(/ },
  { name: 'window.alert()', re: /window\.alert\s*\(/ },
  { name: 'window.confirm()', re: /window\.confirm\s*\(/ },
  { name: 'window.prompt()', re: /window\.prompt\s*\(/ },
];

test('không còn dialog native alert/confirm/prompt trong toàn bộ frontend/src', () => {
  assert.ok(TARGET_FILES.length > 0, 'Phải quét được file trong frontend/src');
  const violations = [];
  for (const rel of TARGET_FILES) {
    const content = readFileSync(join(root, rel), 'utf8');
    const lines = content.split('\n');
    for (const { name, re } of FORBIDDEN) {
      lines.forEach((line, i) => {
        if (re.test(line)) violations.push(`${rel}:${i + 1} dùng ${name}`);
      });
    }
  }
  assert.deepEqual(violations, [], `Còn dialog native:\n${violations.join('\n')}`);
});
