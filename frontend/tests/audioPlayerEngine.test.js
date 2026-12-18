import test from 'node:test';
import assert from 'node:assert/strict';
import {
  audioPlayerEngine,
  AudioPlayerEngine,
  getCardHeadword,
  getCardExampleSentence,
  getCardVietnameseMeaning,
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
    await sequencePromise;
  } finally {
    audioEngine.prefetchCardsNow = origPrefetch;
  }
});

test('audioPlayerEngine: _runGen prevents concurrent runCardSequence race on rapid next()/prev() and resolves aborted wait()', async () => {
  const engine = new AudioPlayerEngine();
  const origPlay = audioEngine.play;
  const origStop = audioEngine.stop;
  const origOnCardChange = audioEngine.onCardChange;

  const playedOrder = [];
  const pendingResolvers = [];

  audioEngine.onCardChange = () => {};
  audioEngine.stop = () => {
    while (pendingResolvers.length > 0) {
      pendingResolvers.shift()();
    }
  };
  audioEngine.play = (text) => new Promise((resolve) => {
    playedOrder.push(text);
    pendingResolvers.push(resolve);
  });

  try {
    engine.setCards([
      { term: 'one', definition: 'một' },
      { term: 'two', definition: 'hai' },
      { term: 'three', definition: 'ba' },
    ]);
    engine.headwordDelayMs = 15;
    engine.exampleDelayMs = 15;

    const p1 = engine.play();
    assert.deepEqual(playedOrder, ['one']);

    // Rapid next() while playing must invalidate gen 1 and NOT spawn dual concurrent loops
    const p2 = engine.next();
    const p3 = engine.next();
    assert.equal(engine.currentIndex, 2);

    // Resolve the currently active playback ('three') and let sequence finish cleanly
    await new Promise((r) => setTimeout(r, 5));
    while (pendingResolvers.length > 0) pendingResolvers.shift()();
    await Promise.all([p1, p2, p3]);

    // 'two' may have been started before the second next(), but 'one' must never advance or replay after next()
    assert.equal(playedOrder.filter((w) => w === 'three').length, 1, 'Card 2 must be played exactly once with no duplicate concurrent loop');
    assert.equal(engine.phase, 'finished');

    // Aborted wait() must resolve cleanly (false) instead of hanging forever
    const waitPromise = engine.wait(60_000);
    engine.clearWaitTimer();
    const waitResult = await waitPromise;
    assert.equal(waitResult, false, 'Aborted wait() must resolve cleanly with false');
  } finally {
    engine.destroy();
    audioEngine.play = origPlay;
    audioEngine.stop = origStop;
    audioEngine.onCardChange = origOnCardChange;
  }
});

test('audioPlayerEngine: Active-Recall Audio Mode follows EN headword -> recall pause -> VI meaning -> EN example -> next', async () => {
  const engine = new AudioPlayerEngine();
  const origPlay = audioEngine.play;
  const origStop = audioEngine.stop;
  const origOnCardChange = audioEngine.onCardChange;

  const events = [];
  audioEngine.onCardChange = () => {};
  audioEngine.stop = () => {};
  audioEngine.play = async (text) => {
    events.push(`en:${text}`);
  };
  engine.speakMeaningHandler = async (meaning) => {
    events.push(`vi:${meaning}`);
  };

  const phasesSeen = [];
  engine.subscribe((st) => {
    if (phasesSeen[phasesSeen.length - 1] !== st.phase) {
      phasesSeen.push(st.phase);
    }
  });

  try {
    engine.setCards([
      {
        term: 'resilience (n)',
        definition: 'sự kiên cường',
        example: 'She showed great resilience.',
      },
    ]);
    engine.setActiveRecallMode(true);
    engine.setRecallPauseMs(500);
    engine.recallPauseMs = 15; // fast test pause
    engine.exampleDelayMs = 10;

    assert.equal(getCardVietnameseMeaning(engine.cards[0]), 'sự kiên cường');
    await engine.play();

    assert.deepEqual(events, [
      'en:resilience',
      'vi:sự kiên cường',
      'en:She showed great resilience.',
    ]);
    assert.ok(phasesSeen.includes('headword'));
    assert.ok(phasesSeen.includes('recall_pause'));
    assert.ok(phasesSeen.includes('meaning'));
    assert.ok(phasesSeen.includes('example'));
    assert.equal(engine.phase, 'finished');
  } finally {
    engine.destroy();
    audioEngine.play = origPlay;
    audioEngine.stop = origStop;
    audioEngine.onCardChange = origOnCardChange;
  }
});

test('audioPlayerEngine: MediaSession metadata/handlers, background visibility survival, and Screen Wake Lock lifecycle', async () => {
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origPlay = audioEngine.play;
  const origStop = audioEngine.stop;
  const origOnCardChange = audioEngine.onCardChange;

  const actionHandlers = new Map();
  let wakeLockRequests = 0;
  let wakeLockReleased = 0;
  let visibilityState = 'visible';
  const docListeners = new Map();

  const mockMediaSession = {
    metadata: null,
    playbackState: 'none',
    setActionHandler(action, fn) {
      actionHandlers.set(action, fn);
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaSession: mockMediaSession,
      wakeLock: {
        async request() {
          wakeLockRequests++;
          return {
            released: false,
            addEventListener() {},
            async release() {
              this.released = true;
              wakeLockReleased++;
            },
          };
        },
      },
    },
  });

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener(type, fn) {
        docListeners.set(type, fn);
      },
      removeEventListener(type) {
        docListeners.delete(type);
      },
    },
  });

  let releasePlay;
  audioEngine.onCardChange = () => {};
  audioEngine.stop = () => {
    if (releasePlay) {
      const r = releasePlay;
      releasePlay = null;
      r();
    }
  };
  audioEngine.play = () => new Promise((resolve) => {
    releasePlay = resolve;
  });

  const engine = new AudioPlayerEngine();
  try {
    engine.setCards([{ term: 'commute (v)', definition: 'đi lại hàng ngày' }], 0, { title: 'IELTS Commute Deck' });
    engine.setWakeLockEnabled(true);

    const playPromise = engine.play();
    await Promise.resolve();
    await Promise.resolve();

    // MediaSession metadata & handlers bound
    assert.equal(mockMediaSession.playbackState, 'playing');
    assert.equal(mockMediaSession.metadata?.title, 'commute');
    assert.equal(mockMediaSession.metadata?.album, 'IELTS Commute Deck');
    assert.equal(typeof actionHandlers.get('play'), 'function');
    assert.equal(typeof actionHandlers.get('pause'), 'function');
    assert.equal(typeof actionHandlers.get('nexttrack'), 'function');
    assert.equal(typeof actionHandlers.get('previoustrack'), 'function');
    assert.equal(wakeLockRequests, 1, 'Wake Lock must be acquired when playing');

    // Screen locks (visibilityState === 'hidden'): Commute Audio MUST keep playing!
    visibilityState = 'hidden';
    docListeners.get('visibilitychange')?.();
    assert.equal(engine.isPlaying, true, 'Commute Audio must NOT force-pause when screen locks / hidden');
    assert.equal(engine.isPaused, false);

    // Return to foreground: re-acquire wake lock if released by OS
    engine._wakeLockSentinel = null;
    visibilityState = 'visible';
    docListeners.get('visibilitychange')?.();
    await Promise.resolve();
    assert.equal(wakeLockRequests, 2, 'Wake Lock must auto re-acquire on visibility return');

    // Lock-screen pause via MediaSession action handler releases Wake Lock
    actionHandlers.get('pause')();
    await Promise.resolve();
    assert.equal(engine.isPaused, true);
    assert.equal(mockMediaSession.playbackState, 'paused');
    assert.ok(wakeLockReleased >= 1, 'Wake Lock must release cleanly on pause');

    engine.stop();
    await playPromise;
    assert.equal(mockMediaSession.playbackState, 'none');
    assert.equal(actionHandlers.get('play'), null, 'MediaSession handlers must clear on stop');
  } finally {
    engine.destroy();
    audioEngine.play = origPlay;
    audioEngine.stop = origStop;
    audioEngine.onCardChange = origOnCardChange;
    if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
    else delete globalThis.navigator;
    if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
    else delete globalThis.document;
  }
});
