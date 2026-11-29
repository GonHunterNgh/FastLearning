import test from 'node:test';
import assert from 'node:assert/strict';
import { lemmaCandidates } from '../../extension/src/lemmatize.js';
const data = {};
let handler;
let requests = [];
let route;
globalThis.chrome = {
  runtime: { id: 'lookup-test-extension', onMessage: { addListener(fn) { handler = fn; } } },
  storage: { local: {
    async get(keys) { return Object.fromEntries([].concat(keys).map(k => [k, data[k]])); },
    async set(obj) { Object.assign(data, obj); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  } },
  contextMenus: { removeAll(cb) { cb(); }, create() {} },
};
globalThis.fetch = async (url, opts) => { requests.push(url); return route(url, opts); };
await import('../../extension/src/background.js');
function send(text) { return new Promise(resolve => handler({ type: 'LOOKUP', text }, { id: chrome.runtime.id }, resolve)); }
function sendMessage(message) { return new Promise(resolve => handler(message, { id: chrome.runtime.id }, resolve)); }
function reset() { requests = []; delete data.qfWordCache; }
const response = (status, body) => ({ status, json: async () => body });

test('single letters have dictionary candidates', () => {
  assert.deepEqual(lemmaCandidates('I'), ['i']);
  assert.deepEqual(lemmaCandidates('a'), ['a']);
});

test('B05: noun wound stays wound first, ambiguous words preserve original candidate first', () => {
  const woundCand = lemmaCandidates('wound');
  assert.equal(woundCand[0], 'wound', 'noun wound phải tra wound trước wind');
  assert.equal(woundCand[1], 'wind');

  const moreCand = lemmaCandidates('more');
  assert.equal(moreCand[0], 'more');
  assert.equal(moreCand[1], 'much');

  const mostCand = lemmaCandidates('most');
  assert.equal(mostCand[0], 'most');
  assert.equal(mostCand[1], 'much');

  const lessCand = lemmaCandidates('less');
  assert.equal(lessCand[0], 'less');
  assert.equal(lessCand[1], 'little');

  const leastCand = lemmaCandidates('least');
  assert.equal(leastCand[0], 'least');
  assert.equal(leastCand[1], 'little');

  const layCand = lemmaCandidates('lay');
  assert.equal(layCand[0], 'lay');
  assert.equal(layCand[1], 'lie');
});

test('B05: useful ordering for rode, ridden, lying, dying, analyses and no duplicate rode key', () => {
  const rodeCand = lemmaCandidates('rode');
  assert.equal(rodeCand[0], 'ride');
  assert.equal(rodeCand[1], 'rode');

  const riddenCand = lemmaCandidates('ridden');
  assert.equal(riddenCand[0], 'ride');
  assert.equal(riddenCand[1], 'ridden');

  const lyingCand = lemmaCandidates('lying');
  assert.equal(lyingCand[0], 'lie');
  assert.equal(lyingCand[1], 'lying');

  const dyingCand = lemmaCandidates('dying');
  assert.equal(dyingCand[0], 'die');
  assert.equal(dyingCand[1], 'dying');

  const analysesCand = lemmaCandidates('analyses');
  assert.equal(analysesCand[0], 'analysis');
  assert.equal(analysesCand[1], 'analyses');

  // Verify source code has no duplicate 'rode:' literal key
  import('node:fs').then(({ readFileSync }) => {
    import('node:path').then(({ default: path }) => {
      import('node:url').then(({ fileURLToPath }) => {
        const lemmatizePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension', 'src', 'lemmatize.js');
        const src = readFileSync(lemmatizePath, 'utf8');
        const matches = src.match(/\brode\s*:/g);
        assert.equal(matches ? matches.length : 0, 1, 'Không được có duplicate rode key trong IRREGULAR_MAP');
      });
    });
  });
});
test('dictionary outage falls back to translated word, not false not-found', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send('hello');
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'word');
  assert.equal(res.meaningVi, 'xin chào');
  assert.equal(res.ipa, '');
  assert.equal(res.dictionaryUnavailable, true);
  assert.equal(res.audioUrl, '');
  assert.equal(res.audioFallbackUrl, '');
  assert.doesNotMatch(JSON.stringify(res), /translate\.google\.com/);
});

test('official TTS handler calls QuizFast Sonia endpoint and returns audio', async () => {
  reset();
  let ttsRequest;
  route = async (url, opts) => {
    ttsRequest = { url, opts };
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer,
    };
  };
  const res = await sendMessage({ type: 'SYNTHESIZE_TTS', text: 'hello world' });
  assert.equal(res.ok, true);
  assert.equal(res.audioDataUrl, 'data:audio/mpeg;base64,AQID');
  assert.equal(ttsRequest.url, 'https://quizfast.nntz.tech/api/tts');
  assert.equal(ttsRequest.opts.method, 'POST');
  assert.deepEqual(JSON.parse(ttsRequest.opts.body), { text: 'hello world', voice: 'en-GB-SoniaNeural' });
  assert.equal(Object.hasOwn(ttsRequest.opts.headers, 'Authorization'), false);
});

test('official TTS forwards the extension token when the account is connected', async () => {
  reset();
  data.qfToken = 'extension-token';
  let ttsRequest;
  route = async (url, opts) => {
    ttsRequest = { url, opts };
    return { ok: true, status: 200, arrayBuffer: async () => Uint8Array.from([1]).buffer };
  };
  const res = await sendMessage({ type: 'SYNTHESIZE_TTS', text: 'hello' });
  assert.equal(res.ok, true);
  assert.equal(ttsRequest.opts.headers.Authorization, 'Bearer extension-token');
  delete data.qfToken;
});

test('legacy cached Google TTS URLs are stripped before returning lookup results', async () => {
  reset();
  data.qfWordCache = {
    'w:hello': {
      ok: true,
      mode: 'word',
      term: 'hello',
      audioUrl: 'https://translate.google.com/translate_tts?q=hello',
      audioFallbackUrl: 'https://translate.google.com/translate_tts?q=hello',
    },
  };
  const res = await send('hello');
  assert.equal(res.fromCache, true);
  assert.equal(res.audioUrl, '');
  assert.equal(res.audioFallbackUrl, '');
});
test('provider outage and translation quota returns actionable error', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(500, {}) : response(200, { responseStatus: 429, responseData: { translatedText: 'QUOTA EXCEEDED' } });
  const res = await send('hello');
  assert.equal(res.ok, false);
  assert.ok(res.errorCode);
  assert.doesNotMatch(res.error, /Từ điển chưa có/);
});
test('surrounding punctuation normalizes before dictionary request and cache', async () => {
  reset();
  route = async url => url.includes('dictionaryapi') ? response(200, [{ meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A greeting' }] }] }]) : response(200, { responseStatus: 200, responseData: { translatedText: 'xin chào' } });
  const res = await send(' “hello,” ');
  assert.equal(res.ok, true);
  assert.ok(requests[0].endsWith('/hello'));
  const count = requests.length;
  const cached = await send('hello');
  assert.equal(cached.fromCache, true);
  assert.equal(requests.length, count);
});
test('expired degraded cache retries dictionary', async () => {
  reset();
  data.qfWordCache = { 'w:hello': { ok: true, mode: 'word', meaningVi: 'old', expiresAt: Date.now() - 1 } };
  route = async url => url.includes('dictionaryapi') ? response(403, {}) : response(200, { responseStatus: 200, responseData: { translatedText: 'fresh' } });
  assert.equal((await send('hello')).meaningVi, 'fresh');
  assert.ok(requests.length > 0);
});

test('context lookup falls back to backend lookup-context when GTX unavailable and isolates qfWordCache per context', async () => {
  reset();
  data.qfToken = 'ext-jwt';
  const backendCalls = [];
  route = async (url, opts) => {
    if (url.endsWith('/api/extension/lookup-context')) {
      backendCalls.push({ url, opts });
      const body = JSON.parse(opts.body);
      if (body.context.includes('river')) {
        return response(200, {
          ok: true, mode: 'word', term: 'bank', lemma: 'bank', ipa: '/bæŋk/',
          posTag: 'n', posLabel: 'Danh từ', meaningVi: 'Bờ sông',
          definitionEn: 'Edge of a river', example: 'On the river bank.',
          exampleVi: '', synonyms: [], audioUrl: '', audioFallbackUrl: '',
          contextMatched: true, dictionaryUnavailable: false,
        });
      }
      return response(200, {
        ok: true, mode: 'word', term: 'bank', lemma: 'bank', ipa: '/bæŋk/',
        posTag: 'n', posLabel: 'Danh từ', meaningVi: 'Ngân hàng',
        definitionEn: 'Financial institution', example: 'At the bank.',
        exampleVi: '', synonyms: [], audioUrl: '', audioFallbackUrl: '',
        contextMatched: true, dictionaryUnavailable: false,
      });
    }
    return response(404, {});
  };

  const resRiver = await sendMessage({ type: 'LOOKUP', text: 'bank', context: 'We sat on the river bank.' });
  assert.equal(resRiver.ok, true);
  assert.equal(resRiver.meaningVi, 'Bờ sông');
  assert.equal(backendCalls[0].opts.headers.Authorization, 'Bearer ext-jwt');

  // Different context must NOT reuse river bank cache
  const resMoney = await sendMessage({ type: 'LOOKUP', text: 'bank', context: 'She opened a bank account.' });
  assert.equal(resMoney.ok, true);
  assert.equal(resMoney.meaningVi, 'Ngân hàng');
  assert.equal(backendCalls.length, 2);

  // Same river context hits context-specific cache
  const resRiverCached = await sendMessage({ type: 'LOOKUP', text: 'bank', context: 'We sat on the river bank.' });
  assert.equal(resRiverCached.fromCache, true);
  assert.equal(resRiverCached.meaningVi, 'Bờ sông');
  assert.equal(backendCalls.length, 2);

  // Plain word lookup without context uses 'w:bank' key (not polluted by context entries)
  assert.equal(data.qfWordCache['w:bank'], undefined);
  delete data.qfToken;
});

test('context lookup falls back to DICT_API and picks POS-matching sense when backend fails', async () => {
  reset();
  route = async (url) => {
    if (url.endsWith('/api/extension/lookup-context')) {
      return response(503, {});
    }
    if (url.includes('dictionaryapi')) {
      return response(200, [{
        word: 'book',
        phonetic: '/bʊk/',
        meanings: [
          { partOfSpeech: 'noun', definitions: [{ definition: 'A printed work of sheets bound together.', example: 'Read a book.' }] },
          { partOfSpeech: 'verb', definitions: [{ definition: 'To reserve a flight or room in advance.', example: 'Book a flight early.' }] },
        ],
      }]);
    }
    return response(200, { responseStatus: 200, responseData: { translatedText: 'đặt trước' } });
  };

  const res = await sendMessage({ type: 'LOOKUP', text: 'book', context: 'I will book a flight tomorrow.' });
  assert.equal(res.ok, true);
  assert.equal(res.posTag, 'v');
  assert.equal(res.posLabel, 'Động từ');
  assert.match(res.definitionEn, /reserve/i);
  assert.match(res.example, /Book a flight/);
});

test('popup lookup without context uses lookup-context fallback only on HTTP 404 from dictionaryapi', async () => {
  reset();
  route = async (url, opts) => {
    if (url.includes('dictionaryapi')) return response(404, {});
    if (url.endsWith('/api/extension/lookup-context')) {
      const body = JSON.parse(opts.body);
      assert.equal(body.term, 'superfast');
      assert.equal(body.context, '');
      return response(200, {
        ok: true, mode: 'word', term: 'superfast', lemma: 'superfast',
        ipa: '/ˈsupərˌfæst/', posTag: 'adj', posLabel: 'Tính từ',
        meaningVi: 'siêu nhanh', definitionEn: '', example: '', exampleVi: '',
        synonyms: [], audioUrl: '', audioFallbackUrl: '',
        contextMatched: false, dictionaryUnavailable: true,
      });
    }
    return response(500, {});
  };

  const res = await send('superfast');
  assert.equal(res.ok, true);
  assert.equal(res.ipa, '/ˈsupərˌfæst/');
  assert.equal(res.meaningVi, 'siêu nhanh');
  assert.ok(requests[0].endsWith('/superfast'));
  assert.ok(requests.some((u) => u.endsWith('/api/extension/lookup-context')));
});

test('popup lookup without context still falls back to MyMemory when dictionaryapi is 404 and backend is down', async () => {
  reset();
  route = async (url) => {
    if (url.includes('dictionaryapi')) return response(404, {});
    if (url.endsWith('/api/extension/lookup-context')) throw new Error('offline');
    return response(200, { responseStatus: 200, responseData: { translatedText: 'từ mới' } });
  };

  const res = await send('newword');
  assert.equal(res.ok, true);
  assert.equal(res.meaningVi, 'từ mới');
  assert.equal(res.dictionaryUnavailable, true);
});

test('backend context lookup with empty meaningVi sets expiresAt so transient errors expire', async () => {
  reset();
  route = async (url) => {
    if (url.endsWith('/api/extension/lookup-context')) {
      return response(200, {
        ok: true,
        mode: 'word',
        term: 'glitchy',
        lemma: 'glitchy',
        ipa: '/ˈɡlɪtʃ.i/',
        posTag: 'adj',
        posLabel: 'Tính từ',
        meaningVi: '',
        definitionEn: 'Suffering from small bugs.',
        example: 'This code is glitchy.',
        exampleVi: '',
        synonyms: [],
        audioUrl: '',
        audioFallbackUrl: '',
        contextMatched: true,
        dictionaryUnavailable: false,
      });
    }
    return response(500, {});
  };

  const before = Date.now();
  const res = await sendMessage({ type: 'LOOKUP', text: 'glitchy', context: 'This code is glitchy.' });
  assert.equal(res.ok, true);
  assert.equal(res.meaningVi, '');
  assert.ok(res.expiresAt >= before + 290000, 'must have expiresAt ~5 mins in future');

  const stored = data.qfWordCache;
  assert.ok(stored);
  const cacheKeys = Object.keys(stored);
  assert.ok(cacheKeys.some(k => k.startsWith('w:glitchy:ctx:')));
  const cachedItem = stored[cacheKeys.find(k => k.startsWith('w:glitchy:ctx:'))];
  assert.ok(cachedItem.expiresAt >= before + 290000, 'cached item must have expiresAt set');
});

test('empty-meaning backend response is NOT cached in qfWordCache and triggers raw fallback on total miss', async () => {
  reset();
  route = async (url) => {
    if (url.endsWith('/api/extension/lookup-context')) {
      return response(200, {
        ok: true,
        mode: 'word',
        term: 'blorp',
        lemma: 'blorp',
        ipa: '/blɔrp/',
        posTag: 'other',
        posLabel: '',
        meaningVi: '',
        definitionEn: '',
        example: 'A blorp appeared.',
        exampleVi: '',
        synonyms: [],
        audioUrl: '',
        audioFallbackUrl: '',
      });
    }
    return response(500, {});
  };

  const res = await sendMessage({ type: 'LOOKUP', text: 'blorp', context: 'A blorp appeared.' });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'LOOKUP_UNAVAILABLE');
  assert.equal(res.canSaveRaw, true);
  assert.equal(res.mode, 'word');
  assert.equal(res.ipa, '/blɔrp/');
  assert.equal(res.example, 'A blorp appeared.');

  const stored = data.qfWordCache || {};
  assert.equal(
    Object.keys(stored).some((k) => k.startsWith('w:blorp:')),
    false,
    'empty-meaning lookup must NOT poison qfWordCache',
  );
});

test('SAVE supports raw card with customMeaning or RAW_MEANING_PLACEHOLDER when upstream lookup fails', async () => {
  reset();
  const prevToken = data.qfToken;
  data.qfToken = 'ext-raw-token';
  const postedBodies = [];
  route = async (url, opts) => {
    if (url.endsWith('/api/extension/cards')) {
      postedBodies.push(JSON.parse(opts.body));
      return response(200, { ok: true, setId: 's1', setTitle: 'Bộ A', stats: { total: 1 } });
    }
    return response(404, {});
  };

  try {
    const res1 = await sendMessage({
      type: 'SAVE',
      payload: {
        mode: 'word',
        canSaveRaw: true,
        term: 'blorp',
        lemma: 'blorp',
        ipa: '/blɔrp/',
        meaningVi: '',
        definitionEn: '',
        customMeaning: 'tiếng kêu blorp',
        allowRawPlaceholder: true,
        setId: 's1',
      },
    });
    assert.equal(res1.ok, true);
    assert.equal(postedBodies[0].definition, 'tiếng kêu blorp');

    const res2 = await sendMessage({
      type: 'SAVE',
      payload: {
        canSaveRaw: true,
        term: 'zizzle',
        lemma: 'zizzle',
        meaningVi: '',
        definitionEn: '',
        customMeaning: '',
        allowRawPlaceholder: true,
        setId: 's1',
      },
    });
    assert.equal(res2.ok, true);
    assert.equal(postedBodies[1].definition, '[Chưa có nghĩa — bổ sung sau]');
  } finally {
    if (prevToken === undefined) delete data.qfToken;
    else data.qfToken = prevToken;
  }
});

test('2-word phrase outage preserves canSaveRaw when MyMemory fails and returns phrase when MyMemory succeeds', async () => {
  reset();
  route = async (url) => {
    if (url.endsWith('/api/extension/lookup-context')) {
      return response(200, {
        ok: false,
        errorCode: 'LOOKUP_UNAVAILABLE',
        term: 'quantum leap',
        lemma: 'quantum leap',
        ipa: '/ˈkwɑntəm lip/',
      });
    }
    return response(500, {});
  };

  const failRes = await sendMessage({ type: 'LOOKUP', text: 'quantum leap', context: 'A quantum leap.' });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.canSaveRaw, true);
  assert.equal(failRes.ipa, '/ˈkwɑntəm lip/');

  reset();
  let myMemoryCalls = 0;
  route = async (url) => {
    if (url.includes('mymemory')) {
      myMemoryCalls += 1;
      // 1st call inside lookupWord fails; 2nd call inside lookupPhrase fallback succeeds
      if (myMemoryCalls === 1) return response(500, {});
      return response(200, { responseStatus: 200, responseData: { translatedText: 'bước nhảy vọt' } });
    }
    return response(500, {});
  };

  const phraseRes = await sendMessage({ type: 'LOOKUP', text: 'quantum leap', context: '' });
  assert.equal(phraseRes.ok, true);
  assert.equal(phraseRes.mode, 'phrase');
  assert.equal(phraseRes.translation, 'bước nhảy vọt');
});

test('GTX [word] context-bracket parallel lookup returns context meaningVi and exampleVi in 1 round-trip', async () => {
  reset();
  route = async (url) => {
    if (url.includes('translate.googleapis.com/translate_a/single')) {
      assert.match(decodeURIComponent(url), /\[run\]/i);
      return response(200, [[['Cô ấy sẽ [điều hành] bộ phận tiếp thị.', 'She will [run] the marketing department.']]]);
    }
    if (url.includes('dictionaryapi.dev')) {
      return response(200, [{
        word: 'run',
        phonetic: '/rʌn/',
        meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'To control or manage.' }] }],
      }]);
    }
    throw new Error(`Unexpected URL called: ${url}`);
  };

  const res = await sendMessage({ type: 'LOOKUP', text: 'run', context: 'She will run the marketing department.' });
  assert.equal(res.ok, true);
  assert.equal(res.meaningVi, 'điều hành');
  assert.equal(res.example, 'She will run the marketing department.');
  assert.equal(res.exampleVi, 'Cô ấy sẽ điều hành bộ phận tiếp thị.');
  assert.equal(res.ipa, '/rʌn/');
  assert.equal(res.posTag, 'v');
  assert.equal(requests.some((u) => u.includes('/api/extension/lookup-context')), false);
});

test('popup lookup without context runs GTX and DictAPI in parallel without MyMemory', async () => {
  reset();
  route = async (url) => {
    if (url.includes('translate.googleapis.com/translate_a/single')) {
      return response(200, [[['ngân hàng', 'bank']]]);
    }
    if (url.includes('dictionaryapi.dev')) {
      return response(200, [{
        word: 'bank',
        phonetic: '/bæŋk/',
        meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A financial institution.' }] }],
      }]);
    }
    throw new Error(`Unexpected URL called: ${url}`);
  };

  const res = await send('bank');
  assert.equal(res.ok, true);
  assert.equal(res.meaningVi, 'ngân hàng');
  assert.equal(res.ipa, '/bæŋk/');
  assert.equal(requests.some((u) => u.includes('mymemory')), false);
});
