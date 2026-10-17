import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasLocalAudio,
  getLocalAudio,
  saveLocalAudio,
  MAX_LOCAL_AUDIO_ITEMS,
} from '../src/services/localAudioStorage.js';

test('localAudioStorage: hasLocalAudio returns false safely when indexedDB is undefined or key is empty', async () => {
  assert.equal(typeof hasLocalAudio, 'function');
  const resNull = await hasLocalAudio(null);
  assert.equal(resNull, false);

  const resEmpty = await hasLocalAudio('');
  assert.equal(resEmpty, false);

  const resNonExistent = await hasLocalAudio('kokoro:bf_emma:hello');
  assert.equal(resNonExistent, false);
});

test('localAudioStorage: exports MAX_LOCAL_AUDIO_ITEMS as 3000', () => {
  assert.equal(MAX_LOCAL_AUDIO_ITEMS, 3000);
});
