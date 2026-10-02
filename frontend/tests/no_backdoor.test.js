import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSource = readFileSync(path.join(frontendRoot, 'src', 'App.jsx'), 'utf8');

test('App.jsx không còn backdoor auto-login ?test_admin=1', () => {
  assert.equal(appSource.includes('test_admin=1'), false, 'Query param test_admin=1 phải bị gỡ khỏi App.jsx');
});

test('App.jsx không còn hardcode login admin bằng mật khẩu mặc định', () => {
  assert.equal(appSource.includes("login('admin'"), false, 'Không được tự login tài khoản admin trong frontend');
});
