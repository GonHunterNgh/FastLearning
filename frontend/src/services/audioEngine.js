import { createLruCache } from './lruCache.js';
import { parseCardTerm, parseDefinitionContent, cleanTextForTTS, cleanExampleForTTS } from './termParser.js';
import { getAppSettings } from './storage.js';
import { kokoroClient, DEFAULT_KOKORO_VOICE, rateToKokoroSpeed } from './kokoroClient.js';
import { saveLocalAudio } from './localAudioStorage.js';

/**
 * Deep AudioEngine Module
 */
// ponytail: refactor when >1200 lines
export class AudioEngine {
  constructor(options = {}) {
    this.maxCacheSize = options.maxCacheSize || 60;
    this.blobCache = createLruCache(this.maxCacheSize, (evictedUrl) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(evictedUrl);
        } catch (_) {}
      }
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
    this.activeVoice = settings.speechVoice || 'en-GB-SoniaNeural';
    this.activeRate = settings.speechRate || '0%';

    this.cards = [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;

    this.allSets = [];
    this.activeSetId = null;
    this._cascadePhase = 'idle';
    this._cascadeNextSets = [];
    this._cascadeDeepSetIndex = 0;
    this._cascadeDeepCardIndex = 0;
    this._cascadeGen = 0;

    this._lastUseKokoro = Boolean(settings.useLocalKokoroTTS);
    this._lastKokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;

    this.needsResumeOnUserGesture = false;
    this._needsContextRebirth = false;
    this._wasBackgrounded = false;
    this._autoUnlockBound = false;
    this._mobilePrimingBound = false;
    this._visibilityHandlerBound = false;
    this.lookaheadIndex = null;

    // Quản lý huỷ phát & race condition khi chuyển thẻ nhanh
    this.playbackToken = 0;
    this.activeAbortController = null;

    // Lắng nghe từng từ được Kokoro sinh xong (Decoupled per-word instant emit)
    if (kokoroClient && typeof kokoroClient.addWordListener === 'function') {
      this._unsubKokoroWord = kokoroClient.addWordListener(({ word, voice, blob, cacheKey }) => {
        this.ingestAudioBlob(word, voice, blob, true, cacheKey).catch(() => {});
      });
    }

    // Tự động gối đầu nạp tiếp từ thứ 4, thứ 5 khi hàng đợi prefetch đã rảnh (Greedy Auto-Chaining Lookahead)
    if (kokoroClient && typeof kokoroClient.addDrainListener === 'function') {
      this._unsubKokoroDrain = kokoroClient.addDrainListener(() => {
        this.handlePrefetchDrained();
      });
    }

    if (typeof window !== 'undefined') {
      this.initAutoUnlock();
      this.initMobilePriming();
    }
    if (typeof document !== 'undefined') {
      this.initVisibilityHandler();
    }
  }

  initVisibilityHandler() {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    if (this._visibilityHandlerBound) return;
    this._visibilityHandlerBound = true;

    this.handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        if (kokoroClient && typeof kokoroClient.resumePrefetch === 'function') kokoroClient.resumePrefetch();
        this.handleAppBecameVisible();
      } else if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (kokoroClient && typeof kokoroClient.pausePrefetch === 'function') kokoroClient.pausePrefetch();
        this.handleAppBecameHidden();
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pageshow', (e) => {
        this.handleAppBecameVisible(Boolean(e && e.persisted));
      });
      window.addEventListener('pagehide', () => {
        this.handleAppBecameHidden();
      });
    }
  }

  handleAppBecameHidden() {
    this._wasBackgrounded = true;
    this.stop();
  }

  handleAppBecameVisible(isPersistedBfCache = false) {
    this._wasBackgrounded = true;
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended' || this.audioCtx.state === 'interrupted' || isPersistedBfCache) {
      if (this.audioBufferCache && typeof this.audioBufferCache.clear === 'function') {
        this.audioBufferCache.clear();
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
              try { this._dummyAudio.pause(); } catch(_) {}
            }
          }).catch(() => {});
        }
      }

      this._mobilePrimed = true;
      return ctx;
    } catch (err) {
      console.warn('Audio primeMobileAudio silent buffer failed:', err);
      return null;
    }
  }

  prewarm() {
    return this.primeMobileAudio();
  }

  initMobilePriming() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    if (this._mobilePrimingBound) return;
    this._mobilePrimingBound = true;

    this._mobilePrimingHandler = () => {
      this.primeMobileAudio();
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

  getCacheKey(text, voice = this.activeVoice, rate = this.activeRate) {
    const cleanStr = (text || '').trim().toLowerCase();
    return `${cleanStr}__${voice}__${rate}`;
  }

  extractWords(card, options = {}) {
    if (!card) return [];
    const term = typeof card === 'string' ? card : card.term;
    if (!term || typeof term !== 'string' || !term.trim()) return [];

    const parsed = parseCardTerm(term);
    const out = [];
    const push = (val) => {
      const v = (val || '').trim();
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

  async prefetchAudioBatch(rawWords, customOptions = {}) {
    if (!Array.isArray(rawWords) || rawWords.length === 0) return;

    this.prewarm();

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const headwordCount = typeof customOptions.headwordCount === 'number'
      ? customOptions.headwordCount
      : rawWords.length;

    if (settings.useLocalKokoroTTS) {
      const kokoroVoice = customOptions.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
      const kokoroRate = customOptions.rate || settings.speechRate || this.activeRate;
      const cleanHeadwords = [];
      const cleanExamples = [];

      for (let i = 0; i < rawWords.length; i++) {
        const text = cleanTextForTTS(rawWords[i], { preserveNewlines: true });
        if (text && text.trim()) {
          if (i < headwordCount) {
            cleanHeadwords.push(text.trim());
          } else {
            cleanExamples.push(text.trim());
          }
        }
      }

      if (cleanHeadwords.length > 0 || cleanExamples.length > 0) {
        return kokoroClient.prefetchWordsPriority(cleanHeadwords, cleanExamples, kokoroVoice, kokoroRate).catch(() => {});
      }
      return;
    }

    const voice = customOptions.voice || settings.speechVoice || this.activeVoice;
    const rate = customOptions.rate || settings.speechRate || this.activeRate;

    const candidateItems = [];
    const seenKeys = new Set();

    for (const raw of rawWords) {
      const text = cleanTextForTTS(raw);
      if (!text || !text.trim()) continue;
      const cleanStr = text.trim();
      const key = this.getCacheKey(cleanStr, voice, rate);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateItems.push({ text: cleanStr, key });
      }
    }

    if (candidateItems.length === 0) return;

    candidateItems.forEach((item) => this.prefetchedCacheKeys.add(item.key));

    const serverWordsToFetch = candidateItems.filter(
      (item) => !this.serverPrefetchedKeys.has(item.key)
    );

    if (serverWordsToFetch.length > 0) {
      serverWordsToFetch.forEach((item) => this.serverPrefetchedKeys.add(item.key));

      const payload = {
        words: serverWordsToFetch.map((item) => item.text),
        voice,
        rate,
      };
      if (settings.speechKey) payload.speech_key = settings.speechKey;
      if (settings.speechRegion) payload.speech_region = settings.speechRegion;

      const headers = { 'Content-Type': 'application/json' };
      if (typeof localStorage !== 'undefined') {
        const token = localStorage.getItem('quizfast_token_v1');
        if (token) headers['Authorization'] = `Bearer ${token}`;
      }

      try {
        await fetch('/api/tts/prefetch', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
      } catch (e) {
        console.warn('AudioEngine prefetchAudioBatch failed:', e);
      }
    }

    this.prewarmWindowBlobs(candidateItems, voice, rate);
  }

  async prewarmWindowBlobs(items, voice, rate) {
    if (!Array.isArray(items) || items.length === 0) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const headers = { 'Content-Type': 'application/json' };
    if (typeof localStorage !== 'undefined') {
      const token = localStorage.getItem('quizfast_token_v1');
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    const immediateItems = items.slice(0, 3);
    for (const item of immediateItems) {
      if (this.blobCache.has(item.key) || this.inFlightAudioPromises.has(item.key)) continue;

      const payload = { text: item.text, voice, rate };
      if (settings.speechKey) payload.speech_key = settings.speechKey;
      if (settings.speechRegion) payload.speech_region = settings.speechRegion;

      const fetchPromise = (async () => {
        try {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
          });
          if (!res.ok) return null;
          const blob = await res.blob();
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const url = URL.createObjectURL(blob);
            this.blobCache.set(item.key, url);
            return url;
          }
          return null;
        } catch (_) {
          return null;
        } finally {
          this.inFlightAudioPromises.delete(item.key);
        }
      })();
      this.inFlightAudioPromises.set(item.key, fetchPromise);
    }
  }

  async prefetchCardsNow(cards, voice = this.activeVoice, options = this.prefetchOptions) {
    if (!Array.isArray(cards) || cards.length === 0) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};

    if (settings.useLocalKokoroTTS) {
      const headwords = [];
      const examples = [];
      const cardPairs = [];

      for (const card of cards) {
        if (!card) continue;
        const hw = this.extractWords(card, { headwordsOnly: true })
          .map((w) => cleanTextForTTS(w, { preserveNewlines: true })?.trim())
          .filter(Boolean);
        const ex = [];
        if (!options?.headwordsOnly) {
          const allWords = this.extractWords(card, options);
          for (const w of allWords) {
            const cleanW = cleanTextForTTS(w, { preserveNewlines: true })?.trim();
            if (cleanW && !hw.includes(cleanW) && !ex.includes(cleanW)) {
              ex.push(cleanW);
            }
          }
        }
        for (const w of hw) {
          if (!headwords.includes(w)) headwords.push(w);
        }
        for (const w of ex) {
          if (!headwords.includes(w) && !examples.includes(w)) {
            examples.push(w);
          }
        }
        if (hw.length > 0 || ex.length > 0) {
          cardPairs.push({ headwords: hw, examples: ex });
        }
      }

      if (cardPairs.length === 0) return;
      const kokoroVoice = options?.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
      const kokoroRate = options?.rate || settings.speechRate || this.activeRate;
      return kokoroClient
        .prefetchWordsPriority(headwords, examples, kokoroVoice, kokoroRate, {
          ...options,
          cardPairs,
          reprioritizeWindow: true,
        })
        .catch(() => {});
    }

    const words = this.extractWordsForCards(cards, options);
    if (words.length === 0) return;
    return this.prefetchAudioBatch(words, { voice });
  }

  setAllSets(sets, activeSetId = null) {
    this.allSets = Array.isArray(sets) ? sets : [];
    const nextId = activeSetId ?? null;
    if (this.activeSetId !== nextId) {
      this._cascadeGen++;
      this._cascadePhase = 'idle';
      this._cascadeNextSets = [];
      this._cascadeDeepSetIndex = 0;
      this._cascadeDeepCardIndex = 0;
      this.activeSetId = nextId;
    }
  }

  setCards(cards, options = {}) {
    this.stop();
    if (kokoroClient && typeof kokoroClient.clearPrefetchQueue === 'function') {
      kokoroClient.clearPrefetchQueue();
    }
    this._cascadeGen++;
    this._cascadePhase = 'idle';
    this._cascadeNextSets = [];
    this._cascadeDeepSetIndex = 0;
    this._cascadeDeepCardIndex = 0;
    this.prefetchOptions = options;
    this.cards = Array.isArray(cards) ? cards : [];
    this._upcomingCards = null;
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechVoice || this.activeVoice;
    this.prefetchCurrentWindow();
  }

  onCardChange(newIndex, upcomingCards = null) {
    if (typeof newIndex !== 'number' || newIndex < 0) return;
    if (Array.isArray(upcomingCards) && upcomingCards.length > 0) {
      this._upcomingCards = upcomingCards;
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
    const cleanVoice = typeof newVoice === 'string' ? newVoice.trim() : '';
    const useKokoro = Boolean(settings.useLocalKokoroTTS);
    const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;

    const voiceChanged = Boolean(cleanVoice && cleanVoice !== this.activeVoice);
    const lastUseKokoro = this._lastUseKokoro ?? false;
    const lastKokoroVoice = this._lastKokoroVoice || DEFAULT_KOKORO_VOICE;
    const kokoroChanged = (
      useKokoro !== lastUseKokoro || (useKokoro && kokoroVoice !== lastKokoroVoice)
    );

    if (kokoroChanged && kokoroClient && typeof kokoroClient.clearPrefetchQueue === 'function') {
      kokoroClient.clearPrefetchQueue();
    }

    if (!voiceChanged && !kokoroChanged && !this.isTrialMode) return;

    if (cleanVoice) this.activeVoice = cleanVoice;
    this._lastUseKokoro = useKokoro;
    this._lastKokoroVoice = kokoroVoice;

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
    if (!this.cards || this.cards.length === 0) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    // Khi dùng Kokoro TTS: luôn nạp trước 3 thẻ tiếp theo theo thứ tự: Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> Từ 3 -> Ví dụ 3
    const windowSize = settings.useLocalKokoroTTS ? 3 : 10;
    const options = this.prefetchOptions;
    const sourceCards = (Array.isArray(this._upcomingCards) && this._upcomingCards.length > 0)
      ? this._upcomingCards
      : this.cards.slice(this.currentIndex);
    const windowCards = sourceCards.slice(0, windowSize);
    this.lookaheadIndex = this.currentIndex + windowSize;
    const res = this.prefetchCardsNow(windowCards, this.activeVoice, options);
    if (res && typeof res.then === 'function') {
      res.then((enqueued) => {
        // Nếu các thẻ trong cửa sổ này đã có sẵn trong IndexedDB (enqueued === 0),
        // lập tức kích hoạt gối đầu nạp tiếp các thẻ tiếp theo!
        if (enqueued === 0 && settings.useLocalKokoroTTS) {
          this.handlePrefetchDrained();
        }
      }).catch(() => {});
    }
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
    this.prefetchCardsNow(trialCards, this.activeVoice, options);
  }

  /**
   * Tự động gối đầu: khi hàng đợi prefetch đã hoàn thành hết 3 thẻ đầu (Từ -> Ví dụ từng thẻ),
   * tiếp tục sinh âm thanh cho thẻ thứ 4 (từ vựng -> câu ví dụ), rồi thứ 5...
   * Khi hoàn tất 100% bộ hiện tại: tự động kích hoạt Cross-Deck Cascade Ripple.
   */
  async handlePrefetchDrained() {
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    if (!settings.useLocalKokoroTTS) return;
    if (!this.cards || this.cards.length === 0) return;
    if (typeof this.lookaheadIndex !== 'number') return;

    while (this.lookaheadIndex < this.cards.length) {
      const targetCard = this.cards[this.lookaheadIndex];
      this.lookaheadIndex++;
      if (!targetCard) continue;

      // Trích xuất từ vựng chính và câu ví dụ của thẻ thứ 4+
      const hw = this.extractWords(targetCard, { headwordsOnly: true });
      const all = this.extractWords(targetCard, {});
      const ex = all.filter((w) => !hw.includes(w));

      if (hw.length > 0 || ex.length > 0) {
        const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
        const kokoroRate = settings.speechRate || this.activeRate;
        const enqueued = await kokoroClient.prefetchWordsPriority(hw, ex, kokoroVoice, kokoroRate, { urgency: 'low' }).catch(() => 0);
        // Nếu enqueued !== 0 (có từ đưa vào queue hoặc mock không trả về 0), dừng chờ worker hoàn thành
        if (enqueued !== 0) {
          return;
        }
        // Nếu thẻ này đã có sẵn trong IndexedDB (enqueued === 0), vòng lặp while tiếp tục quét sang thẻ kế tiếp!
      }
    }

    // Khi đã nạp hết 100% bộ hiện tại: chuyển sang tải lan liên bộ (Cross-Deck Cascade Ripple)
    this.startCrossDeckCascade();
  }

  /**
   * Thuật toán Tải Lan Liên Bộ (Cross-Deck Cascade Ripple):
   * Tầng 1 (Shallow): Nạp trước Top 3 thẻ (Từ -> Ví dụ) của tối đa 4 bộ kế tiếp (bộ 17, 18, 19, 20...)
   * Tầng 2 (Deep): Quét sâu từ thứ 4 trở đi của bộ 17 cho tới khi xong, rồi sang bộ 18...
   */
  async startCrossDeckCascade() {
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    if (!settings.useLocalKokoroTTS) return;
    if (!Array.isArray(this.allSets) || this.allSets.length === 0) return;

    // Chặn tải lan sang các bộ khác khi đang trong các mini-game (Match, Spelling, Quiz)
    if (['match', 'spelling', 'quiz'].includes(this.prefetchOptions?.activeMode)) {
      return;
    }

    const gen = this._cascadeGen;

    // Tìm các bộ kế tiếp bộ hiện tại
    if (this._cascadePhase === 'idle') {
      const currentIdx = this.allSets.findIndex((s) =>
        s && (
          (this.activeSetId != null && (s.id === this.activeSetId || String(s.id) === String(this.activeSetId))) ||
          (this.cards.length > 0 && s.cards === this.cards)
        )
      );

      let nextSets = [];
      if (currentIdx !== -1) {
        nextSets = this.allSets.slice(currentIdx + 1);
      } else {
        nextSets = this.allSets.filter((s) =>
          s && s.cards !== this.cards && (this.activeSetId == null || (s.id !== this.activeSetId && String(s.id) !== String(this.activeSetId)))
        );
      }

      // Giới hạn ripple ở tối đa 4 bộ kế tiếp (tránh tràn tài nguyên khi user có 50+ bộ)
      nextSets = nextSets.slice(0, 4);

      if (nextSets.length === 0) {
        this._cascadePhase = 'done';
        return;
      }

      this._cascadeNextSets = nextSets;
      this._cascadePhase = 'shallow';

      // Giai đoạn 1: Shallow Ripple - Nạp Top 3 thẻ (Từ -> Ví dụ) của từng bộ kế tiếp
      const shallowHw = [];
      const shallowEx = [];
      const shallowPairs = [];
      for (const set of nextSets) {
        if (!set || !Array.isArray(set.cards)) continue;
        const topCards = set.cards.slice(0, 3);
        for (const card of topCards) {
          const hw = this.extractWords(card, { headwordsOnly: true });
          const all = this.extractWords(card, {});
          const ex = all.filter((w) => !hw.includes(w));
          for (const w of hw) {
            if (!shallowHw.includes(w)) shallowHw.push(w);
          }
          for (const w of ex) {
            if (!shallowHw.includes(w) && !shallowEx.includes(w)) shallowEx.push(w);
          }
          if (hw.length > 0 || ex.length > 0) {
            shallowPairs.push({ headwords: hw, examples: ex });
          }
        }
      }

      this._cascadePhase = 'deep';
      this._cascadeDeepSetIndex = 0;
      this._cascadeDeepCardIndex = 3;

      if (shallowHw.length > 0 || shallowEx.length > 0) {
        const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
        const kokoroRate = settings.speechRate || this.activeRate;
        const enqueued = await kokoroClient.prefetchWordsPriority(shallowHw, shallowEx, kokoroVoice, kokoroRate, { urgency: 'low', cardPairs: shallowPairs }).catch(() => 0);
        if (gen !== this._cascadeGen) return;
        if (enqueued > 0) return;
      }
    }

    // Giai đoạn 2: Deep Ripple - Quét sâu từ thứ 4 trở đi của từng bộ kế tiếp
    if (this._cascadePhase === 'deep') {
      while (this._cascadeDeepSetIndex < this._cascadeNextSets.length) {
        const targetSet = this._cascadeNextSets[this._cascadeDeepSetIndex];
        if (!targetSet || !Array.isArray(targetSet.cards) || this._cascadeDeepCardIndex >= targetSet.cards.length) {
          this._cascadeDeepSetIndex++;
          this._cascadeDeepCardIndex = 3;
          continue;
        }

        const deepCard = targetSet.cards[this._cascadeDeepCardIndex];
        this._cascadeDeepCardIndex++;
        if (!deepCard) continue;

        const hw = this.extractWords(deepCard, { headwordsOnly: true });
        const all = this.extractWords(deepCard, {});
        const ex = all.filter((w) => !hw.includes(w));

        if (hw.length > 0 || ex.length > 0) {
          const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
          const kokoroRate = settings.speechRate || this.activeRate;
          const enqueued = await kokoroClient.prefetchWordsPriority(hw, ex, kokoroVoice, kokoroRate, { urgency: 'low' }).catch(() => 0);
          if (gen !== this._cascadeGen) return;
          // Nếu thẻ này thực sự đưa từ mới vào queue, dừng vòng lặp chờ worker tổng hợp xong
          if (enqueued > 0) {
            return;
          }
          // Nếu thẻ này đã có sẵn trong IndexedDB cache (enqueued === 0), tiếp tục duyệt sang thẻ kế tiếp!
        }
      }

      this._cascadePhase = 'done';
    }
  }

  /**
   * Cơ chế ngắt ra & xuất ngay từng từ (Decoupled per-word instant emit):
   * Mỗi khi 1 từ hoặc câu ví dụ sinh xong, lập tức giải mã AudioBuffer đưa vào this.audioBufferCache,
   * tạo BlobURL đưa vào this.blobCache, và lưu IndexedDB ngay.
   * Người dùng bấm vào từ đó là phát được ngay 0ms, KHÔNG BAO GIỜ chờ cả batch.
   */
  async ingestAudioBlob(text, voice, blob, isKokoro = true, explicitCacheKey = null) {
    if (!blob) return null;
    const cleanStr = cleanTextForTTS(text) || (text || '').trim();
    const cacheKey = explicitCacheKey || (
      isKokoro
        ? `kokoro:${voice || DEFAULT_KOKORO_VOICE}:${cleanStr.toLowerCase()}`
        : this.getCacheKey(cleanStr, voice)
    );

    // 1. Tạo BlobURL đưa vào this.blobCache ngay lập tức
    let blobUrl = this.blobCache.get(cacheKey);
    if (!blobUrl && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        blobUrl = URL.createObjectURL(blob);
        this.blobCache.set(cacheKey, blobUrl);
      } catch (_) {}
    }

    // 2. Lập tức giải mã AudioBuffer đưa vào this.audioBufferCache (0ms latency playback)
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

    // 3. Đảm bảo lưu IndexedDB ngay lập tức
    try {
      saveLocalAudio(cacheKey, voice || DEFAULT_KOKORO_VOICE, cleanStr, blob).catch(() => {});
    } catch (_) {}

    this.prefetchedCacheKeys.add(cacheKey);
    return blobUrl;
  }

  /**
   * Nạp trước 2 từ chính đầu tiên của activeSet và top 2 bộ gần nhất
   * @param {Array} sets - Danh sách học phần
   * @param {string|number} activeSetId - ID học phần đang hoạt động
   * @param {number} [count=2] - Số từ chính nạp trước mỗi bộ
   */
  async prefetchRecentSets(sets, activeSetId, count = 2) {
    if (!Array.isArray(sets) || sets.length === 0) return;

    // 1. Xác định activeSet
    const activeSet = sets.find(
      (s) => s && (s.id === activeSetId || String(s.id) === String(activeSetId))
    ) || sets[0];

    // 2. Lấy top 2 bộ gần nhất khác activeSet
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

    // Nạp trước 2 từ chính đầu tiên của activeSet trước
    if (activeSet) {
      collectHeadwords(activeSet.cards);
    }
    // Sau đó nạp 2 từ chính đầu tiên của top 2 bộ gần nhất
    for (const set of otherSets) {
      collectHeadwords(set.cards);
    }

    if (targetHeadwords.length === 0) return;
    return this.prefetchAudioBatch(targetHeadwords, { headwordCount: targetHeadwords.length });
  }

  stop() {
    this.playbackToken++;
    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch (_) {}
      this.activeAbortController = null;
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

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const useKokoro = Boolean(settings.useLocalKokoroTTS);
    const kokoroVoice = customOptions.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const azureVoice = customOptions.voice || settings.speechVoice || this.activeVoice || 'en-GB-SoniaNeural';
    const voice = useKokoro ? kokoroVoice : azureVoice;
    const rate = customOptions.rate || settings.speechRate || this.activeRate;
    const numericSpeed = rateToKokoroSpeed(rate);
    const kokoroKey = `kokoro:${kokoroVoice}:${text.trim().toLowerCase()}`;
    const azureKey = this.getCacheKey(text, azureVoice, rate);
    const cacheKey = useKokoro ? kokoroKey : azureKey;

    this.stop();
    const currentToken = this.playbackToken;
    const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.activeAbortController = abortController;

    // Tìm buffer hoặc blob cache (hỗ trợ cả kokoroKey lẫn azureKey để không bị miss cache)
    const effectiveBufferKey = this.audioBufferCache.has(kokoroKey)
      ? kokoroKey
      : (this.audioBufferCache.has(azureKey) ? azureKey : cacheKey);
    const existingBlobUrl = this.blobCache.get(effectiveBufferKey) || this.blobCache.get(kokoroKey) || this.blobCache.get(azureKey) || null;

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(effectiveBufferKey)) {
      if (currentToken !== this.playbackToken) return;
      return this._playFromBuffer(effectiveBufferKey, useKokoro, numericSpeed, audioCtx, existingBlobUrl);
    }

    let audioUrl = this.blobCache.get(effectiveBufferKey) || this.blobCache.get(kokoroKey) || this.blobCache.get(azureKey) || null;

    if (!audioUrl && this.inFlightAudioPromises.has(cacheKey)) {
      try {
        audioUrl = await this.inFlightAudioPromises.get(cacheKey);
      } catch (e) {
        console.warn('In-flight audio wait failed:', e);
      }
    }

    if (currentToken !== this.playbackToken) return;

    if (!audioUrl) {
      const fetchPromise = (async () => {
        if (useKokoro) {
          try {
            // synthesize() với isPrefetch = false:
            // 1. Nếu từ đó đang gen dở trong worker ngầm: gắn Promise dùng chung ngay
            // 2. Nếu từ đó đang nằm trong prefetch queue: pre-empt ưu tiên gen ngay lập tức
            // 3. Fast-Fallback sang Azure TTS: Nếu worker bận (timeout 400ms) hoặc bình thường (timeout 700ms),
            // lập tức ném KOKORO_SYNTHESIS_TIMEOUT để fallback sang Server TTS mà không để người dùng chờ lâu!
            const isBusy = Boolean(kokoroClient && typeof kokoroClient.isWorkerBusy === 'function' && kokoroClient.isWorkerBusy());
            const timeoutMs = isBusy ? 400 : 700;
            const kokoroPromise = kokoroClient.synthesize(text, kokoroVoice, rate, false);
            const timeoutPromise = new Promise((_, reject) =>
              setTimeout(() => reject(new Error('KOKORO_SYNTHESIS_TIMEOUT')), timeoutMs)
            );
            const blob = await Promise.race([kokoroPromise, timeoutPromise]);
            if (currentToken !== this.playbackToken) return null;
            const createdUrl = await this.ingestAudioBlob(text, kokoroVoice, blob, true, cacheKey);
            return createdUrl;
          } catch (kokoroErr) {
            // Fast fallback to server voice without noisy console logs
          }
        }

        const payload = {
          text: text.trim(),
          voice: azureVoice,
          rate,
        };
        if (settings.speechKey) payload.speech_key = settings.speechKey;
        if (settings.speechRegion) payload.speech_region = settings.speechRegion;

        const headers = { 'Content-Type': 'application/json' };
        if (typeof localStorage !== 'undefined') {
          const token = localStorage.getItem('quizfast_token_v1');
          if (token) headers['Authorization'] = `Bearer ${token}`;
        }

        let response;
        try {
          response = await fetch('/api/tts', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: abortController ? abortController.signal : undefined,
          });
        } catch (fetchErr) {
          if (fetchErr && (fetchErr.name === 'AbortError' || abortController?.signal?.aborted)) {
            return null; // Bị hủy do chuyển thẻ nhanh, drop êm thấm
          }
          throw fetchErr;
        }

        if (!response.ok) {
          const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
          throw new Error(err.detail || `Lỗi âm thanh (${response.status})`);
        }

        const arrayBuffer = await response.arrayBuffer();
        if (currentToken !== this.playbackToken) return null;

        if (audioCtx && typeof audioCtx.decodeAudioData === 'function') {
          try {
            const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
            this.audioBufferCache.set(cacheKey, decoded);
          } catch (decodeErr) {
            console.warn('AudioContext decodeAudioData error:', decodeErr);
          }
        }

        let createdUrl = null;
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          try {
            const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
            createdUrl = URL.createObjectURL(blob);
            this.blobCache.set(cacheKey, createdUrl);

            // Lưu vào IndexedDB vĩnh viễn (Offline TTS Cache):
            // Dù tải từ server hay sinh local, đều lưu để lần sau nghe 0ms và cập nhật "Dữ liệu đã lưu"
            const kokoroKey = `kokoro:${kokoroVoice}:${text.trim().toLowerCase()}`;
            saveLocalAudio(kokoroKey, kokoroVoice, text.trim(), blob).catch(() => {});
            if (cacheKey !== kokoroKey) {
              saveLocalAudio(cacheKey, azureVoice, text.trim(), blob).catch(() => {});
            }
          } catch (_) {}
        }
        this.prefetchedCacheKeys.add(cacheKey);
        return createdUrl;
      })();

      this.inFlightAudioPromises.set(cacheKey, fetchPromise);
      try {
        audioUrl = await fetchPromise;
      } finally {
        this.inFlightAudioPromises.delete(cacheKey);
      }
    }

    if (currentToken !== this.playbackToken) return;

    if (audioCtx && audioCtx.state !== 'running' && this.audioBufferCache.has(cacheKey)) {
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

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return this._playFromBuffer(cacheKey, useKokoro, numericSpeed, audioCtx, audioUrl);
    }

    if (!audioUrl || currentToken !== this.playbackToken) return;
    return this.fallbackHTML5Play(audioUrl, useKokoro ? numericSpeed : 1.0);
  }

  _playFromBuffer(cacheKey, useKokoro, numericSpeed, audioCtx, audioUrl = null) {
    return new Promise((resolve, reject) => {
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = this.audioBufferCache.get(cacheKey);
        if (useKokoro && source.playbackRate) {
          try {
            source.playbackRate.value = numericSpeed;
          } catch (_) {}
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
          this.fallbackHTML5Play(fallbackUrl, useKokoro ? numericSpeed : 1.0).then(resolve).catch((err2) => {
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
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          resolve();
        }
      };
      audio.onerror = () => {
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
        if (this.currentPlaybackResolve === resolve) {
          this.currentPlaybackResolve = null;
          reject(new Error('HTML5 Audio failed to load media source'));
        }
      };

      audio.play().catch((err) => {
        if (this.currentAudioElement === audio) this.currentAudioElement = null;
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
      cascadePhase: this._cascadePhase,
    };
  }
}

export const audioEngine = new AudioEngine();
