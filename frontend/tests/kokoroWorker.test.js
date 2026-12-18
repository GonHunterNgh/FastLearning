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

test('kokoroWorker: serializes concurrent generate and unload calls via promise-chain mutex', async () => {
  const content = fs.readFileSync(workerPath, 'utf8');
  assert.ok(content.includes('serializeOp'), 'Worker must serialize operations with a mutex queue');

  // Execute kokoroWorker in a VM sandbox with an async mock ttsInstance that throws on overlap
  let inFlightGenerate = 0;
  let maxConcurrent = 0;
  const order = [];
  const posted = [];

  const mockTts = {
    async generate(text) {
      inFlightGenerate++;
      maxConcurrent = Math.max(maxConcurrent, inFlightGenerate);
      if (inFlightGenerate > 1) {
        throw new Error('Session already started');
      }
      order.push(`start:${text}`);
      await new Promise((r) => setTimeout(r, 15));
      order.push(`end:${text}`);
      inFlightGenerate--;
      return { toBlob: () => ({ text }) };
    },
    dispose() {
      order.push('dispose');
    },
  };

  // Inject pre-initialized ttsInstance into a copy of the worker script for deterministic mutex testing
  const instrumented = content.replace(
    'let ttsInstance = null;',
    'let ttsInstance = globalThis.__MOCK_TTS__;'
  );

  const sandbox = {
    console,
    Promise,
    setTimeout,
    clearTimeout,
    __MOCK_TTS__: mockTts,
    navigator: { userAgent: 'Mozilla/5.0', hardwareConcurrency: 4 },
    self: {
      postMessage(msg) {
        posted.push(msg);
      },
      onmessage: null,
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(instrumented, sandbox);

  // Fire 2 concurrent generates + 1 unload synchronously
  sandbox.self.onmessage({ data: { id: 1, type: 'generate', text: 'alpha', voice: 'af_bella', speed: 1.0 } });
  sandbox.self.onmessage({ data: { id: 2, type: 'generate', text: 'beta', voice: 'af_bella', speed: 1.0 } });
  sandbox.self.onmessage({ data: { id: 3, type: 'unload' } });
  // Ping must respond immediately without waiting for generate queue
  sandbox.self.onmessage({ data: { id: 4, type: 'ping' } });
  assert.equal(posted[0]?.type, 'pong', 'ping must bypass serialization queue');

  await new Promise((r) => setTimeout(r, 80));

  assert.equal(maxConcurrent, 1, 'ONNX generate calls must NEVER overlap concurrently');
  assert.deepEqual(order, ['start:alpha.', 'end:alpha.', 'start:beta.', 'end:beta.', 'dispose']);
  const doneMsgs = posted.filter((m) => m.type === 'generate_done');
  assert.equal(doneMsgs.length, 2, 'Both serialized generates must succeed without Session already started');
  assert.ok(posted.some((m) => m.type === 'unload_done'), 'Unload must run cleanly after pending generates');
  assert.equal(posted.some((m) => m.type === 'error'), false, 'No errors should occur under concurrent calls');
});
