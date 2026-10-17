import test from 'node:test';
import assert from 'node:assert/strict';
import {
  audioPlayerEngine,
  AudioPlayerEngine,
  getCardHeadword,
  getCardExampleSentence,
} from '../src/services/audioPlayerEngine.js';
import { audioEngine } from '../src/services/audioEngine.js';

test('audioPlayerEngine: getCardHeadword extracts headword accurately', () => {
  const card1 = { term: 'serendipity (n) /ˌser.ənˈdɪp.ə.ti/' };
  assert.equal(getCardHeadword(card1), 'serendipity');

  const card2 = { term: 'apple (n)\nAn apple a day.' };
  assert.equal(getCardHeadword(card2), 'apple');
});

test('audioPlayerEngine: getCardHeadword safely falls back to getTargetSpellingWord or cleanTextForTTS when cleanWord is empty', () => {
  const cardOnlyPos = { term: '(n)' };
  assert.equal(getCardHeadword(cardOnlyPos), '');

  const cardPhonetic = { term: '/ˈæp.əl/' };
  assert.equal(getCardHeadword(cardPhonetic), '');

  const cardBare = { term: 'hello' };
  assert.equal(getCardHeadword(cardBare), 'hello');
});

test('audioPlayerEngine: getCardExampleSentence extracts example from example field or newline', () => {
  const card1 = { term: 'abandon', example: 'Never abandon hope.' };
  assert.equal(getCardExampleSentence(card1), 'Never abandon hope.');

  const card2 = { term: 'persuade (v)\nShe persuaded him to join us.' };
  assert.equal(getCardExampleSentence(card2), 'She persuaded him to join us.');
});

test('audioPlayerEngine: calls audioEngine.prefetchCardsNow for next card in runCardSequence', async () => {
  const engine = new AudioPlayerEngine();
  const prefetched = [];
  const origPrefetch = audioEngine.prefetchCardsNow;
  audioEngine.prefetchCardsNow = async (cards) => {
    prefetched.push(...cards);
    return Promise.resolve();
  };

  try {
    const cards = [
      { term: 'card1' },
      { term: 'card2' },
      { term: 'card3' },
    ];
    engine.cards = cards;
    engine.isPlaying = true;

    // Chạy card 0, ngay lập tức card 1 phải được đưa vào prefetchCardsNow
    const sequencePromise = engine.runCardSequence(0);
    assert.ok(prefetched.length >= 1, 'Phải gọi prefetch cho card tiếp theo');
    assert.deepEqual(prefetched[0], cards[1], 'Thẻ được prefetch phải là card[1]');

    engine.stop();
  } finally {
    audioEngine.prefetchCardsNow = origPrefetch;
  }
});
