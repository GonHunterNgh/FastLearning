import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const TARGET_FILES = [
  'src/App.jsx',
  'src/components/SettingsModal.jsx',
  'src/components/TermsList.jsx',
  'src/components/LearnMode.jsx',
  'src/components/FolderModal.jsx',
  'src/components/BackgroundImportWidget.jsx',
  'src/components/AdminModal.jsx',
  'src/components/AdminWorkspace.jsx',
];

const FORBIDDEN = [
  { name: 'alert()', re: /(?<![\w.$])alert\s*\(/ },
  { name: 'confirm() trần', re: /(?<![\w.$])confirm\s*\(/ },
  { name: 'prompt() trần', re: /(?<![\w.$])prompt\s*\(/ },
  { name: 'window.confirm()', re: /window\.confirm\s*\(/ },
  { name: 'window.prompt()', re: /window\.prompt\s*\(/ },
];

test('không còn dialog native alert/confirm/prompt trong các user views', () => {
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
