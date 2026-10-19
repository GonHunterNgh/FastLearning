import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const workerPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'services',
  'kokoroWorker.js'
);

test('kokoroWorker: mã nguồn hợp lệ không bị lỗi cú pháp', () => {
  assert.ok(fs.existsSync(workerPath), 'File kokoroWorker.js phải tồn tại');
  const content = fs.readFileSync(workerPath, 'utf8');
  assert.doesNotThrow(() => {
    new vm.Script(content);
  }, 'Mã nguồn kokoroWorker.js phải hợp lệ về cú pháp');
});

test('kokoroWorker: kiểm tra mã nguồn dùng WASM Q4 ổn định (bỏ WebGPU)', () => {
  const content = fs.readFileSync(workerPath, 'utf8');

  // Phải dùng wasm và q4
  assert.ok(
    content.includes('wasm'),
    'Worker phải dùng WASM'
  );
  assert.ok(
    content.includes('q4'),
    'Worker phải dùng dtype q4'
  );

  // Kiểm tra cấu hình an toàn numThreads khi không isolated
  assert.ok(
    content.includes('numThreads'),
    'Worker phải cấu hình an toàn numThreads cho ONNX WASM'
  );

  // Kiểm tra reset initPromise khi lỗi
  assert.ok(
    content.includes('initPromise = null'),
    'Worker phải reset initPromise = null khi gặp lỗi để cho phép thử lại'
  );
});

test('kokoroWorker: xử lý an toàn các message type generate và ping/init', () => {
  const content = fs.readFileSync(workerPath, 'utf8');

  // Kiểm tra xử lý message type generate
  assert.ok(content.includes("type === 'generate'"), 'Worker phải xử lý type generate');
  assert.ok(content.includes('generate_done'), 'Worker phải gửi postMessage generate_done');
  assert.ok(content.includes('error'), 'Worker phải gửi postMessage error khi có ngoại lệ');
  assert.ok(content.includes('speed'), 'Worker phải xử lý tham số speed');
  assert.ok(content.includes('voice'), 'Worker phải xử lý tham số voice');
});
