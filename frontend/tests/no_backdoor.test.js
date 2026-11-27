import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readModuleGraph } from './helpers/readSource.js';

const appGraphSource = readModuleGraph('src/App.jsx').combined;

test('App.jsx không còn backdoor auto-login ?test_admin=1', () => {
  assert.equal(appGraphSource.includes('test_admin=1'), false, 'Query param test_admin=1 phải bị gỡ khỏi App.jsx');
});

test('App.jsx không còn hardcode login admin bằng mật khẩu mặc định', () => {
  assert.equal(appGraphSource.includes("login('admin'"), false, 'Không được tự login tài khoản admin trong frontend');
});
