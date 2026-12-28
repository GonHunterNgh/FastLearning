import { createLruCache } from './lruCache.js';
import { parseCardTerm, parseDefinitionContent, cleanTextForTTS, cleanExampleForTTS } from './termParser.js';
import { getAppSettings, DEFAULT_VOICE_ID, DEFAULT_VOICE_EMOTION } from './storage.js';
import { clearAuthSession, getAuthToken } from './auth.js';
import { getLocalAudio, saveLocalAudio } from './localAudioStorage.js';

/**
 * Deep AudioEngine Module — Server Studio TTS + Client LRU / IndexedDB Cache
 */
export class AudioEngine {
  constructor(options = {}) {
    this.maxCacheSize = options.maxCacheSize || 60;
    this._deferredRevokeUrls = new Set();
    this.blobCache = createLruCache(this.maxCacheSize, (evictedUrl) => {
      if (!evictedUrl) return;
      if (this.currentAudioElement && this.currentAudioElement.src === evictedUrl) {
        this._deferredRevokeUrls.add(evictedUrl);
        return;
      }
      this._revokeBlobUrl(evictedUrl);
    });

    this.audioBufferCache = createLruCache(this.maxCacheSize);
    this.inFlightAudioPromises = new Map();
    this.prefetchedCacheKeys = new Set();
    this.serverPrefetchedKeys = new Set();

    this.AudioContextClass = options.AudioContextClass || (
      typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : null
    );
    this.audioCtx = null;
    this.currentSourceNode = null;
    this.currentAudioElement = null;
    this.currentPlaybackResolve = null;

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechKey
      ? (settings.speechVoice || 'en-US-JennyNeural')
      : (settings.voiceId || DEFAULT_VOICE_ID);
    this.activeEmotion = settings.voiceEmotion || DEFAULT_VOICE_EMOTION;
    this.activeRate = '0%';

    this.cards = [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;

    this.allSets = [];
    this.activeSetId = null;

    this.needsResumeOnUserGesture = false;
    this._needsContextRebirth = false;
    this._wasBackgrounded = false;
    this._autoUnlockBound = false;
    this._mobilePrimingBound = false;
    this._mobilePrimingHandler = null;
    this._visibilityHandlerBound = false;
    this._allowBackgroundPlayback = false;
    this.lookaheadIndex = null;
    this._upcomingLookaheadIndex = null;

    // Quản lý huỷ phát & race condition khi chuyển thẻ nhanh
    this.playbackToken = 0;
    this.activeAbortController = null;
    this._activePlaybackKey = null;
    this._lastExpiredTokenDispatched = null;

    if (typeof window !== 'undefined') {
      this.initAutoUnlock();
      this.initMobilePriming();
    }
    if (typeof document !== 'undefined') {
      this.initVisibilityHandler();
    }
  }

  _parsePlaybackSpeed(rate) {
    if (typeof rate === 'number' && Number.isFinite(rate)) {
      return Math.min(2.0, Math.max(0.5, rate));
    }
    const raw = String(rate || '').trim();
    if (!raw || raw === '0%' || raw === '1' || raw === '1.0') return 1.0;
    if (raw.endsWith('%')) {
      const pct = parseFloat(raw.slice(0, -1));
      if (Number.isFinite(pct)) {
        return Math.min(2.0, Math.max(0.5, Math.round((1 + pct / 100) * 100) / 100));
      }
    }
    const num = parseFloat(raw);
    if (Number.isFinite(num) && num > 0) {
      return Math.min(2.0, Math.max(0.5, num));
    }
    return 1.0;
  }

  _resolveVoiceParams(settings = {}, customOptions = {}) {
    const hasByok = Boolean(settings.speechKey);
    const voice = hasByok
      ? (customOptions.voice || settings.speechVoice || 'en-US-JennyNeural')
      : (customOptions.voice || settings.voiceId || DEFAULT_VOICE_ID);
    const emotion = hasByok
      ? ''
      : (customOptions.emotion || settings.voiceEmotion || DEFAULT_VOICE_EMOTION);
    const rate = customOptions.rate || '0%';
    return { voice, emotion, rate, hasByok };
  }

  initVisibilityHandler() {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    if (this._visibilityHandlerBound) return;
    this._visibilityHandlerBound = true;

    this.handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.handleAppBecameVisible();
      } else if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.handleAppBecameHidden();
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', (e) => {
        this.handleAppBecameVisible(Boolean(e && e.persisted));
      });
      window.addEventListener('pagehide', () => {
        this.handleAppBecameHidden(true);
      });
    }
  }

  _revokeBlobUrl(url) {
    if (!url || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return;
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }

  _flushDeferredRevokes() {
    if (!this._deferredRevokeUrls || this._deferredRevokeUrls.size === 0) return;
    const activeSrc = this.currentAudioElement ? this.currentAudioElement.src : null;
    for (const url of Array.from(this._deferredRevokeUrls)) {
      if (url !== activeSrc) {
        this._deferredRevokeUrls.delete(url);
        this._revokeBlobUrl(url);
      }
    }
  }

  _getCurrentAuthToken() {
    try {
      const t = typeof getAuthToken === 'function' ? getAuthToken() : null;
      if (t) return t;
    } catch (_) {}
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem('quizfast_token_v1') : null;
    } catch (_) {
      return null;
    }
  }

  _handleUnauthorizedResponse(res, sentToken = null) {
    if (!res || res.status !== 401) return;
    if (!sentToken) return;
    const currentToken = this._getCurrentAuthToken();
    if (!currentToken || currentToken !== sentToken) return;
    if (this._lastExpiredTokenDispatched === sentToken) return;
    this._lastExpiredTokenDispatched = sentToken;

    const appOwnsClear = typeof window !== 'undefined' && Boolean(window.__qfHasAuthExpiredHandler);
    if (!appOwnsClear) {
      try {
        clearAuthSession();
      } catch (_) {}
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        const evt = typeof CustomEvent === 'function'
          ? new CustomEvent('auth:expired')
          : { type: 'auth:expired' };
        window.dispatchEvent(evt);
      } catch (_) {}
    }
  }

  setBackgroundPlayback(enabled = false) {
    this._allowBackgroundPlayback = Boolean(enabled);
  }

  handleAppBecameHidden(forceStop = false) {
    this._wasBackgrounded = true;
    if (forceStop || !this._allowBackgroundPlayback) {
      this.stop();
    }
  }

  handleAppBecameVisible(isPersistedBfCache = false) {
    this._wasBackgrounded = true;
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended' || this.audioCtx.state === 'interrupted' || isPersistedBfCache) {
      if (isPersistedBfCache || this.audioCtx.state === 'interrupted') {
        if (this.audioBufferCache && typeof this.audioBufferCache.clear === 'function') {
          this.audioBufferCache.clear();
        }
      }
      // Trên iOS Safari WebKit: Context bị ngắt do đổi app (nhắn tin/gọi điện)
      // KHÔNG THỂ resume được trong visibilitychange vì thiếu token User Gesture trực tiếp.
      // Đánh dấu cần tái sinh context ngay trong cú chạm (touchstart) tiếp theo.
      this._needsContextRebirth = true;
      this.needsResumeOnUserGesture = true;
      this._mobilePrimed = false;
      this.initAutoUnlock();

      if (typeof this.audioCtx.resume === 'function') {
        try {
          const res = this.audioCtx.resume();
          if (res && typeof res.then === 'function') {
            res.then(() => {
              if (this.audioCtx && this.audioCtx.state === 'running') {
                this._needsContextRebirth = false;
                this.needsResumeOnUserGesture = false;
              }
            }).catch(() => {
              this._needsContextRebirth = true;
              this.needsResumeOnUserGesture = true;
              this._mobilePrimed = false;
              this.initAutoUnlock();
            });
          } else {
            this.needsResumeOnUserGesture = false;
          }
        } catch (_) {
          this._needsContextRebirth = true;
          this.needsResumeOnUserGesture = true;
          this._mobilePrimed = false;
          this.initAutoUnlock();
        }
      } else {
        this.needsResumeOnUserGesture = true;
      }
    }
  }

  isNotAllowedError(err) {
    if (!err) return false;
    if (err.name === 'NotAllowedError' || err.name === 'AbortError') return true;
    const msg = typeof err.message === 'string' ? err.message : String(err);
    return (
      msg.includes('NotAllowedError') ||
      msg.includes('user gesture') ||
      msg.includes('not allowed to play') ||
      msg.includes('autoplay') ||
      msg.includes('interrupted by a call to pause')
    );
  }

  getOrCreateAudioContext() {
    if (this.audioCtx) return this.audioCtx;
    const AudioCtx = this.AudioContextClass || (
      typeof window !== 'undefined'
        ? (window.AudioContext || window.webkitAudioContext)
        : null
    );
    if (AudioCtx) {
      try {
        this.audioCtx = new AudioCtx();
        if (typeof this.audioCtx.addEventListener === 'function') {
          this.audioCtx.addEventListener('statechange', () => {
            if (this.audioCtx.state === 'interrupted' || this.audioCtx.state === 'suspended') {
              this.needsResumeOnUserGesture = true;
            } else if (this.audioCtx.state === 'running') {
              this.needsResumeOnUserGesture = false;
              this._detachMobilePriming();
            }
          });
        }
      } catch (e) {
        console.warn('AudioContext creation failed:', e);
      }
    }
    if (!this._visibilityHandlerBound && typeof document !== 'undefined') {
      this.initVisibilityHandler();
    }
    return this.audioCtx;
  }

  teardownAudioContext() {
    if (this.audioCtx) {
      try {
        if (typeof this.audioCtx.close === 'function') {
          this.audioCtx.close().catch(() => {});
        }
      } catch (_) {}
      this.audioCtx = null;
    }
    if (this.audioBufferCache && typeof this.audioBufferCache.clear === 'function') {
      this.audioBufferCache.clear();
    }
    this._mobilePrimed = false;
    this._needsContextRebirth = false;
    if (this._dummyAudio) {
      try {
        this._dummyAudio.pause();
        this._dummyAudio.src = '';
      } catch (_) {}
      this._dummyAudio = null;
    }
  }

  clearCaches() {
    this.audioBufferCache.clear();
    this.blobCache.clear();
    this.prefetchedCacheKeys.clear();
    this.serverPrefetchedKeys.clear();
  }

  primeMobileAudio() {
    try {
      if (this._needsContextRebirth || (this.audioCtx && this.audioCtx.state === 'interrupted')) {
        this.teardownAudioContext();
      }
      const ctx = this.getOrCreateAudioContext();
      if (this._mobilePrimed && ctx && ctx.state === 'running') {
        return ctx;
      }
      if (ctx) {
        if ((ctx.state === 'suspended' || ctx.state === 'interrupted') && typeof ctx.resume === 'function') {
          const res = ctx.resume();
          if (res && typeof res.then === 'function') {
            res.then(() => {
              this.needsResumeOnUserGesture = false;
              if (this.audioCtx && this.audioCtx.state === 'running') {
                this._detachMobilePriming();
              }
            }).catch((err) => {
              console.warn('AudioContext resume failed in primeMobileAudio:', err);
              if (this.isNotAllowedError(err)) {
                this.needsResumeOnUserGesture = true;
              }
            });
          } else {
            this.needsResumeOnUserGesture = false;
          }
        }

        // 1. Silent pulse qua buffer rỗng
        if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
          const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          source.start(0);
        } else if (typeof ctx.createOscillator === 'function' && typeof ctx.createGain === 'function') {
          // Fallback: Silent oscillator pulse (gain = 0)
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, ctx.currentTime);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.001);
        }
      }

      // 2. Mở khóa phiên phát âm thanh HTML5 đồng thời trên Mobile (iOS Safari / Android)
      if (typeof Audio !== 'undefined') {
        if (!this._dummyAudio) {
          this._dummyAudio = new Audio();
          this._dummyAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        }
        const playPromise = this._dummyAudio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(() => {
            if (this._dummyAudio) {
              try { this._dummyAudio.pause(); } catch (_) {}
            }
          }).catch(() => {});
        }
      }

      this._mobilePrimed = true;
      if (ctx && ctx.state === 'running') {
        this._detachMobilePriming();
      }
      return ctx;
    } catch (err) {
      console.warn('Audio primeMobileAudio silent buffer failed:', err);
      return null;
    }
  }

  prewarm() {
    return this.primeMobileAudio();
  }

  _detachMobilePriming() {
    if (!this._mobilePrimingBound || !this._mobilePrimingHandler) return;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('touchstart', this._mobilePrimingHandler, true);
      window.removeEventListener('touchend', this._mobilePrimingHandler, true);
      window.removeEventListener('click', this._mobilePrimingHandler, true);
    }
    this._mobilePrimingBound = false;
    this._mobilePrimingHandler = null;
  }

  initMobilePriming() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    if (this._mobilePrimingBound) return;
    if (this._mobilePrimed && this.audioCtx && this.audioCtx.state === 'running') return;
    this._mobilePrimingBound = true;

    this._mobilePrimingHandler = () => {
      this.primeMobileAudio();
      if (this.audioCtx && this.audioCtx.state === 'running') {
        this._detachMobilePriming();
      }
    };

    window.addEventListener('touchstart', this._mobilePrimingHandler, { passive: true, capture: true });
    window.addEventListener('touchend', this._mobilePrimingHandler, { passive: true, capture: true });
    window.addEventListener('click', this._mobilePrimingHandler, { passive: true, capture: true });
  }

  initAutoUnlock() {
    if (typeof window === 'undefined') return;
    if (this._autoUnlockBound) return;
    this._autoUnlockBound = true;

    const unlock = () => {
      try {
        this.primeMobileAudio();
      } catch (_) {}
      if (this.audioCtx && this.audioCtx.state === 'running') {
        window.removeEventListener('click', unlock, true);
        window.removeEventListener('touchstart', unlock, true);
        window.removeEventListener('touchend', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        this._autoUnlockBound = false;
      }
    };
    window.addEventListener('click', unlock, true);
    window.addEventListener('touchstart', unlock, true);
    window.addEventListener('touchend', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  setVoice(voice) {
    if (typeof voice === 'string' && voice.trim()) {
      this.activeVoice = voice.trim();
    }
  }

  getVoice() {
    return this.activeVoice;
  }

  getCacheKey(text, voice = this.activeVoice, rate = this.activeRate, lemmaId = '', emotion = this.activeEmotion) {
    const cleanStr = (text || '').trim().toLowerCase();
    let key = `${cleanStr}__${voice}__${rate}`;
    const cleanEmotion = typeof emotion === 'string' ? emotion.trim() : '';
    if (cleanEmotion) key += `__${cleanEmotion}`;
    const cleanLemma = typeof lemmaId === 'string' ? lemmaId.trim() : '';
    if (cleanLemma) key += `__${cleanLemma}`;
    return key;
  }

  extractWords(card, options = {}) {
    if (!card) return [];
    const term = typeof card === 'string' ? card : card.term;
    if (!term || typeof term !== 'string' || !term.trim()) return [];

    const parsed = parseCardTerm(term);
    const out = [];
    const push = (val) => {
      const v = cleanTextForTTS(val || '', { preserveNewlines: true }).trim();
      if (v && !out.includes(v)) out.push(v);
    };
    if (parsed.cleanWord) push(parsed.cleanWord);

    if (options && options.headwordsOnly) {
      return out;
    }

    let defExample = null;
    if (typeof card === 'object' && card.definition) {
      try {
        const parsedDef = parseDefinitionContent(card.definition, term);
        if (parsedDef && parsedDef.exampleText) {
          defExample = parsedDef.exampleText;
        }
      } catch (_) {}
    }

    const rawExamples = [parsed.exampleText, typeof card === 'object' ? card.example : null, defExample];
    for (const ex of rawExamples) {
      if (ex && typeof ex === 'string') {
        const cleanEx = cleanExampleForTTS(ex);
        if (cleanEx) push(cleanEx);
      }
    }
    return out;
  }

  extractWordsForCards(cards, options = {}) {
    if (!Array.isArray(cards)) return [];
    if (options?.prioritizeHeadwords) {
      const headwords = [];
      const examples = [];
      for (const card of cards) {
        if (!card) continue;
        const hw = this.extractWords(card, { headwordsOnly: true });
        for (const w of hw) {
          if (!headwords.includes(w)) headwords.push(w);
        }
        if (!options?.headwordsOnly) {
          const allWords = this.extractWords(card, options);
          for (const w of allWords) {
            if (!headwords.includes(w) && !examples.includes(w)) {
              examples.push(w);
            }
          }
        }
      }
      return [...headwords, ...examples];
    }

    const out = [];
    for (const card of cards) {
      if (!card) continue;
      for (const word of this.extractWords(card, options)) {
        if (!out.includes(word)) out.push(word);
      }
    }
    return out;
  }

  _buildCandidates(rawWords, voice, rate, emotion = '') {
    const candidateItems = [];
    const seenKeys = new Set();
    for (const raw of rawWords) {
      const text = cleanTextForTTS(raw, { preserveNewlines: true });
      if (!text || !text.trim()) continue;
      const cleanStr = text.trim();
      const key = this.getCacheKey(cleanStr, voice, rate, '', emotion);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateItems.push({ text: cleanStr, key });
      }
    }
    return candidateItems;
  }

  async prefetchAudioBatch(rawWords, customOptions = {}) {
    if (!Array.isArray(rawWords) || rawWords.length === 0) return;

    this.prewarm();

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const { voice, emotion, rate, hasByok } = this._resolveVoiceParams(settings, customOptions);
    const candidateItems = this._buildCandidates(rawWords, voice, rate, emotion);

    if (candidateItems.length === 0) return;

    candidateItems.forEach((item) => this.prefetchedCacheKeys.add(item.key));

    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('quizfast_token_v1') : null;
    const hasToken = Boolean(token);

    if (hasToken && typeof fetch === 'function') {
      const serverWordsToFetch = candidateItems.filter(
        (item) => !this.serverPrefetchedKeys.has(item.key)
      );

      if (serverWordsToFetch.length > 0) {
        const payload = {
          words: serverWordsToFetch.map((item) => item.text),
          voice,
          rate,
        };
        if (!hasByok && emotion) payload.emotion = emotion;
        if (settings.speechKey) payload.speech_key = settings.speechKey;
        if (settings.speechRegion) payload.speech_region = settings.speechRegion;

        const headers = {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        };

        const prefetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const prefetchTimer = prefetchController ? setTimeout(() => prefetchController.abort(), 8000) : null;
        try {
          const res = await fetch('/api/tts/prefetch', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: prefetchController ? prefetchController.signal : undefined,
          });
          if (res && res.ok) {
            serverWordsToFetch.forEach((item) => this.serverPrefetchedKeys.add(item.key));
          } else if (res && res.status === 401) {
            this._handleUnauthorizedResponse(res, token);
          }
        } catch (e) {
          console.warn('AudioEngine prefetchAudioBatch failed:', e);
        } finally {
          if (prefetchTimer) clearTimeout(prefetchTimer);
        }
      }
    }

    await this.prewarmWindowBlobs(candidateItems, voice, rate, { ...customOptions, emotion });
  }

  _raceWithSignal(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        resolve(null);
      };
      if (typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      Promise.resolve(promise).then(
        (val) => {
          if (settled) return;
          settled = true;
          if (typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort);
          }
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          if (typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onAbort);
          }
          reject(err);
        }
      );
    });
  }

  _getOrCreateServerFetch(text, voice, rate, settings, audioCtx, { timeoutMs = 12000, lemmaId = null, emotion = '' } = {}) {
    const cacheKey = this.getCacheKey(text, voice, rate, lemmaId || '', emotion);
    if (this.inFlightAudioPromises.has(cacheKey)) {
      return this.inFlightAudioPromises.get(cacheKey);
    }
    const fetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timeoutId = fetchController ? setTimeout(() => {
      timedOut = true;
      fetchController.abort();
    }, timeoutMs) : null;

    const sharedPromise = (async () => {
      try {
        const result = await this._fetchServerAudioUrl(
          text,
          voice,
          rate,
          settings,
          audioCtx,
          fetchController,
          () => Boolean(fetchController?.signal?.aborted),
          lemmaId,
          emotion
        );
        if (result === null && timedOut) {
          const timeoutErr = new Error('TTS request timed out');
          timeoutErr.name = 'TimeoutError';
          throw timeoutErr;
        }
        return result;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (this.inFlightAudioPromises.get(cacheKey) === sharedPromise) {
          this.inFlightAudioPromises.delete(cacheKey);
        }
      }
    })();

    this.inFlightAudioPromises.set(cacheKey, sharedPromise);
    return sharedPromise;
  }

  async prewarmWindowBlobs(items, voice, rate, customOptions = {}) {
    if (!Array.isArray(items) || items.length === 0 || typeof fetch !== 'function') return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const emotion = customOptions.emotion ?? (settings.speechKey ? '' : (settings.voiceEmotion || DEFAULT_VOICE_EMOTION));
    const token = this._getCurrentAuthToken();
    const hasToken = Boolean(token);

    const maxItems = !hasToken
      ? 1
      : (typeof customOptions.maxItems === 'number' ? customOptions.maxItems : 4);
    const immediateItems = items.slice(0, maxItems);
    const pendingItems = immediateItems.filter(
      (item) => !this.blobCache.has(item.key) && !this.inFlightAudioPromises.has(item.key)
    );
    if (pendingItems.length === 0) return;

    const activeCtx = this.audioCtx && this.audioCtx.state !== 'closed' ? this.audioCtx : null;
    const CONCURRENCY = 2;
    let cursor = 0;

    const worker = async () => {
      while (cursor < pendingItems.length) {
        const item = pendingItems[cursor++];
        if (!item || this.blobCache.has(item.key) || this.inFlightAudioPromises.has(item.key)) continue;
        try {
          await this._getOrCreateServerFetch(item.text, voice, rate, settings, activeCtx, {
            timeoutMs: 8000,
            emotion,
          });
        } catch (_) {
          // Background prewarm failures are non-fatal
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, pendingItems.length) }, () => worker());
    await Promise.all(workers);
  }

  async prefetchCardsNow(cards, voice = undefined, options = this.prefetchOptions) {
    if (!Array.isArray(cards) || cards.length === 0) return;
    if (voice && typeof voice === 'object') {
      options = voice;
      voice = undefined;
    }
    const words = this.extractWordsForCards(cards, options);
    if (words.length === 0) return;
    const batchOptions = { ...options };
    if (voice) batchOptions.voice = voice;
    return this.prefetchAudioBatch(words, batchOptions);
  }

  setAllSets(sets, activeSetId = null) {
    this.allSets = Array.isArray(sets) ? sets : [];
    this.activeSetId = activeSetId ?? null;
  }

  setCards(cards, options = {}) {
    this.stop();
    this.prefetchOptions = options;
    this.cards = Array.isArray(cards) ? cards : [];
    this._upcomingCards = null;
    this._upcomingLookaheadIndex = null;
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechKey
      ? (settings.speechVoice || 'en-US-JennyNeural')
      : (settings.voiceId || DEFAULT_VOICE_ID);
    this.activeEmotion = settings.voiceEmotion || DEFAULT_VOICE_EMOTION;
    this.prefetchCurrentWindow();
  }

  onCardChange(newIndex, upcomingCards = null) {
    if (typeof newIndex !== 'number' || newIndex < 0) return;
    if (Array.isArray(upcomingCards)) {
      if (upcomingCards.length > 0) {
        this._upcomingCards = upcomingCards;
        this._upcomingLookaheadIndex = 0;
      } else {
        this._upcomingCards = null;
        this._upcomingLookaheadIndex = null;
        return;
      }
    }
    if (newIndex === this.currentIndex && this.cards.length > 0 && !upcomingCards) return;

    this.currentIndex = newIndex;

    if (this.isTrialMode) {
      if (newIndex < this.trialBaseIndex) {
        this.trialBaseIndex = newIndex;
      } else if (newIndex - this.trialBaseIndex >= 2) {
        this.isTrialMode = false;
        this.prefetchCurrentWindow();
      }
    } else {
      this.prefetchCurrentWindow();
    }
  }

  onVoiceChanged(newVoice, currentCardIndex = this.currentIndex, newSettings = null) {
    const settings = newSettings || (typeof getAppSettings === 'function' ? getAppSettings() : {});
    const cleanVoice = typeof newVoice === 'string' && newVoice.trim()
      ? newVoice.trim()
      : (settings.speechKey ? (settings.speechVoice || 'en-US-JennyNeural') : (settings.voiceId || DEFAULT_VOICE_ID));
    const nextEmotion = settings.voiceEmotion || DEFAULT_VOICE_EMOTION;

    const voiceChanged = Boolean(cleanVoice && cleanVoice !== this.activeVoice);
    const emotionChanged = nextEmotion !== this.activeEmotion;

    if (!voiceChanged && !emotionChanged && !this.isTrialMode) return;

    if (voiceChanged || emotionChanged) {
      this.audioBufferCache.clear();
      this.blobCache.clear();
      this.prefetchedCacheKeys.clear();
    }

    if (cleanVoice) this.activeVoice = cleanVoice;
    this.activeEmotion = nextEmotion;

    const targetIndex = typeof currentCardIndex === 'number' && currentCardIndex >= 0
      ? currentCardIndex
      : this.currentIndex;

    this.currentIndex = targetIndex;
    this.isTrialMode = true;
    this.trialBaseIndex = targetIndex;
    this.serverPrefetchedKeys.clear();
    this.prefetchTrialWindow();
  }

  onVoiceChange(newVoice, currentCardIndex = this.currentIndex, newSettings = null) {
    return this.onVoiceChanged(newVoice, currentCardIndex, newSettings);
  }

  prefetchCurrentWindow() {
    const hasUpcoming = Array.isArray(this._upcomingCards) && this._upcomingCards.length > 0;
    if (!hasUpcoming && (!this.cards || this.cards.length === 0)) return;
    const windowSize = 10;
    const options = this.prefetchOptions;
    const sourceCards = hasUpcoming
      ? this._upcomingCards
      : this.cards.slice(this.currentIndex);
    const windowCards = sourceCards.slice(0, windowSize);
    this.lookaheadIndex = this.currentIndex + windowSize;
    if (hasUpcoming) {
      this._upcomingLookaheadIndex = windowSize;
    }
    this.prefetchCardsNow(windowCards, undefined, options);
  }

  prefetchTrialWindow() {
    if (!this.cards || this.cards.length === 0) return;
    const isMobile = typeof navigator !== 'undefined' && (
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
    const windowSize = isMobile ? 2 : 3;
    const options = isMobile ? { ...this.prefetchOptions, headwordsOnly: true } : this.prefetchOptions;
    const trialCards = this.cards.slice(this.trialBaseIndex, this.trialBaseIndex + windowSize);
    this.lookaheadIndex = this.trialBaseIndex + windowSize;
    this.prefetchCardsNow(trialCards, undefined, options);
  }

  async ingestAudioBlob(text, voice, blob, _unused = false, explicitCacheKey = null, customOptions = {}) {
    if (!blob) return null;
    const cleanStr = cleanTextForTTS(text, { preserveNewlines: true }) || (text || '').trim();
    const cacheKey = explicitCacheKey || this.getCacheKey(cleanStr, voice || this.activeVoice);

    // 1. Tạo BlobURL đưa vào this.blobCache ngay lập tức
    let blobUrl = this.blobCache.get(cacheKey);
    if (!blobUrl && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        blobUrl = URL.createObjectURL(blob);
        this.blobCache.set(cacheKey, blobUrl);
      } catch (_) {}
    }

    // 2. Giải mã AudioBuffer đưa vào this.audioBufferCache (0ms latency playback)
    const audioCtx = this.getOrCreateAudioContext();
    if (audioCtx && typeof audioCtx.decodeAudioData === 'function') {
      try {
        const arrayBuffer = await blob.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        this.audioBufferCache.set(cacheKey, decoded);
      } catch (err) {
        console.warn('ingestAudioBlob: decodeAudioData error:', err);
      }
    }

    // 3. Lưu IndexedDB (bỏ qua nếu dữ liệu vừa đọc từ IDB hoặc caller đã lưu rồi)
    if (!customOptions.skipIdbSave) {
      try {
        saveLocalAudio(cacheKey, voice || this.activeVoice, cleanStr, blob).catch(() => {});
      } catch (_) {}
    }

    this.prefetchedCacheKeys.add(cacheKey);
    return blobUrl;
  }

  async prefetchRecentSets(sets, activeSetId, count = 2) {
    if (!Array.isArray(sets) || sets.length === 0) return;

    const activeSet = sets.find(
      (s) => s && (s.id === activeSetId || String(s.id) === String(activeSetId))
    ) || sets[0];

    const otherSets = sets
      .filter((s) => s && s !== activeSet && (s.id !== activeSet?.id || !activeSet))
      .slice(0, 2);

    const targetHeadwords = [];
    const collectHeadwords = (cards) => {
      if (!Array.isArray(cards)) return;
      const slice = cards.slice(0, count);
      for (const card of slice) {
        const words = this.extractWords(card, { headwordsOnly: true });
        for (const w of words) {
          if (!targetHeadwords.includes(w)) {
            targetHeadwords.push(w);
          }
        }
      }
    };

    if (activeSet) {
      collectHeadwords(activeSet.cards);
    }
    for (const set of otherSets) {
      collectHeadwords(set.cards);
    }

    if (targetHeadwords.length === 0) return;
    return this.prefetchAudioBatch(targetHeadwords, { headwordCount: targetHeadwords.length });
  }

  stop(options = {}) {
    this.playbackToken++;
    if (!options?.preserveInFlightFetch) {
      this._activePlaybackKey = null;
      if (this.activeAbortController) {
        try {
          this.activeAbortController.abort();
        } catch (_) {}
        this.activeAbortController = null;
      }
    }
    if (this.currentPlaybackResolve) {
      const res = this.currentPlaybackResolve;
      this.currentPlaybackResolve = null;
      res();
    }
    if (this.currentSourceNode) {
      try {
        this.currentSourceNode.stop();
        this.currentSourceNode.disconnect();
      } catch (_) {}
      this.currentSourceNode = null;
    }
    if (this.currentAudioElement) {
      try {
        this.currentAudioElement.pause();
        this.currentAudioElement.currentTime = 0;
      } catch (_) {}
      this.currentAudioElement = null;
    }
    this._flushDeferredRevokes();
  }

  async play(cardOrText, customOptions = {}) {
    this.primeMobileAudio();
    try {
      return await this._playInternal(cardOrText, customOptions);
    } catch (err) {
      if (this.isNotAllowedError(err)) {
        console.warn('AudioEngine: Playback blocked by browser autoplay policy (NotAllowedError):', err);
        this.needsResumeOnUserGesture = true;
        this.initAutoUnlock();
        return;
      }
      throw err;
    }
  }

  async playStaticAudio(url, explicitCacheKey = null) {
    if (!url || typeof fetch !== 'function') return;
    this.primeMobileAudio();
    this.stop();
    const currentToken = this.playbackToken;
    const cacheKey = explicitCacheKey || `static:${url}`;
    const audioCtx = this.getOrCreateAudioContext();
    if (audioCtx && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') && typeof audioCtx.resume === 'function') {
      try {
        await audioCtx.resume();
        this.needsResumeOnUserGesture = false;
      } catch (err) {
        if (this.isNotAllowedError(err)) {
          this.needsResumeOnUserGesture = true;
          this.initAutoUnlock();
        }
      }
    }
    if (currentToken !== this.playbackToken) return;

    let blobUrl = this.blobCache.get(cacheKey) || null;
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return this._playFromBuffer(cacheKey, audioCtx, blobUrl);
    }
    if (!blobUrl) {
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Static audio failed (${resp.status})`);
      }
      const blob = await resp.blob();
      if (currentToken !== this.playbackToken) return;
      blobUrl = await this.ingestAudioBlob(url, 'static', blob, false, cacheKey, { skipIdbSave: true });
    }
    if (currentToken !== this.playbackToken) return;
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return this._playFromBuffer(cacheKey, audioCtx, blobUrl);
    }
    if (blobUrl) {
      return this.fallbackHTML5Play(blobUrl, 1.0);
    }
  }

  async playHumanWordOrTTS(word, { accent = 'any', pos = '', ipa = '', lemmaId = null, rate = null, voice = null } = {}) {
    const clean = cleanTextForTTS(String(word || '')).trim();
    if (!clean) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const effectiveRate = rate || '0%';
    const playbackSpeed = this._parsePlaybackSpeed(effectiveRate);
    const fallbackVoice = voice || (settings.speechKey
      ? (accent === 'us' ? 'en-US-JennyNeural' : 'en-GB-SoniaNeural')
      : (accent === 'uk' ? 'uk-female' : 'us-female'));
    const isSingleWord = /^[a-zA-Z][a-zA-Z'-]{0,48}$/.test(clean);
    if (!isSingleWord || typeof fetch !== 'function') {
      return this.play(clean, { voice: fallbackVoice, rate: effectiveRate, ipa, lemmaId, skipHumanAudio: true });
    }

    const normAccent = accent === 'uk' || accent === 'us' ? accent : 'any';
    const normPos = String(pos || '').trim().toLowerCase().replace(/\.$/, '');
    const humanPos = ['n', 'v', 'adj', 'adv'].includes(normPos) ? normPos : '';
    const humanKey = `human:${normAccent}:${humanPos || 'any'}:${clean.toLowerCase()}`;

    this.primeMobileAudio();
    this.stop();
    const currentToken = this.playbackToken;
    const audioCtx = this.getOrCreateAudioContext();
    if (audioCtx && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') && typeof audioCtx.resume === 'function') {
      try {
        await audioCtx.resume();
        this.needsResumeOnUserGesture = false;
      } catch (err) {
        if (this.isNotAllowedError(err)) {
          this.needsResumeOnUserGesture = true;
          this.initAutoUnlock();
        }
      }
    }
    if (currentToken !== this.playbackToken) return;

    // 1. Check in-memory buffer / blob / IndexedDB (0ms offline replay)
    let blobUrl = this.blobCache.get(humanKey) || null;
    if (playbackSpeed !== 1.0 && blobUrl && typeof Audio !== 'undefined') {
      if (currentToken !== this.playbackToken) return;
      return this.fallbackHTML5Play(blobUrl, playbackSpeed);
    }
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(humanKey)) {
      return this._playFromBuffer(humanKey, audioCtx, blobUrl, playbackSpeed);
    }
    if (!blobUrl) {
      const cachedBlob = await getLocalAudio(humanKey).catch(() => null);
      if (currentToken !== this.playbackToken) return;
      if (cachedBlob) {
        blobUrl = await this.ingestAudioBlob(clean, `human-${normAccent}`, cachedBlob, false, humanKey, { skipIdbSave: true });
      }
    }

    // 2. Fetch free human recording from backend proxy (CC BY-SA 3.0 MP3)
    if (!blobUrl && !this._humanMissCache?.has(humanKey)) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
      try {
        const params = new URLSearchParams({ word: clean.toLowerCase(), accent: normAccent });
        if (humanPos) params.set('pos', humanPos);
        const token = typeof this._getCurrentAuthToken === 'function' ? this._getCurrentAuthToken() : '';
        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
        const resp = await fetch(`/api/dict/human-audio?${params.toString()}`, {
          method: 'GET',
          headers,
          signal: controller ? controller.signal : undefined,
        });
        if (resp.ok) {
          const blob = await resp.blob();
          if (currentToken !== this.playbackToken) return;
          if (blob && blob.size > 0) {
            blobUrl = await this.ingestAudioBlob(clean, `human-${normAccent}`, blob, false, humanKey);
          }
        } else if (resp.status === 404 || resp.status === 400) {
          this._humanMissCache = this._humanMissCache || new Set();
          if (this._humanMissCache.size > 1000) this._humanMissCache.clear();
          this._humanMissCache.add(humanKey);
        }
      } catch (_) {
        // Timeout or offline -> fall through cleanly to Studio TTS
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (currentToken !== this.playbackToken) return;
    if (playbackSpeed !== 1.0 && blobUrl && typeof Audio !== 'undefined') {
      return this.fallbackHTML5Play(blobUrl, playbackSpeed);
    }
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(humanKey)) {
      return this._playFromBuffer(humanKey, audioCtx, blobUrl, playbackSpeed);
    }
    if (blobUrl) {
      return this.fallbackHTML5Play(blobUrl, playbackSpeed);
    }

    // 3. Seamless fallback to Server Studio TTS
    return this.play(clean, { voice: fallbackVoice, rate: effectiveRate, ipa, lemmaId, skipHumanAudio: true });
  }

  async _fetchServerAudioUrl(text, voice, rate, settings, audioCtx, abortController, isCancelled, lemmaId = null, emotion = '') {
    const cacheKey = this.getCacheKey(text, voice, rate, lemmaId || '', emotion);
    const cachedBlob = await getLocalAudio(cacheKey);
    if (isCancelled()) return null;
    if (cachedBlob) return this.ingestAudioBlob(text, voice, cachedBlob, false, cacheKey, { skipIdbSave: true });

    const payload = {
      text: text.trim(),
      voice,
      rate,
    };
    if (!settings.speechKey && emotion) {
      payload.emotion = emotion;
    }
    if (lemmaId) payload.lemma_id = lemmaId;
    if (settings.speechKey) payload.speech_key = settings.speechKey;
    if (settings.speechRegion) payload.speech_region = settings.speechRegion;

    let allowAuthRetry = true;
    let response;
    while (true) {
      const sentToken = this._getCurrentAuthToken();
      const headers = { 'Content-Type': 'application/json' };
      if (sentToken) headers['Authorization'] = `Bearer ${sentToken}`;

      try {
        response = await fetch('/api/tts', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: abortController ? abortController.signal : undefined,
        });
      } catch (fetchErr) {
        if (fetchErr && (fetchErr.name === 'AbortError' || abortController?.signal?.aborted)) {
          return null; // Bị hủy do chuyển thẻ nhanh hoặc timeout
        }
        throw fetchErr;
      }

      if (!response.ok) {
        if (response.status === 401) {
          const latestToken = this._getCurrentAuthToken();
          if (allowAuthRetry && sentToken && latestToken && latestToken !== sentToken) {
            allowAuthRetry = false;
            continue;
          }
          this._handleUnauthorizedResponse(response, sentToken);
        }
        const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
        const errorObj = new Error(err.detail || `Lỗi âm thanh (${response.status})`);
        errorObj.status = response.status;
        throw errorObj;
      }
      break;
    }

    let arrayBuffer = null;
    let blob = null;
    if (typeof response.arrayBuffer === 'function') {
      arrayBuffer = await response.arrayBuffer();
      if (typeof Blob !== 'undefined') {
        blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
      }
    } else if (typeof response.blob === 'function') {
      blob = await response.blob();
      if (blob && typeof blob.arrayBuffer === 'function') {
        arrayBuffer = await blob.arrayBuffer();
      }
    }
    if (isCancelled()) return null;

    if (arrayBuffer && audioCtx && audioCtx.state !== 'closed' && typeof audioCtx.decodeAudioData === 'function') {
      try {
        const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        this.audioBufferCache.set(cacheKey, decoded);
      } catch (decodeErr) {
        console.warn('AudioContext decodeAudioData error:', decodeErr);
      }
    }

    let createdUrl = null;
    if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        createdUrl = URL.createObjectURL(blob);
        this.blobCache.set(cacheKey, createdUrl);
        saveLocalAudio(cacheKey, voice, text.trim(), blob).catch(() => {});
      } catch (_) {}
    } else if (blob) {
      saveLocalAudio(cacheKey, voice, text.trim(), blob).catch(() => {});
    }
    this.prefetchedCacheKeys.add(cacheKey);
    return createdUrl;
  }

  async _playInternal(cardOrText, customOptions = {}) {
    let rawText = '';
    if (typeof cardOrText === 'string') {
      rawText = cardOrText;
    } else if (cardOrText && typeof cardOrText === 'object') {
      const words = this.extractWords(cardOrText);
      rawText = words[0] || cardOrText.term || '';
    }

    const text = cleanTextForTTS(rawText, { preserveNewlines: true });
    if (!text || !text.trim()) return;

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const { voice, emotion, rate, hasByok } = this._resolveVoiceParams(settings, customOptions);
    // Azure BYOK applies rate server-side via SSML; Server Studio adjusts speed client-side.
    const clientSpeed = hasByok ? 1.0 : this._parsePlaybackSpeed(rate);

    if (customOptions.preferHumanWord && !customOptions.skipHumanAudio) {
      const trimmed = text.trim();
      if (/^[a-zA-Z][a-zA-Z'-]{0,48}$/.test(trimmed)) {
        const lowerVoice = String(voice || '').toLowerCase();
        const inferredAccent =
          lowerVoice.startsWith('en-us-') || lowerVoice.startsWith('us-female') || lowerVoice.startsWith('af_')
            ? 'us'
            : (lowerVoice.startsWith('en-gb-') || lowerVoice.startsWith('uk-female') || lowerVoice.startsWith('bf_')
              ? 'uk'
              : 'any');
        return this.playHumanWordOrTTS(trimmed, {
          accent: customOptions.accent || inferredAccent,
          pos: customOptions.pos || '',
          ipa: customOptions.ipa || '',
          lemmaId: customOptions.lemmaId || null,
          rate: customOptions.rate || null,
          voice,
        });
      }
    }

    const audioCtx = this.getOrCreateAudioContext();
    if (audioCtx && (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted' || this.needsResumeOnUserGesture) && typeof audioCtx.resume === 'function') {
      try {
        await audioCtx.resume();
        this.needsResumeOnUserGesture = false;
      } catch (resumeErr) {
        if (this.isNotAllowedError(resumeErr)) {
          this.needsResumeOnUserGesture = true;
          this.initAutoUnlock();
        }
      }
    }

    const customLemmaId = typeof customOptions.lemmaId === 'string' ? customOptions.lemmaId.trim() : '';
    const cacheKey = this.getCacheKey(text, voice, rate, customLemmaId, emotion);

    const hasSameKeyInFlight = this.inFlightAudioPromises.has(cacheKey);
    this.stop({ preserveInFlightFetch: hasSameKeyInFlight });
    this._activePlaybackKey = cacheKey;
    const currentToken = this.playbackToken;
    const playController = (hasSameKeyInFlight && this.activeAbortController)
      ? this.activeAbortController
      : (typeof AbortController !== 'undefined' ? new AbortController() : null);
    this.activeAbortController = playController;

    const existingBlobUrl = this.blobCache.get(cacheKey) || null;
    const preferHtml5 = Boolean(
      customOptions.preferHtml5Audio || this._allowBackgroundPlayback || clientSpeed !== 1.0
    );

    if (preferHtml5 && existingBlobUrl && typeof Audio !== 'undefined') {
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
      return this.fallbackHTML5Play(existingBlobUrl, clientSpeed);
    }

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
      return this._playFromBuffer(cacheKey, audioCtx, existingBlobUrl, clientSpeed);
    }

    let audioUrl = existingBlobUrl;

    if (!audioUrl && this.inFlightAudioPromises.has(cacheKey)) {
      try {
        audioUrl = await this._raceWithSignal(this.inFlightAudioPromises.get(cacheKey), playController?.signal);
      } catch (e) {
        if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
        console.warn('In-flight audio wait failed:', e);
      }
    }

    if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;

    if (!audioUrl && !this.audioBufferCache.has(cacheKey)) {
      audioUrl = await this._raceWithSignal(
        this._getOrCreateServerFetch(text, voice, rate, settings, audioCtx, {
          timeoutMs: 12000,
          lemmaId: customLemmaId || null,
          emotion,
        }),
        playController?.signal
      );
    }

    if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;

    const hasBuffer = this.audioBufferCache.has(cacheKey);
    let resolvedUrl = audioUrl || this.blobCache.get(cacheKey) || null;

    if (audioCtx && audioCtx.state !== 'running' && hasBuffer) {
      try {
        await audioCtx.resume();
        this.needsResumeOnUserGesture = false;
      } catch (err) {
        if (this.isNotAllowedError(err)) {
          this.needsResumeOnUserGesture = true;
          this.initAutoUnlock();
        }
      }
    }

    if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;

    if (preferHtml5 && resolvedUrl && typeof Audio !== 'undefined') {
      return this.fallbackHTML5Play(resolvedUrl, clientSpeed);
    }

    if (audioCtx && audioCtx.state === 'running' && hasBuffer) {
      return this._playFromBuffer(cacheKey, audioCtx, resolvedUrl, clientSpeed);
    }

    if (!resolvedUrl && hasBuffer) {
      resolvedUrl = await this._raceWithSignal(
        this._getOrCreateServerFetch(text, voice, rate, settings, audioCtx, {
          timeoutMs: 12000,
          lemmaId: customLemmaId || null,
          emotion,
        }),
        playController?.signal
      );
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
    }

    if (!resolvedUrl || currentToken !== this.playbackToken || playController?.signal?.aborted) return;
    return this.fallbackHTML5Play(resolvedUrl, clientSpeed);
  }

  _playFromBuffer(cacheKey, audioCtx, audioUrl = null, playbackSpeed = 1.0) {
    return new Promise((resolve, reject) => {
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = this.audioBufferCache.get(cacheKey);
        if (playbackSpeed && playbackSpeed !== 1.0 && source.playbackRate) {
          source.playbackRate.value = playbackSpeed;
        }
        source.connect(audioCtx.destination);
        this.currentSourceNode = source;
        this.currentPlaybackResolve = resolve;
        source.onended = () => {
          if (this.currentSourceNode === source) this.currentSourceNode = null;
          if (this.currentPlaybackResolve === resolve) {
            this.currentPlaybackResolve = null;
            resolve();
          }
        };
        source.start(0);
      } catch (err) {
        if (this.currentPlaybackResolve === resolve) this.currentPlaybackResolve = null;
        const fallbackUrl = audioUrl || this.blobCache.get(cacheKey);
        if (fallbackUrl) {
          this.fallbackHTML5Play(fallbackUrl, playbackSpeed).then(resolve).catch((err2) => {
            if (this.isNotAllowedError(err2)) {
              this.needsResumeOnUserGesture = true;
              this.initAutoUnlock();
              resolve();
              return;
            }
            reject(err2);
          });
        } else {
          resolve();
        }
      }
    });
  }

  fallbackHTML5Play(audioUrl, playbackSpeed = 1.0) {
    if (typeof Audio === 'undefined') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const audio = new Audio(audioUrl);
      if (typeof audio.preservesPitch !== 'undefined') {
        audio.preservesPitch = true;
      } else if (typeof audio.webkitPreservesPitch !== 'undefined') {
        audio.webkitPreservesPitch = true;
      }
      if (playbackSpeed && playbackSpeed !== 1.0 && typeof audio.playbackRate === 'number') {
        try {
          audio.playbackRate = playbackSpeed;
        } catch (_) {}
      }
      this.currentAudioElement = audio;
      this.currentPlaybackResolve = resolve;

      audio.onended = () => {
        if (this.currentAudioElement === audio) {
          this.currentAudioElement = null;
          this._flushDeferredRevokes();
        }
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          resolve();
        }
      };
      audio.onerror = () => {
        if (this.currentAudioElement === audio) {
          this.currentAudioElement = null;
          this._flushDeferredRevokes();
        }
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          reject(new Error('HTML5 Audio failed to load media source'));
        }
      };

      audio.play().catch((err) => {
        if (this.currentAudioElement === audio) {
          this.currentAudioElement = null;
          this._flushDeferredRevokes();
        }
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          if (this.isNotAllowedError(err)) {
            console.warn('AudioEngine: HTML5 play() blocked by autoplay policy:', err);
            this.needsResumeOnUserGesture = true;
            this.initAutoUnlock();
            resolve();
            return;
          }
          reject(err);
        }
      });
    });
  }

  getState() {
    return {
      activeVoice: this.activeVoice,
      activeEmotion: this.activeEmotion,
      activeRate: this.activeRate,
      cacheSize: this.blobCache.size,
      bufferCacheSize: this.audioBufferCache.size,
      maxCacheSize: this.maxCacheSize,
      currentIndex: this.currentIndex,
      isTrialMode: this.isTrialMode,
      trialBaseIndex: this.trialBaseIndex,
      cardCount: this.cards.length,
      needsResumeOnUserGesture: !!this.needsResumeOnUserGesture,
      audioState: this.audioCtx ? this.audioCtx.state : 'uninitialized',
    };
  }
}

export const audioEngine = new AudioEngine();
