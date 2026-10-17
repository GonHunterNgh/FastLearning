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

test('kokoroWorker: kiểm tra mã nguồn có kiểm tra WebGPU và fallback WASM q4', () => {
  const content = fs.readFileSync(workerPath, 'utf8');

  // Phải kiểm tra navigator.gpu hoặc khả năng WebGPU
  assert.ok(
    content.includes('navigator.gpu') || (content.includes('gpu') && content.includes('webgpu')),
    'Worker phải có logic nhận diện WebGPU qua navigator.gpu hoặc webgpu'
  );

  // Phải có fallback về wasm và q4
  assert.ok(
    content.includes('wasm'),
    'Worker phải duy trì cấu hình dự phòng WASM'
  );
  assert.ok(
    content.includes('q4'),
    'Worker phải duy trì cấu hình dtype q4'
  );
  assert.ok(
    !content.includes('q8'),
    'Worker không được chứa bất kỳ logic hoặc cấu hình q8 nào'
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
