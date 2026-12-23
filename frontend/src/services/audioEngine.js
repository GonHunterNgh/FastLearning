import { createLruCache } from './lruCache.js';
import { parseCardTerm, parseDefinitionContent, cleanTextForTTS, cleanExampleForTTS } from './termParser.js';
import { getAppSettings } from './storage.js';
import { clearAuthSession, getAuthToken } from './auth.js';
import { kokoroClient, KOKORO_VOICES, DEFAULT_KOKORO_VOICE, DEFAULT_KOKORO_EMOTION, rateToKokoroSpeed } from './kokoroClient.js';
import { getLocalAudio, saveLocalAudio } from './localAudioStorage.js';

export const MAX_PHASE3_CARDS = 30;
export const KOKORO_ERROR_TTL_MS = 60_000;

const TRANSIENT_KOKORO_ERROR_RE = /timeout|session already started|busy|contention|abort|unloaded|metered|local_blocked/i;

class KokoroErrorCache {
  constructor(ttlMs = KOKORO_ERROR_TTL_MS) {
    this._ttlMs = ttlMs;
    this._entries = new Map();
  }

  add(key, ttlMs = this._ttlMs) {
    this._entries.set(key, Date.now() + ttlMs);
    return this;
  }

  has(key) {
    const expiresAt = this._entries.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      this._entries.delete(key);
      return false;
    }
    return true;
  }

  delete(key) {
    return this._entries.delete(key);
  }

  clear() {
    this._entries.clear();
  }

  get size() {
    const now = Date.now();
    for (const [k, exp] of this._entries.entries()) {
      if (now >= exp) this._entries.delete(k);
    }
    return this._entries.size;
  }
}

/**
 * Deep AudioEngine Module
 */
// ponytail: refactor when >1200 lines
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
    // Prefetch v2: phần queue còn dở của bộ trước bị đóng băng khi user đổi bộ,
    // sẽ được Pha 3 quay lại làm tiếp (không bỏ, không chen ngang bộ mới).
    this._frozenPrefetchItems = [];
    this._cascadeDeepSetIndex = 0;
    this._cascadeDeepCardIndex = 0;
    this._cascadeGen = 0;

    this._lastUseKokoro = Boolean(settings.useLocalKokoroTTS);
    this._lastKokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    this._serverKokoroEnabled = false;
    this._serverKokoroProbed = false;
    this._serverKokoroProbePromise = null;

    this.needsResumeOnUserGesture = false;
    this._needsContextRebirth = false;
    this._wasBackgrounded = false;
    this._autoUnlockBound = false;
    this._mobilePrimingBound = false;
    this._mobilePrimingHandler = null;
    this._visibilityHandlerBound = false;
    this._allowBackgroundPlayback = false;
    this._kokoroErrorCache = new KokoroErrorCache();
    this.lookaheadIndex = null;
    this._upcomingLookaheadIndex = null;

    // Quản lý huỷ phát & race condition khi chuyển thẻ nhanh
    this.playbackToken = 0;
    this.activeAbortController = null;
    this._activePlaybackKey = null;
    this._lastExpiredTokenDispatched = null;

    // Lắng nghe từng từ được Kokoro sinh xong (Decoupled per-word instant emit)
    if (kokoroClient && typeof kokoroClient.addWordListener === 'function') {
      this._unsubKokoroWord = kokoroClient.addWordListener(({ word, voice, blob, cacheKey, skipIdbSave = true }) => {
        if (this._cascadePhase && this._cascadePhase !== 'idle' && !this._isInActiveImmediateWindow(word)) {
          return;
        }
        this.ingestAudioBlob(word, voice, blob, true, cacheKey, { skipIdbSave: skipIdbSave !== false }).catch(() => {});
      });
    }

    // Tự động gối đầu nạp tiếp từ thứ 4, thứ 5 khi hàng đợi prefetch đã rảnh (Greedy Auto-Chaining Lookahead)
    if (kokoroClient && typeof kokoroClient.addDrainListener === 'function') {
      this._unsubKokoroDrain = kokoroClient.addDrainListener(() => {
        this.handlePrefetchDrained();
      });
    }

    // Khi model tải xong hoặc reset về ready: dọn dẹp negative cache lỗi để thử lại Kokoro
    if (kokoroClient && typeof kokoroClient.subscribe === 'function') {
      this._unsubKokoroStatus = kokoroClient.subscribe((state) => {
        const st = typeof state === 'string' ? state : state?.status;
        if (st === 'ready') {
          this.clearKokoroErrorCache();
        }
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

  _isInActiveImmediateWindow(word) {
    const clean = cleanTextForTTS(word || '', { preserveNewlines: true }).trim().toLowerCase();
    if (!clean) return false;
    const sourceCards = (Array.isArray(this._upcomingCards) && this._upcomingCards.length > 0)
      ? this._upcomingCards
      : (Array.isArray(this.cards) ? this.cards.slice(this.currentIndex) : []);
    const windowCards = sourceCards.slice(0, 3);
    for (const card of windowCards) {
      const words = this.extractWords(card, {});
      if (words.some((w) => w.trim().toLowerCase() === clean)) {
        return true;
      }
    }
    return false;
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
    if (this._kokoroErrorCache) {
      this._kokoroErrorCache.clear();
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

  clearKokoroErrorCache() {
    if (this._kokoroErrorCache) {
      this._kokoroErrorCache.clear();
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
              try { this._dummyAudio.pause(); } catch(_) {}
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

  getCacheKey(text, voice = this.activeVoice, rate = this.activeRate, lemmaId = '') {
    const cleanStr = (text || '').trim().toLowerCase();
    const base = `${cleanStr}__${voice}__${rate}`;
    const cleanLemma = typeof lemmaId === 'string' ? lemmaId.trim() : '';
    return cleanLemma ? `${base}__${cleanLemma}` : base;
  }

  getKokoroBufferKey(text, voice = DEFAULT_KOKORO_VOICE, speed = 1.0, emotion = DEFAULT_KOKORO_EMOTION, ipa = '') {
    if (kokoroClient && typeof kokoroClient._buildCacheKey === 'function') {
      return kokoroClient._buildCacheKey(text, voice, speed, emotion, ipa);
    }
    const cleanStr = (text || '').trim().toLowerCase();
    const cleanIpa = typeof ipa === 'string' ? ipa.trim() : '';
    const base = `kokoro:${voice}:${speed}:${emotion}:${cleanStr}`;
    return cleanIpa ? `${base}:${cleanIpa}` : base;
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

  _buildAzureCandidates(rawWords, voice, rate) {
    const candidateItems = [];
    const seenKeys = new Set();
    for (const raw of rawWords) {
      const text = cleanTextForTTS(raw, { preserveNewlines: true });
      if (!text || !text.trim()) continue;
      const cleanStr = text.trim();
      const key = this.getCacheKey(cleanStr, voice, rate);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidateItems.push({ text: cleanStr, key });
      }
    }
    return candidateItems;
  }

  /**
   * Kiểm tra 1 lần xem VPS có đang host Kokoro-82M TTS không (/api/tts/capabilities).
   * Khi VPS host sẵn: client chuyển sang Server Audio (0 MB tải model, 0% CPU/RAM user),
   * trừ khi user tự bật chế độ Offline (settings.forceOfflineKokoro).
   */
  probeServerKokoroCapabilities() {
    if (this._serverKokoroProbed) return Promise.resolve(this._serverKokoroEnabled);
    if (this._serverKokoroProbePromise) return this._serverKokoroProbePromise;
    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      this._serverKokoroProbed = true;
      return Promise.resolve(false);
    }
    this._serverKokoroProbePromise = fetch('/api/tts/capabilities', { method: 'GET' })
      .then((res) => (res && res.ok ? res.json() : null))
      .then((data) => {
        this._serverKokoroEnabled = Boolean(data?.server_kokoro_enabled && data?.server_kokoro_healthy);
        this._serverKokoroProbed = true;
        return this._serverKokoroEnabled;
      })
      .catch(() => {
        this._serverKokoroProbed = true;
        return false;
      })
      .finally(() => {
        this._serverKokoroProbePromise = null;
      });
    return this._serverKokoroProbePromise;
  }

  shouldUseServerKokoro(settings = {}, customOptions = {}) {
    if (!this._serverKokoroEnabled) return false;
    if (settings.forceOfflineKokoro || settings.speechKey) return false;
    if (customOptions.localOnly || customOptions.forceAzure) return false;
    return true;
  }

  _prewarmAzureLightweight(rawWords, customOptions = {}) {
    if (typeof fetch !== 'function' || !Array.isArray(rawWords) || rawWords.length === 0) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const azureVoice = customOptions.voice || settings.speechVoice || this.activeVoice || 'en-GB-SoniaNeural';
    const rate = customOptions.rate || settings.speechRate || this.activeRate;
    const candidateItems = this._buildAzureCandidates(rawWords.slice(0, 3), azureVoice, rate);
    if (candidateItems.length > 0) {
      this.prewarmWindowBlobs(candidateItems, azureVoice, rate, { maxItems: 3 }).catch(() => {});
    }
  }

  async prefetchAudioBatch(rawWords, customOptions = {}) {
    if (!Array.isArray(rawWords) || rawWords.length === 0) return;

    this.prewarm();

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const headwordCount = typeof customOptions.headwordCount === 'number'
      ? customOptions.headwordCount
      : rawWords.length;

    if (!this._serverKokoroProbed && typeof window !== 'undefined') {
      this.probeServerKokoroCapabilities();
    }
    const useServerKokoro = this.shouldUseServerKokoro(settings, customOptions);

    if (settings.useLocalKokoroTTS && !customOptions.forceAzureFallback && !useServerKokoro) {
      const canKokoro = !kokoroClient || typeof kokoroClient.canPrefetchLocally !== 'function' || kokoroClient.canPrefetchLocally();
      if (canKokoro) {
        const kokoroVoice = customOptions.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
        const kokoroEmotion = customOptions.kokoroEmotion || settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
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

        if (kokoroClient && kokoroClient.status !== 'ready') {
          this._prewarmAzureLightweight(rawWords, customOptions);
        }

        if (cleanHeadwords.length > 0 || cleanExamples.length > 0) {
          return kokoroClient.prefetchWordsPriority(cleanHeadwords, cleanExamples, kokoroVoice, kokoroRate, {
            emotion: kokoroEmotion,
          }).catch(() => 0);
        }
        return 0;
      }
      // canPrefetchLocally() === false -> fall through to Azure prefetch path
    }

    const kokoroVoice = customOptions.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const kokoroEmotion = customOptions.kokoroEmotion || settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const voice = useServerKokoro
      ? kokoroVoice
      : (customOptions.voice || settings.speechVoice || this.activeVoice);
    const rate = useServerKokoro ? '0%' : (customOptions.rate || settings.speechRate || this.activeRate);
    const candidateItems = this._buildAzureCandidates(rawWords, voice, rate);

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
        if (useServerKokoro) payload.emotion = kokoroEmotion;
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

    await this.prewarmWindowBlobs(candidateItems, voice, rate, customOptions);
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

  _getOrCreateAzureFetch(text, azureVoice, rate, settings, audioCtx, { timeoutMs = 12000, lemmaId = null } = {}) {
    const azureKey = this.getCacheKey(text, azureVoice, rate, lemmaId || '');
    if (this.inFlightAudioPromises.has(azureKey)) {
      return this.inFlightAudioPromises.get(azureKey);
    }
    const fetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    let timeoutId = fetchController ? setTimeout(() => {
      timedOut = true;
      fetchController.abort();
    }, timeoutMs) : null;

    const sharedPromise = (async () => {
      try {
        const result = await this._fetchAzureAudioUrl(
          text,
          azureVoice,
          rate,
          settings,
          audioCtx,
          fetchController,
          () => Boolean(fetchController?.signal?.aborted),
          lemmaId
        );
        if (result === null && timedOut) {
          const timeoutErr = new Error('Azure TTS request timed out');
          timeoutErr.name = 'TimeoutError';
          throw timeoutErr;
        }
        return result;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (this.inFlightAudioPromises.get(azureKey) === sharedPromise) {
          this.inFlightAudioPromises.delete(azureKey);
        }
      }
    })();

    this.inFlightAudioPromises.set(azureKey, sharedPromise);
    return sharedPromise;
  }

  async prewarmWindowBlobs(items, voice, rate, customOptions = {}) {
    if (!Array.isArray(items) || items.length === 0 || typeof fetch !== 'function') return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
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
          await this._getOrCreateAzureFetch(item.text, voice, rate, settings, activeCtx, { timeoutMs: 8000 });
        } catch (_) {
          // Background prewarm failures are non-fatal
        }
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, pendingItems.length) }, () => worker());
    await Promise.all(workers);
  }

  async prefetchCardsNow(cards, voice = this.activeVoice, options = this.prefetchOptions) {
    if (!Array.isArray(cards) || cards.length === 0) return;
    if (voice && typeof voice === 'object') {
      options = voice;
      voice = this.activeVoice;
    }
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const useServerKokoro = this.shouldUseServerKokoro(settings, options || {});

    if (settings.useLocalKokoroTTS && !useServerKokoro) {
      const canKokoro = !kokoroClient || typeof kokoroClient.canPrefetchLocally !== 'function' || kokoroClient.canPrefetchLocally();
      if (canKokoro) {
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
            // Prefetch v2 — Pha 0 giữ nguyên 2 thẻ đầu (urgency high/medium lo phần trễ);
            // từ thẻ thứ 3 của cửa sổ trở đi là Pha 1: nghỉ 2000ms sau mỗi mục.
            const pairDelayMs = cardPairs.length >= 2 ? 2000 : undefined;
            cardPairs.push({ headwords: hw, examples: ex, delayMs: pairDelayMs });
          }
        }

        if (cardPairs.length === 0) return;
        const kokoroVoice = options?.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
        const kokoroRate = options?.rate || settings.speechRate || this.activeRate;
        if (kokoroClient && kokoroClient.status !== 'ready') {
          this._prewarmAzureLightweight([...headwords, ...examples], { ...options, voice });
        }
        return kokoroClient
          .prefetchWordsPriority(headwords, examples, kokoroVoice, kokoroRate, {
            ...options,
            cardPairs,
            // Prefetch v2: thứ tự cửa sổ được tính 1 lần và đóng băng — lật thẻ không
            // còn hạ cấp/sắp xếp lại toàn bộ queue như reprioritizeWindow trước đây.
            reprioritizeWindow: false,
            freezeOrder: true,
          })
          .catch(() => 0);
      }
      // canPrefetchLocally() === false -> fall through to Azure prefetch path
    }

    const words = this.extractWordsForCards(cards, options);
    if (words.length === 0) return;
    return this.prefetchAudioBatch(words, { ...options, voice, forceAzureFallback: true });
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
    // Prefetch v2 (điểm chốt 3): đóng băng các mục prefetch CHƯA gen của bộ cũ
    // trước khi dọn queue — Pha 3 sẽ quay lại làm tiếp, không bỏ phí thứ tự đã lập.
    if (kokoroClient && Array.isArray(kokoroClient._prefetchQueue) && kokoroClient._prefetchQueue.length > 0) {
      const MAX_FROZEN_ITEMS = 30;
      const frozenWords = new Set(this._frozenPrefetchItems.map((it) => it.word));
      for (const item of kokoroClient._prefetchQueue) {
        if (this._frozenPrefetchItems.length >= MAX_FROZEN_ITEMS) break;
        if (item && item.word && !frozenWords.has(item.word)) {
          this._frozenPrefetchItems.push({ word: item.word, isHeadword: Boolean(item.isHeadword) });
          frozenWords.add(item.word);
        }
      }
      if (this._frozenPrefetchItems.length > MAX_FROZEN_ITEMS) {
        this._frozenPrefetchItems = this._frozenPrefetchItems.slice(0, MAX_FROZEN_ITEMS);
      }
    }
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
    this._upcomingLookaheadIndex = null;
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechVoice || this.activeVoice;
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
    const cleanVoice = typeof newVoice === 'string' ? newVoice.trim() : '';
    const useKokoro = Boolean(settings.useLocalKokoroTTS);
    const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const kokoroEmotion = settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    if (kokoroClient && typeof kokoroClient.setEmotion === 'function') {
      kokoroClient.setEmotion(kokoroEmotion);
    }

    const voiceChanged = Boolean(cleanVoice && cleanVoice !== this.activeVoice);
    const lastUseKokoro = this._lastUseKokoro ?? false;
    const lastKokoroVoice = this._lastKokoroVoice || DEFAULT_KOKORO_VOICE;
    const lastKokoroEmotion = this._lastKokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const kokoroChanged = (
      useKokoro !== lastUseKokoro ||
      (useKokoro && (kokoroVoice !== lastKokoroVoice || kokoroEmotion !== lastKokoroEmotion))
    );

    if (kokoroChanged) {
      if (kokoroClient && typeof kokoroClient.clearPrefetchQueue === 'function') {
        kokoroClient.clearPrefetchQueue();
      }
      this.audioBufferCache.clear();
      this.blobCache.clear();
      this.prefetchedCacheKeys.clear();
      if (this._kokoroErrorCache) {
        this._kokoroErrorCache.clear();
      }
    }

    if (!voiceChanged && !kokoroChanged && !this.isTrialMode) return;

    this._frozenPrefetchItems = [];
    if (cleanVoice) this.activeVoice = cleanVoice;
    this._lastUseKokoro = useKokoro;
    this._lastKokoroVoice = kokoroVoice;
    this._lastKokoroEmotion = kokoroEmotion;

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
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    // Khi dùng Kokoro TTS: luôn nạp trước 3 thẻ tiếp theo theo thứ tự: Từ 1 -> Ví dụ 1 -> Từ 2 -> Ví dụ 2 -> Từ 3 -> Ví dụ 3
    const windowSize = settings.useLocalKokoroTTS ? 3 : 10;
    const options = this.prefetchOptions;
    const sourceCards = hasUpcoming
      ? this._upcomingCards
      : this.cards.slice(this.currentIndex);
    const windowCards = sourceCards.slice(0, windowSize);
    this.lookaheadIndex = this.currentIndex + windowSize;
    if (hasUpcoming) {
      this._upcomingLookaheadIndex = windowSize;
    }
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
    if (kokoroClient && typeof kokoroClient.canPrefetchLocally === 'function' && !kokoroClient.canPrefetchLocally()) {
      return;
    }

    const usingUpcoming = Array.isArray(this._upcomingCards) && this._upcomingCards.length > 0;
    const sourceList = usingUpcoming ? this._upcomingCards : this.cards;
    if (!sourceList || sourceList.length === 0) return;

    let idx = usingUpcoming
      ? (typeof this._upcomingLookaheadIndex === 'number'
        ? this._upcomingLookaheadIndex
        : (typeof this.lookaheadIndex === 'number' ? this.lookaheadIndex : null))
      : this.lookaheadIndex;
    if (typeof idx !== 'number') return;

    while (idx < sourceList.length) {
      const targetIndex = idx;
      const targetCard = sourceList[targetIndex];
      idx++;
      if (usingUpcoming) this._upcomingLookaheadIndex = idx;
      else this.lookaheadIndex = idx;
      if (!targetCard) continue;

      // Trích xuất từ vựng chính và câu ví dụ của thẻ thứ 4+
      const hw = this.extractWords(targetCard, { headwordsOnly: true });
      const all = this.extractWords(targetCard, {});
      const ex = all.filter((w) => !hw.includes(w));

      if (hw.length > 0 || ex.length > 0) {
        const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
        const kokoroEmotion = settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
        const kokoroRate = settings.speechRate || this.activeRate;
        // Prefetch v2 — Pha 1: nghỉ 2000ms/mục; khi khoảng cách dẫn trước
        // (thẻ đích − vị trí user) từ 10 thẻ trở lên thì nghỉ 4000ms/mục.
        const lead = usingUpcoming ? targetIndex : (targetIndex - this.currentIndex);
        const delayMs = lead >= 10 ? 4000 : 2000;
        const enqueued = await kokoroClient.prefetchWordsPriority(hw, ex, kokoroVoice, kokoroRate, {
          urgency: 'low',
          delayMs,
          freezeOrder: true,
          emotion: kokoroEmotion,
        }).catch(() => 0);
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
  // Prefetch v2 — thứ tự các bộ theo độ gần với bộ hiện tại:
  // bắt đầu từ bộ ngay sau bộ hiện tại, đi tiếp vòng quanh danh sách
  // (các bộ phía trước được vòng lại sau), mỗi bộ xuất hiện đúng 1 lần.
  _orderedSetsByProximity() {
    const sets = (this.allSets || []).filter((s) => s && Array.isArray(s.cards));
    if (sets.length === 0) return [];
    const currentIdx = sets.findIndex((s) =>
      (this.activeSetId != null && (s.id === this.activeSetId || String(s.id) === String(this.activeSetId))) ||
      (this.cards.length > 0 && s.cards === this.cards)
    );
    if (currentIdx === -1) return sets.slice();
    const ordered = [];
    for (let step = 1; step < sets.length; step++) {
      ordered.push(sets[(currentIdx + step) % sets.length]);
    }
    return ordered;
  }

  // Mốc đến hạn ôn tập của 1 thẻ: nguồn thật là card.srs.dueDate (srsEngine,
  // chuỗi 'YYYY-MM-DD'); giữ các field dự phòng cho dữ liệu cũ. null nếu không có.
  _cardDueTime(card) {
    if (!card || typeof card !== 'object') return null;
    const raw = card.srs?.dueDate ?? card.dueAt ?? card.nextReviewAt ?? card.nextReview ?? card.due ?? card.reviewAt ?? null;
    if (raw == null) return null;
    const t = typeof raw === 'number' ? raw : Date.parse(raw);
    return Number.isFinite(t) ? t : null;
  }

  /**
   * Prefetch v2 — thay thế Cross-Deck Cascade Ripple cũ (top 3 thẻ của tối đa 4 bộ kề rồi đào sâu):
   * Pha 2 (phủ rộng): 2 thẻ đầu tiên kèm ví dụ của TOÀN BỘ các bộ, nghỉ 5000ms/mục,
   *   thứ tự từ bộ gần bộ hiện tại nhất trở đi (vòng lại cả các bộ phía trước).
   * Pha 3 (dọn phần còn lại): chỉ chạy sau khi Pha 2 xong. Nghỉ 10000ms/mục.
   *   Phần queue đóng băng của bộ cũ (điểm chốt 3) làm trước, rồi tới các thẻ
   *   đến hạn ôn tập (đến hạn sớm nhất trước), cuối cùng là phần còn lại theo
   *   thứ tự bộ gần nhất, trọn từng bộ.
   * Thứ tự mỗi pha chỉ tính 1 lần khi pha bắt đầu rồi đóng băng (freezeOrder).
   */
  async startCrossDeckCascade() {
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    if (!settings.useLocalKokoroTTS) return;
    if (kokoroClient && typeof kokoroClient.canPrefetchLocally === 'function' && !kokoroClient.canPrefetchLocally()) {
      return;
    }
    if (!Array.isArray(this.allSets) || this.allSets.length === 0) return;

    // Chặn tải lan sang các bộ khác khi đang trong các mini-game (Match, Spelling, Quiz)
    if (['match', 'spelling', 'quiz'].includes(this.prefetchOptions?.activeMode)) {
      return;
    }

    const gen = this._cascadeGen;
    const kokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const kokoroEmotion = settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const kokoroRate = settings.speechRate || this.activeRate;

    const buildPairs = (cardsWithDelay) => {
      const headwords = [];
      const examples = [];
      const cardPairs = [];
      for (const { card, delayMs } of cardsWithDelay) {
        const hw = this.extractWords(card, { headwordsOnly: true });
        const all = this.extractWords(card, {});
        const ex = all.filter((w) => !hw.includes(w));
        for (const w of hw) {
          if (!headwords.includes(w)) headwords.push(w);
        }
        for (const w of ex) {
          if (!headwords.includes(w) && !examples.includes(w)) examples.push(w);
        }
        if (hw.length > 0 || ex.length > 0) {
          cardPairs.push({ headwords: hw, examples: ex, delayMs });
        }
      }
      return { headwords, examples, cardPairs };
    };

    // ---- Pha 2: phủ rộng toàn bộ thư viện ----
    if (this._cascadePhase === 'idle') {
      const orderedSets = this._orderedSetsByProximity();
      if (orderedSets.length === 0) {
        this._cascadePhase = 'done';
        return;
      }
      this._cascadeNextSets = orderedSets;
      this._cascadePhase = 'phase2';

      const firstCards = [];
      for (const set of orderedSets) {
        for (const card of set.cards.slice(0, 2)) {
          firstCards.push({ card, delayMs: 5000 });
        }
      }
      const { headwords, examples, cardPairs } = buildPairs(firstCards);
      if (cardPairs.length > 0) {
        const enqueued = await kokoroClient
          .prefetchWordsPriority(headwords, examples, kokoroVoice, kokoroRate, {
            urgency: 'low',
            cardPairs,
            freezeOrder: true,
            emotion: kokoroEmotion,
          })
          .catch(() => 0);
        if (gen !== this._cascadeGen) return;
        if (enqueued > 0) return; // chờ queue drain rồi mới được lập Pha 3
      }
      // Mọi thẻ đầu đã có sẵn trong cache -> rơi thẳng xuống Pha 3 bên dưới.
    }

    // ---- Pha 3: phần còn lại, ưu tiên từ đến hạn ----
    if (this._cascadePhase === 'phase2') {
      this._cascadePhase = 'done';

      // 3a. Phần đóng băng của bộ cũ làm trước (nghỉ 10000ms như mọi mục Pha 3).
      if (this._frozenPrefetchItems.length > 0) {
        const frozen = this._frozenPrefetchItems;
        this._frozenPrefetchItems = [];
        await kokoroClient
          .prefetchWords(
            frozen.map((it) => ({ word: it.word, isHeadword: it.isHeadword, delayMs: 10000 })),
            kokoroVoice,
            kokoroRate,
            { freezeOrder: true, emotion: kokoroEmotion }
          )
          .catch(() => 0);
        if (gen !== this._cascadeGen) return;
      }

      // 3b. Các thẻ còn lại (từ thẻ 3 trở đi) của mọi bộ: đến hạn trước, rồi gần nhất.
      const now = Date.now();
      const remaining = [];
      for (const set of this._cascadeNextSets) {
        set.cards.slice(2).forEach((card, offset) => {
          remaining.push({ card, dueTime: this._cardDueTime(card) });
        });
      }
      const dueCards = remaining
        .filter((r) => r.dueTime != null && r.dueTime <= now)
        .sort((a, b) => a.dueTime - b.dueTime);
      const dueSet = new Set(dueCards.map((r) => r.card));
      const restCards = remaining.filter((r) => !dueSet.has(r.card));
      const orderedRemaining = [...dueCards, ...restCards]
        .slice(0, MAX_PHASE3_CARDS)
        .map((r) => ({ card: r.card, delayMs: 10000 }));

      const { headwords, examples, cardPairs } = buildPairs(orderedRemaining);
      if (cardPairs.length > 0) {
        await kokoroClient
          .prefetchWordsPriority(headwords, examples, kokoroVoice, kokoroRate, {
            urgency: 'low',
            cardPairs,
            freezeOrder: true,
            emotion: kokoroEmotion,
          })
          .catch(() => 0);
        if (gen !== this._cascadeGen) return;
      }
    }
  }

  /**
   * Cơ chế ngắt ra & xuất ngay từng từ (Decoupled per-word instant emit):
   * Mỗi khi 1 từ hoặc câu ví dụ sinh xong, lập tức giải mã AudioBuffer đưa vào this.audioBufferCache,
   * tạo BlobURL đưa vào this.blobCache, và lưu IndexedDB ngay.
   * Người dùng bấm vào từ đó là phát được ngay 0ms, KHÔNG BAO GIỜ chờ cả batch.
   */
  async ingestAudioBlob(text, voice, blob, isKokoro = true, explicitCacheKey = null, customOptions = {}) {
    if (!blob) return null;
    const cleanStr = cleanTextForTTS(text, { preserveNewlines: true }) || (text || '').trim();
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const speed = customOptions.numericSpeed || customOptions.speed || 1.0;
    const emotion = customOptions.emotion || customOptions.kokoroEmotion || settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const cacheKey = explicitCacheKey || (
      isKokoro
        ? this.getKokoroBufferKey(cleanStr, voice || DEFAULT_KOKORO_VOICE, speed, emotion)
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

    // 3. Lưu IndexedDB (bỏ qua nếu dữ liệu vừa đọc từ IDB hoặc caller đã lưu rồi)
    if (!customOptions.skipIdbSave) {
      try {
        saveLocalAudio(cacheKey, voice || DEFAULT_KOKORO_VOICE, cleanStr, blob).catch(() => {});
      } catch (_) {}
    }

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
      return this._playFromBuffer(cacheKey, false, 1.0, audioCtx, blobUrl);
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
      return this._playFromBuffer(cacheKey, false, 1.0, audioCtx, blobUrl);
    }
    if (blobUrl) {
      return this.fallbackHTML5Play(blobUrl, 1.0);
    }
  }

  async playHumanWordOrKokoro(word, { accent = 'any', pos = '', ipa = '', lemmaId = null, rate = null, localOnly = true } = {}) {
    const clean = cleanTextForTTS(String(word || '')).trim();
    if (!clean) return;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    const effectiveRate = rate || settings.speechRate || this.activeRate || '0%';
    const fallbackVoice = accent === 'us' ? 'en-US-JennyNeural' : 'en-GB-SoniaNeural';
    const isSingleWord = /^[a-zA-Z][a-zA-Z'-]{0,48}$/.test(clean);
    if (!isSingleWord || typeof fetch !== 'function') {
      return this.play(clean, { voice: fallbackVoice, rate: effectiveRate, ipa, lemmaId, skipHumanAudio: true, localOnly });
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
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(humanKey)) {
      return this._playFromBuffer(humanKey, false, 1.0, audioCtx, blobUrl);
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
        // Timeout or offline -> fall through cleanly to Kokoro On-Device with IPA
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    if (currentToken !== this.playbackToken) return;
    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(humanKey)) {
      return this._playFromBuffer(humanKey, false, 1.0, audioCtx, blobUrl);
    }
    if (blobUrl) {
      return this.fallbackHTML5Play(blobUrl, 1.0);
    }

    // 3. Seamless fallback to Kokoro On-Device with Cambridge IPA (blocks Azure when localOnly=true)
    return this.play(clean, { voice: fallbackVoice, rate: effectiveRate, ipa, lemmaId, skipHumanAudio: true, localOnly });
  }

  async _fetchAzureAudioUrl(text, azureVoice, rate, settings, audioCtx, abortController, isCancelled, lemmaId = null) {
    const azureKey = this.getCacheKey(text, azureVoice, rate, lemmaId || '');
    const cachedBlob = await getLocalAudio(azureKey);
    if (isCancelled()) return null;
    if (cachedBlob) return this.ingestAudioBlob(text, azureVoice, cachedBlob, false, azureKey, { skipIdbSave: true });

    const payload = {
      text: text.trim(),
      voice: azureVoice,
      rate,
    };
    if (KOKORO_VOICES.some((v) => v.id === azureVoice)) {
      payload.emotion = settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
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
        this.audioBufferCache.set(azureKey, decoded);
      } catch (decodeErr) {
        console.warn('AudioContext decodeAudioData error:', decodeErr);
      }
    }

    let createdUrl = null;
    if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        createdUrl = URL.createObjectURL(blob);
        this.blobCache.set(azureKey, createdUrl);

        // TUYỆT ĐỐI CHỈ lưu vào azureKey: Không lưu âm thanh Azure vào kokoroKey để tránh lẫn giọng
        saveLocalAudio(azureKey, azureVoice, text.trim(), blob).catch(() => {});
      } catch (_) {}
    } else if (blob) {
      saveLocalAudio(azureKey, azureVoice, text.trim(), blob).catch(() => {});
    }
    this.prefetchedCacheKeys.add(azureKey);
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

    if (customOptions.preferHumanWord && !customOptions.skipHumanAudio && !customOptions.forceAzure) {
      const trimmed = text.trim();
      if (/^[a-zA-Z][a-zA-Z'-]{0,48}$/.test(trimmed)) {
        const inferredAccent = typeof customOptions.voice === 'string' && customOptions.voice.startsWith('en-US-')
          ? 'us'
          : (typeof customOptions.voice === 'string' && customOptions.voice.startsWith('en-GB-') ? 'uk' : 'any');
        return this.playHumanWordOrKokoro(trimmed, {
          accent: customOptions.accent || inferredAccent,
          pos: customOptions.pos || '',
          ipa: customOptions.ipa || '',
          lemmaId: customOptions.lemmaId || null,
          rate: customOptions.rate || null,
          localOnly: Boolean(customOptions.localOnly),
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

    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    if (!this._serverKokoroProbed && typeof window !== 'undefined') {
      this.probeServerKokoroCapabilities();
    }
    const localOnly = Boolean(customOptions.localOnly);
    const useServerKokoro = this.shouldUseServerKokoro(settings, customOptions);
    // forceAzure: cổng nghe thử giọng khi Kokoro chưa ready -> đi thẳng server TTS, không tải model
    const useKokoro = !useServerKokoro && !customOptions.forceAzure && (localOnly || Boolean(settings.useLocalKokoroTTS));
    const requestedAccentLang = typeof customOptions.voice === 'string'
      ? (customOptions.voice.startsWith('en-GB-') ? 'en-gb' : customOptions.voice.startsWith('en-US-') ? 'en-us' : null)
      : null;
    const accentMatchedKokoroVoice = requestedAccentLang
      ? KOKORO_VOICES.find((v) => v.lang === requestedAccentLang)?.id
      : null;
    const kokoroVoice = customOptions.kokoroVoice || accentMatchedKokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
    const kokoroEmotion = customOptions.kokoroEmotion || settings.kokoroEmotion || DEFAULT_KOKORO_EMOTION;
    const azureVoice = useServerKokoro
      ? kokoroVoice
      : (customOptions.voice || settings.speechVoice || this.activeVoice || 'en-GB-SoniaNeural');
    const rate = useServerKokoro ? '0%' : (customOptions.rate || settings.speechRate || this.activeRate);
    const numericSpeed = rateToKokoroSpeed(rate, kokoroEmotion);
    const customIpa = typeof customOptions.ipa === 'string' ? customOptions.ipa.trim() : '';
    const customLemmaId = typeof customOptions.lemmaId === 'string' ? customOptions.lemmaId.trim() : '';
    const kokoroKey = this.getKokoroBufferKey(text.trim(), kokoroVoice, numericSpeed, kokoroEmotion, customIpa);
    const azureKey = this.getCacheKey(text, azureVoice, rate, customLemmaId);
    const cacheKey = useKokoro ? kokoroKey : azureKey;

    // Tìm buffer hoặc blob cache (ưu tiên đúng voice/emotion key để tránh lẫn giọng)
    const hasKokoroError = Boolean(this._kokoroErrorCache && this._kokoroErrorCache.has(kokoroKey));
    const targetKey = (useKokoro && !hasKokoroError) ? kokoroKey : azureKey;
    const kokoroNotReady = !kokoroClient || kokoroClient.status !== 'ready';
    const canFallbackToCachedAzure = useKokoro && kokoroNotReady && (this.audioBufferCache.has(azureKey) || this.blobCache.has(azureKey));
    const canReuseAzureInFlight = targetKey !== azureKey && this.inFlightAudioPromises.has(azureKey) && (kokoroNotReady || hasKokoroError || !useKokoro);
    const hasSameKeyInFlight = this.inFlightAudioPromises.has(targetKey) || canReuseAzureInFlight;

    this.stop({ preserveInFlightFetch: hasSameKeyInFlight });
    this._activePlaybackKey = targetKey;
    const currentToken = this.playbackToken;
    const playController = (hasSameKeyInFlight && this.activeAbortController)
      ? this.activeAbortController
      : (typeof AbortController !== 'undefined' ? new AbortController() : null);
    this.activeAbortController = playController;

    const isCancelled = () => (
      currentToken !== this.playbackToken &&
      this._activePlaybackKey !== targetKey &&
      this._activePlaybackKey !== azureKey
    );

    const hasTargetOrCache =
      this.audioBufferCache.has(targetKey) ||
      this.blobCache.has(targetKey) ||
      this.audioBufferCache.has(cacheKey) ||
      this.blobCache.has(cacheKey);

    const fastLookupKey = hasTargetOrCache
      ? (this.audioBufferCache.has(targetKey) || this.blobCache.has(targetKey) ? targetKey : cacheKey)
      : (canFallbackToCachedAzure ? azureKey : targetKey);

    const effectiveBufferKey = this.audioBufferCache.has(fastLookupKey) ? fastLookupKey : targetKey;
    const existingBlobUrl = this.blobCache.get(fastLookupKey) || (fastLookupKey === azureKey ? null : this.blobCache.get(cacheKey)) || null;

    const preferHtml5 = Boolean(customOptions.preferHtml5Audio || this._allowBackgroundPlayback);
    if (preferHtml5 && existingBlobUrl && typeof Audio !== 'undefined') {
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
      return this.fallbackHTML5Play(existingBlobUrl, 1.0);
    }

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(effectiveBufferKey)) {
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
      return this._playFromBuffer(effectiveBufferKey, (effectiveBufferKey === kokoroKey), numericSpeed, audioCtx, existingBlobUrl);
    }

    let audioUrl = existingBlobUrl;

    if (!audioUrl && this.inFlightAudioPromises.has(targetKey)) {
      try {
        audioUrl = await this._raceWithSignal(this.inFlightAudioPromises.get(targetKey), playController?.signal);
      } catch (e) {
        if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
        console.warn('In-flight audio wait failed:', e);
      }
    } else if (!audioUrl && canReuseAzureInFlight) {
      try {
        audioUrl = await this._raceWithSignal(this.inFlightAudioPromises.get(azureKey), playController?.signal);
      } catch (e) {
        if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
        console.warn('In-flight Azure audio wait failed:', e);
      }
    }

    if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;

    if (!audioUrl && !(canFallbackToCachedAzure && this.audioBufferCache.has(azureKey))) {
      const fetchPromise = (async () => {
        if (useKokoro) {
          const cachedBlob = await getLocalAudio(kokoroKey);
          if (isCancelled()) return null;
          if (cachedBlob) return this.ingestAudioBlob(text, kokoroVoice, cachedBlob, true, kokoroKey, { numericSpeed, emotion: kokoroEmotion, skipIdbSave: true });
        }
        if (useKokoro && !hasKokoroError) {
          const customTimeout = typeof customOptions.kokoroTimeoutMs === 'number' ? customOptions.kokoroTimeoutMs : null;
          const joinedInFlight = Boolean(kokoroClient && typeof kokoroClient.hasInFlightRequest === 'function'
            && kokoroClient.hasInFlightRequest(text, kokoroVoice, rate, kokoroEmotion, customIpa));
          const shouldBypassLoading = Boolean(
            kokoroClient &&
            kokoroClient.status === 'loading' &&
            customTimeout === null &&
            kokoroClient._loadStartedAt &&
            ((Date.now() - kokoroClient._loadStartedAt >= 2000) ||
              (kokoroClient.progress && typeof kokoroClient.progress.progress === 'number' && kokoroClient.progress.progress < 90))
          );
          const isWorkerSaturated = Boolean(
            kokoroClient &&
            kokoroClient.status === 'ready' &&
            customTimeout === null &&
            !joinedInFlight &&
            kokoroClient.pendingRequests &&
            kokoroClient.pendingRequests.size >= 2
          );
          // ADR Note: Khi model idle (hoặc loading quá ngưỡng / worker bão hòa) và không có customTimeout tường minh,
          // ta rẽ thẳng sang Azure ở 0ms delay để tránh đóng băng giao diện và không dồn request vào worker.
          if ((kokoroClient && kokoroClient.status === 'idle' && customTimeout === null) || shouldBypassLoading || isWorkerSaturated) {
            if (kokoroClient.status === 'idle') {
              const canLoadLocally = typeof kokoroClient.canPrefetchLocally !== 'function' || kokoroClient.canPrefetchLocally();
              if (canLoadLocally) {
                kokoroClient.loadModel().catch(() => {});
              }
            }
            // Rẽ ngay xuống đoạn gọi Azure bên dưới
          } else {
            try {
              const isBusy = Boolean(kokoroClient && typeof kokoroClient.isWorkerBusy === 'function' && kokoroClient.isWorkerBusy());
              const isModelLoading = Boolean(kokoroClient && kokoroClient.status === 'loading');
              const backlog = kokoroClient && Array.isArray(kokoroClient._prefetchQueue) ? kokoroClient._prefetchQueue.length : 0;
              if (backlog > 6 && kokoroClient && typeof kokoroClient.dropLowPriorityPrefetch === 'function') {
                kokoroClient.dropLowPriorityPrefetch();
              }
              const timeoutMs = customTimeout !== null ? customTimeout : ((isModelLoading || joinedInFlight || isBusy) ? 700 : 400);
              let timeoutId = null;
              const kokoroPromise = (async () => {
                if (!kokoroClient.worker) {
                  const canLoadLocally = typeof kokoroClient.canPrefetchLocally !== 'function' || kokoroClient.canPrefetchLocally();
                  if (!canLoadLocally) throw new Error('KOKORO_LOCAL_BLOCKED');
                  const loaded = await kokoroClient.loadModel();
                  if (loaded === false) throw new Error('KOKORO_LOCAL_BLOCKED');
                }
                if (!kokoroClient.worker) throw new Error('KOKORO_WORKER_UNAVAILABLE');
                const blob = await kokoroClient.synthesize(text, kokoroVoice, rate, false, kokoroEmotion, customIpa);
                if (!blob) throw new Error('KOKORO_AUDIO_UNAVAILABLE');
                this._kokoroErrorCache?.delete(kokoroKey);
                return this.ingestAudioBlob(text, kokoroVoice, blob, true, kokoroKey, { numericSpeed, emotion: kokoroEmotion, skipIdbSave: true });
              })();
              kokoroPromise.catch(() => {});
              const timeoutPromise = new Promise((_, reject) => {
                timeoutId = setTimeout(() => {
                  if (currentToken === this.playbackToken) {
                    if (kokoroClient && typeof kokoroClient.clearPrefetchQueue === 'function') {
                      kokoroClient.clearPrefetchQueue({ keepInFlight: true });
                    }
                  }
                  reject(new Error('KOKORO_SYNTHESIS_TIMEOUT'));
                }, timeoutMs);
              });
              let createdUrl;
              try {
                createdUrl = await Promise.race([kokoroPromise, timeoutPromise]);
              } finally {
                if (timeoutId) clearTimeout(timeoutId);
              }
              if (this._kokoroErrorCache && this._kokoroErrorCache.has(kokoroKey)) {
                this._kokoroErrorCache.delete(kokoroKey);
              }
              return createdUrl;
            } catch (kokoroErr) {
              const errMsg = String(kokoroErr?.message || kokoroErr || '');
              const isTransient = errMsg === 'KOKORO_SYNTHESIS_TIMEOUT' || TRANSIENT_KOKORO_ERROR_RE.test(errMsg);
              if (kokoroErr && !isTransient) {
                this._kokoroErrorCache = this._kokoroErrorCache || new KokoroErrorCache();
                this._kokoroErrorCache.add(kokoroKey);
              }
            }
          }
        }

        if (isCancelled()) return null;
        if (useKokoro && this.blobCache.has(kokoroKey)) return this.blobCache.get(kokoroKey);
        if (localOnly) {
          throw new Error('KOKORO_LOCAL_ONLY_UNAVAILABLE');
        }
        if (this.blobCache.has(azureKey)) return this.blobCache.get(azureKey);
        if (audioCtx?.state === 'running' && this.audioBufferCache.has(azureKey)) return this.blobCache.get(azureKey) || null;
        return this._getOrCreateAzureFetch(text, azureVoice, rate, settings, audioCtx, { timeoutMs: 12000, lemmaId: customLemmaId || null });
      })();

      this.inFlightAudioPromises.set(targetKey, fetchPromise);
      fetchPromise.finally(() => {
        if (this.inFlightAudioPromises.get(targetKey) === fetchPromise) {
          this.inFlightAudioPromises.delete(targetKey);
        }
      }).catch(() => {});
      audioUrl = await this._raceWithSignal(fetchPromise, playController?.signal);
    }

    if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;

    const playBufferKey = this.audioBufferCache.has(targetKey) ? targetKey : (this.audioBufferCache.has(cacheKey) ? cacheKey : (this.audioBufferCache.has(azureKey) ? azureKey : null));
    let resolvedUrl = audioUrl || (playBufferKey ? this.blobCache.get(playBufferKey) : null) || this.blobCache.get(azureKey) || null;

    if (audioCtx && audioCtx.state !== 'running' && playBufferKey) {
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
      return this.fallbackHTML5Play(resolvedUrl, 1.0);
    }

    if (audioCtx && audioCtx.state === 'running' && playBufferKey) {
      return this._playFromBuffer(playBufferKey, (playBufferKey === kokoroKey), numericSpeed, audioCtx, resolvedUrl);
    }

    if (!resolvedUrl && playBufferKey) {
      if (localOnly) return;
      // audioBufferCache hit nhưng blobCache đã evict và AudioContext chưa running -> lấy lại từ IDB/server tránh im lặng
      resolvedUrl = await this._raceWithSignal(
        this._getOrCreateAzureFetch(text, azureVoice, rate, settings, audioCtx, { timeoutMs: 12000, lemmaId: customLemmaId || null }),
        playController?.signal
      );
      if (currentToken !== this.playbackToken || playController?.signal?.aborted) return;
    }

    if (!resolvedUrl || currentToken !== this.playbackToken || playController?.signal?.aborted) return;
    return this.fallbackHTML5Play(resolvedUrl, 1.0);
  }

  _playFromBuffer(cacheKey, useKokoro, numericSpeed, audioCtx, audioUrl = null) {
    return new Promise((resolve, reject) => {
      try {
        const source = audioCtx.createBufferSource();
        source.buffer = this.audioBufferCache.get(cacheKey);
        // Worker đã render PCM ở đúng speed (baked-in), KHÔNG gán playbackRate vì sẽ nhân đôi speed và méo cao độ (pitch distortion)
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
          this.fallbackHTML5Play(fallbackUrl, 1.0).then(resolve).catch((err2) => {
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
