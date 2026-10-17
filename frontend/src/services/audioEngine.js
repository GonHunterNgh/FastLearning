import { createLruCache } from './lruCache.js';
import { parseCardTerm, parseDefinitionContent, cleanTextForTTS, cleanExampleForTTS } from './termParser.js';
import { getAppSettings } from './storage.js';
import { kokoroClient, DEFAULT_KOKORO_VOICE, rateToKokoroSpeed } from './kokoroClient.js';

/**
 * Deep AudioEngine Module
 */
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
    this.activeVoice = settings.speechVoice || 'local-nu-anh-nhe';
    this.activeRate = settings.speechRate || '0%';

    this.cards = [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;

    this._lastUseKokoro = Boolean(settings.useLocalKokoroTTS);
    this._lastKokoroVoice = settings.kokoroVoice || DEFAULT_KOKORO_VOICE;

    this.needsResumeOnUserGesture = false;
    this._autoUnlockBound = false;
    this._visibilityHandlerBound = false;

    if (typeof window !== 'undefined') {
      this.initAutoUnlock();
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
        this.handleAppBecameVisible();
      }
    };
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  handleAppBecameVisible() {
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended' || this.audioCtx.state === 'interrupted') {
      if (typeof this.audioCtx.resume === 'function') {
        try {
          const res = this.audioCtx.resume();
          if (res && typeof res.then === 'function') {
            res.then(() => {
              this.needsResumeOnUserGesture = false;
            }).catch(() => {
              this.needsResumeOnUserGesture = true;
              this.initAutoUnlock();
            });
          } else {
            this.needsResumeOnUserGesture = false;
          }
        } catch (_) {
          this.needsResumeOnUserGesture = true;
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

  prewarm() {
    try {
      const ctx = this.getOrCreateAudioContext();
      if (ctx) {
        if ((ctx.state === 'suspended' || ctx.state === 'interrupted') && typeof ctx.resume === 'function') {
          ctx.resume().then(() => {
            this.needsResumeOnUserGesture = false;
          }).catch((err) => {
            console.warn('AudioContext resume failed in prewarm:', err);
            if (this.isNotAllowedError(err)) {
              this.needsResumeOnUserGesture = true;
            }
          });
        }

        if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
          const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          source.start(0);
        }
      }

      // Mở khóa phiên phát âm thanh HTML5 đồng thời trên Mobile (iOS Safari / Android)
      if (typeof Audio !== 'undefined') {
        if (!this._dummyAudio) {
          this._dummyAudio = new Audio();
          this._dummyAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        }
        const playPromise = this._dummyAudio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise.then(() => {
            if (this._dummyAudio) this._dummyAudio.pause();
          }).catch(() => {});
        }
      }

      return ctx;
    } catch (err) {
      console.warn('Audio prewarm silent buffer failed:', err);
      return null;
    }
  }

  initAutoUnlock() {
    if (typeof window === 'undefined') return;
    if (this._autoUnlockBound) return;
    this._autoUnlockBound = true;

    const unlock = () => {
      try {
        this.prewarm();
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
    const out = [];
    if (!Array.isArray(cards)) return out;
    for (const card of cards) {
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
    if (settings.useLocalKokoroTTS) {
      const kokoroVoice = customOptions.kokoroVoice || settings.kokoroVoice || DEFAULT_KOKORO_VOICE;
      const kokoroRate = customOptions.rate || settings.speechRate || this.activeRate;
      const cleanWords = [];
      for (const raw of rawWords) {
        const text = cleanTextForTTS(raw, { preserveNewlines: true });
        if (text && text.trim()) cleanWords.push(text.trim());
      }
      if (cleanWords.length > 0) {
        kokoroClient.prefetchWords(cleanWords, kokoroVoice, kokoroRate).catch(() => {});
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
    const words = this.extractWordsForCards(cards, options);
    if (words.length === 0) return;
    return this.prefetchAudioBatch(words, { voice });
  }

  setCards(cards, options = {}) {
    if (kokoroClient && typeof kokoroClient.clearPrefetchQueue === 'function') {
      kokoroClient.clearPrefetchQueue();
    }
    this.prefetchOptions = options;
    this.cards = Array.isArray(cards) ? cards : [];
    this.currentIndex = 0;
    this.isTrialMode = false;
    this.trialBaseIndex = 0;
    const settings = typeof getAppSettings === 'function' ? getAppSettings() : {};
    this.activeVoice = settings.speechVoice || this.activeVoice;
    this.prefetchCurrentWindow();
  }

  onCardChange(newIndex) {
    if (typeof newIndex !== 'number' || newIndex < 0) return;
    if (newIndex === this.currentIndex && this.cards.length > 0) return;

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
    const isMobile = typeof navigator !== 'undefined' && (
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
    const windowSize = settings.useLocalKokoroTTS ? (isMobile ? 2 : 3) : 10;
    const options = (settings.useLocalKokoroTTS && isMobile)
      ? { ...this.prefetchOptions, headwordsOnly: true }
      : this.prefetchOptions;
    const windowCards = this.cards.slice(this.currentIndex, this.currentIndex + windowSize);
    this.prefetchCardsNow(windowCards, this.activeVoice, options);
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
    this.prefetchCardsNow(trialCards, this.activeVoice, options);
  }

  stop() {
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
    const azureVoice = customOptions.voice || settings.speechVoice || this.activeVoice || 'local-nu-anh-nhe';
    const voice = useKokoro ? kokoroVoice : azureVoice;
    const rate = customOptions.rate || settings.speechRate || this.activeRate;
    const numericSpeed = rateToKokoroSpeed(rate);
    const cacheKey = useKokoro
      ? `kokoro:${kokoroVoice}:${text.trim().toLowerCase()}`
      : this.getCacheKey(text, voice, rate);

    this.stop();

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
      return new Promise((resolve) => {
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
          console.warn('WebAudio buffer playback failed, falling back:', err);
          if (this.currentPlaybackResolve === resolve) this.currentPlaybackResolve = null;
          resolve();
        }
      });
    }

    let audioUrl = this.blobCache.get(cacheKey);

    if (!audioUrl && this.inFlightAudioPromises.has(cacheKey)) {
      try {
        audioUrl = await this.inFlightAudioPromises.get(cacheKey);
      } catch (e) {
        console.warn('In-flight audio wait failed:', e);
      }
    }

    if (!audioUrl) {
      const fetchPromise = (async () => {
        if (useKokoro) {
          try {
            const blob = await kokoroClient.synthesize(text, kokoroVoice, rate);
            const arrayBuffer = await blob.arrayBuffer();

            if (audioCtx && typeof audioCtx.decodeAudioData === 'function') {
              try {
                const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
                this.audioBufferCache.set(cacheKey, decoded);
              } catch (decodeErr) {
                console.warn('AudioContext decodeAudioData error on Kokoro blob:', decodeErr);
              }
            }

            let createdUrl = null;
            if (typeof URL !== 'undefined') {
              createdUrl = URL.createObjectURL(blob);
              this.blobCache.set(cacheKey, createdUrl);
            }
            this.prefetchedCacheKeys.add(cacheKey);
            return createdUrl;
          } catch (kokoroErr) {
            console.warn('Kokoro local synthesis failed, falling back to server TTS:', kokoroErr);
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

        const response = await fetch('/api/tts', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          const err = await response.json().catch(() => ({ detail: 'Lỗi phát âm' }));
          throw new Error(err.detail || `Lỗi âm thanh (${response.status})`);
        }

        const arrayBuffer = await response.arrayBuffer();

        if (audioCtx && typeof audioCtx.decodeAudioData === 'function') {
          try {
            const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
            this.audioBufferCache.set(cacheKey, decoded);
          } catch (decodeErr) {
            console.warn('AudioContext decodeAudioData error:', decodeErr);
          }
        }

        let createdUrl = null;
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
          const blob = new Blob([arrayBuffer], { type: 'audio/mpeg' });
          createdUrl = URL.createObjectURL(blob);
          this.blobCache.set(cacheKey, createdUrl);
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

    if (audioCtx && audioCtx.state === 'running' && this.audioBufferCache.has(cacheKey)) {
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
          if (audioUrl) {
            this.fallbackHTML5Play(audioUrl, useKokoro ? numericSpeed : 1.0).then(resolve).catch((err2) => {
              if (this.isNotAllowedError(err2)) {
                this.needsResumeOnUserGesture = true;
                this.initAutoUnlock();
                resolve();
              } else {
                reject(err2);
              }
            });
          } else {
            resolve();
          }
        }
      });
    }

    if (!audioUrl) return;
    return this.fallbackHTML5Play(audioUrl, useKokoro ? numericSpeed : 1.0);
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
    };
  }
}

export const audioEngine = new AudioEngine();
