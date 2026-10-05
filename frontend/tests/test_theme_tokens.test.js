import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Light theme tokens match demo-quizfast-colors.md spec', () => {
  const cssPath = fs.existsSync(path.resolve('frontend/src/index.css'))
    ? path.resolve('frontend/src/index.css')
    : path.resolve('src/index.css');
  const css = fs.readFileSync(cssPath, 'utf8');

  // Kiểm tra khai báo [data-theme="light"]
  const lightBlockMatch = css.match(/\[data-theme=["']light["']\]\s*\{([^}]+)\}/);
  assert.ok(lightBlockMatch, 'Must define [data-theme="light"] block');
  const block = lightBlockMatch[1];

  // Token cốt lõi
  assert.match(block, /--bg-primary:\s*#f6f7f9;/, 'Must set --bg-primary to #f6f7f9');
  assert.match(block, /--bg-card:\s*#ffffff;/, 'Must set --bg-card to #ffffff');
  assert.match(block, /--text-primary:\s*#1a2a3a;/, 'Must set --text-primary to #1a2a3a');
  assert.match(block, /--text-secondary:\s*#5b6474;/, 'Must set --text-secondary to #5b6474');
  assert.match(block, /--text-muted:\s*#8a94a6;/, 'Must set --text-muted to #8a94a6');
  assert.match(block, /--border-color:\s*#e3e6ea;/, 'Must set --border-color to #e3e6ea');
  assert.match(block, /--accent-blue:\s*#c0392b;/, 'Must map --accent-blue to red #c0392b in light mode');
  assert.match(block, /--accent-blue-hover:\s*#96281b;/, 'Must map --accent-blue-hover to #96281b');
  assert.match(block, /--accent-green:\s*#1e8449;/, 'Must map --accent-green to #1e8449');
  assert.match(block, /--accent-red:\s*#c0392b;/, 'Must map --accent-red to #c0392b');

  // Semantic direct tokens
  assert.match(block, /--red:\s*#c0392b;/, 'Must define --red');
  assert.match(block, /--green:\s*#1e8449;/, 'Must define --green');
  assert.match(block, /--green-soft:\s*#eaf7ee;/, 'Must define --green-soft');
  assert.match(block, /--amber:\s*#b7791f;/, 'Must define --amber');
});
