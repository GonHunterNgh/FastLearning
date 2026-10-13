import test from 'node:test';
import assert from 'node:assert/strict';
import {
  kokoroClient,
  KOKORO_VOICES,
  DEFAULT_KOKORO_VOICE,
} from '../src/services/kokoroClient.js';

test('kokoroClient: defines curated voices and default voice', () => {
  assert.equal(DEFAULT_KOKORO_VOICE, 'bf_emma');
  assert.ok(Array.isArray(KOKORO_VOICES));
  assert.equal(KOKORO_VOICES.length, 4);

  const voiceIds = KOKORO_VOICES.map((v) => v.id);
  assert.ok(voiceIds.includes('bf_emma'));
  assert.ok(voiceIds.includes('bm_george'));
  assert.ok(voiceIds.includes('af_heart'));
  assert.ok(voiceIds.includes('am_adam'));
});

test('kokoroClient: initial state is idle and handles subscriber', () => {
  let receivedState = null;
  const unsub = kokoroClient.subscribe((state) => {
    receivedState = state;
  });

  assert.ok(receivedState);
  assert.equal(receivedState.status, 'idle');
  unsub();
});

test('kokoroClient: prefetchWords handles empty array gracefully without error', async () => {
  await kokoroClient.prefetchWords([]);
  await kokoroClient.prefetchWords(null);
  assert.equal(kokoroClient.status, 'idle');
});
