import test from 'node:test';
import assert from 'node:assert/strict';
import {
  openLocalAudioDb,
  getLocalAudio,
  saveLocalAudio,
  requestPersistentStorage,
  MAX_LOCAL_AUDIO_ITEMS,
} from '../src/services/localAudioStorage.js';

test('localAudioStorage: gracefully returns null when indexedDB is undefined in Node', async () => {
  const db = await openLocalAudioDb();
  assert.equal(db, null);

  const audio = await getLocalAudio('test_key');
  assert.equal(audio, null);

  const saved = await saveLocalAudio('test_key', 'bf_emma', 'hello', { size: 100 });
  assert.equal(saved, false);
});

test('localAudioStorage: requestPersistentStorage handles missing navigator safely', async () => {
  const persisted = await requestPersistentStorage();
  assert.equal(persisted, false);
});

test('localAudioStorage: MAX_LOCAL_AUDIO_ITEMS is defined and bounded', () => {
  assert.ok(MAX_LOCAL_AUDIO_ITEMS > 0);
  assert.equal(MAX_LOCAL_AUDIO_ITEMS, 300);
});
