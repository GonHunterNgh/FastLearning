import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDataSaverEnabled,
  isModelCached,
  getModelContentLength,
  downloadModelParallel,
  DEFAULT_MODEL_URL,
  EXPECTED_MODEL_SIZE_BYTES,
} from '../src/services/parallelModelDownloader.js';

test('isDataSaverEnabled phát hiện chính xác saveData và mạng chậm', () => {
  let mockConnection = null;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      get connection() {
        return mockConnection;
      },
    },
  });

  // Test fallback khi không có navigator.connection
  mockConnection = null;
  assert.equal(isDataSaverEnabled(), false);

  // Giả lập saveData = true
  mockConnection = { saveData: true };
  assert.equal(isDataSaverEnabled(), true);

  // Giả lập 2G
  mockConnection = { saveData: false, effectiveType: '2g' };
  assert.equal(isDataSaverEnabled(), true);

  // Giả lập 4G bình thường
  mockConnection = { saveData: false, effectiveType: '4g' };
  assert.equal(isDataSaverEnabled(), false);
});

test('isModelCached kiểm tra chính xác CacheStorage', async () => {
  const mockCache = new Map();
  globalThis.caches = {
    open: async (name) => ({
      match: async (key) => mockCache.get(`${name}:${key}`) || null,
      put: async (key, res) => mockCache.set(`${name}:${key}`, res),
      delete: async (key) => mockCache.delete(`${name}:${key}`),
    }),
    delete: async () => true,
  };

  assert.equal(await isModelCached(DEFAULT_MODEL_URL), false);

  const cache = await caches.open('transformers-cache');
  await cache.put(DEFAULT_MODEL_URL, new Response('mock-data'));
  assert.equal(await isModelCached(DEFAULT_MODEL_URL), true);
});

test('downloadModelParallel tải song song theo Range chunks và inject vào transformers-cache', async () => {
  const mockCacheStore = new Map();
  globalThis.caches = {
    open: async (name) => ({
      match: async (key) => mockCacheStore.get(`${name}:${key}`) || null,
      put: async (key, res) => mockCacheStore.set(`${name}:${key}`, res),
      delete: async (key) => mockCacheStore.delete(`${name}:${key}`),
    }),
    delete: async (name) => {
      for (const k of Array.from(mockCacheStore.keys())) {
        if (k.startsWith(`${name}:`)) mockCacheStore.delete(k);
      }
      return true;
    },
  };

  const rangeRequests = [];
  const testBytes = 120; // Giả lập model nhỏ 120 bytes
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === 'HEAD') {
      return {
        ok: true,
        headers: { get: (h) => (h.toLowerCase() === 'content-length' ? String(testBytes) : null) },
      };
    }
    const range = (opts.headers && opts.headers.Range) || '';
    rangeRequests.push(range);
    const m = range.match(/bytes=(\d+)-(\d+)/);
    const start = m ? parseInt(m[1], 10) : 0;
    const end = m ? parseInt(m[2], 10) : testBytes - 1;
    const len = end - start + 1;
    const chunkData = new Uint8Array(len).fill(start % 256);
    return {
      status: 206,
      arrayBuffer: async () => chunkData.buffer,
    };
  };

  let progressCalled = false;
  const result = await downloadModelParallel({
    modelUrl: 'https://test.model/kokoro.onnx',
    onProgress: (p) => {
      progressCalled = true;
      assert.ok(p.percent >= 0 && p.percent <= 100);
    },
  });

  assert.equal(result, true);
  assert.equal(progressCalled, true);
  assert.ok(rangeRequests.length >= 4, 'Phải có ít nhất 4 range chunk requests');

  // Kiểm tra model đã được inject vào transformers-cache
  const tfCache = await caches.open('transformers-cache');
  const cachedModel = await tfCache.match('https://test.model/kokoro.onnx');
  assert.ok(cachedModel, 'Model phải nằm trong transformers-cache');
  const assembled = new Uint8Array(await cachedModel.arrayBuffer());
  assert.equal(assembled.byteLength, testBytes, 'Final assembled Blob must match total model byte length');
});

test('getModelContentLength does NOT send forbidden User-Agent header on CORS HEAD request', async () => {
  let capturedOpts = null;
  globalThis.fetch = async (_url, opts = {}) => {
    capturedOpts = opts;
    return {
      ok: true,
      headers: { get: (h) => (h.toLowerCase() === 'content-length' ? '4096' : null) },
    };
  };

  const len = await getModelContentLength('https://test.model/head-check.onnx');
  assert.equal(len, 4096);
  assert.equal(capturedOpts?.method, 'HEAD');
  assert.equal(capturedOpts?.headers?.['User-Agent'], undefined, 'Must not send forbidden User-Agent header');
});
