import test from 'node:test';
import assert from 'node:assert/strict';
import { KokoroClient, DEFAULT_KOKORO_EMOTION } from '../src/services/kokoroClient.js';
import { saveAppSettings } from '../src/services/storage.js';

test('KokoroClient constructor defaults emotion to DEFAULT_KOKORO_EMOTION when no settings', () => {
  const storage = new Map();
  global.localStorage = {
    getItem: (k) => storage.get(k) || null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  const client = new KokoroClient();
  assert.equal(client.currentEmotion, DEFAULT_KOKORO_EMOTION);
  delete global.localStorage;
});

test('KokoroClient constructor initializes emotion from getAppSettings for energetic', () => {
  const storage = new Map();
  global.localStorage = {
    getItem: (k) => storage.get(k) || null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  saveAppSettings({ kokoroEmotion: 'energetic' });
  const client = new KokoroClient();
  assert.equal(client.currentEmotion, 'energetic');
  delete global.localStorage;
});

test('KokoroClient constructor initializes emotion from getAppSettings for natural', () => {
  const storage = new Map();
  global.localStorage = {
    getItem: (k) => storage.get(k) || null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };

  saveAppSettings({ kokoroEmotion: 'natural' });
  const client = new KokoroClient();
  assert.equal(client.currentEmotion, 'natural');
  delete global.localStorage;
});
