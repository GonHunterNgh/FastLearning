import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('vite.config.js configures COOP and COEP credentialless headers for dev and preview', () => {
  const viteConfigPath = path.resolve(__dirname, '../vite.config.js');
  const content = fs.readFileSync(viteConfigPath, 'utf8');

  assert.ok(content.includes('Cross-Origin-Opener-Policy'), 'Must configure Cross-Origin-Opener-Policy');
  assert.ok(content.includes('same-origin'), 'COOP must be same-origin');
  assert.ok(content.includes('Cross-Origin-Embedder-Policy'), 'Must configure Cross-Origin-Embedder-Policy');
  assert.ok(content.includes('credentialless'), 'COEP must be credentialless');
});

test('backend/main.py configures COOP and COEP response headers', () => {
  const mainPyPath = path.resolve(__dirname, '../../backend/main.py');
  const content = fs.readFileSync(mainPyPath, 'utf8');

  assert.ok(content.includes('Cross-Origin-Opener-Policy'), 'FastAPI must configure COOP header');
  assert.ok(content.includes('Cross-Origin-Embedder-Policy'), 'FastAPI must configure COEP header');
  assert.ok(content.includes('credentialless'), 'COEP header must be credentialless');
});

test('kokoroWorker.js configures numThreads based on hardwareConcurrency', () => {
  const workerPath = path.resolve(__dirname, '../src/services/kokoroWorker.js');
  const content = fs.readFileSync(workerPath, 'utf8');

  assert.ok(content.includes('numThreads'), 'kokoroWorker.js must configure numThreads');
  assert.ok(content.includes('hardwareConcurrency'), 'kokoroWorker.js must adapt to hardwareConcurrency');
});
