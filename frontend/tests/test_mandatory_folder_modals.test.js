import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const srcPath = (rel) => {
  const clean = rel.replace(/^frontend\//, '');
  const fromRoot = path.resolve('frontend', clean);
  return fs.existsSync(fromRoot) ? fromRoot : path.resolve(clean);
};

test('CreateSetModal: removes empty folder option and enforces folder selection', () => {
  const file = srcPath('src/components/CreateSetModal.jsx');
  const code = fs.readFileSync(file, 'utf8');

  assert.doesNotMatch(code, /<option value="">Không chọn thư mục/, 'Should not allow empty folder option in CreateSetModal');
  assert.match(code, /!selectedFolderId/, 'Must validate selectedFolderId on submit');
  assert.match(code, /Thư mục lưu trữ/, 'Must display mandatory folder label');
  assert.match(code, /Vui lòng chọn hoặc tạo một thư mục để lưu học phần này\./, 'Must have specific error message for missing folder');
  assert.match(code, /folders\.length === 0/, 'Must provide quick folder creation when folders list is empty');
});

test('ImportModal: removes empty folder option and enforces folder selection', () => {
  const file = srcPath('src/components/ImportModal.jsx');
  const code = fs.readFileSync(file, 'utf8');

  assert.doesNotMatch(code, /<option value="">Toàn bộ \(Mặc định\)/, 'Should not allow empty folder option in ImportModal');
  assert.match(code, /!selectedFolderId/, 'Must validate selectedFolderId before starting import');
  assert.match(code, /Thư mục lưu trữ/, 'Must display mandatory folder label');
  assert.match(code, /Vui lòng chọn hoặc tạo một thư mục lưu trữ cho học phần\./, 'Must have specific error message for missing folder');
});
